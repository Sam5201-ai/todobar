/**
 * 在线客服消息层:会话 / 消息 / 未读 / 图片 / 新消息邮件通知。
 *
 * 设计要点:
 * - 一个用户一条会话。登录用户 id = `u:<user_id>`;未登录用户 id = `g:<visitorToken>`。
 *   未登录也能咨询(潜在付费用户往往还没登录),访客令牌由前端随机生成并持久化,
 *   32 hex 以上不可猜,兼顾可用性与隐私边界。
 * - 图片不进 D1:前端压缩成 webp data URL → 本模块写 R2 → 返回绝对 URL 存进消息。
 * - 邮件只在「会话从 0 未读变 1 未读」时发一次,避免用户连续追问刷屏。
 */

import type { D1Database, R2Bucket } from '@cloudflare/workers-types'

/** 图片公开访问的绝对前缀。Tauri WebView 的 origin 是 tauri.localhost,不能用相对路径。 */
const FILE_BASE = 'https://sync.tuanzhang.site'

const VISITOR_RE = /^[a-zA-Z0-9_-]{16,80}$/
const SESSION_RE = /^(u:[a-zA-Z0-9_-]{1,80}|g:[a-zA-Z0-9_-]{16,80})$/

export type ChatEnv = {
  DB: D1Database
  SITE: R2Bucket
  RESEND_API_KEY?: string
  RESEND_FROM?: string
  /** 新消息通知收件人(管理员)。不填则发到默认邮箱。 */
  CHAT_NOTIFY_EMAIL?: string
}

export type ChatSessionRow = {
  id: string
  user_id: string
  email: string
  nickname?: string | null
  region: string
  last_message_at: string
  user_unread: number
  agent_unread: number
  created_at: string
  last_content?: string
  last_kind?: string
}

export type ChatMessageRow = {
  id: number
  session_id: string
  sender: 'user' | 'agent'
  kind: 'text' | 'image'
  content: string
  created_at: string
}

const nowIso = () => new Date().toISOString()

export function isValidVisitorId(v: unknown): v is string {
  return typeof v === 'string' && VISITOR_RE.test(v)
}

export function isValidSessionId(v: unknown): v is string {
  return typeof v === 'string' && SESSION_RE.test(v)
}

/** 校验 putChatImage 生成的 URL。会话 ID 含 `u:`/`g:` 前缀,正则必须允许冒号。 */
const CHAT_IMG_URL_RE = /^https:\/\/sync\.tuanzhang\.site\/chat\/([A-Za-z0-9_:-]{1,100})\/([a-f0-9-]{36})\.(webp|png|jpg)$/

export function isChatImageUrl(v: unknown): v is string {
  if (typeof v !== 'string' || !CHAT_IMG_URL_RE.test(v)) return false
  const sid = CHAT_IMG_URL_RE.exec(v)![1]
  return isValidSessionId(sid)
}

/** 登录优先用账号会话;未登录用访客令牌。返回 null 表示令牌格式非法。 */
export function sessionIdOf(userId: string | null, visitorId: unknown): string | null {
  if (userId) return `u:${userId}`
  if (!isValidVisitorId(visitorId)) return null
  return `g:${visitorId}`
}

/** 会话不存在则建,存在则只补空元数据(不覆盖已有值)。 */
export async function ensureSession(
  env: ChatEnv,
  sid: string,
  meta: { userId?: string; email?: string; region?: string } = {},
): Promise<void> {
  const now = nowIso()
  await env.DB.prepare(
    `INSERT INTO chat_sessions (id, user_id, email, region, last_message_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       user_id = CASE WHEN excluded.user_id <> '' THEN excluded.user_id ELSE chat_sessions.user_id END,
       email   = CASE WHEN excluded.email   <> '' THEN excluded.email   ELSE chat_sessions.email   END,
       region  = CASE WHEN excluded.region  <> '' THEN excluded.region  ELSE chat_sessions.region  END`,
  )
    .bind(sid, meta.userId || '', meta.email || '', meta.region || '', now, now)
    .run()
}

