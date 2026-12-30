/**
 * 会议纪要独立桌面窗（label = meeting-minutes，Rust 动态建窗，见 meeting_minutes.rs）。
 *
 * 由晾衣绳一键录音卡「纪要」按钮唤起，在桌面打开独立弹窗，主工具窗保持静止：
 * - 录音进行中：直接进会议纪要编辑草稿（边录边写，所有终止路径由引擎落盘）；
 * - 非录音中：进会议纪要详情视图（可勾选待办、右上角编辑/删除）。
 *
 * ⚠️ 独立窗是独立 WebView 上下文，recorder.ts 录音引擎单例只活在主窗！
 *    实时录音状态与草稿通过主窗写入的只读镜像 readLiveBridge() 获取，
 *    草稿写操作经 CL_MINUTES_LIVE_DRAFT 事件代理回主窗；绝不在此窗调用
 *    setLiveMinutes()/getLiveMinutes() 指望读到主窗引擎状态。
 *    唤起时 Rust 传入触发卡的 cardId（target），用于精确绑定当前录音卡，
 *    杜绝新建录音卡误显示「最近一条历史录音」纪要的串数据问题。
 *
 * 待办严格由主窗代理写入 SQLite（CL_MINUTES_TASK_ACTION / CL_MINUTES_TASKS_SYNC），
 * 遵守「SQLite 单一写方」红线。
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'
import {
  availableMonitors,
  cursorPosition,
  getCurrentWindow,
  monitorFromPoint,
  PhysicalPosition,
  PhysicalSize,
} from '@tauri-apps/api/window'
import './MeetingMinutesWindow.css'
import { I18nProvider, t } from './i18n'
import {
  hasSavedMinutes,
  loadRecordings,
  readLiveBridge,
  saveRecordings,
  sanitizeFileName,
  type LiveRecorderBridge,
  type MeetingMinutesDraft,
  type RecordingMeta,
} from './recorder'
import { MeetingMinutesDetail } from './MeetingMinutesDetail'
import { MeetingMinutesSheet, type MeetingMinutesValue } from './MeetingMinutesSheet'
import type { DraftNode, DueRange } from './AddTaskSheet'
import type { Recurrence, Task } from './types'
import {
  CL_MINUTES_LIVE_DRAFT,
  CL_MINUTES_STATE_REQUEST,
  CL_MINUTES_RECORDINGS_CHANGED,
  CL_MINUTES_TASK_ACTION,
  CL_MINUTES_TASKS_REQUEST,
  CL_MINUTES_TASKS_SYNC,
  CL_RECORDER_MINUTES_TITLE,
  CL_RECORDER_STATE,
  enqueueTaskAction,
  readTasksMirror,
  readTaskActionResult,
  type ClMinutesTaskAction,
  type ClMinutesTasksSync,
  type ClRecorderState,
} from './clothesline/bridge'

type MeetingMinutesIntent = { show: boolean; target?: string | null; card_id?: string | null }
type RepositionPayload = { target?: string | null; card_id?: string | null }

/// 默认尺寸即最小尺寸（与 Rust min_size 一致）；上限避免挡住晾衣绳。
const WIN_W = 460
const WIN_H = 540
const MAX_W = 960
const MAX_H = 900
const BOUNDS_KEY = 'ticktask.minutes.bounds.v1'

type WindowBounds = { w: number; h: number; x: number; y: number; scaleFactor: number }

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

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

/** 读取当前窗口真实尺寸/位置，按当前 DPI 换算回逻辑像素落盘（口径同便利签）。 */
async function saveCurrentBounds(): Promise<void> {
  try {
    const win = getCurrentWindow()
    const [size, pos, sf] = await Promise.all([
      win.innerSize(),
      win.outerPosition(),
      win.scaleFactor(),
    ])
    if (!sf || sf <= 0) return
    writeBounds({
      w: size.width / sf,
      h: size.height / sf,
      x: pos.x / sf,
      y: pos.y / sf,
      scaleFactor: sf,
    })
  } catch {
    /* 非 Tauri 环境忽略 */
  }
}

