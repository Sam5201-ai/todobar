/**
 * 桌面文件整理二级页（主窗 PageShell 内，宽度继承主窗 300~500px）。
 *
 * 定位：轻量收纳盒，不是资源管理器复刻。支持打开、放回桌面、重命名、多选批量、
 * 目录内复制副本、移入系统回收站（含 5 秒撤销）、长按拖拽排序、原生 OLE 拖出、
 * 虚拟分组 CRUD、类型筛选、搜索排序与底部弹窗式设置。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { open as openDirDialog } from '@tauri-apps/plugin-dialog'
import { Folder, FolderInput, List, MousePointerClick, X } from 'lucide-react'
import { ShortcutField } from '../ShortcutField'
import { getSettings as getScreenshotSettings } from '../screenshot/store'
import {
  checkGlobalShortcutConflict,
  collectShortcutOwners,
  EMPTY_SCREENSHOT_SHORTCUTS,
} from '../shortcutGuard'
import type { SidebarSettings } from '../sidebarSettings'
import {
  applyFileDeskOpenShortcut,
  applyFileDeskSweepShortcut,
  deskCopyFiles,
  deskCopyPath,
  deskDragOut,
  deskDuplicate,
  deskEntryGroup,
  deskExecutePlan,
  deskGetState,
  deskGroupCreate,
  deskGroupDelete,
  deskGroupRename,
  deskOpenDir,
  deskOpenEntry,
  deskPause,
  deskPlanCurrentDesktop,
  deskReorder,
  deskRevealEntry,
  deskRenameEntry,
  deskRestore,
  deskRestoreAll,
  deskSetDir,
  deskSetMode,
  deskSetOption,
  deskSetSchedule,
  deskTrash,
  deskUndoTrash,
  getFileDeskViewMode,
  onDeskChanged,
  onDragEnd,
  setDragOutActive,
  subscribeFileDeskViewMode,
  type DeskEntry,
  type DeskPlanItem,
  type DeskState,
  type FileDeskViewMode,
} from './bridge'
import './fileDesk.css'

// i18n-allow：页面内次级操作文案暂以中文常量集中维护，设置页开关/标题走 5 语词典。
const KIND_LABEL: Record<string, string> = {
  doc: '文档', sheet: '表格', pdf: 'PDF', img: '图片',
  zip: '压缩包', txt: '文档', folder: '文件夹', other: '其他',
}
const KIND_COLOR: Record<string, string> = {
  doc: '#3b82f6', sheet: '#16a34a', pdf: '#ef4444', img: '#a855f7',
  zip: '#f59e0b', txt: '#64748b', folder: '#8b5cf6', other: '#94a3b8',
}
const KIND_TAG: Record<string, string> = {
  doc: 'DOC', sheet: 'XLS', pdf: 'PDF', img: 'IMG',
  zip: 'ZIP', txt: 'TXT', folder: 'DIR', other: 'FILE',
}
const TYPE_FILTERS = ['全部', '文档', '表格', 'PDF', '图片', '文件夹', '压缩包'] as const
const TYPE_TO_KINDS: Record<string, string[]> = {
  文档: ['doc', 'txt'], 表格: ['sheet'], PDF: ['pdf'], 图片: ['img'],
  文件夹: ['folder'], 压缩包: ['zip'],
}
const SYSTEM_GROUP_IDS = ['g_all', 'g_ungrouped']
const LONG_PRESS_MS = 260
const DIRECT_DRAG_DIST = 6

/** 可反复开关的底部弹窗动画状态（useSheetClose 一旦 closing 不可复位，不适合可重开弹窗）。 */
function useResettableSheetClose(onClose: () => void) {
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)
  const closingRef = useRef(false)
  const requestClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    timer.current = window.setTimeout(() => {
      closingRef.current = false
      setClosing(false)
      onClose()
    }, 190)
  }, [onClose])
  const reset = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current)
    closingRef.current = false
    setClosing(false)
  }, [])
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])
  return { closing, requestClose, reset }
}

