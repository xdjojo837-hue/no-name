import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  buildMonthGrid,
  buildWeekDays,
  diffDays,
  extractDateInBangkok,
  formatMinutesHuman,
  generateInviteCode,
  getTodayDateString,
  isTaskDueToday,
  isTaskOverdue,
  parseDateOnly,
} from './dates';
import { computeSmartPriority, formatPriorityExplanation } from './priority';
import {
  computeCompletionTrend,
  computeSubjectBreakdowns,
  computeSubtaskProgress,
  computeSummaryMetrics,
  computeWeeklyStudyHours,
} from './analytics';
import {
  calculateElapsedMinutes,
  calculateProgressRatio,
  calculateRemainingSeconds,
  createIdleTimerState,
  formatCountdown,
} from './timer';
import {
  extractSpreadsheetId,
  formatFileSize,
  isSafeExternalUrl,
  isValidDateInput,
  isValidInviteCodeFormat,
  isValidTimeInput,
  validateSubjectInput,
  validateTaskInput,
  validateUploadFile,
} from './validation';
import type { FocusSession, Subject, Task } from '../types/models';

const NOW_BKK = new Date('2026-05-10T08:00:00+07:00'); // 2026-05-10 08:00 Bangkok (01:00 UTC)
const NOW_LATE_UTC = new Date('2026-05-09T19:00:00Z'); // 2026-05-10 02:00 Bangkok

test('Asia/Bangkok date strings never shift to UTC day', () => {
  assert.equal(getTodayDateString(NOW_BKK), '2026-05-10');
  assert.equal(getTodayDateString(NOW_LATE_UTC), '2026-05-10');
  assert.equal(extractDateInBangkok('2026-05-09T20:30:00Z'), '2026-05-10');
  assert.equal(addDays('2026-05-10', -1), '2026-05-09');
  assert.equal(addDays('2026-05-31', 1), '2026-06-01');
  assert.equal(diffDays('2026-05-10', '2026-05-15'), 5);
  assert.equal(parseDateOnly('2026-02-30'), null);
});

test('overdue and due-today detection respects date, time, and completion', () => {
  assert.equal(isTaskOverdue('2026-05-09', '', 'not_started', NOW_BKK), true);
  assert.equal(isTaskOverdue('2026-05-09', '', 'completed', NOW_BKK), false);
  assert.equal(isTaskOverdue('2026-05-10', '07:30', 'not_started', NOW_BKK), true);
  assert.equal(isTaskOverdue('2026-05-10', '17:00', 'not_started', NOW_BKK), false);
  assert.equal(isTaskDueToday('2026-05-10', NOW_LATE_UTC), true);
  assert.equal(isTaskDueToday('2026-05-09', NOW_LATE_UTC), false);
});

test('calendar grids and invite codes have exact structure', () => {
  const month = buildMonthGrid(2026, 4); // May 2026
  assert.equal(month.length, 42);
  assert.equal(month.filter((c) => c.inMonth).length, 31);
  const week = buildWeekDays('2026-05-13'); // Wednesday -> starts Sunday 2026-05-10
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-05-10');
  assert.equal(week[6], '2026-05-16');

  const code = generateInviteCode(7);
  assert.equal(isValidInviteCodeFormat(code), true);
  assert.equal(formatMinutesHuman(135, 'en'), '2h 15m');
});

test('Smart Priority ranks overdue high-priority heavy exam above distant low homework', () => {
  const urgent = computeSmartPriority(
    {
      dueDate: '2026-05-09',
      dueTime: '23:59',
      priority: 'high',
      status: 'not_started',
      estimatedMinutes: 200,
      assignmentType: 'exam',
    },
    NOW_BKK,
  );
  const relaxed = computeSmartPriority(
    {
      dueDate: '2026-05-25',
      dueTime: '',
      priority: 'low',
      status: 'not_started',
      estimatedMinutes: 20,
      assignmentType: 'homework',
    },
    NOW_BKK,
  );
  const done = computeSmartPriority(
    {
      dueDate: '2026-05-01',
      dueTime: '',
      priority: 'high',
      status: 'completed',
      estimatedMinutes: 300,
      assignmentType: 'project',
    },
    NOW_BKK,
  );

  assert.equal(urgent.score, 100);
  assert.equal(urgent.band, 'critical');
  assert.ok(formatPriorityExplanation(urgent, 'en').includes('Past due'));
  assert.ok(urgent.score > relaxed.score);
  assert.equal(relaxed.band, 'low');
  assert.equal(done.score, 0);
  assert.equal(done.band, 'done');
});