/** 按记忆的尺寸与位置恢复窗口；无记忆或越界（换屏/改分辨率）时居中到光标所在显示器。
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
    // 全物理坐标比对，避免混合 DPI 下把副屏上的窗口误判为越界（同便利签口径）。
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
      writeBounds({ w: WIN_W, h: WIN_H, x: px / sf, y: py / sf, scaleFactor: sf })
    } catch {
      return
    }
  }
  await win.setSize(new PhysicalSize(wPhys, hPhys))
  await win.setPosition(new PhysicalPosition(Math.round(px), Math.round(py)))
}

type TaskActionBody =
  | { action: 'toggle'; taskId: string }
  | {
      action: 'add'
      mainTitle: string
      subs: DraftNode[]
      recurrence: Recurrence | null
      dueRange: DueRange | null
    }
  | {
      action: 'update'
      taskId: string
      mainTitle: string
      subs: DraftNode[]
      recurrence: Recurrence | null
      dueRange: DueRange | null
    }
  | { action: 'locked'; feature: string }

/** 隐藏前同步落盘当前尺寸/位置，避免用户拉伸/拖动后立刻关闭导致防抖未触发而丢失。 */
const hideWindow = () => {
  void saveCurrentBounds().finally(() => {
    void invoke('meeting_minutes_hide').catch(() => undefined)
  })
}

/** 按绳卡 id 优先、卡标题兜底，精确定位这条录音，绝不回退到「最近一条历史录音」。 */
function findRecord(
  all: RecordingMeta[],
  target: string | null,
  cardId: string | null,
): RecordingMeta | null {
  if (cardId) {
    const byCard = all.find((r) => r.cardId === cardId)
    if (byCard) return byCard
  }
  if (target) {
    const byTitle = all.find((r) => r.title === target || r.minutesTitle === target)
    if (byTitle) return byTitle
  }
  return null
}

