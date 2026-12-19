import React, { useEffect, useState } from 'react';
import { Link2, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatFriendlyFirestoreError } from '../../services/firebase';
import { createTask, updateTask } from '../../services/firestore';
import { runTaskTriage } from '../../services/geminiClient';
import type {
  AssignmentType,
  PriorityLevel,
  Subject,
  Subtask,
  Task,
  TaskAttachment,
  TaskScope,
  TaskStatus,
  TaskTriageResult,
} from '../../types/models';
import { ASSIGNMENT_TYPES, LIMITS, PRIORITY_LEVELS, TASK_STATUSES } from '../../utils/constants';
import { BTN_PRIMARY, BTN_SECONDARY, formatPercent, INPUT_CLS, LABEL_CLS, SELECT_CLS } from '../../utils/ui';
import { isSafeExternalUrl, makeLocalId, validateTaskInput } from '../../utils/validation';
import { Modal } from '../common/Modal';

export interface TaskModalPrefill {
  title?: string;
  description?: string;
  subjectId?: string;
  dueDate?: string;
  subtasks?: string[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  editingTask: Task | null;
  prefill?: TaskModalPrefill | null;
  subjects: Subject[];
  onSaved?: (taskId?: string) => void;
}

export function TaskModal({ open, onClose, editingTask, prefill, subjects, onSaved }: Props) {
  const { user, lang, t } = useAuth();
  const { notify } = useToast();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [assignmentType, setAssignmentType] = useState<AssignmentType>('homework');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [status, setStatus] = useState<TaskStatus>('not_started');
  const [estimatedMinutes, setEstimatedMinutes] = useState(45);
  const [scope, setScope] = useState<TaskScope>('personal');
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [attachments, setAttachments] = useState<TaskAttachment[]>([]);
  const [newLinkName, setNewLinkName] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [triaging, setTriaging] = useState(false);
  const [triageResult, setTriageResult] = useState<TaskTriageResult | null>(null);
  const [triageError, setTriageError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTriageResult(null);
    setTriageError(null);
    setNewSubtaskTitle('');
    setNewLinkName('');
    setNewLinkUrl('');

    if (editingTask) {
      setTitle(editingTask.title);
      setDescription(editingTask.description);
      setSubjectId(editingTask.subjectId);
      setAssignmentType(editingTask.assignmentType);
      setDueDate(editingTask.dueDate);
      setDueTime(editingTask.dueTime);
      setPriority(editingTask.priority);
      setStatus(editingTask.status);
      setEstimatedMinutes(editingTask.estimatedMinutes);
      setScope(editingTask.scope);
      setSubtasks(editingTask.subtasks.map((s) => ({ ...s })));
      setAttachments(editingTask.attachments.map((a) => ({ ...a })));
    } else {
      setTitle(prefill?.title ?? '');
      setDescription(prefill?.description ?? '');
      setSubjectId(prefill?.subjectId ?? '');
      setAssignmentType('homework');
      setDueDate(prefill?.dueDate ?? '');
      setDueTime('');
      setPriority('medium');
      setStatus('not_started');
      setEstimatedMinutes(45);
      setScope('personal');
      setSubtasks(
        (prefill?.subtasks ?? [])
          .filter((s) => s.trim())
          .slice(0, LIMITS.maxSubtasks)
          .map((s) => ({ id: makeLocalId('st'), title: s.trim().slice(0, 200), completed: false })),
      );
      setAttachments([]);
    }
  }, [open, editingTask, prefill]);

  const handleAddSubtask = () => {
    const trimmed = newSubtaskTitle.trim();
    if (!trimmed) return;
    if (subtasks.length >= LIMITS.maxSubtasks) {
      notify(lang === 'th' ? `เพิ่มงานย่อยได้สูงสุด ${LIMITS.maxSubtasks} รายการ` : `Maximum ${LIMITS.maxSubtasks} subtasks.`, 'error');
      return;
    }
    setSubtasks((prev) => [...prev, { id: makeLocalId('st'), title: trimmed.slice(0, 200), completed: false }]);
    setNewSubtaskTitle('');
  };

