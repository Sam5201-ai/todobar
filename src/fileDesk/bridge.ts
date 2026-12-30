/** 桌面文件整理 Rust 命令桥。所有命令在 Rust 侧按 id 查表，不接受任意路径。 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type DeskGroup = {
  id: string
  name: string
  system: boolean
}

export type DeskConfig = {
  enabled: boolean
  mode: 'shadow' | 'auto' | 'off'
  dir: string
  exclude_shortcuts: boolean
  exclude_partial: boolean
  take_folders: boolean
  quiet_secs: number
  paused_until: number
  groups: DeskGroup[]
  schedule_mode: 'realtime' | 'interval' | 'daily'
  interval_secs: number
  daily_times: string[]
  catch_up: boolean
  last_daily_fire: string
}

export type DeskEntry = {
  id: string
  name: string
  kind: string
  size: number
  time: string
  group_id: string
  origin: string
  stored: string
  shadow: boolean
  state: string
  /** 图片缩略图 data URL，由 Rust get_state 随条目一并下发 */
  thumb?: string
}

export type DeskOp = {
  id: string
  op: string
  origin: string
  stored: string
  status: string
  ts: number
  tmp?: string | null
}

export type DeskState = {
  config: DeskConfig
  entries: DeskEntry[]
  recent: DeskOp[]
  desktop_dir: string
  paused: boolean
}

export type DeskPlanItem = {
  name: string
  path: string
  size: number
  kind: string
}

export type DeskPlanExecResult = {
  done: number
  failed: string[]
}

export const CHANGED_EVENT = 'file-desk://changed'
export const DRAG_END_EVENT = 'file-desk://drag-end'

// OLE 拖拽期间暂停 48ms 点击穿透轮询；结束后无条件恢复（事件 + 超时双保险）。
let dragOutActive = false
export const isDragOutActive = () => dragOutActive
export const setDragOutActive = (v: boolean) => { dragOutActive = v }

// 列表 / 缩略图视图模式：标题栏按钮与页面共享，持久化到 localStorage。
export type FileDeskViewMode = 'list' | 'grid'
const VIEW_MODE_KEY = 'todobar.fileDesk.viewMode.v1'
const viewModeListeners = new Set<() => void>()
let viewModeCache: FileDeskViewMode | null = null
function readViewMode(): FileDeskViewMode {
  if (viewModeCache) return viewModeCache
  try {
    const v = localStorage.getItem(VIEW_MODE_KEY)
    viewModeCache = v === 'grid' ? 'grid' : 'list'
  } catch {
    viewModeCache = 'list'
  }
  return viewModeCache
}
export const getFileDeskViewMode = (): FileDeskViewMode => readViewMode()
export const subscribeFileDeskViewMode = (cb: () => void): (() => void) => {
  viewModeListeners.add(cb)
  return () => { viewModeListeners.delete(cb) }
}
export const setFileDeskViewMode = (v: FileDeskViewMode): void => {
  if (readViewMode() === v) return
  viewModeCache = v
  try { localStorage.setItem(VIEW_MODE_KEY, v) } catch { /* 忽略 */ }
  viewModeListeners.forEach((cb) => cb())
}

export function deskGetState(): Promise<DeskState> {
  return invoke('file_desk_get_state')
}
export function deskSetEnabled(enabled: boolean): Promise<void> {
  return invoke('file_desk_set_enabled', { enabled })
}
export function deskSetMode(mode: DeskConfig['mode']): Promise<void> {
  return invoke('file_desk_set_mode', { mode })
}
export function deskSetSchedule(
  mode: DeskConfig['schedule_mode'],
  intervalSecs: number,
  dailyTimes: string[],
  catchUp: boolean,
): Promise<void> {
  return invoke('file_desk_set_schedule', {
    mode, intervalSecs, dailyTimes, catchUp,
  })
}
export function deskSetDir(path: string): Promise<string> {
  return invoke('file_desk_set_dir', { path })
}
export function deskSetOption(key: string, value: boolean): Promise<void> {
  return invoke('file_desk_set_option', { key, value })
}
export function deskPause(minutes: number): Promise<void> {
  return invoke('file_desk_pause', { minutes })
}
export function deskGroupCreate(name: string): Promise<string> {
  return invoke('file_desk_group_create', { name })
}
export function deskGroupRename(id: string, name: string): Promise<void> {
  return invoke('file_desk_group_rename', { id, name })
}
export function deskGroupDelete(id: string): Promise<void> {
  return invoke('file_desk_group_delete', { id })
}
export function deskEntryGroup(ids: string[], group_id: string): Promise<number> {
  return invoke('file_desk_entry_group', { ids, groupId: group_id })
}
export function deskReorder(orderedIds: string[]): Promise<void> {
  return invoke('file_desk_reorder', { orderedIds })
}
export function applyFileDeskOpenShortcut(shortcut: string): Promise<void> {
  return invoke('register_file_desk_open_shortcut', { shortcut })
}
export function applyFileDeskSweepShortcut(shortcut: string): Promise<void> {
  return invoke('register_file_desk_sweep_shortcut', { shortcut })
}
export const FILE_DESK_OPEN_TRIGGER = 'file-desk-open-trigger'
export const FILE_DESK_SWEEP_TRIGGER = 'file-desk-sweep-trigger'
export function deskRenameEntry(id: string, name: string): Promise<string> {
  return invoke('file_desk_rename_entry', { id, name })
}
export function deskDuplicate(ids: string[]): Promise<number> {
  return invoke('file_desk_duplicate', { ids })
}
export function deskTrash(ids: string[]): Promise<number> {
  return invoke('file_desk_trash', { ids })
}
export function deskUndoTrash(): Promise<number> {
  return invoke('file_desk_undo_trash')
}
export function deskRestore(ids: string[]): Promise<number> {
  return invoke('file_desk_restore', { ids })
}
export function deskRestoreAll(): Promise<number> {
  return invoke('file_desk_restore_all')
}
export function deskOpenEntry(id: string): Promise<void> {
  return invoke('file_desk_open_entry', { id })
}
export function deskOpenDir(): Promise<void> {
  return invoke('file_desk_open_dir')
}
export function deskRevealEntry(id: string): Promise<void> {
  return invoke('file_desk_reveal_entry', { id })
}
export function deskCopyPath(ids: string[]): Promise<void> {
  return invoke('file_desk_copy_path', { ids })
}
export function deskCopyFiles(ids: string[]): Promise<void> {
  return invoke('file_desk_copy_files', { ids })
}
export function deskDragOut(ids: string[]): Promise<void> {
  return invoke('file_desk_drag_out', { ids })
}
export function deskPlanCurrentDesktop(): Promise<DeskPlanItem[]> {
  return invoke('file_desk_plan_current_desktop')
}
export function deskExecutePlan(paths: string[]): Promise<DeskPlanExecResult> {
  return invoke('file_desk_execute_plan', { ids: paths })
}
export function deskThumbnail(path: string): Promise<string> {
  return invoke('file_desk_thumbnail', { path })
}
export function deskLogFrontend(msg: string): void {
  void invoke('file_desk_log_frontend', { msg }).catch(() => undefined)
}

/** 统一的变更订阅，返回 unlisten；按项目纪律在 useEffect 中配合 cancelled 使用。 */
export function onDeskChanged(cb: () => void): Promise<() => void> {
  return listen(CHANGED_EVENT, cb)
}

export function onDragEnd(cb: () => void): Promise<() => void> {
  return listen(DRAG_END_EVENT, cb)
}