test('Pomodoro timer calculates remaining seconds from wall-clock timestamp accurately', () => {
  const idle = createIdleTimerState('focus', 25, 5);
  assert.equal(idle.totalSeconds, 1500);
  assert.equal(formatCountdown(1500), '25:00');
  assert.equal(formatCountdown(3665), '1:01:05');

  const startMs = 1_700_000_000_000;
  const running = { ...idle, status: 'running' as const, startedAtMs: startMs, endAtMs: startMs + 1500_000 };
  // Simulate tab suspended for 12 minutes 30 seconds
  const laterMs = startMs + 750_000;
  assert.equal(calculateRemainingSeconds(running, laterMs), 750);
  assert.equal(calculateElapsedMinutes(running, laterMs), 12);
  assert.equal(calculateProgressRatio(running, laterMs), 0.5);
  // Past completion clamps to 0
  assert.equal(calculateRemainingSeconds(running, startMs + 2_000_000), 0);
});

test('Analytics handles empty and populated datasets accurately', () => {
  const empty = computeSummaryMetrics([], [], NOW_BKK);
  assert.equal(empty.total, 0);
  assert.equal(empty.completionRate, 0);
  assert.equal(empty.onTimeRate, null);

  const subjects: Subject[] = [
    { id: 's1', ownerId: 'u1', name: 'Biology', code: 'BIO101', teacher: '', color: '#6E7F63', icon: 'dna', description: '', schedule: [] },
  ];
  const tasks: Task[] = [
    {
      id: 't1', ownerId: 'u1', title: 'Lab 1', description: '', subjectId: 's1',
      assignmentType: 'lab', dueDate: '2026-05-10', dueTime: '', priority: 'high',
      status: 'completed', estimatedMinutes: 60, scope: 'personal', attachments: [], subtasks: [],
      completedAt: '2026-05-09T10:00:00Z', googleTaskId: '',
    },
    {
      id: 't2', ownerId: 'u1', title: 'Lab 2', description: '', subjectId: 's1',
      assignmentType: 'lab', dueDate: '2026-05-08', dueTime: '', priority: 'medium',
      status: 'completed', estimatedMinutes: 60, scope: 'personal', attachments: [], subtasks: [],
      completedAt: '2026-05-09T10:00:00Z', googleTaskId: '',
    },
    {
      id: 't3', ownerId: 'u1', title: 'Quiz', description: '', subjectId: '',
      assignmentType: 'exam', dueDate: '2026-05-09', dueTime: '', priority: 'high',
      status: 'in_progress', estimatedMinutes: 30, scope: 'personal', attachments: [], subtasks: [],
      completedAt: '', googleTaskId: '',
    },
  ];
  const sessions: FocusSession[] = [
    { id: 'f1', userId: 'u1', subjectId: 's1', assignmentId: 't1', startTime: '2026-05-10T01:00:00+07:00', endTime: '2026-05-10T01:50:00+07:00', durationMinutes: 50, sessionType: 'focus', completed: true },
    { id: 'f2', userId: 'u1', subjectId: 's1', assignmentId: '', startTime: '2026-05-10T01:50:00+07:00', endTime: '2026-05-10T02:00:00+07:00', durationMinutes: 10, sessionType: 'break', completed: true },
  ];

  const stats = computeSummaryMetrics(tasks, sessions, NOW_BKK);
  assert.equal(stats.total, 3);
  assert.equal(stats.completed, 2);
  assert.equal(stats.inProgress, 1);
  assert.equal(stats.overdue, 1);
  assert.equal(stats.completionRate, 67);
  assert.equal(stats.onTimeRate, 50); // t1 on time, t2 late
  assert.equal(stats.totalFocusMinutes, 50); // excludes break
  assert.equal(stats.todayFocusMinutes, 50);

  const weekly = computeWeeklyStudyHours(sessions, 'en', NOW_BKK);
  assert.equal(weekly.length, 7);
  assert.equal(weekly[6].minutes, 50);

  const trend = computeCompletionTrend(tasks, 'en', 14, NOW_BKK);
  assert.equal(trend.length, 14);

  const breakdowns = computeSubjectBreakdowns(subjects, tasks, sessions, 'No subject');
  assert.equal(breakdowns.length, 2);
  assert.equal(breakdowns[0].name, 'Biology');
  assert.equal(breakdowns[0].completionRate, 100);

  assert.deepEqual(computeSubtaskProgress([{ completed: true }, { completed: false }, { completed: true }]), {
    completed: 2,
    total: 3,
    percent: 67,
  });
});

