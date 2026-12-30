// 通用快捷键录入字段(2026-10-23 抽出,供截图设置与窗口设置共用)。
//
// 交互逻辑(与截图快捷键文本框完全一致):
// - 非编辑态:置灰只读文本框,显示当前快捷键(键盘缩写),双击进入编辑;
// - 编辑态:窗口级捕获按键录制组合键,Esc = 取消编辑;右侧 ✓ 保存 / ✕ 取消,
//   点 ✓ 才把新值交给 onCommit 生效;
// - 录入过程不拦截、不标红；点 ✓ 保存时才通过 conflictFor 做冲突校验。
// - 保存结果统一走 onToast(与设置页 toast 样式 / 位置 / 自动关闭一致)。
import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Check, Eraser, X } from 'lucide-react'
import { VipBadge } from './VipBadge'
import { isMac } from './platformCapabilities'
import { t } from './i18n'

// 录入期总闸：全局热键由 Rust RegisterHotKey 在系统级分发，前端 preventDefault 拦不住。
// 任意快捷键字段进入编辑态即暂停全部全局热键动作，保存/取消/卸载后恢复；计数避免多字段交错。
let editingFields = 0
function syncShortcutPause() {
  void invoke('set_global_shortcuts_paused', { paused: editingFields > 0 }).catch(() => {
    /* 非 Tauri 环境忽略 */
  })
}

// 单独的修饰键(不作为组合主键)。
const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
])

/** Tauri 快捷键串 → 键盘缩写展示。
 *  Mac 下 CommandOrControl / Command / Meta → ⌘,Alt → ⌥;Windows 维持 Ctrl / Alt。
 *  注册逻辑不变(ShortcutField 已用 CommandOrControl 兼容)。 */
export function displayShortcut(raw: string): string {
  const mac = isMac()
  const MAP: Record<string, string> = {
    commandorcontrol: mac ? '⌘' : 'Ctrl',
    cmdorctrl: mac ? '⌘' : 'Ctrl',
    control: 'Ctrl',
    ctrl: 'Ctrl',
    command: mac ? '⌘' : 'Win',
    cmd: mac ? '⌘' : 'Win',
    meta: mac ? '⌘' : 'Win',
    super: mac ? '⌘' : 'Win',
    alt: mac ? '⌥' : 'Alt',
    option: mac ? '⌥' : 'Alt',
    shift: 'Shift',
    escape: 'Esc',
    esc: 'Esc',
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
  }
  return raw
    .split('+')
    .map((t) => MAP[t.trim().toLowerCase()] ?? t.trim())
    .join(' + ')
}

