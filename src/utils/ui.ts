import type { EventType, PriorityLevel, TaskStatus } from '../types/models';
import type { PriorityBand } from './priority';

export const INPUT_CLS =
  'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-primary)]/45 px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] transition-colors';

export const SELECT_CLS =
  'w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--brand)] transition-colors';

export const LABEL_CLS = 'block text-xs font-medium text-[var(--text-secondary)] mb-1.5';

export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-medium text-[var(--brand-contrast)] hover:bg-[var(--brand-hover)] transition-colors disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer';

export const BTN_DANGER =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2 text-sm font-medium text-[var(--danger)] hover:opacity-90 transition-opacity disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer';

export function priorityTextClass(priority: PriorityLevel): string {
  if (priority === 'high') return 'text-[var(--danger)]';
  if (priority === 'medium') return 'text-[var(--warning)]';
  return 'text-[var(--text-muted)]';
}

export function priorityDotClass(priority: PriorityLevel): string {
  if (priority === 'high') return 'bg-[var(--danger)]';
  if (priority === 'medium') return 'bg-[var(--warning)]';
  return 'bg-[var(--text-muted)]';
}

export function statusTextClass(status: TaskStatus): string {
  if (status === 'completed') return 'text-[var(--success)]';
  if (status === 'in_progress') return 'text-[var(--brand)]';
  return 'text-[var(--text-secondary)]';
}

export function bandTextClass(band: PriorityBand): string {
  if (band === 'critical') return 'text-[var(--danger)]';
  if (band === 'high') return 'text-[var(--warning)]';
  if (band === 'medium') return 'text-[var(--brand)]';
  if (band === 'done') return 'text-[var(--success)]';
  return 'text-[var(--text-muted)]';
}

export function eventTypeColor(type: EventType): string {
  switch (type) {
    case 'exam':
      return '#A6443E';
    case 'deadline':
      return '#9C671B';
    case 'study':
      return '#3E7853';
    case 'class':
      return '#5C748A';
    default:
      return '#8B6B52';
  }
}

export function formatPercent(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${Math.round(value * 100)}%`;
}
