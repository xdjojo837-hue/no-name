import { useMemo, useState } from 'react';
import { Check, CheckSquare, Download, Pencil, Plus, Search, Timer, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import { deleteTask, updateTask } from '../services/firestore';
import type { AssignmentType, PriorityLevel, Subject, Task, TaskStatus } from '../types/models';
import { computeSubtaskProgress } from '../utils/analytics';
import { ASSIGNMENT_TYPES, PRIORITY_LEVELS, TASK_STATUSES } from '../utils/constants';
import {
  formatMinutesHuman,
  formatRelativeDue,
  isTaskDueToday,
  isTaskOverdue,
  isTaskUpcoming,
} from '../utils/dates';
import { computeSmartPriority } from '../utils/priority';
import {
  bandTextClass,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  priorityDotClass,
  priorityTextClass,
  SELECT_CLS,
  statusTextClass,
} from '../utils/ui';
import { EmptyState, Skeleton } from '../components/common/Primitives';
import { GoogleTasksModal } from '../components/tasks/GoogleTasksModal';

type TaskView = 'all' | 'today' | 'upcoming' | 'overdue' | 'completed' | 'bySubject' | 'byPriority';
type TaskSort = 'smart' | 'dueDate' | 'priority' | 'updated' | 'estimate';

interface Props {
  tasks: Task[];
  subjects: Subject[];
  loading: boolean;
  onAddTask: () => void;
  onOpenTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onStartFocus: (task: Task) => void;
}

const PRIORITY_RANK: Record<PriorityLevel, number> = { high: 3, medium: 2, low: 1 };

export function TasksPage({ tasks, subjects, loading, onAddTask, onOpenTask, onEditTask, onStartFocus }: Props) {
  const { user, profile, lang, t } = useAuth();
  const { notify, confirm } = useToast();

  const [view, setView] = useState<TaskView>('all');
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | PriorityLevel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | AssignmentType>('all');
  const [sortBy, setSortBy] = useState<TaskSort>('smart');
  const [googleModalOpen, setGoogleModalOpen] = useState(false);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const tz = profile?.timezone;

  const scoredTasks = useMemo(
    () => tasks.map((task) => ({ task, smart: computeSmartPriority(task, new Date(), tz) })),
    [tasks, tz],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    const list = scoredTasks.filter(({ task }) => {
      if (view === 'today' && !isTaskDueToday(task.dueDate, now, tz)) return false;
      if (view === 'upcoming' && !isTaskUpcoming(task.dueDate, task.status, now, tz)) return false;
      if (view === 'overdue' && !isTaskOverdue(task.dueDate, task.dueTime, task.status, now, tz)) return false;
      if (view === 'completed' && task.status !== 'completed') return false;

      if (subjectFilter === '__none__' && task.subjectId !== '') return false;
      if (subjectFilter !== 'all' && subjectFilter !== '__none__' && task.subjectId !== subjectFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (statusFilter !== 'all' && task.status !== statusFilter) return false;
      if (typeFilter !== 'all' && task.assignmentType !== typeFilter) return false;

      if (q) {
        const subjName = subjectMap.get(task.subjectId)?.name.toLowerCase() ?? '';
        const match =
          task.title.toLowerCase().includes(q) ||
          task.description.toLowerCase().includes(q) ||
          subjName.includes(q);
        if (!match) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const doneDiff = Number(a.task.status === 'completed') - Number(b.task.status === 'completed');
      if (sortBy === 'smart') {
        return doneDiff || b.smart.score - a.smart.score || (a.task.dueDate || '9999').localeCompare(b.task.dueDate || '9999');
      }
      if (sortBy === 'dueDate') {
        return doneDiff || (a.task.dueDate || '9999').localeCompare(b.task.dueDate || '9999') || (a.task.dueTime || '99:99').localeCompare(b.task.dueTime || '99:99');
      }
      if (sortBy === 'priority') {
        return doneDiff || PRIORITY_RANK[b.task.priority] - PRIORITY_RANK[a.task.priority];
      }
      if (sortBy === 'estimate') {
        return doneDiff || b.task.estimatedMinutes - a.task.estimatedMinutes;
      }
      return (b.task.updatedAt ?? '').localeCompare(a.task.updatedAt ?? '');
    });

    return list;
  }, [scoredTasks, view, search, subjectFilter, priorityFilter, statusFilter, typeFilter, sortBy, subjectMap, tz]);

  const toggleComplete = async (task: Task) => {
    if (!user) return;
    try {
      await updateTask(user.uid, task.id, {
        status: task.status === 'completed' ? 'not_started' : 'completed',
      });
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleDelete = async (task: Task) => {
    if (!user) return;
    const ok = await confirm({
      title: t.tasks.deleteConfirmTitle,
      description: t.tasks.deleteConfirmBody,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteTask(user.uid, task.id);
      notify(lang === 'th' ? 'ลบงานแล้ว' : 'Assignment deleted.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const views: Array<{ id: TaskView; label: string }> = [
    { id: 'all', label: t.tasks.views.all },
    { id: 'today', label: t.tasks.views.today },
    { id: 'upcoming', label: t.tasks.views.upcoming },
    { id: 'overdue', label: t.tasks.views.overdue },
    { id: 'completed', label: t.tasks.views.completed },
    { id: 'bySubject', label: t.tasks.views.bySubject },
    { id: 'byPriority', label: t.tasks.views.byPriority },
  ];

  const grouped = useMemo(() => {
    if (view !== 'bySubject' && view !== 'byPriority') return null;
    const groups = new Map<string, { key: string; label: string; color?: string; items: typeof filtered }>();

    if (view === 'byPriority') {
      for (const p of ['high', 'medium', 'low'] as PriorityLevel[]) {
        groups.set(p, { key: p, label: t.tasks.priority[p], items: [] });
      }
      for (const entry of filtered) {
        groups.get(entry.task.priority)?.items.push(entry);
      }
      return Array.from(groups.values()).filter((g) => g.items.length > 0);
    }

    for (const entry of filtered) {
      const subj = subjectMap.get(entry.task.subjectId);
      const key = subj?.id ?? '__none__';
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          label: subj ? subj.name : t.common.noSubject,
          color: subj?.color,
          items: [],
        });
      }
      groups.get(key)!.items.push(entry);
    }
    return Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
  }, [view, filtered, subjectMap, t]);

  const hasActiveFilters =
    search.trim() !== '' ||
    subjectFilter !== 'all' ||
    priorityFilter !== 'all' ||
    statusFilter !== 'all' ||
    typeFilter !== 'all';

  const renderRow = ({ task, smart }: (typeof filtered)[number]) => {
    const subj = subjectMap.get(task.subjectId);
    const done = task.status === 'completed';
    const overdue = isTaskOverdue(task.dueDate, task.dueTime, task.status, new Date(), tz);
    const sub = computeSubtaskProgress(task.subtasks);

    return (
      <li
        key={task.id}
        className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5 hover:bg-[var(--surface-hover)] transition-colors"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <button
            type="button"
            onClick={() => void toggleComplete(task)}
            aria-label={done ? `Mark ${task.title} incomplete` : `Mark ${task.title} completed`}
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors cursor-pointer ${
              done
                ? 'border-[var(--success)] bg-[var(--success)] text-white'
                : 'border-[var(--border)] hover:border-[var(--brand)]'
            }`}
          >
            {done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={() => onOpenTask(task)}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            <p className={`truncate text-sm font-medium ${done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
              {task.title}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
              {subj && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: subj.color }} />
                  <span className="truncate max-w-[140px]">{subj.name}</span>
                </span>
              )}
              <span>{t.tasks.types[task.assignmentType]}</span>
              <span className={`inline-flex items-center gap-1 ${priorityTextClass(task.priority)}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${priorityDotClass(task.priority)}`} />
                {t.tasks.priority[task.priority]}
              </span>
              <span className={statusTextClass(task.status)}>{t.tasks.status[task.status]}</span>
              {sub.total > 0 && (
                <span className="font-mono tabular-nums text-[var(--text-muted)]">
                  {sub.completed}/{sub.total} ({sub.percent}%)
                </span>
              )}
              {task.estimatedMinutes > 0 && (
                <span className="tabular-nums text-[var(--text-muted)]">
                  {formatMinutesHuman(task.estimatedMinutes, lang)}
                </span>
              )}
            </div>
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 pl-8 sm:justify-end sm:pl-0 shrink-0">
          <div className="flex items-center gap-4 text-xs">
            <span className={`tabular-nums whitespace-nowrap ${overdue ? 'font-medium text-[var(--danger)]' : 'text-[var(--text-secondary)]'}`}>
              {formatRelativeDue(task.dueDate, task.dueTime, lang, new Date(), tz)}
            </span>
            {!done && (
              <span
                title={`${t.tasks.smartPriority}: ${smart.score}/100`}
                className={`font-mono font-semibold tabular-nums w-8 text-right ${bandTextClass(smart.band)}`}
              >
                {smart.score}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {!done && (
              <button
                type="button"
                onClick={() => onStartFocus(task)}
                aria-label={`${t.focus.focusLabel}: ${task.title}`}
                title={t.home.startFocus}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] hover:text-[var(--brand)] cursor-pointer"
              >
                <Timer className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onEditTask(task)}
              aria-label={`${t.common.edit} ${task.title}`}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDelete(task)}
              aria-label={`${t.common.delete} ${task.title}`}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.tasks.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {t.home.ruleBasedNote} · <span className="tabular-nums">{filtered.length}</span> {t.home.assignments}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setGoogleModalOpen(true)} className={BTN_SECONDARY}>
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{t.tasks.googleTasks}</span>
          </button>
          <button type="button" onClick={onAddTask} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t.tasks.newTask}</span>
          </button>
        </div>
      </div>

      {/* View Tabs (hairline underline style) */}
      <div className="overflow-x-auto border-b border-[var(--border)]">
        <div role="tablist" aria-label="Task views" className="flex items-center gap-5 min-w-max">
          {views.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setView(item.id)}
                className={`border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-[var(--brand)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.tasks.searchPlaceholder}
            aria-label={t.common.search}
            className={`${INPUT_CLS} pl-9 bg-[var(--surface)]`}
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} aria-label={t.tasks.fields.subject} className={SELECT_CLS}>
            <option value="all">{t.tasks.fields.subject}: {t.common.all}</option>
            <option value="__none__">{t.common.noSubject}</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>

          <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value as 'all' | PriorityLevel)} aria-label={t.tasks.fields.priority} className={SELECT_CLS}>
            <option value="all">{t.tasks.fields.priority}: {t.common.all}</option>
            {PRIORITY_LEVELS.map((p) => (
              <option key={p} value={p}>{t.tasks.priority[p]}</option>
            ))}
          </select>

          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | TaskStatus)} aria-label={t.tasks.fields.status} className={SELECT_CLS}>
            <option value="all">{t.tasks.fields.status}: {t.common.all}</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>{t.tasks.status[s]}</option>
            ))}
          </select>

          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'all' | AssignmentType)} aria-label={t.tasks.fields.type} className={SELECT_CLS}>
            <option value="all">{t.tasks.fields.type}: {t.common.all}</option>
            {ASSIGNMENT_TYPES.map((tp) => (
              <option key={tp} value={tp}>{t.tasks.types[tp]}</option>
            ))}
          </select>

          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as TaskSort)} aria-label={t.tasks.sortBy} className={`${SELECT_CLS} col-span-2 sm:col-span-1`}>
            <option value="smart">{t.tasks.sort.smart}</option>
            <option value="dueDate">{t.tasks.sort.dueDate}</option>
            <option value="priority">{t.tasks.sort.priority}</option>
            <option value="estimate">{t.tasks.sort.estimate}</option>
            <option value="updated">{t.tasks.sort.updated}</option>
          </select>
        </div>
      </div>

      {hasActiveFilters && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setSubjectFilter('all');
              setPriorityFilter('all');
              setStatusFilter('all');
              setTypeFilter('all');
            }}
            className="text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
          >
            {t.common.reset} {t.common.filter}
          </button>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-8 w-8" />}
          title={t.tasks.emptyTitle}
          description={t.tasks.emptyDesc}
          action={
            <button type="button" onClick={onAddTask} className={BTN_PRIMARY}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t.tasks.newTask}</span>
            </button>
          }
        />
      ) : grouped ? (
        <div className="space-y-6">
          {grouped.map((group) => (
            <section key={group.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/35 px-5 py-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                  {group.color && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: group.color }} />}
                  <span>{group.label}</span>
                </h2>
                <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">{group.items.length}</span>
              </div>
              <ul className="divide-y divide-[var(--border-subtle)]">{group.items.map(renderRow)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          <ul className="divide-y divide-[var(--border-subtle)]">{filtered.map(renderRow)}</ul>
        </section>
      )}

      <GoogleTasksModal
        open={googleModalOpen}
        onClose={() => setGoogleModalOpen(false)}
        existingTasks={tasks}
      />
    </div>
  );
}