/** 追加一条消息并同步会话的末条时间与两侧未读计数。 */
export async function appendMessage(
  env: ChatEnv,
  sid: string,
  sender: 'user' | 'agent',
  kind: 'text' | 'image',
  content: string,
): Promise<ChatMessageRow> {
  const now = nowIso()
  // 用 INSERT ... RETURNING 取真实自增 id:D1 生产环境的 run().meta.last_insert_rowid
  // 实测恒为 0,会让前端把回执消息当成 id=0、下一轮轮询重复渲染同一条。
  const row = await env.DB.prepare(
    `INSERT INTO chat_messages (session_id, sender, kind, content, created_at)
     VALUES (?, ?, ?, ?, ?)
     RETURNING id, session_id, sender, kind, content, created_at`,
  )
    .bind(sid, sender, kind, content.slice(0, 4000), now)
    .first<ChatMessageRow>()
  await env.DB.prepare(
    `UPDATE chat_sessions
     SET last_message_at = ?,
         agent_unread = agent_unread + ?,
         user_unread  = user_unread  + ?
     WHERE id = ?`,
  )
    .bind(now, sender === 'user' ? 1 : 0, sender === 'agent' ? 1 : 0, sid)
    .run()
  return (
    row || { id: 0, session_id: sid, sender, kind, content, created_at: now }
  )
}

/**
 * 用户发消息;返回 msg 与 needEmail。
 * needEmail 仅在发前 agent_unread === 0(会话从无未读变有未读)时为真,用于防刷屏。
 */
export async function appendUserMessage(
  env: ChatEnv,
  sid: string,
  kind: 'text' | 'image',
  content: string,
): Promise<{ msg: ChatMessageRow; needEmail: boolean }> {
  const before = await env.DB.prepare('SELECT agent_unread FROM chat_sessions WHERE id = ?')
    .bind(sid)
    .first<{ agent_unread: number }>()
  const msg = await appendMessage(env, sid, 'user', kind, content)
  return { msg, needEmail: !before || before.agent_unread === 0 }
}

export async function pollMessages(
  env: ChatEnv,
  sid: string,
  since: number,
): Promise<ChatMessageRow[]> {
  const res = await env.DB.prepare(
    'SELECT id, sender, kind, content, created_at FROM chat_messages WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT 200',
  )
    .bind(sid, since)
    .all<ChatMessageRow>()
  return res.results || []
}

export async function unreadOf(env: ChatEnv, sid: string): Promise<number> {
  const row = await env.DB.prepare('SELECT user_unread FROM chat_sessions WHERE id = ?')
    .bind(sid)
    .first<{ user_unread: number }>()
  return row?.user_unread || 0
}

/** 客服最新回复时间(ISO)。工具端用它做「未读回复 toast」的去重游标:
 *  只有 unread > 0 且 last_agent_at 晚于已提示水位时才提示,避免反复打扰。 */
