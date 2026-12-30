/** 全局快捷键统一守卫（待办设置页 / 桌面文件整理设置弹窗共用）。
 *
 * 双层防御：
 * 1. 静态禁用：RegisterHotKey 只能探测「被其他进程全局独占注册」的热键，
 *    探测不到 Ctrl+C / Ctrl+V / Ctrl+S 这类由当前焦点窗口消费的编辑快捷键，
 *    但它们一旦注册成全局热键就会劫持日常复制/粘贴，必须静态拦截。
 * 2. 注册即探测：Rust 侧 global_shortcut().on_shortcut() 注册失败时提示「可能已被系统或其他程序占用」。
 *
 * 空字符串表示不注册快捷键，属合法状态（不清空存量用户配置）。
 */

import type { SidebarSettings } from './sidebarSettings'

export const SHORTCUT_RESERVED = [
  'CommandOrControl+Shift+Escape',
  'Control+Alt+Delete',
  'CommandOrControl+Alt+Delete',
  'CommandOrControl+Escape',
  'Alt+F4',
  'Alt+Tab',
  'Control+Alt+Tab',
  'Super+L',
  'Super+D',
  'Super+E',
  'Super+R',
  'Super+Tab',
]

const MOD_TOKENS = new Set([
  'commandorcontrol', 'cmdorctrl', 'control', 'ctrl', 'command', 'cmd',
  'alt', 'shift', 'super', 'meta', 'win',
])
const CTRL_TOKENS = new Set(['commandorcontrol', 'cmdorctrl', 'control', 'ctrl', 'command', 'cmd'])
const WIN_TOKENS = new Set(['super', 'meta', 'win'])

export function normalizeShortcut(v: string): string {
  return v.replace(/\s+/g, '').toLowerCase()
}

/** 仅 Ctrl/Cmd 或 Win + 一个主键：几乎必然与系统/常用软件的编辑快捷键冲突。 */
export function isCommonAppShortcut(draft: string): boolean {
  const parts = draft.split('+').map((p) => p.trim().toLowerCase()).filter(Boolean)
  if (parts.length < 2) return false
  const main = parts[parts.length - 1]
  if (MOD_TOKENS.has(main)) return false
  const mods = parts.slice(0, -1)
  const hasCtrl = mods.some((m) => CTRL_TOKENS.has(m))
  const hasWin = mods.some((m) => WIN_TOKENS.has(m))
  const hasAltOrShift = mods.some((m) => m === 'alt' || m === 'shift')
  return (hasCtrl || hasWin) && !hasAltOrShift
}

/** 静态禁用判定：命中系统保留键或高频编辑键即返回原因，否则 null。 */
export function unsafeShortcutReason(draft: string): string | null {
  const v = draft.trim()
  if (!v) return null
  const n = normalizeShortcut(v)
  if (SHORTCUT_RESERVED.some((r) => normalizeShortcut(r) === n)) {
    return '与系统保留快捷键冲突'
  }
  if (isCommonAppShortcut(v)) {
    return '与系统或常用软件快捷键冲突（请加 Alt 或 Shift 等修饰键）'
  }
  return null
}

export function hasMainKey(draft: string): boolean {
  const main = draft.split('+').pop()?.trim().toLowerCase() ?? ''
  return Boolean(main) && !MOD_TOKENS.has(main)
}

export type ShortcutOwner =
  | 'openWindow'
  | 'note'
  | 'clipboard'
  | 'archive'
  | 'quickNote'
  | 'fileDeskOpen'
  | 'fileDeskSweep'
  | 'shot'
  | 'pin'
  | 'exit'
  | 'backupToggle'

export type ShortcutEntry = { owner: ShortcutOwner; value: string; name: string }

type SettingsSlice = Pick<
  SidebarSettings,
  | 'toggleWindowShortcut'
  | 'noteShortcut'
  | 'clipboardShortcut'
  | 'archiveShortcut'
  | 'quickNoteShortcut'
  | 'fileDeskOpenShortcut'
  | 'fileDeskSweepShortcut'
>
type ScreenshotSlice = { shotShortcut: string; pinShortcut: string; exitShortcut: string }

export const EMPTY_SCREENSHOT_SHORTCUTS: ScreenshotSlice = {
  shotShortcut: '',
  pinShortcut: '',
  exitShortcut: '',
}

/** 汇总工具内全部全局快捷键，供所有设置页做一致性查重。 */
export function collectShortcutOwners(
  settings: SettingsSlice,
  shot: ScreenshotSlice = EMPTY_SCREENSHOT_SHORTCUTS,
): ShortcutEntry[] {
  return [
    { owner: 'openWindow', value: settings.toggleWindowShortcut, name: '打开 / 关闭窗口' },
    { owner: 'backupToggle', value: 'CommandOrControl+Alt+T', name: '备用呼出窗口' },
    { owner: 'note', value: settings.noteShortcut, name: '新建便利签' },
    { owner: 'clipboard', value: settings.clipboardShortcut, name: '打开剪贴板' },
    { owner: 'archive', value: settings.archiveShortcut, name: '打开归档' },
    { owner: 'quickNote', value: settings.quickNoteShortcut, name: '新建随手记' },
    { owner: 'fileDeskOpen', value: settings.fileDeskOpenShortcut, name: '打开桌面文件整理页面' },
    { owner: 'fileDeskSweep', value: settings.fileDeskSweepShortcut, name: '收纳当前桌面' },
    { owner: 'shot', value: shot.shotShortcut, name: '截图' },
    { owner: 'pin', value: shot.pinShortcut, name: '贴图' },
    { owner: 'exit', value: shot.exitShortcut, name: '退出全屏' },
  ]
}

/** 统一冲突校验：空值合法；静态禁用 → 工具内查重 → 主键检查。 */
export function checkGlobalShortcutConflict(
  draft: string,
  owners: ShortcutEntry[],
  exclude?: ShortcutOwner,
): string | null {
  if (!draft.trim()) return null
  const staticErr = unsafeShortcutReason(draft)
  if (staticErr) return staticErr
  const n = normalizeShortcut(draft)
  const hit = owners.find(
    (o) => o.owner !== exclude && o.value && normalizeShortcut(o.value) === n,
  )
  if (hit) return `与「${hit.name}」快捷键重复`
  if (!hasMainKey(draft)) return '需要包含一个主键'
  return null
}
