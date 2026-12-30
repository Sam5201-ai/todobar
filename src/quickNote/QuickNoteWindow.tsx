/**
 * 全局速记（随手记）独立桌面录入窗（label = quick-note，Rust 动态建窗，见 quick_note.rs）。
 *
 * - 标题「新建随手记」；标题（可空）+ 正文 + 分类（选/新建）。
 * - 双保存按钮：「挂到晾衣绳」（受会员配额）/「保存归档」（不占绳位）。
 * - 归档按钮走同窗 CSS 飞出动画，动画结束再落库（照确认的方案 A）。
 * - 分类表存 localStorage，与其他 WebView 同源共享。
 * - 必须打 data-runtime='tauri'（main.tsx 已打）；跳过 hydrateIdentity。
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  availableMonitors,
  getCurrentWindow,
  PhysicalPosition,
  PhysicalSize,
  cursorPosition,
  monitorFromPoint,
} from '@tauri-apps/api/window'
import { emit, listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { isFullAccess, loadAccount } from '../account'
import { clAddArchivedCard, clAddCard, clMakeCard, clUpdateCard, CL_ARCHIVE_LANDED } from '../clothesline/bridge'
import { hideQuickNoteWindow } from './shortcuts'
import { addCategory, loadCategories, loadLastCategory, removeCategory, saveLastCategory } from './categories'
import { RichTextEditor } from '../utils/RichTextEditor'
import { I18nProvider, t } from '../i18n'
import './quick-note.css'

const FLY_MS = 460
const WIN_W = 460
const WIN_H = 360
const MAX_W = 960
const MAX_H = 900
/** 随手记窗尺寸与位置记忆（逻辑像素，口径同会议纪要独立窗 / 便利签）。 */
const BOUNDS_KEY = 'ticktask.quickNote.bounds.v1'
const IS_MAC = /Macintosh|Mac OS X/i.test(navigator.userAgent || '')
/** 归档飞出终点：速记窗是独立小窗，只能在窗内飞向工具窗所在侧（左/右）的边缘。 */
function readDockSide(): 'left' | 'right' {
  try {
    const raw = window.localStorage.getItem('todobar.sidebar.settings.v19')
    return raw && (JSON.parse(raw) as { dockSide?: unknown }).dockSide === 'left' ? 'left' : 'right'
  } catch {
    return 'right'
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

type WindowBounds = { w: number; h: number; x: number; y: number; scaleFactor: number }
/** 最近一次窗口逻辑宽度，供归档飞出动画计算终点（宽窗时也能飞出自身边缘）。 */
let lastWinW = WIN_W

function readBounds(): WindowBounds | null {
  try {
    const raw = localStorage.getItem(BOUNDS_KEY)
    if (!raw) return null
    const b = JSON.parse(raw) as Partial<WindowBounds>
    if (
      typeof b.w !== 'number' || !Number.isFinite(b.w) ||
      typeof b.h !== 'number' || !Number.isFinite(b.h) ||
      typeof b.x !== 'number' || !Number.isFinite(b.x) ||
      typeof b.y !== 'number' || !Number.isFinite(b.y)
    ) return null
    const sf = typeof b.scaleFactor === 'number' && b.scaleFactor > 0 ? b.scaleFactor : 1
    return {
      w: clamp(b.w, WIN_W, MAX_W),
      h: clamp(b.h, WIN_H, MAX_H),
      x: b.x,
      y: b.y,
      scaleFactor: sf,
    }
  } catch {
    return null
  }
}

function writeBounds(b: WindowBounds): void {
  try {
    localStorage.setItem(BOUNDS_KEY, JSON.stringify(b))
  } catch {
    /* 忽略存储不可用 */
  }
}

/** 读取当前窗口真实尺寸/位置，按当前 DPI 换算回逻辑像素落盘。 */
async function saveCurrentBounds(): Promise<void> {
  try {
    const win = getCurrentWindow()
    const [size, pos, sf] = await Promise.all([
      win.innerSize(),
      win.outerPosition(),
      win.scaleFactor(),
    ])
    if (!sf || sf <= 0) return
    lastWinW = size.width / sf
    writeBounds({
      w: lastWinW,
      h: size.height / sf,
      x: pos.x / sf,
      y: pos.y / sf,
      scaleFactor: sf,
    })
  } catch {
    /* 非 Tauri 环境忽略 */
  }
}

/** 按记忆的尺寸与位置恢复；无记忆或越界（换屏/改分辨率）时居中到光标所在显示器。
 *  先 setSize 再 setPosition，避免按旧尺寸算出的位置把窗口推出屏幕。 */
async function applyBounds(win: ReturnType<typeof getCurrentWindow>): Promise<void> {
  const saved = readBounds()
  const curSf = (await win.scaleFactor().catch(() => 1)) || 1
  let wPhys = WIN_W * curSf
  let hPhys = WIN_H * curSf
  let px = 0
  let py = 0
  let useSaved = false

  if (saved) {
    wPhys = Math.round(saved.w * saved.scaleFactor)
    hPhys = Math.round(saved.h * saved.scaleFactor)
    px = saved.x * saved.scaleFactor
    py = saved.y * saved.scaleFactor
    // 全物理坐标比对，避免混合 DPI 下把副屏上的窗口误判为越界。
    try {
      const monitors = await availableMonitors()
      useSaved = monitors.some((m) => {
        const wa = m.workArea ?? { position: m.position, size: m.size }
        return (
          px >= wa.position.x - wPhys &&
          px <= wa.position.x + wa.size.width &&
          py >= wa.position.y - hPhys &&
          py <= wa.position.y + wa.size.height
        )
      })
    } catch {
      useSaved = false
    }
  }

  if (IS_MAC && !saved) {
    // macOS 前端 cursorPosition 与 tao PhysicalPosition 口径不一致，Rust 建档时已居中。
    lastWinW = WIN_W
    await saveCurrentBounds()
    await win.setSize(new PhysicalSize(Math.round(wPhys), Math.round(hPhys)))
    return
  }

  if (!useSaved) {
    try {
      const pos = await cursorPosition()
      const mon = await monitorFromPoint(pos.x, pos.y)
      const sf = mon?.scaleFactor ?? curSf
      wPhys = Math.round(WIN_W * sf)
      hPhys = Math.round(WIN_H * sf)
      const left = mon ? mon.position.x : pos.x - wPhys / 2
      const top = mon ? mon.position.y : pos.y - hPhys / 2
      const width = mon ? mon.size.width : wPhys
      const height = mon ? mon.size.height : hPhys
      px = clamp(left + (width - wPhys) / 2, left, left + width - wPhys)
      py = clamp(top + (height - hPhys) / 2, top, top + height - hPhys)
      lastWinW = WIN_W
      writeBounds({ w: WIN_W, h: WIN_H, x: px / sf, y: py / sf, scaleFactor: sf })
    } catch {
      return
    }
  } else {
    lastWinW = saved!.w
  }
  await win.setSize(new PhysicalSize(wPhys, hPhys))
  await win.setPosition(new PhysicalPosition(Math.round(px), Math.round(py)))
}

/** 隐藏前同步落盘尺寸/位置，避免用户拉伸/拖动后立刻关闭导致防抖未触发而丢失。 */
const hideWindow = () => {
  void saveCurrentBounds().finally(() => {
    void hideQuickNoteWindow()
  })
}

function QuickNoteApp() {
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  /** 富文本编辑器重挂载键：reset / applyEdit 时强制重建，保证内外状态一致。 */
  const [editorKey, setEditorKey] = useState(0)
  const [cats, setCats] = useState<string[]>(loadCategories)
  const [category, setCategory] = useState('')
  const [newCat, setNewCat] = useState('')
  const [addingCat, setAddingCat] = useState(false)
  const [err, setErr] = useState('')
  const [flying, setFlying] = useState(false)
  const [entering, setEntering] = useState(false)
  const [flyX, setFlyX] = useState(WIN_W) // 归档飞出终点（按 dockSide 定向）
  // ★2026-11-24 编辑模式：归档页点「编辑」→ quick_note_open_for_edit 唤起本窗，
  // 填入整卡内容；保存走 clUpdateCard 增量更新原卡（不新增、不占配额）。
  const [editMode, setEditMode] = useState(false)
  const editIdRef = useRef<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const enterRafRef = useRef<number | null>(null)
  const disposedRef = useRef(false)

  /** 清掉入场动画态（保存飞出 / 窗口收起 / 下次唤起前都调用）。 */
  const stopEnter = useCallback(() => {
    if (enterRafRef.current != null) {
      window.cancelAnimationFrame(enterRafRef.current)
      enterRafRef.current = null
    }
    setEntering(false)
  }, [])

  /** 每次窗口 show 前后重放入场缩放。
   *  ★2026-11-25 修复「先缩小再重新打开」：旧实现是「先移除类、下一帧再加回」，
   *  而 show 之后第一帧就绘制——类还没加回，卡片以全尺寸先绘一帧，下一帧才缩到
   *  0.6 重开，视觉即「先缩小再打开」。改为同步重启：移除类 → 强制 reflow →
   *  立即加回，同一帧内完成，不存在全尺寸空档。调用方应在 show() 之前调用。 */
  const playEnter = useCallback(() => {
    if (enterRafRef.current != null) {
      window.cancelAnimationFrame(enterRafRef.current)
      enterRafRef.current = null
    }
    const el = cardRef.current
    if (!el) return
    el.classList.remove('is-entering')
    void el.offsetWidth // 强制 reflow：让「移除」对动画引擎生效
    el.classList.add('is-entering')
    setEntering(true)
  }, [])

  /** 每次唤起清空内容 / 读共享分类 / 清掉上一次的飞出与入场动画态。 */
  const reset = useCallback(() => {
    if (disposedRef.current) return
    // ★修复：保存后 flying 曾置 true 并让 .is-flying 的 forwards 动画定格在 opacity:0，
    //    hide 窗口不重置它 → 下次 show 时卡片透明+缩小且按钮被 `if (flying) return` 锁死，
    //    表现为「怎么点都打不开」。每次唤起必须清掉飞出态。
    setFlying(false)
    stopEnter()
    setFlyX(WIN_W)
    setTitle('')
    setText('')
    setEditorKey((k) => k + 1)
    setErr('')
    // ★2026-11-24 每次唤起退出编辑模式（编辑入口由 applyEdit 单独进入）
    setEditMode(false)
    editIdRef.current = null
    // 每次唤起重新读共享分类表（可能刚在晾衣绳窗新增了分类），
    // 并默认带出上次选中的分类（失效则为空）。
    const freshCats = loadCategories()
    const last = loadLastCategory()
    setCats(freshCats)
    setCategory(last)
    setAddingCat(false)
    setNewCat('')
    // ★2026-11-23 诊断：确认每次唤起读到的分类表与上次分类（排查「默认带出不生效」）。
    void invoke('app_log', {
      message: `[quickNote] reset cats=${JSON.stringify(freshCats)} last=${JSON.stringify(last)}`,
    }).catch(() => {})
    window.setTimeout(() => titleRef.current?.focus(), 60)
  }, [stopEnter])

  const fullAccess = isFullAccess(loadAccount())

  // 首次挂载：恢复记忆的尺寸与位置（无记忆则居中）→ show → 聚焦（Rust 建窗 visible:false）。
  // 之后每次唤起：清空内容 + 恢复记忆的尺寸与位置 + 重放入场动画。
  useEffect(() => {
    disposedRef.current = false
    const win = getCurrentWindow()

    void (async () => {
      try {
        // ★2026-11-23：只有 Rust 首次真实建窗时置位的"显示意图"才允许 show。
        //   WebView 因热重载/崩溃恢复重新挂载（窗口仍隐藏）时取到 false → 保持隐藏，
        //   杜绝「没操作却自己弹出随手记窗」。复用路径由 Rust 直接 show + emit，不走这里。
        const shouldShow = await invoke<boolean>('quick_note_take_show_intent').catch(() => false)
        if (!shouldShow) return
        await applyBounds(win)
        await win.setAlwaysOnTop(true)
        // ★先加入场类再 show：第一帧就是 scale(0.6)，不再闪一帧全尺寸。
        if (!disposedRef.current) playEnter()
        await win.show()
        await win.setFocus()
        titleRef.current?.focus()
      } catch {
        /* 非 Tauri 环境忽略 */
      }
    })()
    reset()

    let un: (() => void) | undefined
    void listen('quick-note-reposition', () => {
      if (disposedRef.current) return
      reset()
      playEnter()
      void applyBounds(win)
    }).then((u) => {
      if (disposedRef.current) u()
      else un = u
    })
    return () => {
      disposedRef.current = true
      if (enterRafRef.current != null) window.cancelAnimationFrame(enterRafRef.current)
      un?.()
    }
  }, [playEnter, reset])

  // Esc 关闭（失焦不自动关，避免点分类时误关）。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        hideWindow()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // 用户拉伸/拖动窗口 → 300ms 防抖记忆尺寸与位置（口径同会议纪要独立窗）。
  useEffect(() => {
    let disposed = false
    let unResize: (() => void) | undefined
    let unMove: (() => void) | undefined
    let timer: number | null = null
    const scheduleSave = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!disposed) void saveCurrentBounds()
      }, 300)
    }
    const win = getCurrentWindow()
    void win.onResized(scheduleSave).then((u) => {
      if (disposed) u()
      else unResize = u
    })
    void win.onMoved(scheduleSave).then((u) => {
      if (disposed) u()
      else unMove = u
    })
    return () => {
      disposed = true
      if (timer !== null) window.clearTimeout(timer)
      unResize?.()
      unMove?.()
    }
  }, [])

  const commitCategory = useCallback(() => {
    // ★2026-11-24 问题5：addCategory 内部已改读 localStorage 最新表（跨窗口竞态根因）；
    // 满额不再静默失败，直接提示用户。
    const { cats: next, name, reason } = addCategory(cats, newCat)
    if (name) {
      setCats(next)
      setCategory(name)
      saveLastCategory(name)
    } else if (reason === 'full') {
      setErr(t('quickNote.catFull'))
    }
    setNewCat('')
    setAddingCat(false)
  }, [cats, newCat, t])

  /** ★2026-11-24 编辑模式：填入待编辑卡（归档页整卡 JSON）并切到编辑态。
   *  ★2026-11-25 富文本与会议纪要统一走 RichTextEditor：text 即完整值
   *  （纯文本或 '@@RICH@@'+净化 HTML），重置编辑器 key 强制重建以载入新值。 */
  const applyEdit = useCallback(
    (card: { id: string; title?: string; text?: string; category?: string | null }) => {
      if (disposedRef.current) return
      setFlying(false)
      stopEnter()
      setEditMode(true)
      editIdRef.current = card.id
      setTitle(card.title ?? '')
      setText(card.text ?? '')
      setEditorKey((k) => k + 1)
      setCats(loadCategories())
      setCategory(card.category ?? '')
      setAddingCat(false)
      setNewCat('')
      setErr('')
      window.setTimeout(() => titleRef.current?.focus(), 60)
    },
    [stopEnter],
  )

  // ★2026-11-24 编辑模式数据通道：挂载时取走 pending（新建窗口路径）；之后每次收到
  // quick-note-edit 事件（窗口复用路径）再取。Rust 在 reposition（reset 清空）之后
  // 才补发 edit 事件；这里再延 80ms 双保险，确保覆盖 reset 的清空动作。
  useEffect(() => {
    let un: (() => void) | undefined
    const apply = async () => {
      const card = await invoke<{ id: string; title?: string; text?: string; category?: string | null } | null>(
        'quick_note_take_pending_edit',
      ).catch(() => null)
      if (card) applyEdit(card)
    }
    void apply()
    void listen('quick-note-edit', () => {
      if (disposedRef.current) return
      window.setTimeout(() => void apply(), 80)
    }).then((u) => {
      if (disposedRef.current) u()
      else un = u
    })
    return () => {
      un?.()
    }
  }, [applyEdit])

  /** 落库：创建一张 kind=text 随手记卡，可归档。 */
  const persist = useCallback(
    async (archive: boolean) => {
      const plain = text.trim()
      if (!plain) {
        setErr(t('quickNote.errEmpty'))
        return
      }
      setErr('')
      // RichTextEditor 的 onChange 已产出 '@@RICH@@'+净化 HTML 或纯文本，直接落库。
      const richBody = text
      // ★2026-11-24 编辑模式：增量更新原卡（不新增、不占绳位配额，归档状态保持原状）
      const editId = editIdRef.current
      if (editId) {
        await clUpdateCard(editId, {
          title: title.trim() || t('quickNote.defaultTitle'),
          text: richBody,
          category: category.trim() || null,
        })
        setEditMode(false)
        editIdRef.current = null
        return
      }
      const card = clMakeCard('text', {
        title: title.trim() || t('quickNote.defaultTitle'),
        text: richBody,
        card_style: 'mist',
        category: category.trim() || null,
      })
      if (archive) {
        // 归档卡不占绳位、不受配额限制，直接一步落库为已归档。
        await clAddArchivedCard(card)
      } else {
        await clAddCard(card, fullAccess, false)
      }
    },
    [title, text, category, fullAccess],
  )

  /** 保存归档：先同窗飞出动画，结束再落库 + 关窗。 */
  const saveArchive = useCallback(() => {
    if (flying) return
    stopEnter() // 入场未播完就保存：立刻让位给飞出动画
    if (!text.trim()) {
      setErr(t('quickNote.errEmpty'))
      return
    }
    // ★2026-11-24 编辑模式：直接保存修改（不播飞出动画、不新增归档条目）
    if (editMode) {
      void persist(true)
        .then(() => hideWindow())
        .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      return
    }
    // 独立小窗无法跨窗飞入主窗，只能飞向工具窗所在侧的窗口边缘（红线内的物理极限）。
    const flyDist = Math.max(WIN_W, lastWinW) + 60
    setFlyX(readDockSide() === 'right' ? flyDist : -flyDist)
    setFlying(true)
    window.setTimeout(() => {
      void persist(true)
        .then(async () => {
          // 飞入落地 → 主窗顶栏归档角标 +1 脉冲（对齐预览的「到达反馈」）。
          await emit(CL_ARCHIVE_LANDED, { source: 'quick-note' }).catch(() => undefined)
          hideWindow()
        })
        .catch((e) => {
          setFlying(false)
          setErr(e instanceof Error ? e.message : String(e))
        })
    }, FLY_MS)
  }, [flying, persist, stopEnter, text, editMode])

  /** 挂晾衣绳：直接落库（不归档）+ 关窗。 */
  const saveHang = useCallback(() => {
    if (flying) return
    stopEnter() // 入场未播完就保存：立刻让位给飞出动画
    if (!text.trim()) {
      setErr(t('quickNote.errEmpty'))
      return
    }
    setFlying(true)
    void persist(false)
      .then(() => hideWindow())
      .catch((e) => {
        setFlying(false)
        setErr(e instanceof Error ? e.message : String(e))
      })
  }, [flying, persist, stopEnter, text])

  return (
    <div
      ref={cardRef}
      className={`qn-root ${flying ? 'is-flying' : ''} ${entering ? 'is-entering' : ''}`}
      style={{ '--fly-x': `${flyX}px` } as CSSProperties}
      onAnimationEnd={(e) => {
        if (e.animationName === 'qn-enter') setEntering(false)
      }}
    >
      {/* ★2026-11-24 问题1：拖动区收敛到标题栏（qn-head + 标题文字），光标提示与
          实际可拖范围一致；卡片边缘空白不再触发拖动，避免「有光标拖不动 / 无光标却能拖」 */}
      <div className="qn-head" data-tauri-drag-region>
        <span className="qn-title" data-tauri-drag-region>
          {editMode ? t('quickNote.editTitle') : t('quickNote.title')}
        </span>
        <button type="button" className="qn-close" aria-label={t('quickNote.closeAria')} onClick={hideWindow}>
          ×
        </button>
      </div>
      <input
        ref={titleRef}
        className="qn-input"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={t('quickNote.titlePlaceholder')}
        maxLength={60}
        onKeyDown={(e) => {
          // ★2026-11-24 Enter 快捷保存归档（IME 组合中不触发；Shift+Enter 不拦）
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            saveArchive()
          }
        }}
      />
      {/* ★2026-11-25 与会议纪要统一富文本编辑器：加粗/倾斜/下划线/删除线/颜色/
          项目符号/编号/标题/字号/清除格式；Enter 换行并续列表，Ctrl+Enter 保存。 */}
      <RichTextEditor
        key={editorKey}
        value={text}
        onChange={setText}
        placeholder={t('quickNote.bodyPlaceholder')}
        ariaLabel={t('quickNote.bodyPlaceholder')}
        onSubmitShortcut={saveArchive}
      />
      <div className="qn-cats">
        <span className="qn-cats-label">{t('quickNote.category')}</span>
        <div className="qn-cats-chips">
          {cats.map((c) => (
            <button
              type="button"
              key={c}
              className={`qn-chip ${category === c ? 'is-active' : ''}`}
              onClick={() => {
                const next = category === c ? '' : c
                setCategory(next)
                saveLastCategory(next)
              }}
            >
              {c}
              {/* ★2026-11-25 问题2：分类可删除 —— chip 悬停出现 ×，点击删除该分类
                  （localStorage 最新表 + 清除「上次选中」记忆；不影响历史卡片）。 */}
              <span
                role="button"
                aria-label={t('quickNote.catDelete')}
                title={t('quickNote.catDelete')}
                className="qn-chip-x"
                onClick={(e) => {
                  e.stopPropagation()
                  const next = removeCategory(c)
                  setCats(next)
                  if (category === c) {
                    setCategory('')
                    saveLastCategory('')
                  }
                }}
              >
                ×
              </span>
            </button>
          ))}
          {addingCat ? (
            <input
              className="qn-cat-input"
              value={newCat}
              autoFocus
              maxLength={8}
              placeholder={t('quickNote.catPlaceholder')}
              onChange={(e) => setNewCat(e.target.value)}
              onBlur={commitCategory}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitCategory()
                if (e.key === 'Escape') {
                  setAddingCat(false)
                  setNewCat('')
                }
              }}
            />
          ) : (
            <button type="button" className="qn-chip qn-chip-add" onClick={() => setAddingCat(true)}>
              ＋ {t('quickNote.catNew')}
            </button>
          )}
        </div>
      </div>
      {err ? <div className="qn-err">{err}</div> : null}
      <div className="qn-actions">
        {editMode ? (
          // ★2026-11-24 编辑模式：只保留「保存修改」（更新原卡，不新增）
          <button type="button" className="qn-btn qn-btn-hang" onClick={saveArchive}>
            {t('quickNote.saveEdit')}
          </button>
        ) : (
          <>
            <button type="button" className="qn-btn qn-btn-hang" onClick={saveHang}>
              {t('quickNote.hang')}
            </button>
            <button type="button" className="qn-btn qn-btn-archive" onClick={saveArchive}>
              {t('quickNote.archive')}
            </button>
          </>
        )}
      </div>
      <span className="qn-resize-grip" aria-hidden="true" />
    </div>
  )
}

export default function QuickNoteWindow() {
  return (
    <I18nProvider>
      <QuickNoteApp />
    </I18nProvider>
  )
}
