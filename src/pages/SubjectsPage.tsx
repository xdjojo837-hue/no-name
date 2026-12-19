import { useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, ExternalLink, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import { deleteSubjectSafely } from '../services/firestore';
import type { FocusSession, Note, StudyFile, Subject, Task } from '../types/models';
import { formatMinutesHuman, formatRelativeDue, formatWeekdayShort } from '../utils/dates';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, statusTextClass } from '../utils/ui';
import { formatFileSize, isSafeExternalUrl } from '../utils/validation';
import { EmptyState, Skeleton } from '../components/common/Primitives';
import { SubjectIcon } from '../components/common/SubjectIcon';
import { SubjectModal } from '../components/subjects/SubjectModal';

interface Props {
  subjects: Subject[];
  tasks: Task[];
  notes: Note[];
  files: StudyFile[];
  focusSessions: FocusSession[];
  loading: boolean;
  onOpenTask: (task: Task) => void;
  onAddTaskForSubject: (subjectId: string) => void;
  onOpenNote: (noteId: string) => void;
}

export function SubjectsPage({
  subjects,
  tasks,
  notes,
  files,
  focusSessions,
  loading,
  onOpenTask,
  onAddTaskForSubject,
  onOpenNote,
}: Props) {
  const { user, profile, lang, t } = useAuth();
  const { notify, confirm } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Subject | null>(null);
  const [detailTab, setDetailTab] = useState<'tasks' | 'notes' | 'files'>('tasks');

  const selected = subjects.find((s) => s.id === selectedId) ?? null;

  const statsBySubject = useMemo(() => {
    const map = new Map<string, { total: number; done: number; focusMin: number }>();
    for (const s of subjects) map.set(s.id, { total: 0, done: 0, focusMin: 0 });
    for (const tk of tasks) {
      const entry = map.get(tk.subjectId);
      if (entry) {
        entry.total += 1;
        if (tk.status === 'completed') entry.done += 1;
      }
    }
    for (const fs of focusSessions) {
      if (fs.sessionType !== 'focus') continue;
      const entry = map.get(fs.subjectId);
      if (entry) entry.focusMin += fs.durationMinutes;
    }
    return map;
  }, [subjects, tasks, focusSessions]);

  const handleDelete = async (subject: Subject) => {
    if (!user) return;
    const ok = await confirm({
      title: t.subjects.deleteConfirmTitle,
      description: t.subjects.deleteConfirmBody,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteSubjectSafely(user.uid, subject.id);
      if (selectedId === subject.id) setSelectedId(null);
      notify(lang === 'th' ? 'ลบรายวิชาแล้ว (งานและโน้ตยังคงอยู่)' : 'Subject deleted. Related items were kept.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  if (selected) {
    const relTasks = tasks.filter((tk) => tk.subjectId === selected.id);
    const relNotes = notes.filter((n) => n.subjectId === selected.id);
    const relFiles = files.filter((f) => f.subjectId === selected.id);
    const st = statsBySubject.get(selected.id) ?? { total: 0, done: 0, focusMin: 0 };
    const rate = st.total > 0 ? Math.round((st.done / st.total) * 100) : 0;

    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{t.subjects.title}</span>
        </button>

        <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-start gap-4 min-w-0">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white"
              style={{ backgroundColor: selected.color }}
            >
              <SubjectIcon name={selected.icon} className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                {selected.code && <span className="font-mono uppercase">{selected.code}</span>}
                {selected.code && selected.teacher && <span>·</span>}
                {selected.teacher && <span>{selected.teacher}</span>}
              </div>
              <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[var(--text-primary)]">{selected.name}</h1>
              {selected.description && (
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
                  {selected.description}
                </p>
              )}
              {selected.schedule.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                  {selected.schedule.map((slot) => (
                    <span key={slot.id} className="tabular-nums">
                      <strong className="font-medium text-[var(--text-primary)]">{formatWeekdayShort(slot.day, lang)}</strong>{' '}
                      {slot.startTime}–{slot.endTime}
                      {slot.room ? ` (${slot.room})` : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditing(selected);
                setModalOpen(true);
              }}
              className={BTN_SECONDARY}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.common.edit}</span>
            </button>
            <button type="button" onClick={() => void handleDelete(selected)} className={BTN_DANGER}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.common.delete}</span>
            </button>
          </div>
        </div>

        {/* Subject stats */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <p className="text-xs text-[var(--text-secondary)]">{t.subjects.relatedTasks}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--text-primary)]">{st.done}/{st.total}</p>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <p className="text-xs text-[var(--text-secondary)]">{t.statistics.completionRate}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--text-primary)]">{rate}%</p>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <p className="text-xs text-[var(--text-secondary)]">{t.subjects.studyTime}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--text-primary)]">{formatMinutesHuman(st.focusMin, lang)}</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] overflow-x-auto">
          <div className="flex items-center gap-6 shrink-0">
            {(
              [
                ['tasks', `${t.subjects.relatedTasks} (${relTasks.length})`],
                ['notes', `${t.subjects.relatedNotes} (${relNotes.length})`],
                ['files', `${t.subjects.relatedFiles} (${relFiles.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDetailTab(id)}
                className={`border-b-2 pb-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
                  detailTab === id
                    ? 'border-[var(--brand)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {detailTab === 'tasks' && (
            <button
              type="button"
              onClick={() => onAddTaskForSubject(selected.id)}
              className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t.tasks.newTask}</span>
            </button>
          )}
        </div>

        {detailTab === 'tasks' && (
          relTasks.length === 0 ? (
            <EmptyState title={t.tasks.emptyTitle} />
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              {relTasks.map((tk) => (
                <li key={tk.id}>
                  <button
                    type="button"
                    onClick={() => onOpenTask(tk)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className={`truncate text-sm font-medium ${tk.status === 'completed' ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                      {tk.title}
                    </span>
                    <span className="flex items-center gap-3 text-xs shrink-0">
                      <span className={statusTextClass(tk.status)}>{t.tasks.status[tk.status]}</span>
                      <span className="text-[var(--text-muted)] tabular-nums">{formatRelativeDue(tk.dueDate, tk.dueTime, lang, new Date(), profile?.timezone)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        )}

        {detailTab === 'notes' && (
          relNotes.length === 0 ? (
            <EmptyState title={t.notes.emptyNotes} />
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              {relNotes.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onOpenNote(n.id)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5 truncate text-sm font-medium text-[var(--text-primary)]">
                      <FileText className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                      <span className="truncate">{n.title}</span>
                    </span>
                    <span className="text-xs text-[var(--text-muted)] shrink-0">{n.tags.join(', ')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        )}

        {detailTab === 'files' && (
          relFiles.length === 0 ? (
            <EmptyState title={t.notes.emptyFiles} />
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              {relFiles.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">{f.name}</p>
                    <p className="text-xs text-[var(--text-muted)] tabular-nums">{formatFileSize(f.sizeBytes)}</p>
                  </div>
                  {isSafeExternalUrl(f.downloadURL) && (
                    <a
                      href={f.downloadURL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline shrink-0"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{t.common.open}</span>
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )
        )}

        <SubjectModal open={modalOpen} onClose={() => setModalOpen(false)} editingSubject={editing} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.subjects.title}</h1>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className={BTN_PRIMARY}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t.subjects.newSubject}</span>
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : subjects.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-8 w-8" />}
          title={t.subjects.emptyTitle}
          description={t.subjects.emptyDesc}
          action={
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t.subjects.newSubject}</span>
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {subjects.map((subject) => {
            const st = statsBySubject.get(subject.id) ?? { total: 0, done: 0, focusMin: 0 };
            const rate = st.total > 0 ? Math.round((st.done / st.total) * 100) : 0;
            return (
              <div
                key={subject.id}
                className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 hover:bg-[var(--surface-hover)] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(subject.id)}
                  className="text-left cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-white shrink-0"
                      style={{ backgroundColor: subject.color }}
                    >
                      <SubjectIcon name={subject.icon} className="h-5 w-5" />
                    </div>
                    {subject.code && (
                      <span className="font-mono text-xs text-[var(--text-muted)] uppercase">{subject.code}</span>
                    )}
                  </div>
                  <h2 className="mt-4 truncate text-base font-semibold text-[var(--text-primary)]">{subject.name}</h2>
                  {subject.teacher && (
                    <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">{subject.teacher}</p>
                  )}
                </button>

                <div className="mt-5 space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] tabular-nums">
                    <span>
                      {st.done}/{st.total} {t.subjects.relatedTasks.toLowerCase()}
                    </span>
                    <span>{formatMinutesHuman(st.focusMin, lang)}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                    <div className="h-full rounded-full transition-[width]" style={{ width: `${rate}%`, backgroundColor: subject.color }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SubjectModal open={modalOpen} onClose={() => setModalOpen(false)} editingSubject={editing} />
    </div>
  );
}
