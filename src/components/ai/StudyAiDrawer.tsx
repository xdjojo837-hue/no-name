import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getFirebaseIdToken } from '../../services/firebase';
import { runDeepThinking, runGroundedSearch } from '../../services/geminiClient';
import type { Subject } from '../../types/models';
import { BTN_DANGER, BTN_PRIMARY, INPUT_CLS, SELECT_CLS } from '../../utils/ui';
import { isSafeExternalUrl } from '../../utils/validation';
import { MarkdownView } from '../common/Primitives';

type AiTab = 'search' | 'think' | 'voice';
const LIVE_VOICES = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'] as const;

interface TranscriptLine {
  id: string;
  role: 'user' | 'tutor';
  text: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
}

function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === 16000) return input;
  const ratio = inputRate / 16000;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function floatToPcm16Base64(samples: Float32Array): string {
  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function pcm24kBase64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function StudyAiDrawer({ open, onClose, subjects }: Props) {
  const { lang, t } = useAuth();
  const [tab, setTab] = useState<AiTab>('search');
  const [subjectContext, setSubjectContext] = useState('');

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<{
    text: string;
    sources: Array<{ url: string; title: string }>;
  } | null>(null);

  // Deep Think state
  const [thinkPrompt, setThinkPrompt] = useState('');
  const [thinkLoading, setThinkLoading] = useState(false);
  const [thinkError, setThinkError] = useState<string | null>(null);
  const [thinkResult, setThinkResult] = useState<{ text: string; thoughtSummary: string } | null>(null);
  const [showThoughts, setShowThoughts] = useState(false);

  // Voice Tutor state
  const [voiceName, setVoiceName] = useState<(typeof LIVE_VOICES)[number]>('Zephyr');
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'connecting' | 'ready'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([]);
  const [voiceText, setVoiceText] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const voiceAttemptRef = useRef(0);

  const clearPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopVoiceSession = useCallback(() => {
    voiceAttemptRef.current += 1;
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) track.stop();
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      void micCtxRef.current.close();
      micCtxRef.current = null;
    }
    clearPlaybackQueue();
    if (playCtxRef.current) {
      void playCtxRef.current.close();
      playCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setVoiceStatus('idle');
  }, [clearPlaybackQueue]);

  useEffect(() => {
    if (!open) {
      stopVoiceSession();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, stopVoiceSession]);

  useEffect(() => stopVoiceSession, [stopVoiceSession]);

  const createAudioContext = (preferredRate: number): AudioContext => {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try {
      return new AudioCtx({ sampleRate: preferredRate });
    } catch {
      return new AudioCtx();
    }
  };

  const schedulePcmAudio = useCallback((base64: string) => {
    if (!playCtxRef.current) {
      playCtxRef.current = createAudioContext(24000);
    }
    const ctx = playCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const samples = pcm24kBase64ToFloat32(base64);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
    source.start(startAt);
  }, []);

  const appendTranscript = (role: 'user' | 'tutor', delta: string) => {
    if (!delta) return;
    setTranscripts((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        return [...prev.slice(0, -1), { ...last, text: last.text + delta }];
      }
      return [...prev.slice(-29), { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, role, text: delta }];
    });
  };

  const startVoiceSession = async () => {
    const attemptId = voiceAttemptRef.current + 1;
    voiceAttemptRef.current = attemptId;
    setVoiceError(null);
    setVoiceStatus('connecting');
    try {
      const idToken = await getFirebaseIdToken();
      if (voiceAttemptRef.current !== attemptId) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (voiceAttemptRef.current !== attemptId) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      micStreamRef.current = stream;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (voiceAttemptRef.current !== attemptId || ws.readyState !== WebSocket.OPEN) {
          ws.close();
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'auth',
            idToken,
            voiceName,
            language: lang,
            subjectContext,
          }),
        );
      };

      ws.onmessage = (event) => {
        if (voiceAttemptRef.current !== attemptId) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'ready') {
          setVoiceStatus('ready');
          const micCtx = createAudioContext(16000);
          if (micCtx.state === 'suspended') {
            void micCtx.resume();
          }
          micCtxRef.current = micCtx;
          const source = micCtx.createMediaStreamSource(stream);
          const processor = micCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;
          const silentGain = micCtx.createGain();
          silentGain.gain.value = 0;

          processor.onaudioprocess = (ev) => {
            if (voiceAttemptRef.current !== attemptId || ws.readyState !== WebSocket.OPEN) return;
            const input = ev.inputBuffer.getChannelData(0);
            const pcm16k = downsampleTo16k(input, micCtx.sampleRate);
            try {
              ws.send(JSON.stringify({ audio: floatToPcm16Base64(pcm16k) }));
            } catch {
              // socket transitioned while sending audio frame
            }
          };

          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(micCtx.destination);
        } else if (msg.type === 'audio' && typeof msg.audio === 'string') {
          schedulePcmAudio(msg.audio);
        } else if (msg.type === 'interrupted') {
          clearPlaybackQueue();
        } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
          appendTranscript('user', msg.text);
        } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
          appendTranscript('tutor', msg.text);
        } else if (msg.type === 'error' && typeof msg.error === 'string') {
          setVoiceError(msg.error);
          stopVoiceSession();
        } else if (msg.type === 'closed') {
          stopVoiceSession();
        }
      };

      ws.onerror = () => {
        if (voiceAttemptRef.current !== attemptId) return;
        setVoiceError(lang === 'th' ? 'การเชื่อมต่อเสียงขัดข้อง' : 'Voice session connection error.');
        stopVoiceSession();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopVoiceSession();
        }
      };
    } catch (err) {
      if (voiceAttemptRef.current !== attemptId) return;
      setVoiceError(
        err instanceof Error
          ? err.message
          : lang === 'th'
            ? 'ไม่สามารถเข้าถึงไมโครโฟนได้'
            : 'Could not start voice session or access microphone.',
      );
      stopVoiceSession();
    }
  };

  const handleSendVoiceText = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = voiceText.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ text: trimmed }));
    appendTranscript('user', `${trimmed}\n`);
    setVoiceText('');
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await runGroundedSearch({
        query: searchQuery.trim(),
        subjectContext: subjectContext || undefined,
        language: lang,
      });
      setSearchResult(res);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearchLoading(false);
    }
  };

  const handleThink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thinkPrompt.trim()) return;
    setThinkLoading(true);
    setThinkError(null);
    setShowThoughts(false);
    try {
      const res = await runDeepThinking({
        prompt: thinkPrompt.trim(),
        subjectContext: subjectContext || undefined,
        language: lang,
      });
      setThinkResult(res);
    } catch (err) {
      setThinkError(err instanceof Error ? err.message : 'Reasoning request failed.');
    } finally {
      setThinkLoading(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/40 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={t.studyAi.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-elevated)]">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-6 py-4">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--text-primary)]">
            <Sparkles className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
            <span>{t.studyAi.title}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-5 overflow-x-auto border-b border-[var(--border-subtle)] px-6">
          {(
            [
              ['search', t.studyAi.searchTab, Search],
              ['think', t.studyAi.thinkTab, Brain],
              ['voice', t.studyAi.voiceTab, Mic],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (tab === 'voice' && id !== 'voice') stopVoiceSession();
                setTab(id);
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 py-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
                tab === id
                  ? 'border-[var(--brand)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Subject Context */}
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]/40 px-6 py-2.5 flex items-center gap-3">
          <span className="text-xs text-[var(--text-muted)] shrink-0">{t.tasks.fields.subject}:</span>
          <select
            value={subjectContext}
            onChange={(e) => setSubjectContext(e.target.value)}
            aria-label={t.tasks.fields.subject}
            className={`${SELECT_CLS} py-1 text-xs`}
          >
            <option value="">{t.common.all}</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.name}>{s.name}</option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {tab === 'search' && (
            <>
              <p className="text-xs text-[var(--text-secondary)]">{t.studyAi.searchDesc}</p>
              <form onSubmit={handleSearch} className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  maxLength={1000}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.studyAi.searchPlaceholder}
                  className={`${INPUT_CLS} min-w-0 flex-1`}
                />
                <button type="submit" disabled={searchLoading || !searchQuery.trim()} className={`${BTN_PRIMARY} shrink-0`}>
                  {searchLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  <span>{t.common.search}</span>
                </button>
              </form>
              {searchError && (
                <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                  {searchError}
                </p>
              )}
              {searchResult && (
                <div className="space-y-4">
                  <MarkdownView content={searchResult.text} />
                  {searchResult.sources.length > 0 && (
                    <div className="border-t border-[var(--border-subtle)] pt-3">
                      <p className="text-xs font-semibold text-[var(--text-secondary)]">{t.studyAi.sources}</p>
                      <ul className="mt-2 space-y-1.5">
                        {searchResult.sources.map((src) =>
                          isSafeExternalUrl(src.url) ? (
                            <li key={src.url}>
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs text-[var(--brand)] hover:underline break-all"
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span>{src.title}</span>
                              </a>
                            </li>
                          ) : null,
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'think' && (
            <>
              <p className="text-xs text-[var(--text-secondary)]">{t.studyAi.thinkDesc}</p>
              <form onSubmit={handleThink} className="space-y-3">
                <textarea
                  rows={4}
                  maxLength={6000}
                  value={thinkPrompt}
                  onChange={(e) => setThinkPrompt(e.target.value)}
                  placeholder={t.studyAi.thinkPlaceholder}
                  className={INPUT_CLS}
                />
                <div className="flex justify-end">
                  <button type="submit" disabled={thinkLoading || !thinkPrompt.trim()} className={BTN_PRIMARY}>
                    {thinkLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />}
                    <span>{thinkLoading ? t.common.loading : t.studyAi.thinkTab}</span>
                  </button>
                </div>
              </form>
              {thinkError && (
                <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                  {thinkError}
                </p>
              )}
              {thinkResult && (
                <div className="space-y-4">
                  {thinkResult.thoughtSummary && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/45">
                      <button
                        type="button"
                        onClick={() => setShowThoughts((s) => !s)}
                        className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                      >
                        <span>{t.studyAi.thoughtSummary}</span>
                        {showThoughts ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                      {showThoughts && (
                        <div className="border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
                          <MarkdownView content={thinkResult.thoughtSummary} />
                        </div>
                      )}
                    </div>
                  )}
                  <MarkdownView content={thinkResult.text} />
                </div>
              )}
            </>
          )}

          {tab === 'voice' && (
            <div className="flex h-full flex-col space-y-4">
              <p className="text-xs text-[var(--text-secondary)]">{t.studyAi.voiceDesc}</p>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/40 p-4">
                <div className="flex items-center gap-3">
                  <select
                    value={voiceName}
                    disabled={voiceStatus !== 'idle'}
                    onChange={(e) => setVoiceName(e.target.value as (typeof LIVE_VOICES)[number])}
                    aria-label="Tutor voice"
                    className={`${SELECT_CLS} w-auto py-1.5 text-xs disabled:opacity-55`}
                  >
                    {LIVE_VOICES.map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {voiceStatus === 'connecting'
                      ? t.studyAi.connecting
                      : voiceStatus === 'ready'
                        ? t.studyAi.listening
                        : t.studyAi.voiceIdle}
                  </span>
                </div>

                {voiceStatus === 'idle' ? (
                  <button type="button" onClick={() => void startVoiceSession()} className={BTN_PRIMARY}>
                    <Mic className="h-4 w-4" aria-hidden="true" />
                    <span>{t.studyAi.startVoice}</span>
                  </button>
                ) : (
                  <button type="button" onClick={stopVoiceSession} className={BTN_DANGER}>
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                    <span>{t.studyAi.stopVoice}</span>
                  </button>
                )}
              </div>

              {voiceError && (
                <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                  {voiceError}
                </p>
              )}

              <div className="flex-1 min-h-[240px] space-y-3 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)]/35 p-4">
                {transcripts.length === 0 ? (
                  <p className="py-12 text-center text-xs text-[var(--text-muted)]">
                    {lang === 'th' ? 'ข้อความถอดเสียงสนทนาจะแสดงที่นี่' : 'Live transcripts will appear here once you speak.'}
                  </p>
                ) : (
                  transcripts.map((line) => (
                    <div
                      key={line.id}
                      className={`text-sm leading-relaxed ${
                        line.role === 'user' ? 'text-right' : 'text-left'
                      }`}
                    >
                      <span className="block text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] mb-0.5">
                        {line.role === 'user' ? (lang === 'th' ? 'คุณ' : 'You') : 'Tutor'}
                      </span>
                      <p
                        className={`inline-block max-w-[88%] rounded-xl px-3.5 py-2 text-left whitespace-pre-wrap break-words ${
                          line.role === 'user'
                            ? 'bg-[var(--brand)] text-[var(--brand-contrast)]'
                            : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]'
                        }`}
                      >
                        {line.text}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {voiceStatus === 'ready' && (
                <form onSubmit={handleSendVoiceText} className="flex gap-2">
                  <input
                    type="text"
                    value={voiceText}
                    maxLength={1500}
                    onChange={(e) => setVoiceText(e.target.value)}
                    placeholder={t.studyAi.typeMessage}
                    className={INPUT_CLS}
                  />
                  <button type="submit" disabled={!voiceText.trim()} className={BTN_PRIMARY}>
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