export function ShortcutField({
  label,
  value,
  onCommit,
  conflictFor,
  onToast,
  /** 会员专属锁定:非会员时文本框显示为空、双击触发 onLocked 而非进入编辑。 */
  locked = false,
  /** 锁定态双击回调(弹会员提示),由父组件传入。 */
  onLocked,
  /** 是否在标签右侧显示 VIP 角标。 */
  vip = false,
  /** 允许留空:编辑态提供「清空」按钮,空值不拦截冲突校验。 */
  allowEmpty = false,
}: {
  label: string
  value: string
  /** 保存时调用,传入用户录制得到的快捷键串(已 trim);清空时传 ''。 */
  onCommit: (v: string) => void | Promise<void>
  /** 点 ✓ 保存时调用，返回冲突原因字符串,无冲突返回 null。 */
  conflictFor?: (draft: string) => string | null
  /** 保存结果提示(成功 / 失败)。 */
  onToast?: (kind: 'ok' | 'err', text: string) => void
  /** 会员专属锁定:非会员时文本框显示为空、双击触发 onLocked 而非进入编辑。 */
  locked?: boolean
  /** 锁定态双击回调(弹会员提示),由父组件传入。 */
  onLocked?: () => void
  /** 是否在标签右侧显示 VIP 角标。 */
  vip?: boolean
  /** 允许留空:编辑态提供「清空」按钮,空值不拦截冲突校验。 */
  allowEmpty?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  // 录制中的实时预览(按下修饰键时逐步显示,如 "Ctrl+Shift+…")
  const [preview, setPreview] = useState<string[]>([])
  const previewRef = useRef<string[]>([])
  const editingRef = useRef(false)
  // 冲突校验仅在点 ✓ 保存时执行，录入过程中不标红、不打断输入。
  const [conflict, setConflict] = useState<string | null>(null)

  const beginEdit = useCallback(() => {
    if (editingRef.current) return
    editingRef.current = true
    editingFields += 1
    syncShortcutPause()
  }, [])

  const endEdit = useCallback(() => {
    if (!editingRef.current) return
    editingRef.current = false
    editingFields = Math.max(0, editingFields - 1)
    syncShortcutPause()
  }, [])

  // 组件卸载时若仍处于编辑态，必须释放总闸，避免全局快捷键永久失效。
  useEffect(() => () => endEdit(), [endEdit])

  const startEdit = useCallback(() => {
    beginEdit()
    setDraft(value)
    setConflict(null)
    setEditing(true)
  }, [beginEdit, value])

  const cancelEdit = useCallback(() => {
    setEditing(false)
    setPreview([])
    setConflict(null)
    previewRef.current = []
  }, [])

  const stopEdit = useCallback(() => {
    cancelEdit()
    endEdit()
  }, [cancelEdit, endEdit])

  const commitValue = useCallback(async (next: string) => {
    const trimmed = next.trim()
    const err = conflictFor && !(allowEmpty && !trimmed) ? conflictFor(trimmed) : null
    if (err) {
      setConflict(err)
      onToast?.('err', err)
      return
    }
    setConflict(null)
    const changed = trimmed !== value
    cancelEdit()
    try {
      // 保持总闸开启直到新键注册完成，避免提交瞬间触发热键。
      if (changed) await onCommit(trimmed)
    } finally {
      endEdit()
    }
  }, [allowEmpty, conflictFor, value, cancelEdit, endEdit, onCommit, onToast])

  const commit = useCallback(() => { void commitValue(draft) }, [commitValue, draft])

  // 编辑态:窗口级捕获按键录制组合键(Esc = 取消编辑)。
  useEffect(() => {
    if (!editing) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        stopEdit()
        return
      }
      const mods: string[] = []
      if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl')
      if (e.altKey) mods.push('Alt')
      if (e.shiftKey) mods.push('Shift')
      if (MODIFIER_KEYS.has(e.key)) {
        // 只按了修饰键:仅更新预览,等待主键
        previewRef.current = mods
        setPreview(mods)
        return
      }
      let key = e.key
      if (key === ' ') key = 'Space'
      else if (key === 'ArrowUp') key = 'Up'
      else if (key === 'ArrowDown') key = 'Down'
      else if (key === 'ArrowLeft') key = 'Left'
      else if (key === 'ArrowRight') key = 'Right'
      else if (key.length === 1) key = key.toUpperCase()
      setDraft([...mods, key].join('+'))
      setConflict(null)
      previewRef.current = []
      setPreview([])
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [editing, stopEdit])

  if (!editing) {
    return (
      <div className="shot-shortcut-row">
        <span className="shot-shortcut-label">
          {label}
          {vip ? <VipBadge /> : null}
        </span>
        <input
          type="text"
          className="shot-shortcut-text is-stored"
          value={locked ? '' : displayShortcut(value)}
          placeholder={locked ? t('shortcut.vipOnly') : allowEmpty && !value ? '未设置' : undefined}
          readOnly
          title={locked ? t('shortcut.vipLocked') : t('shortcut.dblClickEdit')}
          onDoubleClick={locked ? () => onLocked?.() : startEdit}
        />
      </div>
    )
  }

  const display =
    preview.length > 0 ? `${preview.join('+')}+…` : displayShortcut(draft) || t('shortcut.pressKeys')

  return (
    <div className="shot-shortcut-row">
      <span className="shot-shortcut-label">{label}</span>
      <span className={`shot-shortcut ${conflict ? 'is-conflict' : ''}`}>
        <span className="shot-shortcut-edit">
          <input
            type="text"
            className={`shot-shortcut-text ${conflict ? 'is-conflict' : ''}`}
            value={display}
            readOnly
            placeholder={t('shortcut.pressKeys')}
          />
          {allowEmpty && (
            <button
              type="button"
              className="shot-edit-btn"
              title="清空快捷键（不设置）"
              onClick={() => void commitValue('')}
            >
              <Eraser size={14} />
            </button>
          )}
          <button
            type="button"
            className="shot-edit-btn is-save"
            title={t('common.save')}
            onClick={commit}
          >
            <Check size={14} />
          </button>
          <button type="button" className="shot-edit-btn" title={t('common.cancel')} onClick={stopEdit}>
            <X size={14} />
          </button>
        </span>
        {conflict ? <em className="shot-shortcut-err">{conflict}</em> : null}
      </span>
    </div>
  )
}
