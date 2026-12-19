import { useEffect, useState } from 'react';
import {
  Calendar,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Pencil,
  Send,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatFriendlyFirestoreError } from '../../services/firebase';
import { createTask, deleteTask, updateTask } from '../../services/firestore';
import { pushTaskToGoogleTasks, WorkspaceAuthError } from '../../services/workspace';
import type { PriorityLevel, Subject, Task, TaskStatus } from '../../types/models';
import { computeSubtaskProgress } from '../../utils/analytics';
import { PRIORITY_LEVELS, TASK_STATUSES } from '../../utils/constants';
import { formatMinutesHuman, formatRelativeDue, formatShortDate, isTaskOverdue } from '../../utils/dates';
import { computeSmartPriority } from '../../utils/priority';
import { bandTextClass, BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, priorityTextClass, SELECT_CLS } from '../../utils/ui';
import { isSafeExternalUrl, makeLocalId } from '../../utils/validation';

interface Props {
  task: Task | null;
  subjects: Subject[];
  onClose: () => void;
  onEdit: (task: Task) => void;
  onStartFocus: (task: Task) => void;
}

export function TaskDetailDrawer({ task, subjects, onClose, onEdit, onStartFocus }: Props) {
  const { user, profile, workspaceToken, reconnectWorkspace, invalidateWorkspaceToken, lang, t } = useAuth();
  const { notify, confirm } = useToast();
  const [busy, setBusy] = useState(false);
  const [pushing, setPushing] = useState(false);

  useEffect(() => {
    if (!task) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [task, onClose]);

  if (!task) return null;

  const subject = subjects.find((s) => s.id === task.subjectId);
  const overdue = isTaskOverdue(task.dueDate, task.dueTime, task.status, new Date(), profile?.timezone);
  const smart = computeSmartPriority(task, new Date(), profile?.timezone);
  const subProgress = computeSubtaskProgress(task.subtasks);

  const handlePatch = async (patch: Partial<Pick<Task, 'status' | 'priority' | 'subtasks'>>) => {
    if (!user) return;
    try {
      await updateTask(user.uid, task.id, patch);
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleDuplicate = async () => {
    if (!user) return;
    setBusy(true);
    try {
      await createTask(user.uid, {
        title: `${task.title} (${lang === 'th' ? 'สำเนา' : 'Copy'})`,
        description: task.description,
        subjectId: task.subjectId,
        assignmentType: task.assignmentType,
        dueDate: task.dueDate,
        dueTime: task.dueTime,
        priority: task.priority,
        status: 'not_started',
        estimatedMinutes: task.estimatedMinutes,
        scope: task.scope,
        attachments: task.attachments.map((a) => ({ ...a, id: makeLocalId('att') })),
        subtasks: task.subtasks.map((s) => ({ ...s, id: makeLocalId('st'), completed: false })),
        googleTaskId: '',
      });
      notify(lang === 'th' ? 'ทำสำเนางานแล้ว' : 'Assignment duplicated.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user) return;
    const ok = await confirm({
      title: t.tasks.deleteConfirmTitle,
      description: t.tasks.deleteConfirmBody,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteTask(user.uid, task.id);
      notify(lang === 'th' ? 'ลบงานแล้ว' : 'Assignment deleted.', 'success');
      onClose();
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePushGoogleTasks = async () => {
    if (!user) return;
    if (!workspaceToken) {
      const ok = await reconnectWorkspace();
      if (!ok) {
        notify(t.auth.workspaceReconnectHint, 'error');
        return;
      }
    }
    const approved = await confirm({
      title: t.tasks.pushToGoogleTasks,
      description:
        lang === 'th'
          ? `ส่ง "${task.title}" ${task.googleTaskId ? 'ไปอัปเดตใน' : 'ไปสร้างใน'} รายการ Google Tasks หลักของคุณหรือไม่?`
          : `${task.googleTaskId ? 'Update' : 'Create'} "${task.title}" in your default Google Tasks list?`,
      confirmLabel: t.common.confirm,
      cancelLabel: t.common.cancel,
    });
    if (!approved) return;

    setPushing(true);
    try {
      const created = await pushTaskToGoogleTasks(task);
      if (created.id && created.id !== task.googleTaskId) {
        await updateTask(user.uid, task.id, { googleTaskId: created.id });
      }
      notify(lang === 'th' ? 'ส่งไปยัง Google Tasks แล้ว' : 'Synced with Google Tasks.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        invalidateWorkspaceToken();
      }
      notify(err instanceof Error ? err.message : 'Failed to sync with Google Tasks.', 'error');
    } finally {
      setPushing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={task.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-lg flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-elevated)]">
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              {subject && (
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: subject.color }} />
                  {subject.name}
                </span>
              )}
              {subject && <span aria-hidden="true">·</span>}
              <span>{t.tasks.types[task.assignmentType]}</span>
              <span aria-hidden="true">·</span>
              <span>{t.tasks.scope[task.scope]}</span>
            </div>
            <h2 className="mt-1 text-lg font-semibold leading-snug text-[var(--text-primary)] break-words">
              {task.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick status & priority */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="detail-status" className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                {t.tasks.fields.status}
              </label>
              <select
                id="detail-status"
                value={task.status}
                onChange={(e) => void handlePatch({ status: e.target.value as TaskStatus })}
                className={SELECT_CLS}
              >
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t.tasks.status[s]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="detail-priority" className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                {t.tasks.fields.priority}
              </label>
              <select
                id="detail-priority"
                value={task.priority}
                onChange={(e) => void handlePatch({ priority: e.target.value as PriorityLevel })}
                className={`${SELECT_CLS} ${priorityTextClass(task.priority)} font-medium`}
              >
                {PRIORITY_LEVELS.map((p) => (
                  <option key={p} value={p}>
                    {t.tasks.priority[p]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Meta line */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-[var(--border-subtle)] py-3 text-sm">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
              <span className={overdue ? 'font-medium text-[var(--danger)]' : 'text-[var(--text-primary)]'}>
                {task.dueDate
                  ? `${formatShortDate(task.dueDate, lang)} · ${formatRelativeDue(task.dueDate, task.dueTime, lang, new Date(), profile?.timezone)}`
                  : formatRelativeDue('', '', lang, new Date(), profile?.timezone)}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <Clock className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
              <span className="tabular-nums">{formatMinutesHuman(task.estimatedMinutes, lang)}</span>
            </div>
          </div>

          {/* Rule-based Smart Priority */}
          <div className="rounded-xl bg-[var(--bg-secondary)]/55 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">{t.tasks.smartPriority}</p>
                <p className="text-xs text-[var(--text-muted)]">{t.home.ruleBasedNote}</p>
              </div>
              <span className={`font-mono text-xl font-bold tabular-nums ${bandTextClass(smart.band)}`}>
                {smart.score}
                <span className="text-xs font-normal text-[var(--text-muted)]">/100</span>
              </span>
            </div>
            <ul className="mt-3 space-y-1.5 text-xs text-[var(--text-secondary)]">
              {smart.reasons.map((r) => (
                <li key={r.key} className="flex items-center justify-between gap-2">
                  <span>{lang === 'th' ? r.labelTh : r.labelEn}</span>
                  {r.points > 0 && <span className="font-mono text-[var(--text-muted)] tabular-nums">+{r.points}</span>}
                </li>
              ))}
            </ul>
          </div>

          {/* Description */}
          {task.description && (
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {t.tasks.fields.description}
              </h3>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-primary)]">
                {task.description}
              </p>
            </div>
          )}

          {/* Subtasks */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {t.tasks.fields.subtasks}
              </h3>
              {subProgress.total > 0 && (
                <span className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                  {subProgress.completed}/{subProgress.total} · {subProgress.percent}%
                </span>
              )}
            </div>
            {subProgress.total > 0 && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                <div
                  className="h-full rounded-full bg-[var(--brand)] transition-[width] duration-200"
                  style={{ width: `${subProgress.percent}%` }}
                />
              </div>
            )}
            {task.subtasks.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--text-muted)]">{lang === 'th' ? 'ยังไม่มีงานย่อย' : 'No subtasks yet.'}</p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                {task.subtasks.map((st) => (
                  <li key={st.id} className="py-2.5">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={st.completed}
                        onChange={(e) => {
                          const next = task.subtasks.map((item) =>
                            item.id === st.id ? { ...item, completed: e.target.checked } : item,
                          );
                          void handlePatch({ subtasks: next });
                        }}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand)] rounded cursor-pointer shrink-0"
                      />
                      <span
                        className={`text-sm leading-snug ${
                          st.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {st.title}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Attachments */}
          {task.attachments.length > 0 && (
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {t.tasks.fields.attachments}
              </h3>
              <ul className="mt-2 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                {task.attachments.map((att) =>
                  isSafeExternalUrl(att.url) ? (
                    <li key={att.id} className="py-2">
                      <a
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-sm text-[var(--brand)] hover:underline break-all"
                      >
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{att.name}</span>
                      </a>
                    </li>
                  ) : null,
                )}
              </ul>
            </div>
          )}

          {/* Google Tasks sync */}
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={() => void handlePushGoogleTasks()}
              disabled={pushing}
              className={`${BTN_SECONDARY} w-full`}
            >
              {pushing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{t.tasks.pushToGoogleTasks}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-primary)]/40 px-6 py-4">
          <button type="button" onClick={() => onStartFocus(task)} className={BTN_PRIMARY}>
            <Timer className="h-4 w-4" aria-hidden="true" />
            <span>{t.focus.focusLabel}</span>
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => onEdit(task)} className={BTN_SECONDARY}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.common.edit}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDuplicate()}
              disabled={busy}
              aria-label={t.common.duplicate}
              title={t.common.duplicate}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={busy}
              aria-label={t.common.delete}
              title={t.common.delete}
              className={BTN_DANGER}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
