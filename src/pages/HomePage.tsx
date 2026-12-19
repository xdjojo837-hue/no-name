import { useMemo } from 'react';
import {
  ArrowRight,
  CalendarDays,
  Check,
  FileText,
  Pencil,
  Plus,
  Sparkles,
  Timer,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import { updateTask } from '../services/firestore';
import type { FocusSession, NavSection, Subject, Task } from '../types/models';
import { computeSummaryMetrics } from '../utils/analytics';
import {
  formatFullDate,
  formatMinutesHuman,
  formatRelativeDue,
  formatShortDate,
  getCurrentHourInZone,
  isTaskDueToday,
  isTaskOverdue,
  isTaskUpcoming,
} from '../utils/dates';
import { computeSmartPriority, formatPriorityExplanation } from '../utils/priority';
import { bandTextClass, priorityDotClass, priorityTextClass } from '../utils/ui';
import { EmptyState, Skeleton } from '../components/common/Primitives';

interface Props {
  tasks: Task[];
  subjects: Subject[];
  focusSessions: FocusSession[];
  loading: boolean;
  onQuickAdd: () => void;
  onOpenTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onNavigate: (section: NavSection) => void;
  onOpenStudyAi: () => void;
  onStartFocus: (task?: Task) => void;
}

export function HomePage({
  tasks,
  subjects,
  focusSessions,
  loading,
  onQuickAdd,
  onOpenTask,
  onEditTask,
  onNavigate,
  onOpenStudyAi,
  onStartFocus,
}: Props) {
  const { user, profile, lang, t } = useAuth();
  const { notify } = useToast();

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const metrics = useMemo(
    () => computeSummaryMetrics(tasks, focusSessions, new Date(), profile?.timezone),
    [tasks, focusSessions, profile?.timezone],
  );

  const hour = getCurrentHourInZone(new Date(), profile?.timezone);
  const greeting = hour < 12 ? t.greeting.morning : hour < 18 ? t.greeting.afternoon : t.greeting.evening;
  const firstName = (profile?.displayName ?? '').trim().split(/\s+/)[0] || '';
  const todayLabel = formatFullDate(new Date(), lang, profile?.timezone);

  const todaysTasks = useMemo(
    () =>
      tasks
        .filter((tk) => isTaskDueToday(tk.dueDate, new Date(), profile?.timezone))
        .sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99')),
    [tasks, profile?.timezone],
  );

  const upcomingTasks = useMemo(
    () =>
      tasks
        .filter((tk) => isTaskUpcoming(tk.dueDate, tk.status, new Date(), profile?.timezone))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99'))
        .slice(0, 6),
    [tasks, profile?.timezone],
  );

  const recommended = useMemo(() => {
    const active = tasks.filter((tk) => tk.status !== 'completed');
    if (active.length === 0) return null;
    const ranked = active
      .map((task) => ({ task, result: computeSmartPriority(task, new Date(), profile?.timezone) }))
      .sort((a, b) => b.result.score - a.result.score || (a.task.dueDate || '9999').localeCompare(b.task.dueDate || '9999'));
    return ranked[0];
  }, [tasks, profile?.timezone]);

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

  const statItems = [
    { label: t.home.total, value: metrics.total, tone: 'text-[var(--text-primary)]' },
    { label: t.home.pending, value: metrics.pending, tone: 'text-[var(--text-primary)]' },
    { label: t.home.inProgress, value: metrics.inProgress, tone: 'text-[var(--brand)]' },
    { label: t.home.completed, value: metrics.completed, tone: 'text-[var(--success)]' },
    { label: t.home.overdue, value: metrics.overdue, tone: metrics.overdue > 0 ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]' },
  ];

  return (
    <div className="space-y-8">
      {/* Greeting Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-[var(--text-secondary)]">{todayLabel}</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            {greeting}{firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
        <button
          type="button"
          onClick={onQuickAdd}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-medium text-[var(--brand-contrast)] hover:bg-[var(--brand-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t.home.addHomework}</span>
        </button>
      </div>

      {/* 5 Summary Metrics Strip */}
      <section aria-label="Assignment summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {statItems.map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4"
          >
            <p className="text-xs font-medium text-[var(--text-secondary)]">{item.label}</p>
            {loading ? (
              <Skeleton className="mt-2.5 h-8 w-14" />
            ) : (
              <p className={`mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight tabular-nums ${item.tone}`}>
                {item.value}
              </p>
            )}
          </div>
        ))}
      </section>

      {/* Main 2-column workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Today's Tasks + Upcoming Deadlines */}
        <div className="space-y-6 lg:col-span-8">
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.home.todaysTasks}</h2>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
              >
                <span>{t.common.viewAll}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {loading ? (
              <div className="space-y-3 p-5">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            ) : todaysTasks.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-sm font-medium text-[var(--text-primary)]">{t.home.noTasksToday}</p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">{t.home.noTasksTodayDesc}</p>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {todaysTasks.map((task) => {
                  const subj = subjectMap.get(task.subjectId);
                  const done = task.status === 'completed';
                  const overdue = isTaskOverdue(task.dueDate, task.dueTime, task.status, new Date(), profile?.timezone);
                  return (
                    <li
                      key={task.id}
                      className="flex items-center gap-3 px-5 py-3.5 hover:bg-[var(--surface-hover)] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => void toggleComplete(task)}
                        aria-label={done ? `Mark ${task.title} incomplete` : `Mark ${task.title} completed`}
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors cursor-pointer ${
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
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                          {subj && (
                            <span className="inline-flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: subj.color }} />
                              {subj.name}
                            </span>
                          )}
                          <span className={`tabular-nums ${overdue ? 'text-[var(--danger)] font-medium' : ''}`}>
                            {task.dueTime || t.common.today}
                          </span>
                          <span className={`inline-flex items-center gap-1 ${priorityTextClass(task.priority)}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${priorityDotClass(task.priority)}`} />
                            {t.tasks.priority[task.priority]}
                          </span>
                          <span>{t.tasks.status[task.status]}</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditTask(task)}
                        aria-label={`${t.common.edit} ${task.title}`}
                        className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.home.upcomingDeadlines}</h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
              >
                <span>{t.nav.calendar}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {loading ? (
              <div className="space-y-3 p-5">
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            ) : upcomingTasks.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title={t.home.noUpcoming}
                  description={lang === 'th' ? 'เพิ่มกำหนดส่งใหม่เพื่อให้ StudySpace ช่วยจัดลำดับ' : 'Add assignments with due dates to see your upcoming schedule.'}
                />
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {upcomingTasks.map((task) => {
                  const subj = subjectMap.get(task.subjectId);
                  return (
                    <li key={task.id}>
                      <button
                        type="button"
                        onClick={() => onOpenTask(task)}
                        className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--text-primary)]">{task.title}</p>
                          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                            {subj ? subj.name : t.common.noSubject} · {t.tasks.types[task.assignmentType]}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-xs font-medium text-[var(--text-primary)] tabular-nums">
                            {formatShortDate(task.dueDate, lang)}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            {formatRelativeDue(task.dueDate, task.dueTime, lang, new Date(), profile?.timezone)}
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Right: Recommended Next, Progress, Quick Actions */}
        <div className="space-y-6 lg:col-span-4">
          {/* Recommended Next */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.home.recommendedNext}</h2>
              <span className="text-[11px] text-[var(--text-muted)]">{t.home.ruleBasedNote}</span>
            </div>
            {loading ? (
              <Skeleton className="mt-4 h-20" />
            ) : !recommended ? (
              <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.home.noPendingRecommended}</p>
            ) : (
              <div className="mt-3 space-y-3">
                <div>
                  <button
                    type="button"
                    onClick={() => onOpenTask(recommended.task)}
                    className="text-left text-base font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--brand)] transition-colors cursor-pointer"
                  >
                    {recommended.task.title}
                  </button>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {formatPriorityExplanation(recommended.result, lang)}
                  </p>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
                  <span className={`font-mono text-sm font-semibold tabular-nums ${bandTextClass(recommended.result.band)}`}>
                    {recommended.result.score}/100
                  </span>
                  <button
                    type="button"
                    onClick={() => onStartFocus(recommended.task)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand)] hover:underline cursor-pointer"
                  >
                    <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.home.startFocus}</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Overall Progress & Weekly Focus */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.home.weeklyProgress}</h2>
            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
                  {metrics.completionRate}%
                </span>
                <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                  {metrics.completed} {t.home.completedOf} {metrics.total} {t.home.assignments}
                </span>
              </div>
              <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                <div
                  className="h-full rounded-full bg-[var(--brand)] transition-[width] duration-300"
                  style={{ width: `${metrics.completionRate}%` }}
                />
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-sm">
              <span className="text-[var(--text-secondary)]">{t.home.focusThisWeek}</span>
              <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                {formatMinutesHuman(metrics.weekFocusMinutes, lang)}
              </span>
            </div>
          </section>

          {/* Quick Actions */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.home.quickActions}</h2>
            <div className="mt-3 divide-y divide-[var(--border-subtle)]">
              {[
                { label: t.home.startFocus, icon: Timer, onClick: () => onStartFocus() },
                { label: t.home.openCalendar, icon: CalendarDays, onClick: () => onNavigate('calendar') },
                { label: t.home.createNote, icon: FileText, onClick: () => onNavigate('notes') },
                { label: t.home.openStudyAi, icon: Sparkles, onClick: onOpenStudyAi },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.label}
                    type="button"
                    onClick={action.onClick}
                    className="flex w-full items-center justify-between py-2.5 text-sm text-[var(--text-primary)] hover:text-[var(--brand)] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>{action.label}</span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