  const handleAddAttachment = () => {
    const url = newLinkUrl.trim();
    if (!url) return;
    if (!isSafeExternalUrl(url)) {
      setError(lang === 'th' ? 'กรุณาใส่ลิงก์ที่ขึ้นต้นด้วย https:// หรือ http://' : 'Attachment link must start with https:// or http://');
      return;
    }
    if (attachments.length >= LIMITS.maxAttachments) {
      notify(
        lang === 'th'
          ? `แนบลิงก์ได้สูงสุด ${LIMITS.maxAttachments} รายการ`
          : `Maximum ${LIMITS.maxAttachments} attachment links.`,
        'error',
      );
      return;
    }
    const name = newLinkName.trim().slice(0, 120) || url.replace(/^https?:\/\//, '').slice(0, 60);
    setAttachments((prev) => [...prev, { id: makeLocalId('att'), name, url: url.slice(0, 1000), mimeType: 'text/uri-list' }]);
    setNewLinkName('');
    setNewLinkUrl('');
    setError(null);
  };

  const handleRunTriage = async () => {
    if (!title.trim()) {
      setTriageError(lang === 'th' ? 'กรุณากรอกชื่องานก่อนประเมิน' : 'Enter an assignment title before running triage.');
      return;
    }
    setTriaging(true);
    setTriageError(null);
    try {
      const result = await runTaskTriage({
        title: title.trim(),
        description: description.trim(),
        dueDate,
        estimatedMinutes: Number(estimatedMinutes) || 0,
        subjectNames: subjects.map((s) => s.name),
      });
      setTriageResult(result);
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Triage failed.');
    } finally {
      setTriaging(false);
    }
  };

  const handleApplyTriage = () => {
    if (!triageResult) return;
    const { answers, subjectKeyToName } = triageResult;
    const suggestedType = answers.suggested_type?.choice as AssignmentType | undefined;
    if (suggestedType && ASSIGNMENT_TYPES.includes(suggestedType)) {
      setAssignmentType(suggestedType);
    }
    const suggestedPriority = answers.suggested_priority?.choice as PriorityLevel | undefined;
    if (suggestedPriority && PRIORITY_LEVELS.includes(suggestedPriority)) {
      setPriority(suggestedPriority);
    }
    const suggestedSubjKey = answers.suggested_subject?.choice;
    if (suggestedSubjKey && suggestedSubjKey !== 'none' && suggestedSubjKey !== 'other' && subjectKeyToName[suggestedSubjKey]) {
      const matchedName = subjectKeyToName[suggestedSubjKey];
      const matched = subjects.find((s) => s.name === matchedName);
      if (matched) setSubjectId(matched.id);
    }
    notify(lang === 'th' ? 'นำคำแนะนำจาก AI Triage มาใช้แล้ว' : 'Applied AI triage suggestions.', 'success');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const mins = Number.isFinite(Number(estimatedMinutes)) ? Math.round(Number(estimatedMinutes)) : 0;
    const validationErr = validateTaskInput({ title, description, dueDate, dueTime, estimatedMinutes: mins });
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        subjectId,
        assignmentType,
        dueDate,
        dueTime: dueDate ? dueTime : '',
        priority,
        status,
        estimatedMinutes: mins,
        scope,
        attachments,
        subtasks,
        googleTaskId: editingTask?.googleTaskId ?? '',
      };

      if (editingTask) {
        await updateTask(user.uid, editingTask.id, payload);
        notify(lang === 'th' ? 'บันทึกการแก้ไขงานแล้ว' : 'Assignment updated.', 'success');
        onSaved?.(editingTask.id);
      } else {
        const id = await createTask(user.uid, payload);
        notify(lang === 'th' ? 'เพิ่มงานใหม่แล้ว' : 'Assignment created.', 'success');
        onSaved?.(id);
      }
      onClose();
    } catch (err) {
      setError(formatFriendlyFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingTask ? t.tasks.editTask : t.tasks.newTask}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2.5 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <div>
          <label htmlFor="task-title" className={LABEL_CLS}>
            {t.tasks.fields.title} *
          </label>
          <input
            id="task-title"
            type="text"
            required
            maxLength={LIMITS.taskTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={lang === 'th' ? 'เช่น ทำแบบฝึกหัดแคลคูลัส บทที่ 4' : 'e.g., Calculus Chapter 4 Problem Set'}
            className={INPUT_CLS}
          />
        </div>

        <div>
          <label htmlFor="task-desc" className={LABEL_CLS}>
            {t.tasks.fields.description}
          </label>
          <textarea
            id="task-desc"
            rows={3}
            maxLength={LIMITS.taskDescription}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={lang === 'th' ? 'รายละเอียด คำสั่ง หรือเกณฑ์การให้คะแนน…' : 'Instructions, rubric notes, or references…'}
            className={INPUT_CLS}
          />
        </div>

        {/* Calibrated AI Triage strip */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/45 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                <Sparkles className="h-4 w-4 text-[var(--brand)] shrink-0" aria-hidden="true" />
                <span>{t.tasks.aiTriage}</span>
              </p>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t.tasks.aiTriageDesc}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleRunTriage()}
              disabled={triaging || !title.trim()}
              className={BTN_SECONDARY}
            >
              {triaging ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{t.tasks.aiTriageRunning}</span>
                </>
              ) : (
                <span>{t.tasks.aiTriage}</span>
              )}
            </button>
          </div>