test('Validation helpers reject unsafe URLs, oversized/disallowed files, and invalid inputs', () => {
  assert.equal(isSafeExternalUrl('https://example.com/doc'), true);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('data:text/html,<script>'), false);

  assert.ok(validateTaskInput({ title: '  ', description: '', dueDate: '', dueTime: '', estimatedMinutes: 10 }));
  assert.ok(validateTaskInput({ title: 'OK', description: '', dueDate: 'bad', dueTime: '', estimatedMinutes: 10 }));
  assert.equal(validateTaskInput({ title: 'OK', description: '', dueDate: '2026-05-10', dueTime: '14:00', estimatedMinutes: 45 }), null);

  assert.ok(validateSubjectInput({ name: '', color: '#8B6B52' }));
  assert.ok(validateSubjectInput({ name: 'Math', color: 'red' }));
  assert.equal(validateSubjectInput({ name: 'Math', color: '#8B6B52' }), null);

  assert.equal(validateUploadFile({ name: 'notes.pdf', size: 1024, type: 'application/pdf' }).valid, true);
  assert.equal(validateUploadFile({ name: 'homework.docx', size: 1024, type: 'application/octet-stream' }).valid, true);
  assert.equal(validateUploadFile({ name: 'outline.txt', size: 512, type: '' }).valid, true);
  assert.equal(validateUploadFile({ name: 'evil.exe', size: 1024, type: 'application/octet-stream' }).valid, false);
  assert.equal(validateUploadFile({ name: 'huge.pdf', size: 20 * 1024 * 1024, type: 'application/pdf' }).valid, false);
  assert.equal(formatFileSize(1536), '1.5 KB');

  assert.equal(
    extractSpreadsheetId('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'),
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
  );
  assert.equal(extractSpreadsheetId('bad'), null);
});

test('Regression: strict calendar dates/times, timezone safety, and timer clamping', () => {
  assert.equal(isValidDateInput('2026-02-28'), true);
  assert.equal(isValidDateInput('2026-02-31'), false);
  assert.equal(isValidDateInput('2026-99-99'), false);
  assert.equal(isValidTimeInput('00:00'), true);
  assert.equal(isValidTimeInput('23:59'), true);
  assert.equal(isValidTimeInput('24:00'), false);
  assert.equal(isValidTimeInput('12:60'), false);
  assert.ok(validateTaskInput({ title: 'Bad Date', description: '', dueDate: '2026-02-31', dueTime: '', estimatedMinutes: 15 }));
  assert.ok(validateTaskInput({ title: 'Bad Time', description: '', dueDate: '2026-05-10', dueTime: '25:00', estimatedMinutes: 15 }));

  // Timezone-aware date extraction & fallback on invalid zone
  const utcInstant = '2026-05-09T19:30:00Z';
  assert.equal(extractDateInBangkok(utcInstant, 'Asia/Bangkok'), '2026-05-10');
  assert.equal(extractDateInBangkok(utcInstant, 'UTC'), '2026-05-09');
  assert.equal(extractDateInBangkok(utcInstant, 'America/New_York'), '2026-05-09');
  assert.equal(extractDateInBangkok(utcInstant, 'Invalid/Zone'), '2026-05-10');

  const tzSession: FocusSession[] = [
    {
      id: 'tz1',
      userId: 'u1',
      subjectId: '',
      assignmentId: '',
      startTime: '2026-05-09T19:00:00Z',
      endTime: '2026-05-09T19:30:00Z',
      durationMinutes: 30,
      sessionType: 'focus',
      completed: true,
    },
  ];
  assert.equal(computeSummaryMetrics([], tzSession, new Date('2026-05-10T02:00:00Z'), 'Asia/Bangkok').todayFocusMinutes, 30);
  assert.equal(computeSummaryMetrics([], tzSession, new Date('2026-05-10T02:00:00Z'), 'UTC').todayFocusMinutes, 0);

  // Timer clamps zero, negative, and overly large values safely
  assert.equal(createIdleTimerState('focus', 0, -5).focusMinutes, 25);
  assert.equal(createIdleTimerState('focus', -10, 0).focusMinutes, 1);
  assert.equal(createIdleTimerState('focus', -10, 0).breakMinutes, 5);
  assert.equal(createIdleTimerState('focus', 999, 999).focusMinutes, 180);
  assert.equal(createIdleTimerState('focus', 999, 999).breakMinutes, 60);
});
