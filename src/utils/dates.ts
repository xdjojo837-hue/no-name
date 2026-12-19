import type { LanguageCode } from '../types/models';
import { DEFAULT_TIMEZONE } from './constants';

function safeTimeZone(timeZone?: string): string {
  const candidate = (timeZone || DEFAULT_TIMEZONE).trim();
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Returns today's YYYY-MM-DD in Asia/Bangkok (or provided IANA timezone)
 * without UTC off-by-one shifting.
 */
export function getTodayDateString(now: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function getCurrentHourInZone(now: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTimeZone(timeZone),
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '12';
  const parsed = Number(hourStr);
  return parsed === 24 ? 0 : parsed;
}

export function getCurrentTimeString(now: Date = new Date(), timeZone: string = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTimeZone(timeZone),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
}

/**
 * Parses a YYYY-MM-DD date string into a calendar-safe UTC noon Date object
 * for weekday/arithmetic calculations with zero DST or timezone shift.
 */
export function parseDateOnly(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

export function toDateOnlyString(utcDate: Date): string {
  const y = utcDate.getUTCFullYear();
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, delta: number): string {
  const parsed = parseDateOnly(dateStr);
  if (!parsed) return dateStr;
  parsed.setUTCDate(parsed.getUTCDate() + delta);
  return toDateOnlyString(parsed);
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const a = parseDateOnly(fromDateStr);
  const b = parseDateOnly(toDateStr);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
}

export function isTaskOverdue(
  dueDate: string,
  dueTime: string,
  status: string,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): boolean {
  if (!dueDate || status === 'completed') return false;
  const today = getTodayDateString(now, timeZone);
  if (dueDate < today) return true;
  if (dueDate > today) return false;
  if (!dueTime) return false;
  const nowTime = getCurrentTimeString(now, timeZone);
  return dueTime < nowTime;
}

export function isTaskDueToday(
  dueDate: string,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): boolean {
  if (!dueDate) return false;
  return dueDate === getTodayDateString(now, timeZone);
}

export function isTaskUpcoming(
  dueDate: string,
  status: string,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): boolean {
  if (!dueDate || status === 'completed') return false;
  const today = getTodayDateString(now, timeZone);
  return dueDate > today;
}

export function formatFullDate(date: Date, lang: LanguageCode, timeZone: string = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-US', {
    timeZone: safeTimeZone(timeZone),
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function formatShortDate(dateStr: string, lang: LanguageCode): string {
  const parsed = parseDateOnly(dateStr);
  if (!parsed) return dateStr;
  return new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-US', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(parsed);
}

export function formatMonthYear(year: number, monthIndex: number, lang: LanguageCode): string {
  const dt = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  return new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(dt);
}

export function formatWeekdayShort(dayIndex: number, lang: LanguageCode): string {
  // 2024-01-07 is a Sunday
  const dt = new Date(Date.UTC(2024, 0, 7 + dayIndex, 12, 0, 0));
  return new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-US', {
    timeZone: 'UTC',
    weekday: 'short',
  }).format(dt);
}

export function formatRelativeDue(
  dueDate: string,
  dueTime: string,
  lang: LanguageCode,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  if (!dueDate) return lang === 'th' ? 'ไม่มีกำหนดส่ง' : 'No due date';
  const today = getTodayDateString(now, timeZone);
  const days = diffDays(today, dueDate);
  const timeSuffix = dueTime ? ` · ${dueTime}` : '';

  if (days < -1) {
    return lang === 'th' ? `เลยกำหนด ${Math.abs(days)} วัน` : `${Math.abs(days)}d overdue`;
  }
  if (days === -1) {
    return lang === 'th' ? 'เลยกำหนดเมื่อวาน' : 'Yesterday (overdue)';
  }
  if (days === 0) {
    return lang === 'th' ? `วันนี้${timeSuffix}` : `Today${timeSuffix}`;
  }
  if (days === 1) {
    return lang === 'th' ? `พรุ่งนี้${timeSuffix}` : `Tomorrow${timeSuffix}`;
  }
  if (days <= 7) {
    return lang === 'th' ? `อีก ${days} วัน` : `In ${days} days`;
  }
  return `${formatShortDate(dueDate, lang)}${timeSuffix}`;
}

export function formatRelativeTimestamp(iso: string | undefined, lang: LanguageCode, now: Date = new Date()): string {
  if (!iso) return lang === 'th' ? 'เพิ่งเมื่อสักครู่' : 'Just now';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffSec = Math.max(0, Math.floor((now.getTime() - dt.getTime()) / 1000));
  if (diffSec < 60) return lang === 'th' ? 'เมื่อสักครู่' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lang === 'th' ? `${diffMin} นาทีที่แล้ว` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return lang === 'th' ? `${diffHr} ชม. ที่แล้ว` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return lang === 'th' ? `${diffDay} วันที่แล้ว` : `${diffDay}d ago`;
  return new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-US', {
    timeZone: DEFAULT_TIMEZONE,
    day: 'numeric',
    month: 'short',
  }).format(dt);
}

export function formatMinutesHuman(minutes: number, lang: LanguageCode): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) return lang === 'th' ? `${safe} นาที` : `${safe}m`;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (m === 0) return lang === 'th' ? `${h} ชม.` : `${h}h`;
  return lang === 'th' ? `${h} ชม. ${m} น.` : `${h}h ${m}m`;
}

/**
 * Builds a 42-cell (6-week, Sunday-first) month grid of YYYY-MM-DD strings.
 */
export function buildMonthGrid(year: number, monthIndex: number): Array<{ date: string; inMonth: boolean }> {
  const first = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  const startOffset = first.getUTCDay();
  const start = new Date(Date.UTC(year, monthIndex, 1 - startOffset, 12, 0, 0));
  const cells: Array<{ date: string; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(start.getTime());
    cur.setUTCDate(start.getUTCDate() + i);
    cells.push({
      date: toDateOnlyString(cur),
      inMonth: cur.getUTCMonth() === monthIndex,
    });
  }
  return cells;
}

/**
 * Builds a 7-day Sunday-first week array containing the anchor YYYY-MM-DD.
 */
export function buildWeekDays(anchorDateStr: string): string[] {
  const parsed = parseDateOnly(anchorDateStr);
  if (!parsed) return [];
  const sundayOffset = -parsed.getUTCDay();
  const days: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    days.push(addDays(anchorDateStr, sundayOffset + i));
  }
  return days;
}

export function generateInviteCode(length = 7): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function toBangkokIsoDateTime(dateStr: string, timeStr: string): string {
  const safeTime = /^\d{2}:\d{2}$/.test(timeStr) ? `${timeStr}:00` : '09:00:00';
  return `${dateStr}T${safeTime}+07:00`;
}

export function extractDateInBangkok(isoOrDate: string, timeZone: string = DEFAULT_TIMEZONE): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '';
  return getTodayDateString(dt, safeTimeZone(timeZone));
}
