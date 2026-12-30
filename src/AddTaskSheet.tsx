/**
 * 待办添加/编辑底部弹窗（从 App.tsx 抽出，待办页与「会议纪要 → 会议待办」共用）。
 * 字段与交互保持完全一致：主标题 + 最多三层子任务 + 重复规则 + 跳过节假日。
 * 会议纪要场景额外开启「起止完成日期」（仅不重复时出现，默认当日）。
 */

import { useCallback, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { FREE_DAILY_TASK_LIMIT } from './account'
import { useAccount } from './membership'
import { useI18n } from './i18n'
import { SheetDatePicker, localDayKeyOf } from './SheetDatePicker'
import type { Recurrence } from './types'

export type DraftNode = { key: number; title: string; children: DraftNode[] }
export type DueRange = { start: string; end: string }

const WEEKDAY_KEYS = [
  'weekday.sun',
  'weekday.mon',
  'weekday.tue',
  'weekday.wed',
  'weekday.thu',
  'weekday.fri',
  'weekday.sat',
] as const

export function useSheetClose(onClose: () => void) {
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const requestClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    window.setTimeout(onClose, 190)
  }, [onClose])
  return { closing, requestClose }
}

export function AddTaskSheet({
  dateLabel,
  titleLabel,
  subtitle,
  initialTitle = '',
  initialSubs = [],
  initialRecurrence = null,
  initialDueRange = null,
  showDueRange = false,
  dueRangeLabel,
  elevated = false,
  centered = false,
  onClose,
  onSubmit,
  onLocked,
}: {
  dateLabel: string
  titleLabel?: string
  subtitle?: string
  /** 编辑态预填主标题;传入时仍以相同字段与交互展示。 */
  initialTitle?: string
  /** 编辑态预填子任务树。 */
  initialSubs?: DraftNode[]
  /** 编辑态预填重复规则。 */
  initialRecurrence?: Recurrence | null
  /** 编辑态预填起止完成日期(YYYY-MM-DD)。 */
  initialDueRange?: DueRange | null
  /** 开启「处理时间」起止完成日期(仅不重复时显示)。 */
  showDueRange?: boolean
  /** 处理时间字段标题；缺省沿用会议纪要的「起止完成日期」。 */
  dueRangeLabel?: string
  /** 嵌套在会议纪要弹窗之上时抬高层级。 */
  elevated?: boolean
  /** 独立桌面窗等小视口内改用居中弹窗形态（非底部 sheet）。 */
  centered?: boolean
  onClose: () => void
  onSubmit: (
    mainTitle: string,
    subs: DraftNode[],
    recurrence: Recurrence | null,
    dueRange: DueRange | null,
  ) => void
  /** 点击受限入口时回调(功能名),由父组件弹 toast 提示开通会员。 */
  onLocked?: (feature: string) => void
}) {
  const today = localDayKeyOf(new Date())
  const [mainTitle, setMainTitle] = useState(initialTitle)
  const [subs, setSubs] = useState<DraftNode[]>(initialSubs)
  const [recMode, setRecMode] = useState<'none' | 'daily' | 'weekly' | 'monthly'>(
    initialRecurrence?.freq ?? 'none',
  )
  const [weekday, setWeekday] = useState<number>(
    initialRecurrence?.weekdays?.[0] ?? (((new Date().getDay() + 6) % 7) + 1),
  )
  const [monthDay, setMonthDay] = useState<number>(initialRecurrence?.monthDay ?? 1)
  const [skipHolidays, setSkipHolidays] = useState(initialRecurrence?.skipHolidays ?? false)
  const [dueStart, setDueStart] = useState(initialDueRange?.start ?? today)
  const [dueEnd, setDueEnd] = useState(initialDueRange?.end ?? today)
  const keyRef = useRef(
    Math.max(1, ...initialSubs.flatMap((s) => [s.key, ...s.children.map((g) => g.key)])) + 1,
  )
  // 会员闸门:入口照常展示(不隐藏、不置灰),点击时才提示「子任务为会员功能」。
  const { fullAccess } = useAccount()
  const { t } = useI18n()

  const addSub = () => {
    if (!fullAccess) {
      onLocked?.(t('feature.addSubtask'))
      return
    }
    setSubs((list) => [...list, { key: (keyRef.current += 1), title: '', children: [] }])
  }

  const removeSub = (key: number) => setSubs((list) => list.filter((s) => s.key !== key))

  const updateSub = (key: number, title: string) =>
    setSubs((list) => list.map((s) => (s.key === key ? { ...s, title } : s)))

  const addGrand = (parentKey: number) => {
    if (!fullAccess) {
      onLocked?.(t('feature.addSubtask'))
      return
    }
    setSubs((list) =>
      list.map((s) =>
        s.key === parentKey
          ? {
              ...s,
              children: [...s.children, { key: (keyRef.current += 1), title: '', children: [] }],
            }
          : s,
      ),
    )
  }

  const updateGrand = (parentKey: number, gKey: number, title: string) =>
    setSubs((list) =>
      list.map((s) =>
        s.key === parentKey
          ? { ...s, children: s.children.map((g) => (g.key === gKey ? { ...g, title } : g)) }
          : s,
      ),
    )

  const removeGrand = (parentKey: number, gKey: number) =>
    setSubs((list) =>
      list.map((s) =>
        s.key === parentKey ? { ...s, children: s.children.filter((g) => g.key !== gKey) } : s,
      ),
    )

  const submit = () => {
    if (!mainTitle.trim()) return
    let recurrence: Recurrence | null = null
    if (recMode === 'daily') recurrence = { freq: 'daily', skipHolidays }
    else if (recMode === 'weekly') recurrence = { freq: 'weekly', weekdays: [weekday], skipHolidays }
    else if (recMode === 'monthly') recurrence = { freq: 'monthly', monthDay, skipHolidays }
    // 重复规则保持不变：仅「不重复」时支持起止完成日期。
    const dueRange = showDueRange && recMode === 'none' ? { start: dueStart, end: dueEnd } : null
    onSubmit(mainTitle, subs, recurrence, dueRange)
    onClose()
  }

  const { closing, requestClose } = useSheetClose(onClose)
  const cls = `sheet-backdrop ${closing ? 'is-closing' : ''} ${elevated ? 'is-elevated' : ''} ${centered ? 'is-centered' : ''}`

  return (
    <div className={cls} onClick={requestClose}>
      <div
        className={`sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={titleLabel ?? t('add.task')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-title">{titleLabel ?? t('add.task')}</div>
        <div className="sheet-subtitle">
          {subtitle ??
            (fullAccess
              ? t('addSheet.subtitleFull', { date: dateLabel })
              : t('addSheet.subtitleLimited', { date: dateLabel, count: FREE_DAILY_TASK_LIMIT }))}
        </div>
        <input
          className="sheet-main-input"
          placeholder={t('addSheet.mainPlaceholder')}
          value={mainTitle}
          autoFocus
          onChange={(e) => setMainTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        {subs.map((sub) => (
          <div className="sheet-l2" key={sub.key}>
            <div className="sheet-l2-row">
              <input
                placeholder={t('addSheet.subPlaceholder')}
                value={sub.title}
                onChange={(e) => updateSub(sub.key, e.target.value)}
              />
              <button
                type="button"
                className="sheet-remove"
                aria-label={t('addSheet.removeSubAria')}
                onClick={() => removeSub(sub.key)}
              >
                <X size={13} />
              </button>
            </div>
            {sub.children.map((grand) => (
              <div className="sheet-l3-row" key={grand.key}>
                <input
                  placeholder={t('addSheet.grandPlaceholder')}
                  value={grand.title}
                  onChange={(e) => updateGrand(sub.key, grand.key, e.target.value)}
                />
                <button
                  type="button"
                  className="sheet-remove"
                  aria-label={t('addSheet.removeGrandAria')}
                  onClick={() => removeGrand(sub.key, grand.key)}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            <button type="button" className="sheet-add-link" onClick={() => addGrand(sub.key)}>
              {t('addSheet.addGrand')}
            </button>
          </div>
        ))}
        <button type="button" className="sheet-add-link sheet-add-main" onClick={addSub}>
          {t('addSheet.addSub')}
        </button>
        {showDueRange && recMode === 'none' ? (
          <>
            <div className="sheet-section">{dueRangeLabel ?? t('meeting.dueRangeLabel')}</div>
            <div className="sheet-date-row">
              <SheetDatePicker
                ariaLabel={t('due.startAria')}
                value={dueStart}
                portalToBody={centered}
                onChange={(v) => {
                  setDueStart(v)
                  if (dueEnd < v) setDueEnd(v)
                }}
              />
              <span className="sheet-date-sep" aria-hidden="true">{t('due.to')}</span>
              <SheetDatePicker
                ariaLabel={t('due.endAria')}
                value={dueEnd}
                min={dueStart}
                portalToBody={centered}
                onChange={(v) => setDueEnd(v >= dueStart ? v : dueStart)}
              />
            </div>
            <div className="date-picker-quick">
              <button
                type="button"
                onClick={() => {
                  setDueStart(today)
                  setDueEnd(today)
                }}
              >
                {t('date.today')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date()
                  d.setDate(d.getDate() + 1)
                  const k = localDayKeyOf(d)
                  setDueStart(k)
                  setDueEnd(k)
                }}
              >
                {t('date.tomorrow')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date()
                  d.setDate(d.getDate() + 7)
                  const k = localDayKeyOf(d)
                  setDueStart(today)
                  setDueEnd(k)
                }}
              >
                {t('due.inWeek')}
              </button>
            </div>
          </>
        ) : null}
        <div className="sheet-section">{t('recur.label')}</div>
        <div className="recur-row">
          {(['none', 'daily', 'weekly', 'monthly'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`recur-chip ${recMode === m ? 'is-active' : ''}`}
              onClick={() => setRecMode(m)}
            >
              {m === 'none'
                ? t('recur.none')
                : m === 'daily'
                  ? t('recur.daily')
                  : m === 'weekly'
                    ? t('recur.weekly')
                    : t('recur.monthly')}
            </button>
          ))}
        </div>
        {recMode === 'weekly' && (
          <div className="recur-row">
            {[1, 2, 3, 4, 5, 6, 7].map((wd) => (
              <button
                type="button"
                key={wd}
                className={`recur-chip ${weekday === wd ? 'is-active' : ''}`}
                onClick={() => setWeekday(wd)}
              >
                {t(WEEKDAY_KEYS[(wd % 7)])}
              </button>
            ))}
          </div>
        )}
        {recMode === 'monthly' && (
          <div className="recur-row">
            <span className="recur-hint">{t('recur.monthly')}</span>
            <input
              className="recur-day-input"
              type="number"
              min={1}
              max={31}
              value={monthDay}
              onChange={(e) => {
                const v = Math.min(31, Math.max(1, Number(e.target.value) || 1))
                setMonthDay(v)
              }}
            />
            <span className="recur-hint">{t('recur.daySuffix')}</span>
          </div>
        )}
        {recMode !== 'none' && (
          <label className="toggle-setting sheet-toggle recur-skip">
            <span>
              <strong>{t('recur.skipHolidays')}</strong>
              <span className="recur-skip-hint">{t('recur.skipHolidaysHint')}</span>
            </span>
            <input
              type="checkbox"
              checked={skipHolidays}
              onChange={(e) => setSkipHolidays(e.target.checked)}
            />
            <em />
          </label>
        )}
        <div className="sheet-actions">
          <button type="button" onClick={requestClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="is-primary" onClick={submit}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
