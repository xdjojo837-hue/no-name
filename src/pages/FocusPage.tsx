import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  Loader2,
  Music,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import { deleteFocusSession, recordFocusSession } from '../services/firestore';
import { generateFocusMusic } from '../services/geminiClient';
import type { FocusSession, Subject, Task } from '../types/models';
import { computeSummaryMetrics } from '../utils/analytics';
import { FOCUS_SANCTUARY_IMAGE } from '../utils/constants';
import { formatMinutesHuman, formatRelativeTimestamp } from '../utils/dates';
import {
  calculateElapsedMinutes,
  calculateProgressRatio,
  calculateRemainingSeconds,
  createIdleTimerState,
  formatCountdown,
  type TimerStateSnapshot,
} from '../utils/timer';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLS, LABEL_CLS, SELECT_CLS } from '../utils/ui';
import { clampInt } from '../utils/validation';

const TIMER_STORAGE_KEY = 'studyspace_timer';

interface Props {
  subjects: Subject[];
  tasks: Task[];
  sessions: FocusSession[];
  initialTask: Task | null;
  onClearInitialTask: () => void;
}

function loadSavedTimer(defaultFocus: number, defaultBreak: number): TimerStateSnapshot {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return createIdleTimerState('focus', defaultFocus, defaultBreak);
    const parsed = JSON.parse(raw) as Partial<TimerStateSnapshot>;
    if (
      (parsed.mode === 'focus' || parsed.mode === 'break') &&
      (parsed.status === 'idle' || parsed.status === 'running' || parsed.status === 'paused') &&
      typeof parsed.totalSeconds === 'number' &&
      parsed.totalSeconds > 0
    ) {
      const focusMinutes = clampInt(
        typeof parsed.focusMinutes === 'number' ? parsed.focusMinutes : defaultFocus,
        1,
        180,
      );
      const breakMinutes = clampInt(
        typeof parsed.breakMinutes === 'number' ? parsed.breakMinutes : defaultBreak,
        1,
        60,
      );
      const expectedTotal = (parsed.mode === 'focus' ? focusMinutes : breakMinutes) * 60;
      const totalSeconds = clampInt(parsed.totalSeconds, 60, Math.max(expectedTotal, 180 * 60));
      const remainingSeconds = clampInt(
        typeof parsed.remainingSeconds === 'number' ? parsed.remainingSeconds : totalSeconds,
        0,
        totalSeconds,
      );
      return {
        mode: parsed.mode,
        status: parsed.status,
        totalSeconds,
        remainingSeconds,
        startedAtMs: typeof parsed.startedAtMs === 'number' ? parsed.startedAtMs : null,
        endAtMs: typeof parsed.endAtMs === 'number' ? parsed.endAtMs : null,
        focusMinutes,
        breakMinutes,
        subjectId: typeof parsed.subjectId === 'string' ? parsed.subjectId : '',
        assignmentId: typeof parsed.assignmentId === 'string' ? parsed.assignmentId : '',
      };
    }
  } catch {
    // ignore storage errors
  }
  return createIdleTimerState('focus', defaultFocus, defaultBreak);
}

function playGentleChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });
    window.setTimeout(() => void ctx.close(), 1500);
  } catch {
    // ignore audio errors
  }
}

