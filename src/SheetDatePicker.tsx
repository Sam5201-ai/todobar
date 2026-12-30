/**
 * 自绘月历弹层(处理日期用):替代原生 <input type="date"> 的 showPicker。
 * 原生日历由 WebView2 定位,输入框贴近窗口右缘时弹窗会被截断;自绘弹层用
 * fixed 定位并按可视区翻转/收拢,保证完整展示。
 * 从 App.tsx 抽出,供待办页与「会议纪要 → 会议待办」弹窗共用。
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from './i18n'

const WEEKDAY_SHORT_KEYS = [
  'weekday.short.sun',
  'weekday.short.mon',
  'weekday.short.tue',
  'weekday.short.wed',
  'weekday.short.thu',
  'weekday.short.fri',
  'weekday.short.sat',
] as const

function parseDayKey(key: string): Date {
  return new Date(`${key}T00:00:00`)
}

function popPortalHost(): HTMLElement {
  return document.querySelector('.workspace') ?? document.body
}

export function SheetDatePicker({
  value,
  min,
  onChange,
  ariaLabel,
  portalToBody = false,
}: {
  /** YYYY-MM-DD 或 ''(未选)。 */
  value: string
  /** 早于该日期的格子禁用(可选)。 */
  min?: string
  onChange: (v: string) => void
  ariaLabel: string
  /** 挂在 document.body（小视口/居中弹窗内避免被父级 stacking context 遮挡）。 */
  portalToBody?: boolean
}) {
  const [open, setOpen] = useState(false)
  /** 日历视图所显示的年月(与选中值解耦,翻页不改变选择)。 */
  const [view, setView] = useState(() => {
    const base = value ? parseDayKey(value) : new Date()
    return { y: base.getFullYear(), m: base.getMonth() }
  })
  const [pos, setPos] = useState({ left: 0, top: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  const keyOf = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

  const openPop = () => {
    const base = value ? parseDayKey(value) : new Date()
    setView({ y: base.getFullYear(), m: base.getMonth() })
    const r = btnRef.current?.getBoundingClientRect()
    if (r) {
      const popW = 248
      const popH = 296
      // 右缘放不下则整体左移;优先下方,下方不够则翻转到上方,上下都不够则夹在可视区内
      const left = Math.max(8, Math.min(r.left, window.innerWidth - popW - 8))
      const below = r.bottom + 6
      const above = r.top - popH - 6
      const top =
        below + popH <= window.innerHeight - 8
          ? below
          : above >= 8
            ? above
            : Math.max(8, Math.min(window.innerHeight - popH - 8, above))
      setPos({ left, top })
    }
    setOpen(true)
  }

  // 点击弹层/输入框以外区域或按 Esc 关闭
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!popRef.current?.contains(target) && !btnRef.current?.contains(target)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // 42 格月历(周日起始,与表头 WEEKDAY_SHORT_KEYS 日→六一致),前后用相邻月份补齐
  const firstDow = new Date(view.y, view.m, 1).getDay() // 周日=0
  const cells: Date[] = []
  for (let i = 0; i < 42; i++) {
    cells.push(new Date(view.y, view.m, 1 - firstDow + i))
  }
  const todayKey = keyOf(new Date())

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className="sheet-dpop-input"
        onClick={openPop}
        aria-label={ariaLabel}
        data-open={open || undefined}
      >
        <span className={value ? undefined : 'is-placeholder'}>
          {value ? value.replaceAll('-', '/') : t('datePick.placeholder')}
        </span>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <rect x="3" y="4.5" width="14" height="12.5" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M3 8.4h14" stroke="currentColor" strokeWidth="1.6" />
          <path d="M6.8 2.8v3M13.2 2.8v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div className="sheet-dpop" ref={popRef} style={{ left: pos.left, top: pos.top }} role="dialog" aria-label={t('datePick.placeholder')}>
            <div className="sheet-dpop-head">
              <button
                type="button"
                onClick={() => setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { ...v, m: v.m - 1 }))}
                aria-label={t('month.prevAria')}
              >
                ‹
              </button>
              <span className="sheet-dpop-title">
                {t('date.monthYear', { year: view.y, month: view.m + 1 })}
              </span>
              <button
                type="button"
                onClick={() => setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { ...v, m: v.m + 1 }))}
                aria-label={t('month.nextAria')}
              >
                ›
              </button>
            </div>
            <div className="sheet-dpop-grid">
              {WEEKDAY_SHORT_KEYS.map((w) => (
                <span key={w} className="sheet-dpop-wd">
                  {t(w)}
                </span>
              ))}
              {cells.map((d) => {
                const k = keyOf(d)
                const inMonth = d.getMonth() === view.m
                const disabled = min ? k < min : false
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={disabled}
                    className={[
                      'sheet-dpop-day',
                      inMonth ? '' : 'is-out',
                      k === todayKey ? 'is-today' : '',
                      k === value ? 'is-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => {
                      onChange(k)
                      setOpen(false)
                    }}
                  >
                    {d.getDate()}
                  </button>
                )
              })}
            </div>
          </div>,
          portalToBody ? document.body : popPortalHost(),
        )}
    </>
  )
}

/** 本地时区 YYYY-MM-DD（与 App.tsx dayKeyOf 一致）。 */
export function localDayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** ISO → 本地 YYYY-MM-DD；无效值返回 null。 */
export function dayKeyOfIsoLocal(iso?: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : localDayKeyOf(d)
}
