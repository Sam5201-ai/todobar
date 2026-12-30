/**
 * 会议纪要详情弹窗（只读详情视图，非置灰的表单）。
 *
 * 展示：会议标题、会议时间、参会人员、会议内容（富文本）、会议待办（仅可勾选/取消完成，
 * 不可添加/编辑/删除）、会议问题（富文本）。右上角提供「编辑」「删除」按钮：
 * 编辑 → 切到 MeetingMinutesSheet；删除 → 弹删除确认，确认后由调用方删除整条录音及纪要。
 *
 * 同时用于主窗录音页与桌面独立纪要窗（embedded 模式无背景遮罩）。
 */

import { useState, type ReactNode } from 'react'
import './MeetingMinutesDetail.css'
import { CalendarDays, Check, ClipboardList, Download, Pencil, Trash2, Users, X } from 'lucide-react'
import { useI18n } from './i18n'
import { useSheetClose } from './AddTaskSheet'
import { exportMeetingMinutesDocx } from './utils/docxExport'
import { RichText } from './utils/richtext'
import type { Task } from './types'
import type { MeetingMinutesValue } from './MeetingMinutesSheet'

export interface MeetingMinutesDetailProps {
  value: MeetingMinutesValue
  startedAtIso: string
  endedAtIso: string | null
  tasks: Task[]
  onToggleTask: (taskId: string) => void
  onEdit: () => void
  onDelete: () => void
  onClose: () => void
  /** 独立桌面窗内直接作为整页渲染，不套 sheet-backdrop。 */
  embedded?: boolean
  /** 独立窗内导出结果提示。 */
  onToast?: (text: string) => void
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function fmtClock(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

export function MeetingMinutesDetail({
  value,
  startedAtIso,
  endedAtIso,
  tasks,
  onToggleTask,
  onEdit,
  onDelete,
  onClose,
  embedded = false,
  onToast,
}: MeetingMinutesDetailProps): ReactNode {
  const { t } = useI18n()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [exporting, setExporting] = useState(false)
  const { closing, requestClose } = useSheetClose(onClose)

  const handleExport = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const ok = await exportMeetingMinutesDocx(
        {
          title: value.title,
          attendees: value.attendees,
          content: value.content,
          issues: value.issues,
          taskIds: value.taskIds,
          startedAtIso,
          endedAtIso,
          tasks,
          seed: `${startedAtIso}-${value.title}`,
        },
        t('meeting.export'),
      )
      if (ok && onToast) onToast(t('meeting.exportSuccess'))
    } catch {
      if (onToast) onToast(t('meeting.exportFail'))
    } finally {
      setExporting(false)
    }
  }

  const linkedTasks = value.taskIds
    .map((id) => tasks.find((x) => x.id === id))
    .filter((x): x is Task => Boolean(x))

  const childrenOf = (parentId: string) =>
    tasks.filter((x) => x.parentId === parentId && !x.deletedAt)

  const renderSubRows = (parentId: string, depth: number): ReactNode =>
    childrenOf(parentId).map((sub) => (
      <div key={sub.id}>
        <label
          className={`mmd-task-row is-sub ${sub.done ? 'is-done' : ''}`}
          style={{ paddingLeft: 14 + depth * 14 }}
        >
          <input
            type="checkbox"
            checked={sub.done}
            onChange={() => onToggleTask(sub.id)}
          />
          <span className="mmd-task-title">{sub.title}</span>
        </label>
        {depth < 1 ? renderSubRows(sub.id, depth + 1) : null}
      </div>
    ))

  const dateText = startedAtIso ? fmtDate(startedAtIso) : ''
  const startText = startedAtIso ? fmtClock(startedAtIso) : '--:--'
  const endText = endedAtIso ? fmtClock(endedAtIso) : t('meeting.inProgress')
  const attendees = value.attendees.trim()
  const hasIssues = Boolean(value.issues && value.issues.trim())

