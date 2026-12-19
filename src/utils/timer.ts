import type { SessionType } from '../types/models';

export interface TimerStateSnapshot {
  mode: SessionType;
  status: 'idle' | 'running' | 'paused';
  totalSeconds: number;
  remainingSeconds: number;
  startedAtMs: number | null;
  endAtMs: number | null;
  focusMinutes: number;
  breakMinutes: number;
  subjectId: string;
  assignmentId: string;
}

/**
 * Calculates accurate remaining seconds using wall-clock timestamps so
 * browser tab throttling or sleep does not drift the countdown.
 */
export function calculateRemainingSeconds(state: TimerStateSnapshot, nowMs: number = Date.now()): number {
  if (state.status === 'running' && state.endAtMs !== null) {
    return Math.max(0, Math.ceil((state.endAtMs - nowMs) / 1000));
  }
  return Math.max(0, Math.min(state.totalSeconds, Math.ceil(state.remainingSeconds)));
}

export function calculateElapsedMinutes(state: TimerStateSnapshot, nowMs: number = Date.now()): number {
  const remaining = calculateRemainingSeconds(state, nowMs);
  const elapsedSeconds = Math.max(0, state.totalSeconds - remaining);
  return Math.floor(elapsedSeconds / 60);
}

export function calculateProgressRatio(state: TimerStateSnapshot, nowMs: number = Date.now()): number {
  if (state.totalSeconds <= 0) return 0;
  const remaining = calculateRemainingSeconds(state, nowMs);
  const elapsed = state.totalSeconds - remaining;
  return Math.max(0, Math.min(1, elapsed / state.totalSeconds));
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

export function createIdleTimerState(
  mode: SessionType,
  focusMinutes: number,
  breakMinutes: number,
  subjectId = '',
  assignmentId = '',
): TimerStateSnapshot {
  const clampedFocus = Math.max(1, Math.min(180, Math.round(focusMinutes) || 25));
  const clampedBreak = Math.max(1, Math.min(60, Math.round(breakMinutes) || 5));
  const totalSeconds = (mode === 'focus' ? clampedFocus : clampedBreak) * 60;
  return {
    mode,
    status: 'idle',
    totalSeconds,
    remainingSeconds: totalSeconds,
    startedAtMs: null,
    endAtMs: null,
    focusMinutes: clampedFocus,
    breakMinutes: clampedBreak,
    subjectId,
    assignmentId,
  };
}