export async function lastAgentAtOf(env: ChatEnv, sid: string): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT m.created_at FROM chat_messages m
     WHERE m.session_id = ? AND m.sender = 'agent'
     ORDER BY m.id DESC LIMIT 1`,
  )
    .bind(sid)
    .first<{ created_at: string }>()
  return row?.created_at || ''
}

export async function markUserRead(env: ChatEnv, sid: string): Promise<void> {
  await env.DB.prepare('UPDATE chat_sessions SET user_unread = 0 WHERE id = ?').bind(sid).run()
}

export async function markAgentRead(env: ChatEnv, sid: string): Promise<void> {
  await env.DB.prepare('UPDATE chat_sessions SET agent_unread = 0 WHERE id = ?').bind(sid).run()
}

export async function listChatSessions(env: ChatEnv): Promise<ChatSessionRow[]> {
  const res = await env.DB.prepare(
    `SELECT s.id, s.user_id, s.email, s.region, s.last_message_at, s.user_unread, s.agent_unread, s.created_at,
            (SELECT u.nickname FROM users u WHERE u.id = s.user_id) AS nickname,
            (SELECT content FROM chat_messages m WHERE m.session_id = s.id ORDER BY m.id DESC LIMIT 1) AS last_content,
            (SELECT kind FROM chat_messages m WHERE m.session_id = s.id ORDER BY m.id DESC LIMIT 1) AS last_kind
     FROM chat_sessions s
     ORDER BY s.last_message_at DESC
     LIMIT 100`,
  ).all<ChatSessionRow>()
  return res.results || []
}

/** 按会话 id 取账号元数据,供客服后台「查看用户信息」定位 user id。 */
export async function getChatSessionMeta(
  env: ChatEnv,
  sid: string,
): Promise<{ user_id: string; email: string; region: string } | null> {
  const row = await env.DB.prepare(
    'SELECT user_id, email, region FROM chat_sessions WHERE id = ?',
  )
    .bind(sid)
    .first<{ user_id: string; email: string; region: string }>()
  return row ?? null
}

export async function sessionExists(env: ChatEnv, sid: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT 1 AS ok FROM chat_sessions WHERE id = ?')
    .bind(sid)
    .first<{ ok: number }>()
  return !!row
}

/** 前端传来的压缩图(data URL)落 R2,返回绝对 URL。非法或超限返回 null。 */
export async function putChatImage(env: ChatEnv, sid: string, dataUrl: string): Promise<string | null> {
  const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  if (!m || !isValidSessionId(sid)) return null
  let bytes: Uint8Array
  try {
    const bin = atob(m[2])
    bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  } catch {
    return null
  }
  if (bytes.byteLength === 0 || bytes.byteLength > 2 * 1024 * 1024) return null
  const mime = m[1] === 'jpeg' ? 'image/jpeg' : `image/${m[1]}`
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
  const key = `chat/${sid}/${crypto.randomUUID()}.${ext}`
  await env.SITE.put(key, bytes, { httpMetadata: { contentType: mime } })
  return `${FILE_BASE}/${key}`
}

/** 新会话首条消息通知管理员。失败只记日志,不影响用户发消息成功。 */
export async function sendChatNotifyEmail(
  env: ChatEnv,
  p: { sid: string; preview: string; email: string; region: string },
): Promise<{ ok: boolean; error?: string }> {
  const key = env.RESEND_API_KEY
  if (!key) {
    console.warn('[chat] RESEND_API_KEY 未配置,跳过新消息邮件通知')
    return { ok: false, error: '邮件服务未配置' }
  }
  const to = env.CHAT_NOTIFY_EMAIL || '396770760@qq.com'
  const from = env.RESEND_FROM || 'Tacco <noreply@ticktask.app>'
  const text = `收到新的客服消息。\n会话:${p.sid}\n用户:${p.email || '(未留邮箱)'}\n地区:${p.region || '-'}\n内容:${p.preview}\n\n前往回复:https://sync.tuanzhang.site/m/#/chat`
  const html = `<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:520px;margin:0 auto;padding:20px;background:#f8fafc;border-radius:12px">
  <h2 style="color:#0f172a;margin:0 0 12px;font-size:18px">Tacco 在线客服 · 新消息</h2>
  <div style="background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:14px;color:#334155;line-height:1.7;white-space:pre-wrap">${escapeHtml(p.preview)}</div>
  <p style="color:#64748b;font-size:12px;line-height:1.8;margin:12px 0 0">会话 ${escapeHtml(p.sid)} · ${escapeHtml(p.email || '未留邮箱')} · ${escapeHtml(p.region || '-')}</p>
  <p style="margin:16px 0 0"><a href="https://sync.tuanzhang.site/m/#/chat" style="background:#1d7ef0;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none;font-size:13px">打开后台回复</a></p>
</div>`
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ from, to, subject: 'Tacco 客服新消息', text, html }),
    })
    if (!res.ok) {
      const raw = await res.text().catch(() => '')
      console.error('[chat] Resend 返回', res.status, raw.slice(0, 200))
      return { ok: false, error: `Resend ${res.status}` }
    }
    return { ok: true }
  } catch (e) {
    console.error('[chat] 邮件发送异常', e)
    return { ok: false, error: String((e as Error)?.message || e).slice(0, 120) }
  }
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => {
    const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
    return map[c] || c
  })
}
