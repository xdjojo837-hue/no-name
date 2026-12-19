import type { LanguageCode, Task } from '../types/models';
import { DEFAULT_TIMEZONE } from './constants';
import { diffDays, getTodayDateString, isTaskOverdue } from './dates';

export type PriorityBand = 'critical' | 'high' | 'medium' | 'low' | 'done';

export interface SmartPriorityReason {
  key: string;
  points: number;
  labelEn: string;
  labelTh: string;
}

export interface SmartPriorityResult {
  score: number; // 0..100
  band: PriorityBand;
  reasons: SmartPriorityReason[];
}

/**
 * Deterministic, rule-based Smart Priority scoring (not AI).
 * Factors:
 * - Overdue status (+45)
 * - Time remaining until deadline (due today +35, tomorrow +28, <=3d +20, <=7d +12, >7d +4)
 * - Declared priority (high +25, medium +14, low +5)
 * - Estimated workload (>=180m +15, >=90m +10, >=45m +6, >0m +2)
 * - Not yet started penalty when due within 3 days or overdue (+10)
 * - Assignment type milestone boost (exam/project +5)
 */
export function computeSmartPriority(
  task: Pick<Task, 'dueDate' | 'dueTime' | 'priority' | 'status' | 'estimatedMinutes' | 'assignmentType'>,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): SmartPriorityResult {
  if (task.status === 'completed') {
    return {
      score: 0,
      band: 'done',
      reasons: [{ key: 'completed', points: 0, labelEn: 'Already completed', labelTh: 'เสร็จสิ้นแล้ว' }],
    };
  }

  let score = 0;
  const reasons: SmartPriorityReason[] = [];
  const today = getTodayDateString(now, timeZone);
  const overdue = isTaskOverdue(task.dueDate, task.dueTime, task.status, now, timeZone);
  const daysLeft = task.dueDate ? diffDays(today, task.dueDate) : null;

  if (overdue) {
    score += 45;
    reasons.push({
      key: 'overdue',
      points: 45,
      labelEn: 'Past due deadline',
      labelTh: 'เลยกำหนดส่งแล้ว',
    });
  } else if (daysLeft === 0) {
    score += 35;
    reasons.push({
      key: 'due_today',
      points: 35,
      labelEn: 'Due today',
      labelTh: 'ครบกำหนดวันนี้',
    });
  } else if (daysLeft === 1) {
    score += 28;
    reasons.push({
      key: 'due_tomorrow',
      points: 28,
      labelEn: 'Due tomorrow',
      labelTh: 'ครบกำหนดพรุ่งนี้',
    });
  } else if (daysLeft !== null && daysLeft <= 3) {
    score += 20;
    reasons.push({
      key: 'due_soon_3',
      points: 20,
      labelEn: `Due in ${daysLeft} days`,
      labelTh: `ครบกำหนดใน ${daysLeft} วัน`,
    });
  } else if (daysLeft !== null && daysLeft <= 7) {
    score += 12;
    reasons.push({
      key: 'due_week',
      points: 12,
      labelEn: `Due in ${daysLeft} days`,
      labelTh: `ครบกำหนดใน ${daysLeft} วัน`,
    });
  } else if (daysLeft !== null) {
    score += 4;
    reasons.push({
      key: 'due_later',
      points: 4,
      labelEn: `Due in ${daysLeft} days`,
      labelTh: `อีก ${daysLeft} วัน`,
    });
  }

  if (task.priority === 'high') {
    score += 25;
    reasons.push({ key: 'prio_high', points: 25, labelEn: 'Marked high priority', labelTh: 'ตั้งความสำคัญระดับสูง' });
  } else if (task.priority === 'medium') {
    score += 14;
    reasons.push({ key: 'prio_med', points: 14, labelEn: 'Marked medium priority', labelTh: 'ตั้งความสำคัญระดับกลาง' });
  } else {
    score += 5;
    reasons.push({ key: 'prio_low', points: 5, labelEn: 'Marked low priority', labelTh: 'ตั้งความสำคัญระดับต่ำ' });
  }

  const mins = Math.max(0, task.estimatedMinutes || 0);
  if (mins >= 180) {
    score += 15;
    reasons.push({ key: 'load_heavy', points: 15, labelEn: 'Heavy workload (3h+)', labelTh: 'งานหนัก (3 ชม. ขึ้นไป)' });
  } else if (mins >= 90) {
    score += 10;
    reasons.push({ key: 'load_med', points: 10, labelEn: 'Moderate workload (1.5h+)', labelTh: 'ใช้เวลาปานกลาง (1.5 ชม.+)' });
  } else if (mins >= 45) {
    score += 6;
    reasons.push({ key: 'load_light', points: 6, labelEn: '45–89 min estimated', labelTh: 'ประมาณ 45–89 นาที' });
  } else if (mins > 0) {
    score += 2;
  }

  if (task.status === 'not_started' && (overdue || (daysLeft !== null && daysLeft <= 3))) {
    score += 10;
    reasons.push({
      key: 'not_started_urgent',
      points: 10,
      labelEn: 'Not started yet with tight deadline',
      labelTh: 'ยังไม่เริ่มทำและใกล้ถึงกำหนดส่ง',
    });
  }

  if (task.assignmentType === 'exam' || task.assignmentType === 'project') {
    score += 5;
    reasons.push({
      key: 'milestone_type',
      points: 5,
      labelEn: task.assignmentType === 'exam' ? 'Exam milestone' : 'Project deliverable',
      labelTh: task.assignmentType === 'exam' ? 'การสอบสำคัญ' : 'งานโปรเจกต์',
    });
  }

  const clamped = Math.min(100, Math.max(0, score));
  let band: PriorityBand = 'low';
  if (clamped >= 75) band = 'critical';
  else if (clamped >= 55) band = 'high';
  else if (clamped >= 30) band = 'medium';

  return { score: clamped, band, reasons };
}

export function formatPriorityExplanation(result: SmartPriorityResult, lang: LanguageCode): string {
  return result.reasons
    .filter((r) => r.points > 0)
    .map((r) => (lang === 'th' ? r.labelTh : r.labelEn))
    .join(' · ');
}
