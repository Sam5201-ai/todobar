/**
 * 在线客服前端通道(仅海外版使用)。
 * 未登录用户用本地随机访客令牌咨询;登录后后端自动切到账号会话。
 * 所有请求复用账号令牌头,失败信息统一转成可读中文。
 */

import { AUTH_BASE, loadAccount } from './account'

const VISITOR_KEY = 'ticktask.chat.visitor.v1'

/** 客服回复 toast 的已提示水位(ISO 时间)。存最新一次提示过的客服回复时间,
 *  只有更新的回复才再次提示;同一条回复无论是否查看都不重复,避免打扰。 */
const REPLY_NOTICE_KEY = 'ticktask.chat.replyNotice.v1'

export function getReplyNoticeCursor(): string {
  try {
    return localStorage.getItem(REPLY_NOTICE_KEY) || ''
  } catch {
    return ''
  }
}

export function setReplyNoticeCursor(iso: string): void {
  try {
    localStorage.setItem(REPLY_NOTICE_KEY, iso)
  } catch {
    /* 忽略:存储不可用时退化为「本次会话内不重复」由组件 state 兜底 */
  }
}

export interface ChatMessage {
  id: number
  sender: 'user' | 'agent'
  kind: 'text' | 'image'
  content: string
  created_at: string
}

export interface ChatPollResult {
  messages: ChatMessage[]
  unread: number
}

/** 会话记录内存缓存:避免切换 tab 卸载 ChatPanel 后重新全量拉取。
 *  仅存在内存中(应用重启即失效),按会话身份隔离,防止账号切换串号。 */
interface ChatCacheEntry {
  messages: ChatMessage[]
  since: number
}
const chatCache = new Map<string, ChatCacheEntry>()

/** 缓存键:登录用户按账号,访客按本地令牌——与后端会话隔离规则一致。 */
export function chatCacheKey(): string {
  const acc = loadAccount()
  return acc?.email ? `u:${acc.uid || acc.email}` : `g:${getChatVisitorId()}`
}

export function getChatCache(key: string): ChatCacheEntry | undefined {
  return chatCache.get(key)
}

export function setChatCache(key: string, entry: ChatCacheEntry): void {
  // 只保留最近 N 个会话,避免长期运行无限增长
  if (!chatCache.has(key) && chatCache.size >= 20) {
    const oldest = chatCache.keys().next().value
    if (oldest) chatCache.delete(oldest)
  }
  chatCache.set(key, entry)
}

/** 稳定的访客标识:24 字节随机 hex,不可猜,清缓存后重新生成。 */
export function getChatVisitorId(): string {
  let v = ''
  try {
    v = localStorage.getItem(VISITOR_KEY) || ''
  } catch {
    /* 忽略 */
  }
  if (!/^[a-f0-9]{48}$/.test(v)) {
    const bytes = crypto.getRandomValues(new Uint8Array(24))
    v = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    try {
      localStorage.setItem(VISITOR_KEY, v)
    } catch {
      /* 忽略 */
    }
  }
  return v
}

function chatHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' }
  try {
    const token = loadAccount()?.token
    if (token) {
      h.authorization = `Bearer ${token}`
      h['x-sync-token'] = token
    }
  } catch {
    /* 忽略 */
  }
  return h
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // 手动 AbortController 而非 AbortSignal.timeout:兼容较旧的 WebView2 Runtime。
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 12_000)
  let res: Response
  try {
    res = await fetch(`${AUTH_BASE}${path}`, {
      ...init,
      headers: chatHeaders(),
      signal: ctrl.signal,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(/timeout|abort/i.test(msg) ? '连接客服服务超时,请稍后重试' : '无法连接客服服务,请检查网络')
  } finally {
    window.clearTimeout(timer)
  }
  if (!res.ok) {
    let detail = ''
    try {
      const d = (await res.json()) as { error?: unknown }
      if (d && typeof d.error === 'string') detail = d.error
    } catch {
      /* 非 JSON */
    }
    throw new Error(detail || `客服服务异常(${res.status})`)
  }
  return (await res.json()) as T
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

export function sendChatText(text: string, region: string, email?: string): Promise<{ message: ChatMessage }> {
  return post('/api/chat/send', {
    visitorId: getChatVisitorId(),
    kind: 'text',
    text,
    region,
    email: email || '',
  })
}

export function sendChatImage(url: string, region: string, email?: string): Promise<{ message: ChatMessage }> {
  return post('/api/chat/send', {
    visitorId: getChatVisitorId(),
    kind: 'image',
    imageUrl: url,
    region,
    email: email || '',
  })
}

export function pollChat(since: number): Promise<ChatPollResult> {
  const q = new URLSearchParams({
    visitorId: getChatVisitorId(),
    since: String(since),
  })
  return request(`/api/chat/poll?${q.toString()}`)
}

export interface ChatUnreadResult {
  unread: number
  /** 客服最新回复时间(ISO)。工具端「未读回复 toast」的去重游标:
   *  只有 unread > 0 且该时间晚于已提示水位时才提示。老后端可能不返回此字段。 */
  last_agent_at?: string
}

export function chatUnread(): Promise<ChatUnreadResult> {
  return request(`/api/chat/unread?visitorId=${encodeURIComponent(getChatVisitorId())}`)
}

export function markChatRead(): Promise<{ ok: boolean }> {
  return post('/api/chat/read', { visitorId: getChatVisitorId() })
}

/** 前端压缩到最长边 1280px 的 webp,避免大图直传。 */
export async function compressChatImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件')
  if (file.size > 12 * 1024 * 1024) throw new Error('图片过大,请选择 12MB 以内的图片')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('图片读取失败,请换一张试试')
  }
  const max = 1280
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close?.()
    throw new Error('当前环境不支持图片处理')
  }
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  const dataUrl = canvas.toDataURL('image/webp', 0.82)
  if (!dataUrl.startsWith('data:image/webp;base64,')) throw new Error('图片格式转换失败')
  return dataUrl
}

export function uploadChatImage(dataUrl: string): Promise<{ url: string }> {
  return post('/api/chat/upload', { visitorId: getChatVisitorId(), dataUrl })
}