function sizeText(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** 从当前存放路径提取盘符，避免提示文案写死 D 盘。 */
function diskLabel(dir?: string): string {
  const m = dir?.match(/^([A-Za-z]):/)
  return m ? `${m[1].toUpperCase()} 盘` : '所设'
}

/** 桌面文件整理两项快捷键的冲突校验（覆盖工具内全部全局快捷键、备用呼出键与系统保留键）。
 *  留空表示不注册快捷键，属合法状态。 */
function fileDeskShortcutConflict(
  draft: string,
  s: SidebarSettings,
  exclude: 'fileDeskOpen' | 'fileDeskSweep',
): string | null {
  let shot = EMPTY_SCREENSHOT_SHORTCUTS
  try { shot = getScreenshotSettings() } catch { /* 读取失败忽略 */ }
  return checkGlobalShortcutConflict(draft, collectShortcutOwners(s, shot), exclude)
}

type Popup = { x: number; y: number; ids: string[]; clientX?: number; clientY?: number }

export default function FileDeskView({
  settings,
  onShortcutCommit,
  sweepToken,
  settingsOpen,
  onSettingsOpenChange,
}: {
  settings: SidebarSettings
  onShortcutCommit: (patch: Partial<SidebarSettings>) => void
  sweepToken: number
  settingsOpen: boolean
  onSettingsOpenChange: (v: boolean) => void
}) {
  const [state, setState] = useState<DeskState | null>(null)
  const [loading, setLoading] = useState(true)
  const [groupFilter, setGroupFilter] = useState('g_all')
  const [typeFilter, setTypeFilter] = useState<string>('全部')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'time' | 'name' | 'size' | 'kind' | 'custom'>('time')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [lastClicked, setLastClicked] = useState<string | null>(null)
  const [menu, setMenu] = useState<Popup | null>(null)
  const [groupPicker, setGroupPicker] = useState<Popup | null>(null)
  const [quickNewGroup, setQuickNewGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupAssignIds, setNewGroupAssignIds] = useState<string[] | undefined>(undefined)
  const [editGroupId, setEditGroupId] = useState<string | null>(null)
  const [editGroupName, setEditGroupName] = useState('')
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const [autoConfirm, setAutoConfirm] = useState(false)
  const [scheduleTimes, setScheduleTimes] = useState<string[]>(['18:00'])
  const [newScheduleTime, setNewScheduleTime] = useState('18:00')
  const [plan, setPlan] = useState<DeskPlanItem[] | null>(null)
  const [planChecked, setPlanChecked] = useState<Set<string>>(new Set())
  const [toastMsg, setToastMsg] = useState<{ text: string; undo?: boolean } | null>(null)
  const [dragSortId, setDragSortId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)
  const [dragGhostPos, setDragGhostPos] = useState<{ x: number; y: number } | null>(null)
  const [viewMode, setViewMode] = useState<FileDeskViewMode>(getFileDeskViewMode)
  const toastTimer = useRef<number | null>(null)
  const listScrollTop = useRef(0)
  const renameCommitted = useRef(false)
  const pendingDeleteGroup = useRef<string | null>(null)
  const pendingRestoreAll = useRef(false)
  const longPressTimer = useRef<number | null>(null)
  const longPressStart = useRef<{ x: number; y: number } | null>(null)
  const dragOrderRef = useRef<string[]>([])
  const suppressClickRef = useRef(false)
  const dragFinishingRef = useRef(false)
  const dragSortActiveRef = useRef<string | null>(null)
  const dropTargetRef = useRef<{ id: string; after: boolean } | null>(null)
  const dragListenersCleanup = useRef<(() => void) | null>(null)
  const dragGhostRef = useRef<HTMLDivElement | null>(null)
  const dragPointerRef = useRef<{ x: number; y: number } | null>(null)
  const dragListRef = useRef<HTMLDivElement | null>(null)
  const finishDragSortRef = useRef<() => void>(() => undefined)

  const settingsSheet = useResettableSheetClose(() => onSettingsOpenChange(false))
  const planSheet = useResettableSheetClose(() => setPlan(null))
  const groupSheet = useResettableSheetClose(() => {
    setQuickNewGroup(false)
    setNewGroupName('')
  })

  const thumbBg = (e: DeskEntry) =>
    e.kind === 'folder' ? 'rgba(245, 185, 66, .16)' : (KIND_COLOR[e.kind] ?? '#94a3b8')
  const renderThumb = (e: DeskEntry, large = false) => {
    const src = e.thumb
    if (src) return <img className="fd-thumb-img" src={src} alt="" />
    if (e.kind === 'folder') {
      return <Folder size={large ? 28 : 19} color="#f0ad2e" fill="#f0ad2e" strokeWidth={1.8} />
    }
    return KIND_TAG[e.kind] ?? 'FILE'
  }

  const notify = useCallback((text: string, undo = false) => {
    setToastMsg({ text, undo })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToastMsg(null), undo ? 5000 : 3600)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const next = await deskGetState()
      setState(next)
    } catch (e) {
      notify(`读取文件整理状态失败：${String(e)}`)
    } finally {
      setLoading(false)
    }
  }, [notify])

  const dailyTimesKey = state?.config.daily_times?.join(',') ?? ''
  useEffect(() => {
    if (dailyTimesKey) setScheduleTimes(dailyTimesKey.split(','))
  }, [dailyTimesKey])

  useEffect(() => subscribeFileDeskViewMode(() => setViewMode(getFileDeskViewMode())), [])

  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | null = null
    let dragUnlisten: (() => void) | null = null
    void onDeskChanged(() => { if (!cancelled) void refresh() }).then((fn) => {
      if (cancelled) fn()
      else unlisten = fn
    })
    void onDragEnd(() => setDragOutActive(false)).then((fn) => {
      if (cancelled) fn()
      else dragUnlisten = fn
    })
    void refresh()
    return () => {
      cancelled = true
      if (unlisten) unlisten()
      if (dragUnlisten) dragUnlisten()
      if (longPressTimer.current) window.clearTimeout(longPressTimer.current)
      setDragOutActive(false)
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [refresh])

  // 设置弹窗打开时复位关闭动画
  useEffect(() => {
    if (settingsOpen) settingsSheet.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen])

  const previewPlan = async () => {
    try {
      const items = await deskPlanCurrentDesktop()
      planSheet.reset()
      setPlan(items)
      setPlanChecked(new Set(items.map((x) => x.path)))
    } catch (e) { notify(String(e)) }
  }

  // 手动模式 / 快捷键触发「收纳当前桌面」：打开预览弹窗
  const lastSweepToken = useRef(sweepToken)
  useEffect(() => {
    if (sweepToken !== lastSweepToken.current) {
      lastSweepToken.current = sweepToken
      void previewPlan()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sweepToken])

  const startDragOut = (ids: string[]) => {
    if (!ids.length) return
    closePopups()
    setDragOutActive(true)
    // 30 秒兜底：主线程 DoDragDrop 模态循环期间事件可能延后，结束后由 file-desk://drag-end 清除。
    window.setTimeout(() => setDragOutActive(false), 30000)
    void deskDragOut(ids).catch((e) => {
      setDragOutActive(false)
      notify(String(e).replace(/^Error:\s*/, ''))
    })
  }

  const config = state?.config
  const entries = state?.entries ?? []
  const groups = config?.groups ?? []

  const visible = useMemo(() => {
    let arr = entries.filter((e) => {
      if (groupFilter === 'g_all') return true
      return e.group_id === groupFilter
    })
    if (typeFilter !== '全部') {
      arr = arr.filter((e) => (TYPE_TO_KINDS[typeFilter] ?? []).includes(e.kind))
    }
    const q = query.trim().toLowerCase()
    if (q) arr = arr.filter((e) => (e.name + ' ' + e.origin + ' ' + e.stored).toLowerCase().includes(q))
    if (sort === 'custom') return arr
    return [...arr].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'zh')
      if (sort === 'size') return b.size - a.size
      if (sort === 'kind') return (KIND_LABEL[a.kind] ?? '').localeCompare(KIND_LABEL[b.kind] ?? '', 'zh')
      return b.time.localeCompare(a.time)
    })
  }, [entries, groupFilter, typeFilter, query, sort])

  const visibleKey = useMemo(() => visible.map((e) => e.id).join('|'), [visible])
  // 选中态变化同样需要重建列表容器：透明 WebView2 窗口在仅改 class 时
  // 偶发不失效旧 tile，导致「已选 1 项」却残留多行旧的蓝色高亮。
  const selectedKey = useMemo(() => Array.from(selected).sort().join('|'), [selected])
  // 缩略图由 get_state 随条目下发；透明 WebView2 仅替换 <img> 时偶发不失效旧 tile，
  // 因此把带缩略图的条目数纳入 listKey，确保重建列表容器强制重绘。
  const thumbKey = visible.filter((e) => e.thumb).length
  const listKey = `${visibleKey}|${selectedKey}|${viewMode}|${thumbKey}`
  const visibleRef = useRef(visible)
  visibleRef.current = visible

  const run = useCallback(async (fn: () => Promise<unknown>, ok?: string, undo = false) => {
    try {
      await fn()
      if (ok) notify(ok, undo)
      await refresh()
    } catch (e) {
      notify(String(e).replace(/^Error:\s*/, ''))
    }
  }, [notify, refresh])

  const popupPos = (clientX: number, clientY: number) => {
    const host = document.querySelector('.todo-sidebar')
    const r = host?.getBoundingClientRect()
    const x = clientX - (r?.left ?? 0)
    const y = clientY - (r?.top ?? 0)
    return {
      x: Math.max(6, Math.min(x, (r?.width ?? 380) - 190)),
      y: Math.max(6, Math.min(y, (r?.height ?? 700) - 340)),
    }
  }

  const closePopups = () => { setMenu(null); setGroupPicker(null) }

  const openNewGroupSheet = (ids?: string[]) => {
    setMenu(null)
    setGroupPicker(null)
    groupSheet.reset()
    setNewGroupAssignIds(ids)
    setNewGroupName('')
    setQuickNewGroup(true)
  }

  const startRename = (id: string, name: string) => {
    renameCommitted.current = false
    setRenameId(id)
    setRenameVal(name)
  }

  // Enter 与 blur 会连续触发，用一次性锁避免重复提交同一重命名请求。
  const commitRename = (id: string, val: string) => {
    if (renameCommitted.current) return
    renameCommitted.current = true
    setRenameId(null)
    const name = val.trim()
    if (!name || name === entries.find((e) => e.id === id)?.name) return
    void run(() => deskRenameEntry(id, name), `已重命名为「${name}」（放回桌面按新名还原）`)
  }

  const duplicate = (ids: string[]) => {
    if (!ids.length) return
    void run(() => deskDuplicate(ids), `已复制 ${ids.length} 项，副本仍显示在整理页`)
  }

  const trash = (ids: string[]) => {
    if (!ids.length) return
    void run(() => deskTrash(ids), `已将 ${ids.length} 项移到系统回收站（5 秒内可撤销）`, true)
  }

  const restore = (ids: string[]) => {
    if (!ids.length) return
    void run(() => deskRestore(ids), `已放回桌面 ${ids.length} 项（请先关闭正在编辑该文件的程序）`)
  }

  const pickGroup = (ids: string[], groupId: string) => {
    closePopups()
    setSelected(new Set())
    const g = groups.find((x) => x.id === groupId)
    void run(() => deskEntryGroup(ids, groupId), `已移到分组「${g?.name ?? ''}」（磁盘位置不变）`)
  }

  const createGroup = async (name: string, assignIds?: string[]) => {
    const trimmed = name.trim()
    if (!trimmed) { notify('分组名称不能为空'); return }
    groupSheet.requestClose()
    try {
      const id = await deskGroupCreate(trimmed)
      if (assignIds && assignIds.length) {
        await deskEntryGroup(assignIds, id)
        setSelected(new Set())
      }
      notify(`已新建分组「${trimmed}」`)
      await refresh()
    } catch (e) {
      notify(String(e).replace(/^Error:\s*/, ''))
    }
  }

  const openGroupPicker = (ids: string[], clientX: number, clientY: number) => {
    setMenu(null)
    const p = popupPos(clientX, clientY)
    setGroupPicker({ ...p, ids })
  }

  const showContextMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault()
    e.stopPropagation()
    let ids = Array.from(selected)
    if (!ids.includes(id)) {
      ids = [id]
      setSelected(new Set(ids))
    }
    const p = popupPos(e.clientX, e.clientY)
    setGroupPicker(null)
    setMenu({ ...p, ids, clientX: e.clientX, clientY: e.clientY })
  }

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setLastClicked(id)
  }

  const handleRowClick = (e: React.MouseEvent, id: string) => {
    if (suppressClickRef.current) { suppressClickRef.current = false; return }
    if ((e.target as HTMLElement).closest('.fd-grip, .fd-check') || (e.target as HTMLElement).matches('input')) return
    if (e.ctrlKey || e.metaKey) {
      toggleSelect(id)
    } else if (e.shiftKey && lastClicked) {
      const ids = visible.map((x) => x.id)
      const a = ids.indexOf(lastClicked)
      const b = ids.indexOf(id)
      if (a >= 0 && b >= 0) {
        setSelected(new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)))
      }
    } else {
      setSelected(new Set([id]))
    }
    setLastClicked(id)
  }

  const clearLongPress = () => {
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current)
    longPressTimer.current = null
    longPressStart.current = null
  }

  /** 结束长按排序：用 ref 读取落点，避免 React 闭包过期或 pointerup 丢失。 */
  const finishDragSort = () => {
    clearLongPress()
    if (dragListenersCleanup.current) {
      dragListenersCleanup.current()
      dragListenersCleanup.current = null
    }
    setDragOutActive(false)
    if (dragFinishingRef.current) return
    dragFinishingRef.current = true
    const fromId = dragSortActiveRef.current
    const target = dropTargetRef.current
    dragSortActiveRef.current = null
    dropTargetRef.current = null
    dragPointerRef.current = null
    dragGhostRef.current = null
    setDragSortId(null)
    setDropTarget(null)
    setDragGhostPos(null)
    if (fromId) {
      suppressClickRef.current = true
      // 若 pointerup 未产生 click（松手在行外），下一轮事件前复位，避免吞掉后续点击。
      window.setTimeout(() => { suppressClickRef.current = false }, 0)
    }
    if (!fromId || !target || target.id === fromId) return
    const order = (dragOrderRef.current.length ? dragOrderRef.current : visibleRef.current.map((x) => x.id))
      .filter((x) => x !== fromId)
    const idx = order.indexOf(target.id)
    if (idx < 0) return
    order.splice(target.after ? idx + 1 : idx, 0, fromId)
    setSort('custom')
    void run(() => deskReorder(order))
  }
  finishDragSortRef.current = finishDragSort

  /**
   * 行主体长按 260ms 或按住直接移动 >6px → 原生 OLE 拖出（拖入微信/QQ 复制，拖入资源管理器/桌面迁移）。
   * 排序期间需锁住 48ms 穿透轮询，避免透明窗 EXSTYLE 写入打断 pointer 序列。
   * 普通短按不触发，双击打开不受影响。
   */
  const onRowDragOutPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('.fd-grip, .fd-check, input, button')) return
    clearLongPress()
    longPressStart.current = { x: e.clientX, y: e.clientY }
    if (dragListenersCleanup.current) dragListenersCleanup.current()
    setDragOutActive(true)

    let fired = false
    const trigger = () => {
      if (fired) return
      fired = true
      if (longPressTimer.current) window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
      longPressStart.current = null
      if (dragListenersCleanup.current) dragListenersCleanup.current()
      dragListenersCleanup.current = null
      startDragOut(selected.has(id) ? selectedIds : [id])
    }
    const onMove = (ev: PointerEvent) => {
      const start = longPressStart.current
      if (!fired && start && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > DIRECT_DRAG_DIST) {
        trigger()
      }
    }
    const onUp = () => {
      if (longPressTimer.current) window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
      longPressStart.current = null
      if (dragListenersCleanup.current) dragListenersCleanup.current()
      dragListenersCleanup.current = null
      if (!fired) setDragOutActive(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('blur', onUp)
    dragListenersCleanup.current = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onUp)
    }
    longPressTimer.current = window.setTimeout(trigger, LONG_PRESS_MS)
  }

  /**
   * 右侧 ⋮⋮ 手柄拖动排序：按住 260ms 或按住直接移动 >6px 进入排序。
   * 拖动期间锁住 48ms 穿透轮询，window 级监听确保移出列表也不丢 pointerup。
   */
  const onGripPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return
    clearLongPress()
    longPressStart.current = { x: e.clientX, y: e.clientY }
    dragPointerRef.current = { x: e.clientX, y: e.clientY }
    dragSortActiveRef.current = null
    dropTargetRef.current = null
    if (dragListenersCleanup.current) dragListenersCleanup.current()
    setDragOutActive(true)

    const activate = () => {
      if (dragSortActiveRef.current) return
      if (longPressTimer.current) window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
      longPressStart.current = null
      dragOrderRef.current = visibleRef.current.map((x) => x.id)
      dragFinishingRef.current = false
      dragSortActiveRef.current = id
      setDragGhostPos(dragPointerRef.current)
      setDragSortId(id)
      closePopups()
    }

    const onMove = (ev: PointerEvent) => {
      dragPointerRef.current = { x: ev.clientX, y: ev.clientY }
      if (dragGhostRef.current) {
        dragGhostRef.current.style.transform = `translate3d(${ev.clientX + 14}px, ${ev.clientY + 10}px, 0)`
      }
      if (!dragSortActiveRef.current) {
        // 按下直接拖动超过阈值即刻进入排序；未超过则继续等待长按计时器。
        const start = longPressStart.current
        if (start && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > DIRECT_DRAG_DIST) activate()
        else return
      }
      // 拖到列表上下边缘时自动滚动，长列表也能跨屏排序。
      const list = dragListRef.current
      if (list) {
        const lr = list.getBoundingClientRect()
        if (ev.clientY < lr.top + 28) list.scrollTop -= 10
        else if (ev.clientY > lr.bottom - 28) list.scrollTop += 10
      }
      // 按指针定位最近的目标项与插入线（列表按 Y，网格按欧氏距离；含间隙/越界兜底）。
      const rows = Array.from(document.querySelectorAll<HTMLElement>('.fd-list [data-id]'))
      const isGrid = viewMode === 'grid'
      let bestId = ''
      let bestAfter = false
      let bestDist = Infinity
      for (const row of rows) {
        const r = row.getBoundingClientRect()
        const midX = r.left + r.width / 2
        const midY = r.top + r.height / 2
        const dist = isGrid ? Math.hypot(ev.clientX - midX, ev.clientY - midY) : Math.abs(ev.clientY - midY)
        if (dist < bestDist) {
          bestDist = dist
          bestId = row.dataset.id ?? ''
          bestAfter = isGrid ? ev.clientX > midX : ev.clientY > midY
        }
      }
      if (bestId) {
        const hit = { id: bestId, after: bestAfter }
        dropTargetRef.current = hit
        setDropTarget(hit)
      }
    }
    const onUp = () => { finishDragSortRef.current() }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('blur', onUp)
    dragListenersCleanup.current = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onUp)
    }

    longPressTimer.current = window.setTimeout(activate, LONG_PRESS_MS)
  }

  useEffect(() => () => {
    if (dragListenersCleanup.current) dragListenersCleanup.current()
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(new Set(visible.map((x) => x.id)))
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selected.size) {
        e.preventDefault()
        duplicate(Array.from(selected))
      } else if (e.key === 'F2' && selected.size === 1) {
        const id = Array.from(selected)[0]
        const e0 = entries.find((x) => x.id === id)
        if (e0) startRename(id, e0.name)
      } else if (e.key === 'Delete' && selected.size) {
        e.preventDefault()
        trash(Array.from(selected))
      } else if (e.key === 'Escape') {
        closePopups()
        setSelected(new Set())
        if (settingsOpen) settingsSheet.requestClose()
        if (plan) planSheet.requestClose()
        if (quickNewGroup) groupSheet.requestClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, selected, entries, duplicate, trash, settingsOpen, plan, quickNewGroup])

  const selectedIds = Array.from(selected)
  const portalHost = document.querySelector('.todo-sidebar') ?? document.body
  const dragEntry = dragSortId ? visible.find((x) => x.id === dragSortId) : null
  const settingsList = (
    <>
      <div className="fd-set-card">
        <h4>接管模式</h4>
        <div className="fd-mode-cards">
          {([
            ['shadow', '影子模式', List],
            ['auto', '自动收纳', FolderInput],
            ['off', '仅手动', MousePointerClick],
          ] as const).map(([m, title, ModeIcon]) => (
            <button key={m} className={config?.mode === m ? 'on' : ''} onClick={() => {
              if (m === 'auto' && config?.mode !== 'auto') { setAutoConfirm(true); return }
              void run(() => deskSetMode(m), `已切换为${title}`)
            }}>
              <ModeIcon size={18} strokeWidth={1.8} />
              <b>{title}</b>
            </button>
          ))}
        </div>
        {autoConfirm && (
          <div className="fd-confirm">
            <div>启用自动收纳后，保存到桌面的新文件会<strong>真实移动</strong>到 {diskLabel(config?.dir)}收纳目录，桌面不再显示，随时可一键放回。是否继续？</div>
            <div>
              <button onClick={() => setAutoConfirm(false)}>取消</button>
              <button className="primary" onClick={() => {
                setAutoConfirm(false)
                void run(() => deskSetMode('auto'), '已启用自动收纳')
              }}>确认启用</button>
            </div>
          </div>
        )}
        <div className="fd-hint">
          {config?.mode === 'shadow'
            ? '触发条件：主窗可见且未暂停，仅登记桌面文件，不移动。'
            : config?.mode === 'auto'
              ? '触发条件：主窗可见且未暂停，按计划移入新文件；占用文件稍后重试。'
              : '触发条件：不自动扫描，点「收纳当前桌面」时执行。'}
        </div>
      </div>

      {config?.mode === 'auto' && (
        <div className="fd-set-card">
          <h4>自动收纳计划<span className="fd-sub">可按需降低桌面轮询</span></h4>
          <div className="fd-modes">
            {([
              ['realtime', '实时', '写入完成约 3 秒后收纳'],
              ['interval', '每隔多久', '到点扫描一次桌面'],
              ['daily', '每日定时', '可设多个时间节点'],
            ] as const).map(([m, title, desc]) => (
              <button key={m} className={config.schedule_mode === m ? 'on' : ''} onClick={() => {
                if (m === config.schedule_mode) return
                void run(
                  () => deskSetSchedule(m, config.interval_secs, scheduleTimes, config.catch_up),
                  `已切换为${title}收纳`,
                )
              }}>
                <b>{title}</b><small>{desc}</small>
              </button>
            ))}
          </div>
          {config.schedule_mode === 'interval' && (
            <div className="fd-sched-row">
              <span>每隔</span>
              <select
                value={Math.round(config.interval_secs / 60)}
                onChange={(ev) => void run(
                  () => deskSetSchedule('interval', Number(ev.target.value) * 60, scheduleTimes, config.catch_up),
                  '收纳间隔已更新',
                )}
              >
                {Array.from(new Set([5, 15, 30, 60, 120, 180, Math.round(config.interval_secs / 60)]))
                  .sort((a, b) => a - b)
                  .map((n) => <option key={n} value={n}>{n} 分钟</option>)}
              </select>
              <span>扫描一次</span>
            </div>
          )}
          {config.schedule_mode === 'daily' && (
            <div className="fd-sched-daily">
              <div className="fd-sched-times">
                {scheduleTimes.map((t) => (
                  <span className="fd-sched-chip" key={t}>{t}
                    <button title="删除节点" onClick={() => {
                      const next = scheduleTimes.filter((x) => x !== t)
                      if (!next.length) { notify('至少保留一个时间节点'); return }
                      setScheduleTimes(next)
                      void run(
                        () => deskSetSchedule('daily', config.interval_secs, next, config.catch_up),
                        '定时节点已更新',
                      )
                    }}>×</button>
                  </span>
                ))}
              </div>
              <div className="fd-sched-row">
                <input
                  type="time"
                  value={newScheduleTime}
                  onChange={(ev) => setNewScheduleTime(ev.target.value)}
                  onMouseDown={(ev) => {
                    // 点击整框统一弹出时间选择器，避免进入分段文本编辑态
                    if (ev.button === 0 && typeof ev.currentTarget.showPicker === 'function') {
                      ev.preventDefault()
                    }
                  }}
                  onClick={(ev) => {
                    try { ev.currentTarget.showPicker?.() } catch { /* 选择器已打开或环境不支持 */ }
                  }}
                />
                <button onClick={() => {
                  if (!newScheduleTime) return
                  const next = Array.from(new Set([...scheduleTimes, newScheduleTime])).sort()
                  setScheduleTimes(next)
                  void run(
                    () => deskSetSchedule('daily', config.interval_secs, next, config.catch_up),
                    '定时节点已添加',
                  )
                }}>添加节点</button>
              </div>
              <label className="fd-sched-check">
                <input
                  type="checkbox"
                  checked={config.catch_up}
                  onChange={(ev) => void run(
                    () => deskSetSchedule('daily', config.interval_secs, scheduleTimes, ev.target.checked),
                    ev.target.checked ? '已开启错过补做' : '已关闭错过补做',
                  )}
                />
                <span>错过节点后，启动/唤醒时补做一次</span>
              </label>
            </div>
          )}
          <div className="fd-hint">
            {config.schedule_mode === 'realtime'
              ? '实时模式保持约 0.8 秒一次桌面差量检查，保存后约 3 秒自动收纳。'
              : config.schedule_mode === 'interval'
                ? `每 ${Math.round(config.interval_secs / 60)} 分钟扫描一次桌面，非扫描时刻不枚举桌面，设备负载显著降低；新文件会停留到下一个扫描节点。`
                : `每天 ${scheduleTimes.join(' / ')} 自动扫描一次桌面；新文件会停留到下一个时间节点。${config.catch_up ? '若节点时程序未运行，下次启动/唤醒后补做一次。' : ''}`}
            切换到「仅手动」时，点「收纳当前桌面」可随时即时整理。
          </div>
        </div>
      )}

      <div className="fd-set-card">
        <h4>存放路径</h4>
        <div className="fd-path"><span>{config?.dir ?? '读取中…'}</span>
          <button onClick={async () => {
            try {
              const picked = await openDirDialog({ directory: true, multiple: false })
              if (typeof picked === 'string') {
                await run(() => deskSetDir(picked), '存放路径已更新，已收纳文件已同步迁移到新目录')
              }
            } catch (e) { notify(String(e).replace(/^Error:\s*/, '')) }
          }}>更改</button>
        </div>
        <div className="fd-hint">文件真实移动到此目录（不是复制）。更改目录后已收纳文件会自动跟随迁移；被程序占用的文件会保持原路径并提示，关闭程序后重试即可。</div>
        {config?.mode === 'off' && (
          <button className="fd-sweep-btn primary" onClick={() => void previewPlan()}>
            收纳当前桌面
          </button>
        )}
      </div>

      <div className="fd-set-card">
        <h4>快捷键</h4>
        <div className="fd-shortcut-card">
          <ShortcutField
            label="打开桌面文件整理页面"
            value={settings.fileDeskOpenShortcut}
            allowEmpty
            conflictFor={(draft) => fileDeskShortcutConflict(draft, settings, 'fileDeskOpen')}
            onToast={(_kind, text) => notify(text)}
            onCommit={(v) => {
              void applyFileDeskOpenShortcut(v).then(() => {
                onShortcutCommit({ fileDeskOpenShortcut: v })
                notify(v ? '打开桌面文件整理页面快捷键已更新' : '打开桌面文件整理页面快捷键已清空')
              }).catch((e) => {
                const raw = String(e).replace(/^Error:\s*/, '')
                notify(`该快捷键不可用（可能已被系统或其他程序占用），请更换：${raw}`)
              })
            }}
          />
          <ShortcutField
            label="收纳当前桌面（手动模式）"
            value={settings.fileDeskSweepShortcut}
            allowEmpty
            conflictFor={(draft) => fileDeskShortcutConflict(draft, settings, 'fileDeskSweep')}
            onToast={(_kind, text) => notify(text)}
            onCommit={(v) => {
              void applyFileDeskSweepShortcut(v).then(() => {
                onShortcutCommit({ fileDeskSweepShortcut: v })
                notify(v ? '收纳当前桌面快捷键已更新' : '收纳当前桌面快捷键已清空')
              }).catch((e) => {
                const raw = String(e).replace(/^Error:\s*/, '')
                notify(`该快捷键不可用（可能已被系统或其他程序占用），请更换：${raw}`)
              })
            }}
          />
        </div>
        <div className="fd-hint">双击快捷键框录制新组合键，Esc 取消；点橡皮擦清空（留空即不设快捷键）。</div>
      </div>

      <div className="fd-set-card">
        <h4>分组管理<span className="fd-sub">虚拟归属 · 不改磁盘位置</span></h4>
        <div className="fd-gm-list">
          {groups.map((g) => (
            <div className="fd-gm-row" key={g.id}>
              <div className="fd-gm-name">
                <span className={`fd-gm-dot ${g.system ? 'sys' : ''}`} />
                {editGroupId === g.id ? (
                  <input
                    className="fd-gm-input"
                    autoFocus
                    value={editGroupName}
                    onChange={(e) => setEditGroupName(e.target.value)}
                    onBlur={() => {
                      const id = editGroupId
                      const name = editGroupName.trim()
                      setEditGroupId(null)
                      if (name) void run(() => deskGroupRename(id, name), `分组已改名为「${name}」`)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                      if (e.key === 'Escape') setEditGroupId(null)
                    }}
                  />
                ) : (
                  <span>{g.name}</span>
                )}
                {g.system && <span className="fd-gm-tag">系统</span>}
              </div>
              {!g.system && (
                <div className="fd-gm-ops">
                  <button onClick={() => { setEditGroupId(g.id); setEditGroupName(g.name) }}>改名</button>
                  <button className="danger" onClick={() => {
                    const n = entries.filter((e) => e.group_id === g.id).length
                    pendingRestoreAll.current = false
                    pendingDeleteGroup.current = g.id
                    setToastMsg({ text: `确认删除分组「${g.name}」？${n} 个文件转为「未分组」，不会删除文件`, undo: true })
                    if (toastTimer.current) window.clearTimeout(toastTimer.current)
                    toastTimer.current = window.setTimeout(() => setToastMsg(null), 6000)
                  }}>删除</button>
                </div>
              )}
            </div>
          ))}
        </div>
        <button className="fd-outline" onClick={() => openNewGroupSheet()}>+ 新建分组</button>
      </div>

      <div className="fd-set-card">
        <h4>接管规则</h4>
        {([
          ['exclude_shortcuts', '排除快捷方式 .lnk / .url'],
          ['exclude_partial', '排除下载中与 Office 临时文件'],
          ['take_folders', '接管文件夹'],
        ] as const).map(([key, label]) => (
          <div className="fd-set-row" key={key}>
            <span>{label}</span>
            <div className={`fd-switch ${config?.[key] ? 'on' : ''}`} onClick={() => void run(() => deskSetOption(key, !config?.[key]))} />
          </div>
        ))}
      </div>

      <div className="fd-set-card">
        <h4>批量与历史</h4>
        <div className="fd-set-row"><span>暂停接管</span>
          <div className="fd-inline">
            <button onClick={() => void run(() => deskPause(5), '已暂停接管 5 分钟')}>5 分钟</button>
            <button onClick={() => void run(() => deskPause(30), '已暂停接管 30 分钟')}>30 分钟</button>
          </div>
        </div>
        {config?.mode !== 'off' && (
          <div className="fd-set-row"><span>收纳当前桌面</span>
            <button onClick={() => void previewPlan()}>预览计划</button>
          </div>
        )}
        <div className="fd-set-row"><span>全部放回桌面</span>
          <button onClick={() => {
            pendingDeleteGroup.current = null
            pendingRestoreAll.current = true
            setToastMsg({ text: '确认全部放回桌面？请先关闭正在编辑该文件的程序', undo: true })
            if (toastTimer.current) window.clearTimeout(toastTimer.current)
            toastTimer.current = window.setTimeout(() => setToastMsg(null), 6000)
          }}>全部放回</button>
        </div>
      </div>
    </>
  )

  return (
    <div className="fd-root">
      <div className="fd-search-row">
        <input
          className="fd-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索文件名 / 路径…"
        />
      </div>

      <div className="fd-chips">
        {groups.map((g) => {
          const n = g.id === 'g_all' ? entries.length
            : entries.filter((e) => e.group_id === g.id).length
          return (
            <button
              key={g.id}
              className={`fd-chip ${groupFilter === g.id ? 'on' : ''}`}
              onClick={() => setGroupFilter(g.id)}
            >
              {g.name}<span className="fd-cnt">{n}</span>
            </button>
          )
        })}
        <button className="fd-chip add" onClick={() => openNewGroupSheet()} title="新建分组">+ 新建</button>
      </div>

      <div className="fd-chips secondary">
        {TYPE_FILTERS.map((tf) => (
          <button key={tf} className={`fd-chip ${typeFilter === tf ? 'on' : ''}`} onClick={() => setTypeFilter(tf)}>
            {tf}
          </button>
        ))}
      </div>

      <div className="fd-toolbar">
        <span>{visible.length} 项{selected.size ? ` · 已选 ${selected.size}` : ''}</span>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="time">收纳时间</option>
          <option value="custom">自定义排序</option>
          <option value="name">名称</option>
          <option value="size">大小</option>
          <option value="kind">类型</option>
        </select>
      </div>

      {/* 列表内容/选中态/视图切换时重建滚动容器并恢复滚动位置：避免透明 WebView2 复用旧 tile */}
      <div
        key={listKey}
        className={`fd-list ${viewMode === 'grid' ? 'is-grid' : ''} ${dragSortId ? 'is-sorting' : ''}`}
        onClick={() => closePopups()}
        onScroll={(ev) => { listScrollTop.current = ev.currentTarget.scrollTop }}
        ref={(el) => {
          dragListRef.current = el
          if (el) el.scrollTop = listScrollTop.current
        }}
      >
        {loading ? (
          <div className="fd-empty">正在读取收纳目录…</div>
        ) : visible.length === 0 ? (
          <div className="fd-empty">暂无符合条件的文件<br /><small>保存到桌面的新文件会在写入完成后出现在这里</small></div>
        ) : viewMode === 'grid' ? (
          visible.map((e) => (
            <div
              key={e.id}
              data-id={e.id}
              className={`fd-tile ${selected.has(e.id) ? 'sel' : ''} ${dragSortId === e.id ? 'is-drag' : ''} ${
                dropTarget?.id === e.id ? (dropTarget.after ? 'drop-after' : 'drop-before') : ''
              }`}
              onClick={(ev) => handleRowClick(ev, e.id)}
              onDoubleClick={() => void run(() => deskOpenEntry(e.id))}
              onContextMenu={(ev) => showContextMenu(ev, e.id)}
              onPointerDown={(ev) => onRowDragOutPointerDown(ev, e.id)}
              onDragStart={(ev) => ev.preventDefault()}
              title="点左上角方框多选 · 长按或按住拖动拖出文件 · 双击打开"
            >
              <button
                type="button"
                className={`fd-check ${selected.has(e.id) ? 'on' : ''}`}
                title="勾选多选"
                onClick={(ev) => { ev.stopPropagation(); toggleSelect(e.id) }}
              >{selected.has(e.id) ? '✓' : ''}</button>
              <span
                className="fd-grip"
                title="按住拖动排序（可长按 0.26 秒或直接拖动）"
                onPointerDown={(ev) => {
                  if (ev.button !== 0) return
                  ev.preventDefault()
                  ev.stopPropagation()
                  onGripPointerDown(ev, e.id)
                }}
                onClick={(ev) => ev.stopPropagation()}
              >⋮⋮</span>
              <div className="fd-tile-thumb" style={{ background: thumbBg(e) }}>
                {renderThumb(e, true)}
              </div>
              <div className="fd-tile-name" title={e.name}>
                {renameId === e.id ? (
                  <input
                    className="fd-rename"
                    autoFocus
                    value={renameVal}
                    onChange={(ev) => setRenameVal(ev.target.value)}
                    onBlur={() => commitRename(e.id, renameVal)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter') commitRename(e.id, renameVal)
                      if (ev.key === 'Escape') setRenameId(null)
                    }}
                  />
                ) : e.name}
              </div>
              <div className="fd-tile-meta">{sizeText(e.size)}</div>
            </div>
          ))
        ) : (
          visible.map((e) => (
            <div
              key={e.id}
              data-id={e.id}
              className={`fd-row ${selected.has(e.id) ? 'sel' : ''} ${dragSortId === e.id ? 'is-drag' : ''} ${
                dropTarget?.id === e.id ? (dropTarget.after ? 'drop-after' : 'drop-before') : ''
              }`}
              onClick={(ev) => handleRowClick(ev, e.id)}
              onDoubleClick={() => void run(() => deskOpenEntry(e.id))}
              onContextMenu={(ev) => showContextMenu(ev, e.id)}
              onPointerDown={(ev) => onRowDragOutPointerDown(ev, e.id)}
              onDragStart={(ev) => ev.preventDefault()}
              title="点左侧方框多选 · 长按或按住拖动行主体拖出文件 · 按住右侧 ⋮⋮ 拖动排序 · 双击打开"
            >
              <button
                type="button"
                className={`fd-check ${selected.has(e.id) ? 'on' : ''}`}
                title="勾选多选"
                onClick={(ev) => { ev.stopPropagation(); toggleSelect(e.id) }}
              >{selected.has(e.id) ? '✓' : ''}</button>
              <div className="fd-thumb" style={{ background: thumbBg(e) }}>
                {renderThumb(e)}
              </div>
              <div className="fd-info">
                <div className="fd-name">
                  {renameId === e.id ? (
                    <input
                      className="fd-rename"
                      autoFocus
                      value={renameVal}
                      onChange={(ev) => setRenameVal(ev.target.value)}
                      onBlur={() => commitRename(e.id, renameVal)}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter') commitRename(e.id, renameVal)
                        if (ev.key === 'Escape') setRenameId(null)
                      }}
                    />
                  ) : e.name}
                </div>
                <div className="fd-meta">
                  {`${KIND_LABEL[e.kind] ?? '文件'} · ${sizeText(e.size)} · ${e.time}${e.shadow ? ' · 影子模式' : ''}`}
                </div>
              </div>
              <span
                className="fd-grip"
                title="按住拖动排序（可长按 0.26 秒或直接拖动）"
                onPointerDown={(ev) => {
                  if (ev.button !== 0) return
                  ev.preventDefault()
                  ev.stopPropagation()
                  onGripPointerDown(ev, e.id)
                }}
                onClick={(ev) => ev.stopPropagation()}
              >⋮⋮</span>
            </div>
          ))
        )}
      </div>

      {/* 选中操作栏固定在列表底部，不随列表滚动；仅在有选中项时显示 */}
      {selected.size > 0 && (
        <div className="fd-batch">
          <span>已选 {selected.size} 项</span>
          <div className="fd-batch-ops">
            <button
              title="按住拖出：拖入资源管理器/桌面会迁移，拖入微信/QQ 输入框会复制"
              onMouseDown={(e) => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); startDragOut(selectedIds) } }}
            >拖出</button>
            <button onClick={() => restore(selectedIds)}>放回</button>
            <button onClick={() => duplicate(selectedIds)}>复制</button>
            <button onClick={(e) => openGroupPicker(selectedIds, e.clientX, e.clientY)}>分组</button>
            <button className="danger" onClick={() => trash(selectedIds)}>删除</button>
          </div>
        </div>
      )}

      <div className="fd-foot">
        <span>{state?.paused ? '接管已暂停' : `模式：${config?.mode === 'auto' ? '自动收纳' : config?.mode === 'shadow' ? '影子模式' : '仅手动'}`}</span>
        <div>
          {state?.paused && <button onClick={() => void run(() => deskPause(0), '已恢复接管')}>恢复</button>}
          <button onClick={() => void run(() => deskOpenDir())}>打开收纳目录 ↗</button>
          <button onClick={() => { settingsSheet.reset(); onSettingsOpenChange(true) }}>设置</button>
        </div>
      </div>

      {dragEntry && dragGhostPos && createPortal(
        <div
          ref={dragGhostRef}
          className="fd-drag-ghost"
          style={{ transform: `translate3d(${dragGhostPos.x + 14}px, ${dragGhostPos.y + 10}px, 0)` }}
        >
          <span
            className="fd-drag-ghost-tag"
            style={{ background: KIND_COLOR[dragEntry.kind] ?? '#94a3b8' }}
          >{KIND_TAG[dragEntry.kind] ?? 'FILE'}</span>
          <span className="fd-drag-ghost-name">{dragEntry.name}</span>
        </div>,
        portalHost,
      )}

      {createPortal(
        <>
          {toastMsg && (
            <div className="fd-toast">
              <span>{toastMsg.text}</span>
              {toastMsg.undo && pendingDeleteGroup.current && (
                <button onClick={() => {
                  const id = pendingDeleteGroup.current
                  pendingDeleteGroup.current = null
                  setToastMsg(null)
                  if (id) void run(() => deskGroupDelete(id), '分组已删除，组内文件转入「未分组」')
                }}>确认</button>
              )}
              {toastMsg.undo && pendingRestoreAll.current && (
                <button onClick={() => {
                  pendingRestoreAll.current = false
                  setToastMsg(null)
                  void run(() => deskRestoreAll(), '已全部放回桌面')
                }}>确认</button>
              )}
              {toastMsg.undo && !pendingDeleteGroup.current && !pendingRestoreAll.current && (
                <button onClick={() => {
                  setToastMsg(null)
                  void run(() => deskUndoTrash(), '已从回收站恢复')
                }}>撤销</button>
              )}
            </div>
          )}

          {/* 设置底部弹窗（展开/收起动画与主工具待办添加弹窗一致） */}
          {settingsOpen && (
            <div
              className={`sheet-backdrop fd-settings-sheet ${settingsSheet.closing ? 'is-closing' : ''}`}
              style={{ zIndex: 70 }}
              onClick={(e) => { if (e.target === e.currentTarget) settingsSheet.requestClose() }}
            >
              <div className="sheet fd-settings-sheet-body">
                <div className="sheet-grip" />
                <div className="fd-sheet-head">
                  <div className="sheet-title">桌面文件整理设置</div>
                  <button type="button" className="fd-sheet-close" aria-label="关闭设置" onClick={settingsSheet.requestClose}>
                    <X size={16} />
                  </button>
                </div>
                <div className="fd-settings">{settingsList}</div>
              </div>
            </div>
          )}

          {/* 「收纳当前桌面」预览计划底部弹窗 */}
          {plan && (
            <div
              className={`sheet-backdrop fd-plan-sheet ${planSheet.closing ? 'is-closing' : ''}`}
              style={{ zIndex: 80 }}
              onClick={(e) => { if (e.target === e.currentTarget) planSheet.requestClose() }}
            >
              <div className="sheet fd-plan-sheet-body">
                <div className="sheet-grip" />
                <div className="fd-sheet-head">
                  <div className="sheet-title">收纳当前桌面</div>
                  <button type="button" className="fd-sheet-close" aria-label="关闭" onClick={planSheet.requestClose}>
                    <X size={16} />
                  </button>
                </div>
                <div className="fd-plan-head">桌面共 {plan.length} 项，勾选后执行收纳</div>
                <div className="fd-plan-list">
                  {plan.map((p) => (
                    <label key={p.path} className="fd-plan-row">
                      <input type="checkbox" checked={planChecked.has(p.path)} onChange={() => setPlanChecked((prev) => {
                        const next = new Set(prev)
                        if (next.has(p.path)) next.delete(p.path)
                        else next.add(p.path)
                        return next
                      })} />
                      <span>{p.name}</span><small>{sizeText(p.size)}</small>
                    </label>
                  ))}
                </div>
                <div className="fd-plan-ops">
                  <button onClick={planSheet.requestClose}>取消</button>
                  <button className="primary" onClick={() => void run(async () => {
                    const r = await deskExecutePlan(Array.from(planChecked))
                    planSheet.requestClose()
                    if (r.failed.length) {
                      notify(`已收纳 ${r.done} 项；${r.failed.length} 项失败：${r.failed[0]}`)
                    } else {
                      notify(`已收纳 ${r.done} 项到整理页`)
                    }
                  })}>执行收纳</button>
                </div>
              </div>
            </div>
          )}

          {quickNewGroup && (
            <div
              className={`sheet-backdrop fd-group-sheet ${groupSheet.closing ? 'is-closing' : ''}`}
              style={{ zIndex: 90 }}
              onClick={(e) => { if (e.target === e.currentTarget) groupSheet.requestClose() }}
            >
              <div className="sheet fd-group-sheet-body">
                <div className="sheet-grip" />
                <div className="sheet-title">新建虚拟分组</div>
                <div className="fd-hint">分组只记录归属，不改变文件在收纳目录中的实际位置。</div>
                <input
                  className="fd-sheet-input"
                  autoFocus
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void createGroup(newGroupName, newGroupAssignIds)
                    if (e.key === 'Escape') groupSheet.requestClose()
                  }}
                  placeholder="输入分组名称"
                />
                <div className="fd-sheet-ops">
                  <button onClick={groupSheet.requestClose}>取消</button>
                  <button className="primary" onClick={() => void createGroup(newGroupName, newGroupAssignIds)}>创建</button>
                </div>
              </div>
            </div>
          )}

          {menu && (
            <div className="fd-popup" style={{ left: menu.x, top: menu.y }}>
              <button onClick={() => { closePopups(); void run(() => deskOpenEntry(menu.ids[0])) }}>打开</button>
              <button onClick={() => { closePopups(); restore(menu.ids) }}>放回桌面</button>
              <button onClick={() => { closePopups(); deskRevealEntry(menu.ids[0]).catch((e) => notify(String(e))) }}>在资源管理器中定位</button>
              <div className="fd-sep" />
              <button disabled={menu.ids.length > 1} onClick={() => {
                const id = menu.ids[0]
                const e = entries.find((x) => x.id === id)
                closePopups()
                if (e) startRename(id, e.name)
              }}>重命名 <kbd>F2</kbd></button>
              <button onClick={() => { closePopups(); duplicate(menu.ids) }}>复制一份（副本仍在整理页） <kbd>Ctrl+D</kbd></button>
              <button onClick={() => { closePopups(); void run(() => deskCopyPath(menu.ids), '已复制文件路径') }}>复制文件路径</button>
              <button onClick={() => { closePopups(); void run(() => deskCopyFiles(menu.ids), menu.ids.length > 1 ? `已复制 ${menu.ids.length} 个文件` : '已复制该文件') }}>复制文件对象</button>
              <div className="fd-sep" />
              <button onClick={() => openGroupPicker(menu.ids, menu.clientX ?? 0, menu.clientY ?? 0)}>移到分组…</button>
              <button className="danger" onClick={() => { closePopups(); trash(menu.ids) }}>移到回收站 <kbd>Del</kbd></button>
            </div>
          )}

          {groupPicker && (
            <div className="fd-popup" style={{ left: groupPicker.x, top: groupPicker.y }}>
              <div className="fd-popup-title">移到分组（虚拟归属）</div>
              {groups.filter((g) => !SYSTEM_GROUP_IDS.includes(g.id)).map((g) => (
                <button key={g.id} onClick={() => pickGroup(groupPicker.ids, g.id)}>
                  <span>{g.name}</span>
                  <small>{entries.filter((e) => e.group_id === g.id).length} 项</small>
                </button>
              ))}
              {groups.some((g) => g.id === 'g_ungrouped') && (
                <button onClick={() => pickGroup(groupPicker.ids, 'g_ungrouped')}>未分组</button>
              )}
              <div className="fd-sep" />
              <button className="primary" onClick={() => openNewGroupSheet(groupPicker.ids)}>+ 新建分组并移入</button>
            </div>
          )}
        </>,
        portalHost,
      )}
    </div>
  )
}
