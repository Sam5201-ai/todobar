/**
 * 富文本编辑器（会议纪要会议内容 / 会议问题共用）。
 *
 * - 复用 utils/richtext.tsx 的 @@RICH@@ 存储与白名单净化，零新依赖；
 * - 工具行：加粗/倾斜/下划线/删除线/字体颜色/项目符号/编号/标题/字号/清理格式；
 * - Enter 直接换行，Ctrl/Cmd+Enter 触发可选提交回调；IME 组合态不拦截；
 * - 高度可拖拽拉伸（CSS resize: vertical），字数不设上限。
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AArrowDown,
  AArrowUp,
  Bold,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  RemoveFormatting,
  Strikethrough,
  Underline,
} from 'lucide-react'
import './RichTextEditor.css'
import { useI18n } from '../i18n'
import {
  hasRichMarkup,
  isRichText,
  RICH_PREFIX,
  sanitizeRichHtml,
} from './richtext'

export interface RichTextEditorProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
  minHeight?: number
  onSubmitShortcut?: () => void
}

function readEditorHtml(editor: HTMLDivElement): string {
  const raw = editor.innerHTML
  const plain = editor.innerText
  return hasRichMarkup(raw) ? RICH_PREFIX + sanitizeRichHtml(raw) : plain
}

function writeEditorHtml(editor: HTMLDivElement, value: string): void {
  if (isRichText(value)) {
    editor.innerHTML = sanitizeRichHtml(value.slice(RICH_PREFIX.length))
  } else {
    editor.textContent = value
  }
}

export function RichTextEditor({
  value,
  onChange,
  placeholder = '',
  ariaLabel,
  minHeight,
  onSubmitShortcut,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null)
  const { t } = useI18n()
  const [empty, setEmpty] = useState(true)

  // 外部 value 变化时同步进编辑器；正在聚焦时不覆盖，避免打断光标与输入法。
  useEffect(() => {
    const ed = editorRef.current
    if (!ed || document.activeElement === ed) return
    writeEditorHtml(ed, value)
    setEmpty((ed.innerText ?? '').trim() === '')
  }, [value])

  const sync = useCallback(() => {
    const ed = editorRef.current
    if (!ed) return
    setEmpty((ed.innerText ?? '').trim() === '')
    onChange(readEditorHtml(ed))
  }, [onChange])

  const fmt = useCallback(
    (cmd: string, val?: string) => {
      const ed = editorRef.current
      if (!ed) return
      // 保存选区 → focus → 恢复选区 → 执行命令（避免 focus 折叠选区导致格式落空）。
      const sel = window.getSelection()
      let saved: Range | null = null
      if (sel && sel.rangeCount > 0 && ed.contains(sel.anchorNode)) {
        saved = sel.getRangeAt(0).cloneRange()
      }
      ed.focus()
      if (saved && sel) {
        sel.removeAllRanges()
        sel.addRange(saved)
      }
      // 字号与清除格式对折叠光标无即时可见效果，自动作用于整篇内容；
      // 已选中文本时仍只作用于选区。
      const wholeContent = cmd === 'fontSize' || cmd === 'removeFormat'
      if (wholeContent && sel) {
        if (sel.isCollapsed || !ed.contains(sel.anchorNode)) {
          const r = document.createRange()
          r.selectNodeContents(ed)
          sel.removeAllRanges()
          sel.addRange(r)
        }
      }
      document.execCommand('styleWithCSS', false, 'true')
      document.execCommand(cmd, false, val)
      // removeFormat 不清除 formatBlock 标题，额外把标题降回正文。
      if (cmd === 'removeFormat' && ed.querySelector('h1,h2,h3,h4')) {
        document.execCommand('formatBlock', false, 'div')
      }
      sync()
    },
    [sync],
  )

  const btn = (icon: ReactNode, cmd: string, val?: string, title?: string) => (
    <button
      type="button"
      className="rte-btn"
      title={title}
      aria-label={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => fmt(cmd, val)}
    >
      {icon}
    </button>
  )

  return (
    <div className="rte-wrap">
      <div className="rte-toolbar" role="toolbar" aria-label={ariaLabel ?? t('rte.toolbar')}>
        {btn(<Bold size={14} />, 'bold', undefined, t('rte.bold'))}
        {btn(<Italic size={14} />, 'italic', undefined, t('rte.italic'))}
        {btn(<Underline size={14} />, 'underline', undefined, t('rte.underline'))}
        {btn(<Strikethrough size={14} />, 'strikeThrough', undefined, t('rte.strike'))}
        <input
          type="color"
          className="rte-color"
          aria-label={t('rte.color')}
          title={t('rte.color')}
          defaultValue="#d93025"
          onMouseDown={(e) => e.preventDefault()}
          onChange={(e) => fmt('foreColor', e.target.value)}
        />
        <span className="rte-sep" aria-hidden="true" />
        {btn(<List size={14} />, 'insertUnorderedList', undefined, t('rte.bullet'))}
        {btn(<ListOrdered size={14} />, 'insertOrderedList', undefined, t('rte.number'))}
        <span className="rte-sep" aria-hidden="true" />
        {btn(<Heading3 size={14} />, 'formatBlock', 'h3', t('rte.heading'))}
        {btn(<Pilcrow size={14} />, 'formatBlock', 'p', t('rte.paragraph'))}
        {/* execCommand('fontSize') 只接受 1-7 传统字号，传 'small'/'x-large' 会被忽略 */}
        {btn(<AArrowDown size={15} />, 'fontSize', '2', t('rte.sizeSmall'))}
        {btn(<AArrowUp size={15} />, 'fontSize', '5', t('rte.sizeLarge'))}
        <span className="rte-sep" aria-hidden="true" />
        {btn(<RemoveFormatting size={14} />, 'removeFormat', undefined, t('rte.clearFormat'))}
      </div>
      <div
        ref={editorRef}
        className="rte-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        data-placeholder={placeholder}
        data-empty={empty ? 'true' : 'false'}
        style={minHeight ? { minHeight } : undefined}
        onInput={sync}
        onBlur={sync}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onSubmitShortcut?.()
          }
        }}
      />
    </div>
  )
}