function MeetingMinutesApp(): ReactNode {
  const [tasks, setTasks] = useState<Task[]>(() => readTasksMirror() ?? [])
  const [list, setList] = useState<RecordingMeta[]>(() => loadRecordings())
  const [bridge, setBridge] = useState<LiveRecorderBridge | null>(() => readLiveBridge())
  const [live, setLiveState] = useState(false)
  const [targetId, setTargetId] = useState<string | null>(null)
  const [mode, setMode] = useState<'detail' | 'edit'>('detail')
  const [toast, setToast] = useState('')
  const [dragging, setDragging] = useState(false)
  /** 每次唤起递增，强制子表单重挂载：清掉上一次的 is-closing 定格态与旧输入。 */
  const [openSeq, setOpenSeq] = useState(0)

  const disposedRef = useRef(false)
  const listRef = useRef<RecordingMeta[]>(list)
  const bridgeRef = useRef<LiveRecorderBridge | null>(bridge)
  const liveRef = useRef(false)
  const setLive = useCallback((v: boolean) => {
    liveRef.current = v
    setLiveState(v)
  }, [])
  /** 唤起本窗的晾衣绳录音卡标题与 id；null = 非绳卡入口。 */
  const targetKeyRef = useRef<{ target: string | null; cardId: string | null }>({
    target: null,
    cardId: null,
  })
  /** 绳卡草稿（尚未落盘）的起始时间，避免每次渲染取新 Date。 */
  const draftStartedRef = useRef<string>(new Date().toISOString())
  const pendingTasksRef = useRef<Map<string, (addedId?: string) => void>>(new Map())
  const toastTimerRef = useRef<number | null>(null)

  const showToast = useCallback((text: string) => {
    setToast(text)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2600)
  }, [])

  const refreshList = useCallback(() => {
    const fresh = loadRecordings()
    listRef.current = fresh
    setList(fresh)
  }, [])

  const persistList = useCallback((next: RecordingMeta[]) => {
    listRef.current = next
    setList(next)
    saveRecordings(next)
    void emit(CL_MINUTES_RECORDINGS_CHANGED, {}).catch(() => undefined)
  }, [])

  const syncBridge = useCallback((b: LiveRecorderBridge | null) => {
    bridgeRef.current = b
    setBridge(b)
  }, [])

  /** 录音中草稿写入：事件代理给主窗单例，并即时刷新本窗只读镜像。 */
  const patchLive = useCallback(
    (patch: Partial<MeetingMinutesDraft>) => {
      const cur = bridgeRef.current
      const base: MeetingMinutesDraft = cur?.minutes ?? {
        title: cur?.title ?? '',
        attendees: '',
        content: '',
        issues: '',
        note: '',
        taskIds: [],
      }
      const next: LiveRecorderBridge = {
        status: cur?.status ?? 'recording',
        startedAtIso: cur?.startedAtIso ?? new Date().toISOString(),
        title: patch.title ?? cur?.title ?? base.title,
        cardId: cur?.cardId ?? null,
        minutes: { ...base, ...patch },
      }
      syncBridge(next)
      void emit(CL_MINUTES_LIVE_DRAFT, patch).catch(() => undefined)
    },
    [syncBridge],
  )

  /** 每次唤起重置到当前录音状态：
   *  录音中且属于当前卡 = 编辑草稿；否则按卡片精确绑定单条录音，
   *  已保存过纪要 → 详情，未保存 → 直接编辑，绝不回退到「最近一条历史录音」。 */
  const reset = useCallback(
    (target?: string | null, cardId?: string | null) => {
      if (disposedRef.current) return
      const t = target ?? null
      const c = cardId ?? null
      targetKeyRef.current = { target: t, cardId: c }
      setOpenSeq((n) => n + 1)
      setTasks(readTasksMirror() ?? [])
      refreshList()
      const b = readLiveBridge()
      syncBridge(b)
      const recording = Boolean(b && b.status !== 'idle')
      // 卡片 id 明确不匹配当前录音发起卡时，绝不展示当前草稿（防串数据）。
      const liveMatches = recording &&
        Boolean(
          (c && b?.cardId === c) ||
            (t && b?.title === t) ||
            (!b?.cardId && !c && !t),
        )
      if (liveMatches) {
        setLive(true)
        setMode('edit')
        setTargetId(null)
      } else {
        setLive(false)
        const found = findRecord(listRef.current, t, c)
        setTargetId(found?.id ?? null)
        // 绳卡唤起但录音尚未落盘（新录音 / 实时镜像滞后）→ 直接进编辑态，
        // 绝不显示「暂无录音记录」空弹窗。
        setMode(found ? (hasSavedMinutes(found) ? 'detail' : 'edit') : t || c ? 'edit' : 'detail')
        draftStartedRef.current = b?.startedAtIso || new Date().toISOString()
      }
      setToast('')
      // 主动向主窗拉取最新真实录音状态，补上只读镜像可能的滞后。
      void emit(CL_MINUTES_STATE_REQUEST, {}).catch(() => undefined)
      // 延后一拍，确保 CL_MINUTES_TASKS_SYNC 监听器已挂载，避免首帧回包丢失。
      window.setTimeout(() => {
        if (disposedRef.current) return
        void emit(CL_MINUTES_TASKS_REQUEST, {}).catch(() => undefined)
      }, 120)
    },
    [refreshList, setLive, syncBridge],
  )

  useEffect(() => {
    disposedRef.current = false
    const win = getCurrentWindow()
    void (async () => {
      try {
        const intent = await invoke<MeetingMinutesIntent>('meeting_minutes_take_show_intent').catch(
          () => ({ show: false }) as MeetingMinutesIntent,
        )
        if (!intent.show) return
        await applyBounds(win)
        await win.setAlwaysOnTop(true)
        await win.show()
        await win.setFocus()
        reset(intent.target, intent.card_id)
      } catch {
        /* 非 Tauri 环境忽略 */
      }
    })()

    let unReposition: (() => void) | undefined
    let unTasks: (() => void) | undefined
    let unRecordings: (() => void) | undefined
    let unRecorderState: (() => void) | undefined
    void listen<RepositionPayload>('meeting-minutes-reposition', (e) => {
      if (disposedRef.current) return
      void applyBounds(win)
      reset(e.payload?.target ?? null, e.payload?.card_id ?? null)
    }).then((u) => {
      if (disposedRef.current) u()
      else unReposition = u
    })
    void listen<ClRecorderState>(CL_RECORDER_STATE, (e) => {
      if (disposedRef.current) return
      const wasLive = bridgeRef.current?.status !== 'idle'
      const bNow = readLiveBridge()
      syncBridge(bNow)
      const { target, cardId } = targetKeyRef.current
      const liveMatchesNow = Boolean(
        bNow &&
          bNow.status !== 'idle' &&
          ((cardId && bNow.cardId === cardId) ||
            (target && bNow.title === target) ||
            (!bNow.cardId && !cardId && !target)),
      )
      // 实时录音状态迟到（镜像晚于 reposition 到达）→ 立刻切到草稿编辑，避免空白弹窗。
      if (liveMatchesNow && !liveRef.current) {
        reset(target, cardId)
        return
      }
      // 录音完成/失败后自动从「草稿编辑」切到这条录音对应的详情/编辑视图。
      if (e.payload?.status === 'idle' && wasLive) {
        const all = loadRecordings()
        listRef.current = all
        setList(all)
        setLive(false)
        const found = findRecord(all, target, cardId)
        setTargetId(found?.id ?? null)
        setMode(found ? (hasSavedMinutes(found) ? 'detail' : 'edit') : target || cardId ? 'edit' : 'detail')
        setOpenSeq((n) => n + 1)
      }
    }).then((u) => {
      if (disposedRef.current) u()
      else unRecorderState = u
    })
    void listen<ClMinutesTasksSync>(CL_MINUTES_TASKS_SYNC, (e) => {
      if (disposedRef.current) return
      setTasks(e.payload?.tasks ?? readTasksMirror() ?? [])
      if (e.payload?.reqId) {
        const cb = pendingTasksRef.current.get(e.payload.reqId)
        if (cb) {
          pendingTasksRef.current.delete(e.payload.reqId)
          cb(e.payload.addedId)
        }
      }
    }).then((u) => {
      if (disposedRef.current) u()
      else unTasks = u
    })
    // 兜底轮询：localStorage 为各 WebView 共享，即使 Tauri 事件丢失也能收敛到主窗权威 tasks。
    let lastMirrorRaw = ''
    const mirrorTimer = window.setInterval(() => {
      if (disposedRef.current) return
      try {
        const raw = localStorage.getItem('ticktask.minutes.tasks.v1') ?? ''
        if (raw && raw !== lastMirrorRaw) {
          lastMirrorRaw = raw
          setTasks(JSON.parse(raw) as Task[])
        }
      } catch {
        /* 忽略损坏镜像 */
      }
    }, 350)
    void listen(CL_MINUTES_RECORDINGS_CHANGED, () => {
      if (disposedRef.current) return
      refreshList()
    }).then((u) => {
      if (disposedRef.current) u()
      else unRecordings = u
    })

    return () => {
      disposedRef.current = true
      window.clearInterval(mirrorTimer)
      unReposition?.()
      unTasks?.()
      unRecordings?.()
      unRecorderState?.()
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
      for (const cb of pendingTasksRef.current.values()) cb()
      pendingTasksRef.current.clear()
    }
  }, [refreshList, reset, syncBridge])

  // 记住用户拉伸后的尺寸与拖动后的位置：resize/move 每帧回调，统一 300ms 防抖后只落盘一次。
  useEffect(() => {
    const win = getCurrentWindow()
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

  // 独立窗无系统标题栏：详情/编辑两种视图的标题栏均支持拖动窗口，按钮与输入不误触发。
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const el = e.target as HTMLElement | null
      if (!el?.closest('.mmd-head, .mm-sheet > .sheet-title')) return
      if (el.closest('button, input, textarea, a, [contenteditable]')) return
      setDragging(true)
      void getCurrentWindow()
        .startDragging()
        .catch(() => undefined)
        .finally(() => setDragging(false))
    }
    const onUp = () => setDragging(false)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  /** 待办操作统一代理给主窗（主窗持有 SQLite 与同步引擎）。
   *  事件与 localStorage 队列双写、回执事件与 localStorage 结果双读，
   *  避免首次操作因事件丢失而静默失败。 */
  const callTask = useCallback(async (body: TaskActionBody): Promise<string | null> => {
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const action = { ...body, reqId } as ClMinutesTaskAction
    return new Promise((resolve) => {
      let settled = false
      const timer = window.setTimeout(() => {
        if (settled) return
        settled = true
        window.clearInterval(poll)
        pendingTasksRef.current.delete(reqId)
        resolve(null)
      }, 4000)
      const finish = (addedId?: string | null) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        window.clearInterval(poll)
        pendingTasksRef.current.delete(reqId)
        resolve(addedId ?? null)
      }
      const poll = window.setInterval(() => {
        if (disposedRef.current) return
        const res = readTaskActionResult(reqId)
        if (res) {
          setTasks(res.tasks)
          finish(res.addedId)
        }
      }, 150)
      pendingTasksRef.current.set(reqId, (addedId) => finish(addedId))
      enqueueTaskAction(action)
      void emit(CL_MINUTES_TASK_ACTION, action).catch(() => undefined)
    })
  }, [])

  const toggleTask = useCallback(
    (taskId: string) => {
      setTasks((prev) => prev.map((x) => (x.id === taskId ? { ...x, done: !x.done } : x)))
      void callTask({ action: 'toggle', taskId })
    },
    [callTask],
  )

  const addTaskTree = useCallback(
    (
      mainTitle: string,
      subs: DraftNode[],
      recurrence: Recurrence | null,
      dueRange: DueRange | null,
    ): string | null => {
      // 异步代理：id 通过 CL_MINUTES_TASKS_SYNC 回包后关联到当前纪要。
      void callTask({ action: 'add', mainTitle, subs, recurrence, dueRange }).then((id) => {
        if (!id) return
        if (live) {
          patchLive({ taskIds: [...(bridgeRef.current?.minutes?.taskIds ?? []), id] })
          return
        }
        persistList(
          listRef.current.map((r) =>
            r.id === targetId ? { ...r, taskIds: [...(r.taskIds ?? []), id] } : r,
          ),
        )
      })
      return null
    },
    [callTask, live, patchLive, persistList, targetId],
  )

  const updateTaskTree = useCallback(
    (
      taskId: string,
      mainTitle: string,
      subs: DraftNode[],
      recurrence: Recurrence | null,
      dueRange: DueRange | null,
    ) => {
      void callTask({ action: 'update', taskId, mainTitle, subs, recurrence, dueRange })
    },
    [callTask],
  )

  const renameForMinutes = useCallback(
    async (newTitle: string): Promise<string> => {
      if (live) {
        patchLive({ title: newTitle })
        return newTitle
      }
      const item = listRef.current.find((r) => r.id === targetId)
      if (!item) return newTitle
      let file = item.file
      let finalTitle = newTitle
      try {
        file = await invoke<string>('recording_rename', {
          dir: item.dir,
          oldFile: item.file,
          newFile: sanitizeFileName(newTitle),
        })
        finalTitle = file.replace(/\.mp3$/i, '')
      } catch {
        showToast(t('recorder.renameFail'))
      }
      persistList(
        listRef.current.map((r) =>
          r.id === item.id ? { ...r, title: finalTitle, minutesTitle: finalTitle, file } : r,
        ),
      )
      void emit(CL_RECORDER_MINUTES_TITLE, { title: finalTitle }).catch(() => undefined)
      return finalTitle
    },
    [live, patchLive, persistList, showToast, targetId],
  )

  const saveMinutes = useCallback(
    (val: MeetingMinutesValue) => {
      if (live) {
        patchLive({
          title: val.title,
          attendees: val.attendees,
          content: val.content,
          issues: val.issues,
          taskIds: val.taskIds,
          saved: true,
        })
        showToast(t('meeting.draftSaved'))
        // 录音中保存后给出明确反馈并收起窗口；草稿已写主窗引擎，下次点「纪要」可继续编辑/查看。
        window.setTimeout(() => {
          if (!disposedRef.current) hideWindow()
        }, 420)
        return
      }
      if (!targetId) {
        // 绳卡新录音尚未落盘：把草稿代理回主窗引擎，待录音保存时一并落盘。
        patchLive({ ...val, saved: true })
        showToast(t('meeting.draftSaved'))
        hideWindow()
        return
      }
      persistList(
        listRef.current.map((r) =>
          r.id === targetId
            ? {
                ...r,
                minutesTitle: val.title,
                attendees: val.attendees,
                content: val.content,
                issues: val.issues,
                taskIds: val.taskIds,
                minutesSaved: true,
              }
            : r,
        ),
      )
      showToast(t('meeting.saved'))
      setMode('detail')
    },
    [live, patchLive, persistList, showToast, targetId],
  )

  const unlinkTask = useCallback(
    (taskId: string) => {
      if (live) {
        patchLive({
          taskIds: (bridgeRef.current?.minutes?.taskIds ?? []).filter((x) => x !== taskId),
        })
        return
      }
      persistList(
        listRef.current.map((r) =>
          r.id === targetId ? { ...r, taskIds: (r.taskIds ?? []).filter((x) => x !== taskId) } : r,
        ),
      )
    },
    [live, patchLive, persistList, targetId],
  )

  const deleteMinutes = useCallback(async () => {
    const item = listRef.current.find((r) => r.id === targetId)
    if (!item) return
    try {
      await invoke('recording_delete', { dir: item.dir, file: item.file })
    } catch {
      /* 文件已不在也照样清记录 */
    }
    persistList(listRef.current.filter((r) => r.id !== item.id))
    hideWindow()
  }, [persistList, targetId])

  const record = list.find((r) => r.id === targetId)
  const liveDraft = live ? bridge?.minutes ?? null : null
  const value: MeetingMinutesValue = live
    ? {
        title: liveDraft?.title || bridge?.title || targetKeyRef.current.target || t('recorder.untitled'),
        attendees: liveDraft?.attendees ?? '',
        content: liveDraft?.content ?? '',
        issues: liveDraft?.issues ?? '',
        taskIds: liveDraft?.taskIds ?? [],
      }
    : record
      ? {
          title: record.minutesTitle ?? record.title ?? '',
          attendees: record.attendees ?? '',
          content: record.content ?? record.note ?? '',
          issues: record.issues ?? '',
          taskIds: record.taskIds ?? [],
        }
      : {
          title: targetKeyRef.current.target ?? '',
          attendees: '',
          content: '',
          issues: '',
          taskIds: [],
        }
  const startedAtIso = live
    ? (bridge?.startedAtIso ?? draftStartedRef.current)
    : (record?.startedAtIso ?? record?.createdAtIso ?? draftStartedRef.current)
  const endedAtIso = live ? null : (record?.createdAtIso ?? draftStartedRef.current)

  return (
    <div className={`mmw-root ${dragging ? 'is-dragging' : ''}`}>
      {!live &&
      !record &&
      !targetKeyRef.current.target &&
      !targetKeyRef.current.cardId ? (
        <div className="mmw-empty">
          <div className="mmw-empty-title">{t('meeting.title')}</div>
          <div className="mmw-empty-body">{t('meeting.noRecordings')}</div>
          <button type="button" onClick={hideWindow}>
            {t('common.close')}
          </button>
        </div>
      ) : mode === 'detail' ? (
        <MeetingMinutesDetail
          key={`detail-${openSeq}`}
          embedded
          value={value}
          startedAtIso={startedAtIso}
          endedAtIso={endedAtIso}
          tasks={tasks}
          onToggleTask={toggleTask}
          onEdit={() => setMode('edit')}
          onDelete={() => void deleteMinutes()}
          onClose={hideWindow}
          onToast={showToast}
        />
      ) : (
        <MeetingMinutesSheet
          key={`edit-${openSeq}`}
          embedded
          value={value}
          startedAtIso={startedAtIso}
          endedAtIso={endedAtIso}
          tasks={tasks}
          onRenameTitle={renameForMinutes}
          onAddTaskTree={addTaskTree}
          onUpdateTaskTree={updateTaskTree}
          onToggleTask={toggleTask}
          onUnlinkTask={unlinkTask}
          onLocked={(feature) => void callTask({ action: 'locked', feature })}
          onClose={hideWindow}
          onSave={saveMinutes}
        />
      )}
      <div className="mmw-resize-grip" aria-hidden="true" />
      {toast ? <div className="mmw-toast" role="status">{toast}</div> : null}
    </div>
  )
}

export default function MeetingMinutesWindow() {
  return (
    <I18nProvider>
      <MeetingMinutesApp />
    </I18nProvider>
  )
}
