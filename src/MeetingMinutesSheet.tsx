/**
 * 会议纪要专属弹窗（非改造 20 字备注弹窗）。
 *
 * 含 6 项元素：会议标题（必填，与音频文件标题双向一致）、会议时间（进行中显示「进行中」）、
 * 参会人员、会议内容（可拉伸富文本）、会议待办（复用 AddTaskSheet 与真实待办数据）、
 * 会议问题（可拉伸富文本）。录音中写草稿，完成后随音频一并落盘；历史录音可直接编辑并
 * 同步重命名磁盘音频文件。
 */

import { useEffect, useState, type ReactNode } from 'react'
import './MeetingMinutesSheet.css'
import { Check, Pencil, Plus, X } from 'lucide-react'
import { useI18n } from './i18n'
import { RichTextEditor } from './utils/RichTextEditor'
import {
  AddTaskSheet,
  useSheetClose,
  type DraftNode,
  type DueRange,
} from './AddTaskSheet'
import { dayKeyOfIsoLocal } from './SheetDatePicker'
import type { Recurrence, Task } from './types'

export interface MeetingMinutesValue {
  title: string
  attendees: string
  content: string
  issues: string
  taskIds: string[]
}

export interface MeetingMinutesSheetProps {
  value: MeetingMinutesValue
  /** 录音开始时间(ISO)。 */
  startedAtIso: string
  /** 录音结束时间(ISO);null = 进行中。 */
  endedAtIso: string | null
  /** 真实待办列表，用于回显会议待办及其子任务。 */
  tasks: Task[]
  /** 同步修改会议标题（并联动音频文件标题），返回实际生效标题。 */
  onRenameTitle: (title: string) => Promise<string>
  /** 通过待办页同款弹窗创建待办树，返回新建主任务 id。 */
  onAddTaskTree: (
    mainTitle: string,
    subs: DraftNode[],
    recurrence: Recurrence | null,
    dueRange: DueRange | null,
  ) => string | null
  /** 编辑已有待办树（标题、子任务、重复规则、起止日期）。 */
  onUpdateTaskTree: (
    taskId: string,
    mainTitle: string,
    subs: DraftNode[],
    recurrence: Recurrence | null,
    dueRange: DueRange | null,
  ) => void
  onToggleTask: (taskId: string) => void
  onUnlinkTask: (taskId: string) => void
  onLocked: (feature: string) => void
  onClose: () => void
  onSave: (value: MeetingMinutesValue) => void
  /** 独立桌面窗内作为整页渲染（无遮罩、无底部弹窗外观）。 */
  embedded?: boolean
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function fmtClock(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 把真实待办子树转成 AddTaskSheet 的草稿结构(编辑态回填)。 */
function buildDraftTree(
  parentId: string,
  tasks: Task[],
  seq: { n: number },
): DraftNode[] {
  return tasks
    .filter((x) => x.parentId === parentId && !x.deletedAt)
    .map((t) => ({
      key: (seq.n += 1),
      title: t.title,
      children: buildDraftTree(t.id, tasks, seq),
    }))
}

export function MeetingMinutesSheet({
  value,
  startedAtIso,
  endedAtIso,
  tasks,
  onRenameTitle,
  onAddTaskTree,
  onUpdateTaskTree,
  onToggleTask,
  onUnlinkTask,
  onLocked,
  onClose,
  onSave,
  embedded = false,
}: MeetingMinutesSheetProps) {
  const { t } = useI18n()
  const { closing, requestClose } = useSheetClose(onClose)
  // 独立窗隐藏后组件不卸载：关闭直接隐藏，不留 is-closing 定格态导致下次打不开。
  const closeSheet = embedded ? onClose : requestClose
  const [title, setTitle] = useState(value.title)
  const [attendees, setAttendees] = useState(value.attendees)
  const [content, setContent] = useState(value.content)
  const [issues, setIssues] = useState(value.issues)
  const [taskIds, setTaskIds] = useState<string[]>(value.taskIds)
  /** 独立窗中新建会议待办是异步回包关联的：父层 taskIds 变化需回填，避免保存覆盖掉新关联。 */
  const valueTaskKey = value.taskIds.join(',')
  useEffect(() => {
    setTaskIds(value.taskIds)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueTaskKey])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  /** 嵌套的「添加/编辑待办」弹窗；与外层纪要弹窗同款字段与交互。 */
  const [nestedTask, setNestedTask] = useState<{ mode: 'add' } | { mode: 'edit'; task: Task } | null>(
    null,
  )

  const linkedTasks = taskIds
    .map((id) => tasks.find((x) => x.id === id))
    .filter((x): x is Task => Boolean(x))

  const childrenOf = (parentId: string) =>
    tasks.filter((x) => x.parentId === parentId && !x.deletedAt)

  const renderSubRows = (parentId: string, depth: number): ReactNode =>
    childrenOf(parentId).map((sub) => (
      <div key={sub.id}>
        <div className={`mm-task-sub ${sub.done ? 'is-done' : ''}`} style={{ paddingLeft: 18 + depth * 14 }}>
          <input
            type="checkbox"
            checked={sub.done}
            aria-label={sub.title}
            onChange={() => onToggleTask(sub.id)}
          />
          <span className="mm-task-title" title={sub.title}>
            {sub.title}
          </span>
        </div>
        {depth < 1 ? renderSubRows(sub.id, depth + 1) : null}
      </div>
    ))

  const save = async () => {
    const clean = title.trim()
    if (!clean) {
      setError(t('meeting.titleRequired'))
      return
    }
    setError('')
    setSaving(true)
    let finalTitle = clean
    try {
      if (clean !== value.title) finalTitle = await onRenameTitle(clean)
    } finally {
      setSaving(false)
    }
    onSave({
      title: finalTitle,
      attendees: attendees.trim(),
      content,
      issues,
      taskIds,
    })
    if (!embedded) requestClose()
  }

  const dateText = startedAtIso ? fmtDateTime(startedAtIso).split(' ')[0] : ''
  const startText = startedAtIso ? fmtClock(startedAtIso) : '--:--'
  const endText = endedAtIso ? fmtClock(endedAtIso) : t('meeting.inProgress')

  const editTask = nestedTask?.mode === 'edit' ? nestedTask.task : null
  const editSubs = editTask ? buildDraftTree(editTask.id, tasks, { n: 0 }) : []
  const editDueRange: DueRange | null = editTask
    ? (() => {
        const s = dayKeyOfIsoLocal(editTask.dueDate)
        if (!s) return null
        return { start: s, end: dayKeyOfIsoLocal(editTask.dueEndDate) ?? s }
      })()
    : null

  return (
    <div
      className={`sheet-backdrop mm-backdrop ${closing ? 'is-closing' : ''} ${embedded ? 'is-embedded' : ''}`}
      onClick={embedded ? undefined : closeSheet}
    >
      <div
        className={`sheet mm-sheet ${closing ? 'is-closing' : ''}`}
        role="dialog"
        aria-label={t('meeting.title')}
        onClick={(e) => e.stopPropagation()}
      >
        {embedded ? null : <div className="sheet-grip" aria-hidden="true" />}
        <div className="sheet-title">
          {embedded ? (
            <span className="mm-embedded-bar">
              <span>{t('meeting.title')}</span>
              <button type="button" className="mm-embedded-close" aria-label={t('common.close')} onClick={closeSheet}>
                <X size={14} />
              </button>
            </span>
          ) : (
            t('meeting.title')
          )}
        </div>

        <div className="mm-scroll">
        <div className="mm-field">
          <label className="mm-label" htmlFor="mm-title">
            {t('meeting.titleLabel')}
            <em>*</em>
          </label>
          <input
            id="mm-title"
            className="mm-input"
            value={title}
            maxLength={60}
            placeholder={t('meeting.titlePlaceholder')}
            onChange={(e) => {
              setTitle(e.target.value)
              setError('')
            }}
          />
          {error ? <span className="mm-error">{error}</span> : null}
        </div>

        <div className="mm-field">
          <span className="mm-label">{t('meeting.timeLabel')}</span>
          <div className="mm-time">
            <strong>{dateText}</strong> {startText} ~{' '}
            {endedAtIso ? <strong>{endText}</strong> : <span className="mm-live">{endText}</span>}
          </div>
        </div>

        <div className="mm-field">
          <label className="mm-label" htmlFor="mm-attendees">
            {t('meeting.attendeesLabel')}
          </label>
          <input
            id="mm-attendees"
            className="mm-input"
            value={attendees}
            placeholder={t('meeting.attendeesPlaceholder')}
            onChange={(e) => setAttendees(e.target.value)}
          />
        </div>

        <div className="mm-field">
          <span className="mm-label">{t('meeting.contentLabel')}</span>
          <RichTextEditor
            value={content}
            onChange={setContent}
            placeholder={t('meeting.contentPlaceholder')}
            ariaLabel={t('meeting.contentLabel')}
            minHeight={110}
            onSubmitShortcut={() => void save()}
          />
        </div>

        <div className="mm-field">
          <span className="mm-label">{t('meeting.todosLabel')}</span>
          <div className="mm-tasks">
            {linkedTasks.map((task) => (
              <div key={task.id}>
                <div className={`mm-task-row ${task.done ? 'is-done' : ''}`}>
                  <input
                    type="checkbox"
                    checked={task.done}
                    aria-label={task.title}
                    onChange={() => onToggleTask(task.id)}
                  />
                  <span className="mm-task-title" title={task.title}>
                    {task.title}
                  </span>
                  <button
                    type="button"
                    className="mm-task-btn"
                    title={t('meeting.editTask')}
                    aria-label={t('meeting.editTask')}
                    onClick={() => setNestedTask({ mode: 'edit', task })}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    className="mm-task-btn"
                    title={t('meeting.unlinkTask')}
                    aria-label={t('meeting.unlinkTask')}
                    onClick={() => {
                      onUnlinkTask(task.id)
                      setTaskIds((prev) => prev.filter((x) => x !== task.id))
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
                {renderSubRows(task.id, 0)}
              </div>
            ))}
            <button
              type="button"
              className="mm-add-task"
              onClick={() => setNestedTask({ mode: 'add' })}
            >
              <Plus size={12} /> {t('meeting.addTask')}
            </button>
          </div>
        </div>

        <div className="mm-field">
          <span className="mm-label">{t('meeting.issuesLabel')}</span>
          <RichTextEditor
            value={issues}
            onChange={setIssues}
            placeholder={t('meeting.issuesPlaceholder')}
            ariaLabel={t('meeting.issuesLabel')}
            minHeight={90}
            onSubmitShortcut={() => void save()}
          />
        </div>
        </div>

        <div className="sheet-actions">
          <button type="button" onClick={closeSheet}>
            {t('common.cancel')}
          </button>
          <button type="button" className="is-primary" disabled={saving} onClick={() => void save()}>
            <Check size={13} /> {t('common.save')}
          </button>
        </div>
      </div>

      {nestedTask ? (
        <AddTaskSheet
          elevated
          centered={embedded}
          showDueRange
          dateLabel={dateText || t('date.today')}
          titleLabel={
            nestedTask.mode === 'edit' ? t('meeting.editTask') : t('meeting.addTask')
          }
          subtitle={
            nestedTask.mode === 'edit' ? t('meeting.editTaskHint') : t('meeting.addTaskHint')
          }
          initialTitle={editTask?.title ?? ''}
          initialSubs={editSubs}
          initialRecurrence={editTask?.recurrence ?? null}
          initialDueRange={editDueRange}
          onClose={() => setNestedTask(null)}
          onLocked={onLocked}
          onSubmit={(mainTitle, subs, recurrence, dueRange) => {
            const clean = mainTitle.trim()
            if (!clean) return
            if (nestedTask.mode === 'edit') {
              onUpdateTaskTree(nestedTask.task.id, clean, subs, recurrence, dueRange)
            } else {
              const id = onAddTaskTree(clean, subs, recurrence, dueRange)
              if (id) setTaskIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
            }
          }}
        />
      ) : null}
    </div>
  )
}
