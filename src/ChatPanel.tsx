/**
 * 在线客服会话面板(仅海外版)。作为 SupportSheet 的第一个 tab 内嵌,
 * 不新开 Tauri 窗口——避免 WebView2 启动参数与透明置顶窗动画定格两类已知问题。
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Image as ImageIcon, Send } from 'lucide-react'
import { useI18n } from './i18n'
import {
  chatCacheKey,
  compressChatImage,
  getChatCache,
  markChatRead,
  pollChat,
  sendChatImage,
  sendChatText,
  setChatCache,
  uploadChatImage,
  type ChatMessage,
} from './chat'
import { loadAccount } from './account'

// 客服弹窗轮询节奏:活跃期(刚发/刚收消息 1 分钟内)快速拉取,其余低频兜底。
const CHAT_FAST_POLL_MS = 3_000
const CHAT_IDLE_POLL_MS = 10_000
const CHAT_ACTIVE_WINDOW_MS = 60_000

function timeOf(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

export default function ChatPanel({ onRead }: { onRead?: () => void }) {
  const { t, region } = useI18n()
  // 切换 tab 会卸载本组件,用会话缓存恢复消息与游标,避免每次重新全量加载。
  const cacheKeyRef = useRef(chatCacheKey())
  const cached = cacheKeyRef.current ? getChatCache(cacheKeyRef.current) : undefined
  const [messages, setMessages] = useState<ChatMessage[]>(cached?.messages ?? [])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(!cached)
  const [preview, setPreview] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const sinceRef = useRef(cached?.since ?? 0)
  const listRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const aliveRef = useRef(true)
  const lastActiveRef = useRef(Date.now())
  const dragDepthRef = useRef(0)
  const onReadRef = useRef(onRead)
  onReadRef.current = onRead

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // 打开即清零未读,并启动自适应轮询(关闭即卸载,不常驻耗电)
  useEffect(() => {
    let first = true
    let timer: number | undefined
    const tick = async () => {
      try {
        const res = await pollChat(sinceRef.current)
        if (!aliveRef.current) return
        if (res.messages.length) {
          lastActiveRef.current = Date.now()
          sinceRef.current = res.messages[res.messages.length - 1].id
          setMessages((prev) => {
            const known = new Set(prev.map((m) => m.id))
            return [...prev, ...res.messages.filter((m) => !known.has(m.id))]
          })
        }
        setLoading(false)
        setError('')
        if (first) {
          first = false
          void markChatRead().then(() => onReadRef.current?.()).catch(() => {})
        }
      } catch (e) {
        if (!aliveRef.current) return
        setLoading(false)
        if (first) setError(e instanceof Error ? e.message : t('chat.loadFail'))
      } finally {
        scheduleNext()
      }
    }
    const scheduleNext = () => {
      if (!aliveRef.current) return
      const fast = Date.now() - lastActiveRef.current < CHAT_ACTIVE_WINDOW_MS
      timer = window.setTimeout(() => void tick(), fast ? CHAT_FAST_POLL_MS : CHAT_IDLE_POLL_MS)
    }
    void tick()
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [t])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  // 消息或游标变化时写入会话缓存,供下次切回 tab 直接恢复
  useEffect(() => {
    if (cacheKeyRef.current) {
      setChatCache(cacheKeyRef.current, { messages, since: sinceRef.current })
    }
  }, [messages])

  const pushMessage = (m: ChatMessage) => {
    lastActiveRef.current = Date.now()
    sinceRef.current = Math.max(sinceRef.current, m.id)
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))
  }

  const doSend = async (kind: 'text' | 'image', value: string) => {
    if (sending) return
    setSending(true)
    setError('')
    try {
      const email = loadAccount()?.email || ''
      const res =
        kind === 'text'
          ? await sendChatText(value, region, email)
          : await sendChatImage(value, region)
      if (!aliveRef.current) return
      pushMessage(res.message)
      setText('')
    } catch (e) {
      if (aliveRef.current) setError(e instanceof Error ? e.message : t('chat.sendFail'))
    } finally {
      if (aliveRef.current) setSending(false)
    }
  }

  const onPickImage = async (file: File | undefined) => {
    if (!file || sending) return
    if (!file.type.startsWith('image/')) {
      if (aliveRef.current) setError(t('chat.imageOnly'))
      return
    }
    setSending(true)
    setError('')
    try {
      const dataUrl = await compressChatImage(file)
      if (!aliveRef.current) return
      const { url } = await uploadChatImage(dataUrl)
      if (!aliveRef.current) return
      await doSendImageUrl(url)
    } catch (e) {
      if (aliveRef.current) setError(e instanceof Error ? e.message : t('chat.sendFail'))
      if (aliveRef.current) setSending(false)
    }
  }

  // 粘贴/拖拽入口共用当前渲染的 onPickImage,避免闭包过期
  const pickRef = useRef(onPickImage)
  pickRef.current = onPickImage

  // 截图后直接 Ctrl+V 粘贴发送:监听 document paste,仅拦截剪贴板中的图片,
  // 文字粘贴走浏览器默认行为,不影响输入框正常使用。
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items || [])
      const img = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'))
      if (!img) return
      const file = img.getAsFile()
      if (!file) return
      e.preventDefault()
      void pickRef.current(file)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])

  const imageFromTransfer = (dt: DataTransfer): File | undefined => {
    const files = Array.from(dt.files || [])
    const direct = files.find((f) => f.type.startsWith('image/'))
    if (direct) return direct
    const items = Array.from(dt.items || [])
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f))
    return items[0]
  }

  const onDragEnter = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragOver(true)
  }
  const onDragOver = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragOver(false)
  }
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setDragOver(false)
    const file = imageFromTransfer(e.dataTransfer)
    if (file) void onPickImage(file)
    else setError(t('chat.imageOnly'))
  }

  const doSendImageUrl = async (url: string) => {
    try {
      const email = loadAccount()?.email || ''
      const res = await sendChatImage(url, region, email)
      if (!aliveRef.current) return
      pushMessage(res.message)
      setText('')
    } catch (e) {
      if (aliveRef.current) setError(e instanceof Error ? e.message : t('chat.sendFail'))
    } finally {
      if (aliveRef.current) setSending(false)
    }
  }

  return (
    <div
      className="chat-panel"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="chat-head">
        <span className="chat-online" />
        {t('chat.subtitle')}
      </div>
      <div className="chat-list" ref={listRef}>
        {loading ? (
          <div className="chat-empty">{t('chat.loading')}</div>
        ) : messages.length === 0 ? (
          <div className="chat-empty">{t('chat.empty')}</div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-row ${m.sender === 'user' ? 'is-me' : 'is-agent'}`}>
              <div className="chat-bubble">
                <div className="chat-meta">
                  <span className="chat-who">{m.sender === 'user' ? t('chat.me') : t('chat.agent')}</span>
                  <span className="chat-time">{timeOf(m.created_at)}</span>
                </div>
                {m.kind === 'image' ? (
                  <img
                    className="chat-img"
                    src={m.content}
                    alt={t('chat.imageAlt')}
                    onClick={() => setPreview(m.content)}
                  />
                ) : (
                  <span className="chat-text">{m.content}</span>
                )}
              </div>
            </div>
          ))
        )}
        {dragOver ? (
          <div className="chat-dropzone">
            <ImageIcon size={18} />
            {t('chat.dropHint')}
          </div>
        ) : null}
      </div>
      {error ? <div className="chat-error">{error}</div> : null}
      <div className="chat-compose">
        <input
          ref={fileRef}
          className="chat-file"
          type="file"
          accept="image/*"
          onChange={(e) => {
            void onPickImage(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="chat-img-btn"
          aria-label={t('chat.image')}
          title={t('chat.image')}
          disabled={sending}
          onClick={() => fileRef.current?.click()}
        >
          <ImageIcon size={16} />
        </button>
        <input
          className="chat-input"
          value={text}
          maxLength={2000}
          placeholder={t('chat.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              const v = text.trim()
              if (v) void doSend('text', v)
            }
          }}
          disabled={sending}
        />
        <button
          type="button"
          className="chat-send-btn"
          disabled={sending || !text.trim()}
          onClick={() => void doSend('text', text.trim())}
        >
          <Send size={15} />
        </button>
      </div>
      {preview
        ? createPortal(
            <div
              className="chat-lightbox"
              onClick={() => setPreview(null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setPreview(null)
              }}
              tabIndex={-1}
              role="presentation"
            >
              <img src={preview} alt={t('chat.imageAlt')} onClick={(e) => e.stopPropagation()} />
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}