export function FocusPage({ subjects, tasks, sessions, initialTask, onClearInitialTask }: Props) {
  const { user, profile, lang, t } = useAuth();
  const { notify, confirm } = useToast();

  const defaultFocus = profile?.defaultFocusMinutes ?? 25;
  const defaultBreak = profile?.defaultBreakMinutes ?? 5;

  const [timer, setTimer] = useState<TimerStateSnapshot>(() => loadSavedTimer(defaultFocus, defaultBreak));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showCustom, setShowCustom] = useState(false);
  const [customFocus, setCustomFocus] = useState(timer.focusMinutes);
  const [customBreak, setCustomBreak] = useState(timer.breakMinutes);
  const [savingSession, setSavingSession] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);

  // Ambient Web Audio brown noise
  const [ambientOn, setAmbientOn] = useState(false);
  const [ambientMuted, setAmbientMuted] = useState(false);
  const [ambientVolume, setAmbientVolume] = useState(0.28);
  const ambientCtxRef = useRef<AudioContext | null>(null);
  const ambientGainRef = useRef<GainNode | null>(null);

  // Lyria 4 custom focus music
  const [musicPrompt, setMusicPrompt] = useState('');
  const [musicFormat, setMusicFormat] = useState<'mp3' | 'wav'>('mp3');
  const [musicRefinePrompt, setMusicRefinePrompt] = useState('');
  const [musicLoading, setMusicLoading] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [musicMime, setMusicMime] = useState('audio/mpeg');
  const [musicInteractionId, setMusicInteractionId] = useState<string | null>(null);
  const musicUrlRef = useRef<string | null>(null);
  const completingRef = useRef(false);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const taskMap = useMemo(() => new Map(tasks.map((tk) => [tk.id, tk])), [tasks]);
  const metrics = useMemo(
    () => computeSummaryMetrics(tasks, sessions, new Date(), profile?.timezone),
    [tasks, sessions, profile?.timezone],
  );

  // Apply linked task when navigated here from a task card
  useEffect(() => {
    if (!initialTask) return;
    setTimer((prev) => ({
      ...prev,
      assignmentId: initialTask.id,
      subjectId: initialTask.subjectId || prev.subjectId,
    }));
    onClearInitialTask();
  }, [initialTask, onClearInitialTask]);

  // Persist timer snapshot
  useEffect(() => {
    try {
      localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer));
    } catch {
      // ignore storage errors
    }
  }, [timer]);

  // Tick every 250ms while running (uses wall-clock timestamp so inactive tabs stay accurate)
  useEffect(() => {
    if (timer.status !== 'running') return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timer.status]);

  // Cleanup ambient & blob URL on unmount
  useEffect(() => {
    return () => {
      if (ambientCtxRef.current) {
        void ambientCtxRef.current.close();
        ambientCtxRef.current = null;
      }
      if (musicUrlRef.current) {
        URL.revokeObjectURL(musicUrlRef.current);
        musicUrlRef.current = null;
      }
    };
  }, []);

  const stopAmbient = useCallback(() => {
    if (ambientCtxRef.current) {
      void ambientCtxRef.current.close();
      ambientCtxRef.current = null;
      ambientGainRef.current = null;
    }
    setAmbientOn(false);
  }, []);

  const toggleAmbient = () => {
    if (ambientOn) {
      stopAmbient();
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const bufferSize = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i += 1) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 2.8;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;

      const gain = ctx.createGain();
      gain.gain.value = ambientMuted ? 0 : ambientVolume * 0.25;

      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start();

      ambientCtxRef.current = ctx;
      ambientGainRef.current = gain;
      setAmbientOn(true);
    } catch {
      notify(lang === 'th' ? 'ไม่สามารถเปิดเสียงบรรยากาศในเบราว์เซอร์นี้ได้' : 'Could not start ambient audio in this browser.', 'error');
    }
  };

  useEffect(() => {
    if (ambientGainRef.current) {
      ambientGainRef.current.gain.value = ambientMuted ? 0 : ambientVolume * 0.25;
    }
  }, [ambientMuted, ambientVolume]);

  const remaining = calculateRemainingSeconds(timer, nowMs);
  const progress = calculateProgressRatio(timer, nowMs);

  const persistCompletedSession = useCallback(
    async (snapshot: TimerStateSnapshot, minutes: number, completed: boolean) => {
      if (!user || minutes < 1) return;
      setSavingSession(true);
      try {
        const end = new Date();
        const start = snapshot.startedAtMs ? new Date(snapshot.startedAtMs) : new Date(end.getTime() - minutes * 60000);
        await recordFocusSession(user.uid, {
          subjectId: snapshot.subjectId,
          assignmentId: snapshot.assignmentId,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          durationMinutes: minutes,
          sessionType: snapshot.mode,
          completed,
        });
        notify(
          lang === 'th'
            ? `บันทึกเซสชัน ${snapshot.mode === 'focus' ? 'โฟกัส' : 'พัก'} ${minutes} นาทีแล้ว`
            : `Saved ${minutes}m ${snapshot.mode} session.`,
          'success',
        );
      } catch (err) {
        notify(formatFriendlyFirestoreError(err), 'error');
      } finally {
        setSavingSession(false);
      }
    },
    [user, lang, notify],
  );

  // Auto-complete when countdown hits 0
  useEffect(() => {
    if (timer.status !== 'running' || remaining > 0 || completingRef.current) return;
    completingRef.current = true;
    const finished = timer;
    const plannedMins = Math.max(1, Math.round(finished.totalSeconds / 60));
    const nextMode = finished.mode === 'focus' ? 'break' : 'focus';

    playGentleChime();
    setTimer(createIdleTimerState(nextMode, finished.focusMinutes, finished.breakMinutes, finished.subjectId, finished.assignmentId));

    void persistCompletedSession(finished, plannedMins, true).finally(() => {
      completingRef.current = false;
    });
  }, [timer, remaining, persistCompletedSession]);

  const handleStart = () => {
    const now = Date.now();
    setNowMs(now);
    setTimer((prev) => ({
      ...prev,
      status: 'running',
      startedAtMs: prev.startedAtMs ?? now,
      endAtMs: now + prev.remainingSeconds * 1000,
    }));
  };

  const handlePause = () => {
    const now = Date.now();
    const left = calculateRemainingSeconds(timer, now);
    setTimer((prev) => ({
      ...prev,
      status: 'paused',
      remainingSeconds: left,
      endAtMs: null,
    }));
  };

  const handleReset = () => {
    setTimer((prev) =>
      createIdleTimerState(prev.mode, prev.focusMinutes, prev.breakMinutes, prev.subjectId, prev.assignmentId),
    );
  };

  const handleSkipBreak = () => {
    setTimer((prev) =>
      createIdleTimerState('focus', prev.focusMinutes, prev.breakMinutes, prev.subjectId, prev.assignmentId),
    );
  };

  const handleEndAndSave = async () => {
    const elapsed = calculateElapsedMinutes(timer, Date.now());
    const snap = timer;
    setTimer(createIdleTimerState(snap.mode, snap.focusMinutes, snap.breakMinutes, snap.subjectId, snap.assignmentId));
    if (elapsed < 1) {
      notify(lang === 'th' ? 'ต้องโฟกัสอย่างน้อย 1 นาทีจึงจะบันทึกได้' : 'Focus at least 1 minute before saving.', 'info');
      return;
    }
    await persistCompletedSession(snap, elapsed, false);
  };

  const applyPreset = (fMin: number, bMin: number) => {
    const safeFocus = clampInt(fMin, 1, 180);
    const safeBreak = clampInt(bMin, 1, 60);
    setCustomFocus(safeFocus);
    setCustomBreak(safeBreak);
    setTimer((prev) => createIdleTimerState('focus', safeFocus, safeBreak, prev.subjectId, prev.assignmentId));
  };

  const handleGenerateMusic = async (isRefine: boolean) => {
    const promptText = isRefine ? musicRefinePrompt.trim() : musicPrompt.trim();
    if (!promptText) return;
    setMusicLoading(true);
    setMusicError(null);
    try {
      const { blob, interactionId, mimeType } = await generateFocusMusic({
        prompt: promptText,
        format: musicFormat,
        previousInteractionId: isRefine ? musicInteractionId ?? undefined : undefined,
      });
      if (musicUrlRef.current) URL.revokeObjectURL(musicUrlRef.current);
      const nextUrl = URL.createObjectURL(blob);
      musicUrlRef.current = nextUrl;
      setMusicUrl(nextUrl);
      setMusicMime(mimeType);
      setMusicInteractionId(interactionId);
      if (isRefine) setMusicRefinePrompt('');
      notify(lang === 'th' ? 'สร้างเพลงโฟกัสเรียบร้อยแล้ว' : 'Focus track generated.', 'success');
    } catch (err) {
      setMusicError(err instanceof Error ? err.message : 'Failed to generate focus music.');
    } finally {
      setMusicLoading(false);
    }
  };

  const handleDeleteSession = async (session: FocusSession) => {
    if (!user) return;
    const ok = await confirm({
      title: lang === 'th' ? 'ลบประวัติเซสชัน?' : 'Delete focus session?',
      description: lang === 'th' ? 'รายการนี้จะถูกลบออกจากสถิติเวลาเรียนของคุณ' : 'This removes the session from your study statistics.',
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteFocusSession(user.uid, session.id);
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const radius = 108;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  return (
    <div className="space-y-6">
      {/* Subtle Sanctuary Banner */}
      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] grid grid-cols-1 md:grid-cols-12">
        <div className="flex flex-col justify-center p-6 md:col-span-6">
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.focus.title}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            {lang === 'th'
              ? 'จับเวลาอย่างแม่นยำแม้อยู่ต่างแท็บ พร้อมบันทึกเวลาโฟกัสเชื่อมโยงรายวิชาและการบ้าน'
              : 'Timestamp-accurate Pomodoro sessions linked to your subjects and assignments.'}
          </p>
          <div className="mt-5 grid grid-cols-3 gap-4 border-t border-[var(--border-subtle)] pt-4">
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">{t.focus.todayFocus}</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {formatMinutesHuman(metrics.todayFocusMinutes, lang)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">{t.focus.weekFocus}</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {formatMinutesHuman(metrics.weekFocusMinutes, lang)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">{t.focus.totalFocus}</p>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-[var(--text-primary)]">
                {formatMinutesHuman(metrics.totalFocusMinutes, lang)}
              </p>
            </div>
          </div>
        </div>
        <div className="h-44 md:h-auto md:col-span-6 bg-[var(--bg-secondary)]">
          {!bannerFailed ? (
            <img
              src={FOCUS_SANCTUARY_IMAGE}
              alt="Calm minimalist oak library study corner bathed in warm natural daylight"
              referrerPolicy="no-referrer"
              onError={() => setBannerFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-[var(--bg-secondary)] to-[var(--brand-soft)]" />
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Timer Card */}
        <section className="lg:col-span-7 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 flex flex-col items-center">
          {/* Mode Switch & Presets */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {(['focus', 'break'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={timer.status === 'running'}
                onClick={() =>
                  setTimer((prev) =>
                    createIdleTimerState(mode, prev.focusMinutes, prev.breakMinutes, prev.subjectId, prev.assignmentId),
                  )
                }
                className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  timer.mode === mode
                    ? 'bg-[var(--brand-soft)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {mode === 'focus' ? t.focus.focusLabel : t.focus.breakLabel}
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden="true" />
            <button
              type="button"
              disabled={timer.status === 'running'}
              onClick={() => applyPreset(25, 5)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-mono tabular-nums cursor-pointer disabled:opacity-50 ${
                timer.focusMinutes === 25 && timer.breakMinutes === 5
                  ? 'border-[var(--brand)] text-[var(--brand)]'
                  : 'border-[var(--border)] text-[var(--text-secondary)]'
              }`}
            >
              25/5
            </button>
            <button
              type="button"
              disabled={timer.status === 'running'}
              onClick={() => applyPreset(50, 10)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-mono tabular-nums cursor-pointer disabled:opacity-50 ${
                timer.focusMinutes === 50 && timer.breakMinutes === 10
                  ? 'border-[var(--brand)] text-[var(--brand)]'
                  : 'border-[var(--border)] text-[var(--text-secondary)]'
              }`}
            >
              50/10
            </button>
            <button
              type="button"
              onClick={() => setShowCustom((s) => !s)}
              className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t.focus.custom}
            </button>
          </div>

          {showCustom && (
            <div className="mt-4 flex flex-wrap items-end justify-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)]/50 p-3">
              <div>
                <label htmlFor="custom-focus" className="block text-[11px] text-[var(--text-muted)] mb-1">{t.focus.focusMin}</label>
                <input
                  id="custom-focus"
                  type="number"
                  min={1}
                  max={180}
                  value={customFocus}
                  onChange={(e) => setCustomFocus(Number(e.target.value))}
                  className={`${INPUT_CLS} w-24 tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="custom-break" className="block text-[11px] text-[var(--text-muted)] mb-1">{t.focus.breakMin}</label>
                <input
                  id="custom-break"
                  type="number"
                  min={1}
                  max={60}
                  value={customBreak}
                  onChange={(e) => setCustomBreak(Number(e.target.value))}
                  className={`${INPUT_CLS} w-24 tabular-nums`}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  applyPreset(customFocus, customBreak);
                  setShowCustom(false);
                }}
                className={BTN_SECONDARY}
              >
                {t.common.apply}
              </button>
            </div>
          )}

          {/* SVG Progress Ring */}
          <div className="relative my-8 flex items-center justify-center">
            <svg width="248" height="248" viewBox="0 0 248 248" className="-rotate-90" aria-hidden="true">
              <circle
                cx="124"
                cy="124"
                r={radius}
                fill="none"
                stroke="var(--bg-secondary)"
                strokeWidth="8"
              />
              <circle
                cx="124"
                cy="124"
                r={radius}
                fill="none"
                stroke={timer.mode === 'focus' ? 'var(--brand)' : 'var(--success)'}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="transition-[stroke-dashoffset] duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xs font-medium uppercase tracking-widest text-[var(--text-muted)]">
                {timer.mode === 'focus' ? t.focus.focusLabel : t.focus.breakLabel}
              </span>
              <span className="mt-1 font-mono text-5xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
                {formatCountdown(remaining)}
              </span>
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {timer.status === 'running' ? (
              <button type="button" onClick={handlePause} className={`${BTN_PRIMARY} min-w-[128px] py-2.5`}>
                <Pause className="h-4 w-4" aria-hidden="true" />
                <span>{t.focus.pause}</span>
              </button>
            ) : (
              <button type="button" onClick={handleStart} className={`${BTN_PRIMARY} min-w-[128px] py-2.5`}>
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>{timer.status === 'paused' ? t.focus.resume : t.focus.start}</span>
              </button>
            )}

            <button type="button" onClick={handleReset} className={BTN_SECONDARY}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>{t.focus.reset}</span>
            </button>

            {timer.mode === 'break' && (
              <button type="button" onClick={handleSkipBreak} className={BTN_SECONDARY}>
                <SkipForward className="h-4 w-4" aria-hidden="true" />
                <span>{t.focus.skipBreak}</span>
              </button>
            )}

            {timer.status !== 'idle' && (
              <button
                type="button"
                onClick={() => void handleEndAndSave()}
                disabled={savingSession}
                className={BTN_SECONDARY}
              >
                <CheckSquare className="h-4 w-4" aria-hidden="true" />
                <span>{t.focus.endSession}</span>
              </button>
            )}
          </div>

          {/* Link Subject & Task */}
          <div className="mt-8 grid w-full grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-5 sm:grid-cols-2">
            <div>
              <label htmlFor="focus-subject" className={LABEL_CLS}>{t.focus.subject}</label>
              <select
                id="focus-subject"
                value={timer.subjectId}
                onChange={(e) => setTimer((prev) => ({ ...prev, subjectId: e.target.value }))}
                className={SELECT_CLS}
              >
                <option value="">{t.common.noSubject}</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="focus-task" className={LABEL_CLS}>{t.focus.assignment}</label>
              <select
                id="focus-task"
                value={timer.assignmentId}
                onChange={(e) => {
                  const id = e.target.value;
                  const tk = taskMap.get(id);
                  setTimer((prev) => ({
                    ...prev,
                    assignmentId: id,
                    subjectId: tk?.subjectId || prev.subjectId,
                  }));
                }}
                className={SELECT_CLS}
              >
                <option value="">{t.common.none}</option>
                {tasks
                  .filter((tk) => tk.status !== 'completed')
                  .map((tk) => (
                    <option key={tk.id} value={tk.id}>{tk.title}</option>
                  ))}
              </select>
            </div>
          </div>

          {/* Ambient Sound */}
          <div className="mt-4 flex w-full flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--bg-secondary)]/50 px-4 py-3">
            <button
              type="button"
              onClick={toggleAmbient}
              className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] cursor-pointer"
            >
              {ambientOn && !ambientMuted ? (
                <Volume2 className="h-4 w-4 text-[var(--brand)]" />
              ) : (
                <VolumeX className="h-4 w-4 text-[var(--text-muted)]" />
              )}
              <span>{t.focus.ambient}</span>
              <span className="text-xs text-[var(--text-muted)]">{ambientOn ? 'ON' : 'OFF'}</span>
            </button>
            {ambientOn && (
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={ambientVolume}
                  onChange={(e) => setAmbientVolume(Number(e.target.value))}
                  aria-label="Ambient volume"
                  className="w-24 accent-[var(--brand)]"
                />
                <button
                  type="button"
                  onClick={() => setAmbientMuted((m) => !m)}
                  className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {ambientMuted ? t.focus.unmute : t.focus.mute}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Lyria 4 Music + Recent Sessions */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                <Music className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>{t.focus.musicTitle}</span>
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t.focus.musicDesc}</p>
            </div>

            <textarea
              rows={3}
              maxLength={600}
              value={musicPrompt}
              onChange={(e) => setMusicPrompt(e.target.value)}
              placeholder={t.focus.musicPromptPlaceholder}
              className={INPUT_CLS}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5 text-xs">
                {(['mp3', 'wav'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setMusicFormat(fmt)}
                    className={`rounded-md px-2.5 py-1 font-mono uppercase cursor-pointer ${
                      musicFormat === fmt ? 'bg-[var(--brand-soft)] text-[var(--text-primary)] font-semibold' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={musicLoading || !musicPrompt.trim()}
                onClick={() => void handleGenerateMusic(false)}
                className={BTN_PRIMARY}
              >
                {musicLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                <span>{musicLoading ? t.focus.musicGenerating : t.focus.musicGenerate}</span>
              </button>
            </div>

            {musicError && (
              <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                {musicError}
              </p>
            )}

            {musicUrl && (
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                <audio controls src={musicUrl} loop className="w-full" />
                <div className="flex justify-end">
                  <a
                    href={musicUrl}
                    download={`studyspace-focus.${musicMime.includes('wav') ? 'wav' : 'mp3'}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.common.download}</span>
                  </a>
                </div>
                {musicInteractionId && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={musicRefinePrompt}
                      onChange={(e) => setMusicRefinePrompt(e.target.value)}
                      placeholder={t.focus.musicEditPlaceholder}
                      className={INPUT_CLS}
                    />
                    <button
                      type="button"
                      disabled={musicLoading || !musicRefinePrompt.trim()}
                      onClick={() => void handleGenerateMusic(true)}
                      className={BTN_SECONDARY}
                    >
                      {t.focus.musicRefine}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.focus.recentSessions}</h2>
            {sessions.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.focus.noSessions}</p>
            ) : (
              <ul className="mt-3 max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                {sessions.slice(0, 15).map((s) => {
                  const subj = subjectMap.get(s.subjectId);
                  const tk = taskMap.get(s.assignmentId);
                  return (
                    <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--text-primary)]">
                          {tk ? tk.title : subj ? subj.name : s.sessionType === 'focus' ? t.focus.focusLabel : t.focus.breakLabel}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {s.sessionType === 'focus' ? t.focus.focusLabel : t.focus.breakLabel} ·{' '}
                          {formatRelativeTimestamp(s.endTime || s.createdAt, lang)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                          {formatMinutesHuman(s.durationMinutes, lang)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSession(s)}
                          aria-label={t.common.delete}
                          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
