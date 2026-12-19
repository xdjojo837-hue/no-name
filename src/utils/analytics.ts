import type { FocusSession, LanguageCode, Subject, Task } from '../types/models';
import { DEFAULT_TIMEZONE } from './constants';
import {
  addDays,
  extractDateInBangkok,
  formatShortDate,
  formatWeekdayShort,
  getTodayDateString,
  isTaskOverdue,
  parseDateOnly,
} from './dates';

export interface SummaryMetrics {
  total: number;
  pending: number; // not_started
  inProgress: number;
  completed: number;
  overdue: number;
  completionRate: number; // 0..100
  onTimeRate: number | null; // null if no completed dated tasks
  totalFocusMinutes: number;
  focusSessionCount: number;
  todayFocusMinutes: number;
  weekFocusMinutes: number;
}

export interface DailyStudyPoint {
  date: string;
  label: string;
  hours: number;
  minutes: number;
}

export interface CompletionTrendPoint {
  date: string;
  label: string;
  completed: number;
  due: number;
}

export interface SubjectBreakdown {
  subjectId: string;
  name: string;
  color: string;
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  completionRate: number;
  focusMinutes: number;
}

export function computeSummaryMetrics(
  tasks: Task[],
  sessions: FocusSession[],
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): SummaryMetrics {
  const total = tasks.length;
  let pending = 0;
  let inProgress = 0;
  let completed = 0;
  let overdue = 0;
  let completedWithDue = 0;
  let completedOnTime = 0;

  for (const task of tasks) {
    if (task.status === 'completed') {
      completed += 1;
      if (task.dueDate) {
        completedWithDue += 1;
        const completedDate = task.completedAt ? extractDateInBangkok(task.completedAt, timeZone) : '';
        if (completedDate && completedDate <= task.dueDate) {
          completedOnTime += 1;
        } else if (!completedDate) {
          // If completedAt timestamp wasn't recorded, count conservatively as on time only when not overdue
          completedOnTime += 1;
        }
      }
    } else {
      if (task.status === 'in_progress') inProgress += 1;
      else pending += 1;
      if (isTaskOverdue(task.dueDate, task.dueTime, task.status, now, timeZone)) {
        overdue += 1;
      }
    }
  }

  const today = getTodayDateString(now, timeZone);
  const weekStart = addDays(today, -6);

  const focusOnly = sessions.filter((s) => s.sessionType === 'focus');
  let totalFocusMinutes = 0;
  let todayFocusMinutes = 0;
  let weekFocusMinutes = 0;

  for (const s of focusOnly) {
    const mins = Math.max(0, s.durationMinutes || 0);
    totalFocusMinutes += mins;
    const sessionDate = extractDateInBangkok(s.endTime || s.startTime, timeZone);
    if (sessionDate === today) todayFocusMinutes += mins;
    if (sessionDate && sessionDate >= weekStart && sessionDate <= today) weekFocusMinutes += mins;
  }

  return {
    total,
    pending,
    inProgress,
    completed,
    overdue,
    completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
    onTimeRate: completedWithDue > 0 ? Math.round((completedOnTime / completedWithDue) * 100) : null,
    totalFocusMinutes,
    focusSessionCount: focusOnly.length,
    todayFocusMinutes,
    weekFocusMinutes,
  };
}

export function computeWeeklyStudyHours(
  sessions: FocusSession[],
  lang: LanguageCode,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): DailyStudyPoint[] {
  const today = getTodayDateString(now, timeZone);
  const byDate = new Map<string, number>();

  for (const s of sessions) {
    if (s.sessionType !== 'focus') continue;
    const d = extractDateInBangkok(s.endTime || s.startTime, timeZone);
    if (!d) continue;
    byDate.set(d, (byDate.get(d) ?? 0) + Math.max(0, s.durationMinutes || 0));
  }

  const points: DailyStudyPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = addDays(today, offset);
    const parsed = parseDateOnly(date);
    const label = parsed ? formatWeekdayShort(parsed.getUTCDay(), lang) : date;
    const minutes = byDate.get(date) ?? 0;
    points.push({
      date,
      label,
      minutes,
      hours: Number((minutes / 60).toFixed(2)),
    });
  }
  return points;
}

export function computeCompletionTrend(
  tasks: Task[],
  lang: LanguageCode,
  daysCount = 14,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): CompletionTrendPoint[] {
  const today = getTodayDateString(now, timeZone);
  const completedByDate = new Map<string, number>();
  const dueByDate = new Map<string, number>();

  for (const task of tasks) {
    if (task.dueDate) {
      dueByDate.set(task.dueDate, (dueByDate.get(task.dueDate) ?? 0) + 1);
    }
    if (task.status === 'completed' && task.completedAt) {
      const cd = extractDateInBangkok(task.completedAt, timeZone);
      if (cd) completedByDate.set(cd, (completedByDate.get(cd) ?? 0) + 1);
    }
  }

  const points: CompletionTrendPoint[] = [];
  for (let offset = -(daysCount - 1); offset <= 0; offset += 1) {
    const date = addDays(today, offset);
    points.push({
      date,
      label: formatShortDate(date, lang),
      completed: completedByDate.get(date) ?? 0,
      due: dueByDate.get(date) ?? 0,
    });
  }
  return points;
}

export function computeSubjectBreakdowns(
  subjects: Subject[],
  tasks: Task[],
  sessions: FocusSession[],
  unassignedLabel: string,
): SubjectBreakdown[] {
  const map = new Map<string, SubjectBreakdown>();

  for (const subj of subjects) {
    map.set(subj.id, {
      subjectId: subj.id,
      name: subj.name,
      color: subj.color,
      totalTasks: 0,
      completedTasks: 0,
      pendingTasks: 0,
      completionRate: 0,
      focusMinutes: 0,
    });
  }

  const ensureUnassigned = () => {
    if (!map.has('')) {
      map.set('', {
        subjectId: '',
        name: unassignedLabel,
        color: '#87796C',
        totalTasks: 0,
        completedTasks: 0,
        pendingTasks: 0,
        completionRate: 0,
        focusMinutes: 0,
      });
    }
    return map.get('')!;
  };

  for (const task of tasks) {
    const entry = map.get(task.subjectId) ?? ensureUnassigned();
    entry.totalTasks += 1;
    if (task.status === 'completed') entry.completedTasks += 1;
    else entry.pendingTasks += 1;
  }

  for (const session of sessions) {
    if (session.sessionType !== 'focus') continue;
    const entry = map.get(session.subjectId) ?? ensureUnassigned();
    entry.focusMinutes += Math.max(0, session.durationMinutes || 0);
  }

  return Array.from(map.values())
    .map((item) => ({
      ...item,
      completionRate: item.totalTasks > 0 ? Math.round((item.completedTasks / item.totalTasks) * 100) : 0,
    }))
    .sort((a, b) => b.totalTasks - a.totalTasks || b.focusMinutes - a.focusMinutes);
}

export function computeSubtaskProgress(subtasks: Array<{ completed: boolean }>): {
  completed: number;
  total: number;
  percent: number;
} {
  const total = subtasks.length;
  if (total === 0) return { completed: 0, total: 0, percent: 0 };
  const completed = subtasks.filter((s) => s.completed).length;
  return { completed, total, percent: Math.round((completed / total) * 100) };
}