          {triageError && (
            <p className="mt-3 text-xs text-[var(--danger)]">{triageError}</p>
          )}

          {triageResult && (
            <div className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
                {triageResult.answers.suggested_priority && (
                  <div>
                    <span className="text-[var(--text-muted)] block">{t.tasks.fields.priority}</span>
                    <span className="font-semibold text-[var(--text-primary)] capitalize">
                      {t.tasks.priority[triageResult.answers.suggested_priority.choice as PriorityLevel] ?? triageResult.answers.suggested_priority.choice}
                    </span>
                    <span className="ml-1.5 font-mono text-[var(--text-muted)] tabular-nums">
                      {formatPercent(triageResult.answers.suggested_priority.confidence)}
                    </span>
                  </div>
                )}
                {triageResult.answers.suggested_type && (
                  <div>
                    <span className="text-[var(--text-muted)] block">{t.tasks.fields.type}</span>
                    <span className="font-semibold text-[var(--text-primary)] capitalize">
                      {t.tasks.types[triageResult.answers.suggested_type.choice as AssignmentType] ?? triageResult.answers.suggested_type.choice}
                    </span>
                    <span className="ml-1.5 font-mono text-[var(--text-muted)] tabular-nums">
                      {formatPercent(triageResult.answers.suggested_type.confidence)}
                    </span>
                  </div>
                )}
                {triageResult.answers.suggested_subject &&
                  triageResult.answers.suggested_subject.choice !== 'none' &&
                  triageResult.answers.suggested_subject.choice !== 'other' && (
                  <div>
                    <span className="text-[var(--text-muted)] block">{t.tasks.fields.subject}</span>
                    <span className="font-semibold text-[var(--text-primary)] truncate block">
                      {triageResult.subjectKeyToName[triageResult.answers.suggested_subject.choice] ?? triageResult.answers.suggested_subject.choice}
                    </span>
                  </div>
                )}
                {triageResult.answers.needs_subtasks && (
                  <div>
                    <span className="text-[var(--text-muted)] block">
                      {lang === 'th' ? 'ควรแบ่งงานย่อย' : 'Needs subtasks'}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                      {formatPercent(triageResult.answers.needs_subtasks.noul)}
                    </span>
                  </div>
                )}
                {triageResult.answers.high_grade_impact && (
                  <div>
                    <span className="text-[var(--text-muted)] block">
                      {lang === 'th' ? 'ผลต่อคะแนนสูง' : 'High grade impact'}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                      {formatPercent(triageResult.answers.high_grade_impact.noul)}
                    </span>
                  </div>
                )}
                {triageResult.answers.complexity_rubric && (
                  <div>
                    <span className="text-[var(--text-muted)] block">
                      {lang === 'th' ? 'ความซับซ้อน (0–4)' : 'Complexity (0–4)'}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                      {triageResult.answers.complexity_rubric.score} / 4
                    </span>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleApplyTriage}
                  className="text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                >
                  {t.tasks.applySuggestions}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="task-subject" className={LABEL_CLS}>
              {t.tasks.fields.subject}
            </label>
            <select
              id="task-subject"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className={SELECT_CLS}
            >
              <option value="">{t.common.noSubject}</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code ? `${s.code} · ${s.name}` : s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="task-type" className={LABEL_CLS}>
              {t.tasks.fields.type}
            </label>
            <select
              id="task-type"
              value={assignmentType}
              onChange={(e) => setAssignmentType(e.target.value as AssignmentType)}
              className={SELECT_CLS}
            >
              {ASSIGNMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t.tasks.types[type]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="task-due-date" className={LABEL_CLS}>
              {t.tasks.fields.dueDate}
            </label>
            <input
              id="task-due-date"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="task-due-time" className={LABEL_CLS}>
              {t.tasks.fields.dueTime}
            </label>
            <input
              id="task-due-time"
              type="time"
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
              disabled={!dueDate}
              className={`${INPUT_CLS} disabled:opacity-50`}
            />
          </div>

          <div>
            <label htmlFor="task-priority" className={LABEL_CLS}>
              {t.tasks.fields.priority}
            </label>
            <select
              id="task-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as PriorityLevel)}
              className={SELECT_CLS}
            >
              {PRIORITY_LEVELS.map((p) => (
                <option key={p} value={p}>
                  {t.tasks.priority[p]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="task-status" className={LABEL_CLS}>
              {t.tasks.fields.status}
            </label>
            <select
              id="task-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as TaskStatus)}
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
            <label htmlFor="task-estimate" className={LABEL_CLS}>
              {t.tasks.fields.estimate}
            </label>
            <input
              id="task-estimate"
              type="number"
              min={0}
              max={10000}
              step={5}
              value={estimatedMinutes}
              onChange={(e) => setEstimatedMinutes(Number(e.target.value))}
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor="task-scope" className={LABEL_CLS}>
              {t.tasks.fields.scope}
            </label>
            <select
              id="task-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value as TaskScope)}
              className={SELECT_CLS}
            >
              <option value="personal">{t.tasks.scope.personal}</option>
              <option value="group">{t.tasks.scope.group}</option>
            </select>
          </div>
        </div>

        {/* Subtasks */}
        <div className="border-t border-[var(--border-subtle)] pt-4">
          <p className={LABEL_CLS}>
            {t.tasks.fields.subtasks} ({subtasks.length})
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={newSubtaskTitle}
              onChange={(e) => setNewSubtaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddSubtask();
                }
              }}
              placeholder={t.tasks.fields.addSubtask}
              className={INPUT_CLS}
            />
            <button type="button" onClick={handleAddSubtask} className={BTN_SECONDARY}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t.common.add}</span>
            </button>
          </div>
          {subtasks.length > 0 && (
            <ul className="mt-3 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {subtasks.map((st) => (
                <li key={st.id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={st.completed}
                    onChange={(e) =>
                      setSubtasks((prev) =>
                        prev.map((item) => (item.id === st.id ? { ...item, completed: e.target.checked } : item)),
                      )
                    }
                    className="h-4 w-4 accent-[var(--brand)] rounded cursor-pointer"
                  />
                  <span className={`flex-1 truncate ${st.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                    {st.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSubtasks((prev) => prev.filter((item) => item.id !== st.id))}
                    aria-label={`Remove ${st.title}`}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Attachment Links */}
        <div className="border-t border-[var(--border-subtle)] pt-4">
          <p className={LABEL_CLS}>
            {t.tasks.fields.attachments} ({attachments.length})
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={newLinkName}
              onChange={(e) => setNewLinkName(e.target.value)}
              placeholder={t.tasks.fields.addLinkName}
              className={`${INPUT_CLS} sm:col-span-4`}
            />
            <input
              type="url"
              value={newLinkUrl}
              onChange={(e) => setNewLinkUrl(e.target.value)}
              placeholder={t.tasks.fields.addLinkUrl}
              className={`${INPUT_CLS} sm:col-span-6`}
            />
            <button type="button" onClick={handleAddAttachment} className={`${BTN_SECONDARY} sm:col-span-2`}>
              <Link2 className="h-4 w-4" aria-hidden="true" />
              <span>{t.common.add}</span>
            </button>
          </div>
          {attachments.length > 0 && (
            <ul className="mt-3 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {attachments.map((att) => (
                <li key={att.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="truncate text-[var(--text-primary)]">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                    aria-label={`Remove ${att.name}`}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[var(--border-subtle)] pt-4">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>
            {t.common.cancel}
          </button>
          <button type="submit" disabled={saving} className={BTN_PRIMARY}>
            {saving ? t.common.saving : editingTask ? t.common.save : t.common.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