  const body = (
    <div
      className={`mmd-sheet ${embedded ? 'is-embedded' : ''} ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-label={t('meeting.title')}
    >
      <div className="mmd-head">
        <div className="mmd-head-title">
          <ClipboardList size={15} />
          <span>{t('meeting.title')}</span>
        </div>
        <div className="mmd-head-actions" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="mmd-head-btn"
            title={t('meeting.export')}
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            <Download size={12} />
            <span>{t('meeting.export')}</span>
          </button>
          <button type="button" className="mmd-head-btn" title={t('meeting.edit')} onClick={onEdit}>
            <Pencil size={12} />
            <span>{t('meeting.edit')}</span>
          </button>
          <button
            type="button"
            className="mmd-head-btn is-danger"
            title={t('meeting.delete')}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={12} />
            <span>{t('meeting.delete')}</span>
          </button>
          <button
            type="button"
            className="mmd-head-btn is-close"
            aria-label={t('common.close')}
            onClick={embedded ? onClose : requestClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="mmd-body">
        <h2 className="mmd-title">{value.title || t('recorder.untitled')}</h2>

        <div className="mmd-meta">
          <span className="mmd-meta-item">
            <CalendarDays size={13} />
            <span>
              <strong>{dateText}</strong> {startText} ~{' '}
              {endedAtIso ? <strong>{endText}</strong> : <em className="mmd-live">{endText}</em>}
            </span>
          </span>
          <span className="mmd-meta-time" title={startedAtIso ? fmtDateTime(startedAtIso) : ''}>
            {t('meeting.timeLabel')}
          </span>
        </div>

        <section className="mmd-section">
          <div className="mmd-section-label">
            <Users size={13} />
            {t('meeting.attendeesLabel')}
          </div>
          {attendees ? (
            <div className="mmd-attendees">
              {attendees.split(/[、,，;；\n]+/).map((name, i) => (
                <span className="mmd-chip" key={`${name}-${i}`}>
                  {name.trim()}
                </span>
              ))}
            </div>
          ) : (
            <div className="mmd-empty">{t('meeting.noAttendees')}</div>
          )}
        </section>

        <section className="mmd-section">
          <div className="mmd-section-label">{t('meeting.contentLabel')}</div>
          {value.content ? (
            <RichText text={value.content} className="mmd-richtext" />
          ) : (
            <div className="mmd-empty">{t('meeting.noContent')}</div>
          )}
        </section>

        {linkedTasks.length ? (
          <section className="mmd-section">
            <div className="mmd-section-label">{t('meeting.todosLabel')}</div>
            <div className="mmd-tasks">
              {linkedTasks.map((task) => (
                <div key={task.id}>
                  <label className={`mmd-task-row ${task.done ? 'is-done' : ''}`}>
                    <input
                      type="checkbox"
                      checked={task.done}
                      onChange={() => onToggleTask(task.id)}
                    />
                    <span className="mmd-task-title">{task.title}</span>
                  </label>
                  {renderSubRows(task.id, 0)}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {hasIssues ? (
          <section className="mmd-section">
            <div className="mmd-section-label">{t('meeting.issuesLabel')}</div>
            <RichText text={value.issues} className="mmd-richtext" />
          </section>
        ) : null}
      </div>

      {confirmDelete ? (
        <div className="mmd-confirm-mask" onClick={() => setConfirmDelete(false)}>
          <div className="mmd-confirm" role="alertdialog" onClick={(e) => e.stopPropagation()}>
            <div className="mmd-confirm-title">{t('meeting.deleteTitle')}</div>
            <div className="mmd-confirm-body">{t('meeting.deleteBody')}</div>
            <div className="mmd-confirm-actions">
              <button type="button" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setConfirmDelete(false)
                  onDelete()
                }}
              >
                <Check size={13} />
                {t('meeting.delete')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )

  if (embedded) return body
  return (
    <div
      className={`sheet-backdrop mmd-backdrop ${closing ? 'is-closing' : ''}`}
      onClick={requestClose}
    >
      <div className="mmd-wrap" onClick={(e) => e.stopPropagation()}>
        {body}
      </div>
    </div>
  )
}
