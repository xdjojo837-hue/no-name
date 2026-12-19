import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Headphones,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import {
  createNote,
  deleteNote,
  deleteStudyFile,
  updateNote,
  uploadStudyFile,
} from '../services/firestore';
import {
  analyzeDocumentSummary,
  askDocumentQuestion,
  synthesizeSpeech,
} from '../services/geminiClient';
import type { DocSummaryResult, Note, StudyFile, Subject } from '../types/models';
import { ALLOWED_UPLOAD_EXTENSIONS, LIMITS } from '../utils/constants';
import { formatRelativeTimestamp } from '../utils/dates';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, INPUT_CLS, LABEL_CLS, SELECT_CLS } from '../utils/ui';
import { formatFileSize, isSafeExternalUrl, isValidDateInput, validateUploadFile } from '../utils/validation';
import { EmptyState, MarkdownView } from '../components/common/Primitives';

const VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;

interface Props {
  notes: Note[];
  files: StudyFile[];
  subjects: Subject[];
  initialNoteId: string | null;
  onClearInitialNoteId: () => void;
  onCreateTaskFromDoc: (prefill: { title: string; dueDate?: string; description?: string; subtasks?: string[] }) => void;
}

export function NotesPage({
  notes,
  files,
  subjects,
  initialNoteId,
  onClearInitialNoteId,
  onCreateTaskFromDoc,
}: Props) {
  const { user, lang, t } = useAuth();
  const { notify, confirm } = useToast();

  const [tab, setTab] = useState<'notes' | 'files'>('notes');
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');

  // Note editor state
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftSubjectId, setDraftSubjectId] = useState('');
  const [draftTags, setDraftTags] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const deletingRef = useRef(false);
  const savingNoteRef = useRef(false);
  const activeNoteIdRef = useRef<string | null>(null);
  const ttsRequestRef = useRef(0);

  // TTS state
  const [ttsVoice, setTtsVoice] = useState<(typeof VOICES)[number]>('Kore');
  const [ttsLoading, setTtsLoading] = useState<'single' | 'dialogue' | null>(null);
  const [ttsUrl, setTtsUrl] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const ttsUrlRef = useRef<string | null>(null);

  // File Library state
  const [uploadSubjectId, setUploadSubjectId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // Document Analyzer state
  const [analyzeFile, setAnalyzeFile] = useState<File | null>(null);
  const [analyzing, setAnalyzing] = useState<'summary' | 'qa' | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [docSummary, setDocSummary] = useState<DocSummaryResult | null>(null);
  const [docQuestion, setDocQuestion] = useState('');
  const [docAnswer, setDocAnswer] = useState<string | null>(null);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  useEffect(() => {
    return () => {
      if (ttsUrlRef.current) {
        URL.revokeObjectURL(ttsUrlRef.current);
        ttsUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!initialNoteId) return;
    setTab('notes');
    setSelectedNoteId(initialNoteId);
    onClearInitialNoteId();
  }, [initialNoteId, onClearInitialNoteId]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (subjectFilter !== 'all' && n.subjectId !== subjectFilter) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [notes, search, subjectFilter]);

  const selectedNote = notes.find((n) => n.id === selectedNoteId) ?? null;

  useEffect(() => {
    activeNoteIdRef.current = selectedNote?.id ?? null;
    ttsRequestRef.current += 1;
    setTtsLoading(null);
    if (!selectedNote) {
      setDraftTitle('');
      setDraftContent('');
      setDraftSubjectId('');
      setDraftTags('');
      setDirty(false);
      return;
    }
    setDraftTitle(selectedNote.title);
    setDraftContent(selectedNote.content);
    setDraftSubjectId(selectedNote.subjectId);
    setDraftTags(selectedNote.tags.join(', '));
    setDirty(false);
    setTtsError(null);
    if (ttsUrlRef.current) {
      URL.revokeObjectURL(ttsUrlRef.current);
      ttsUrlRef.current = null;
      setTtsUrl(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNote?.id]);

  const handleCreateNote = async () => {
    if (!user) return;
    if (dirty && selectedNote) {
      await handleSaveNote(true);
    }
    try {
      const id = await createNote(user.uid, {
        title: lang === 'th' ? 'โน้ตใหม่' : 'Untitled Note',
        content: '',
        subjectId: subjectFilter !== 'all' ? subjectFilter : '',
        pinned: false,
        tags: [],
      });
      setSelectedNoteId(id);
      setPreviewMode(false);
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleSaveNote = async (silent = false) => {
    if (!user || !selectedNote || !dirty || deletingRef.current || savingNoteRef.current) return;
    const targetNoteId = selectedNote.id;
    savingNoteRef.current = true;
    setSavingNote(true);
    try {
      const tags = draftTags
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, LIMITS.maxTags);
      await updateNote(user.uid, targetNoteId, {
        title: draftTitle.trim() || (lang === 'th' ? 'โน้ตไม่มีชื่อ' : 'Untitled Note'),
        content: draftContent,
        subjectId: draftSubjectId,
        tags,
      });
      if (activeNoteIdRef.current === targetNoteId) {
        setDirty(false);
      }
      if (!silent) notify(lang === 'th' ? 'บันทึกโน้ตแล้ว' : 'Note saved.', 'success');
    } catch (err) {
      if (!deletingRef.current) {
        notify(formatFriendlyFirestoreError(err), 'error');
      }
    } finally {
      savingNoteRef.current = false;
      setSavingNote(false);
    }
  };

  const handleTogglePin = async () => {
    if (!user || !selectedNote) return;
    try {
      await updateNote(user.uid, selectedNote.id, { pinned: !selectedNote.pinned });
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleDeleteNote = async () => {
    if (!user || !selectedNote) return;
    const ok = await confirm({
      title: t.notes.deleteNoteTitle,
      description: t.notes.deleteNoteBody,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    deletingRef.current = true;
    setDirty(false);
    try {
      await deleteNote(user.uid, selectedNote.id);
      setSelectedNoteId(null);
      notify(lang === 'th' ? 'ลบโน้ตแล้ว' : 'Note deleted.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    } finally {
      deletingRef.current = false;
    }
  };

  const handleTts = async (mode: 'single' | 'dialogue') => {
    const plain = `${draftTitle}\n\n${draftContent}`
      .replace(/[#*_`>[\]()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!plain) {
      setTtsError(lang === 'th' ? 'กรุณาเขียนเนื้อหาในโน้ตก่อน' : 'Add some note content first.');
      return;
    }
    const reqId = ttsRequestRef.current + 1;
    ttsRequestRef.current = reqId;
    const targetNoteId = activeNoteIdRef.current;
    setTtsLoading(mode);
    setTtsError(null);
    try {
      const wavBlob = await synthesizeSpeech({
        text: plain.slice(0, 4500),
        mode,
        voice: ttsVoice,
        language: lang,
      });
      if (ttsRequestRef.current !== reqId || activeNoteIdRef.current !== targetNoteId) return;
      if (ttsUrlRef.current) URL.revokeObjectURL(ttsUrlRef.current);
      const url = URL.createObjectURL(new Blob([wavBlob], { type: 'audio/wav' }));
      ttsUrlRef.current = url;
      setTtsUrl(url);
    } catch (err) {
      if (ttsRequestRef.current !== reqId || activeNoteIdRef.current !== targetNoteId) return;
      setTtsError(err instanceof Error ? err.message : 'Speech synthesis failed.');
    } finally {
      if (ttsRequestRef.current === reqId) {
        setTtsLoading(null);
      }
    }
  };

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    const check = validateUploadFile(file);
    if (!check.valid) {
      setUploadError(check.error ?? 'Invalid file.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      await uploadStudyFile(user.uid, file, uploadSubjectId);
      notify(lang === 'th' ? 'อัปโหลดไฟล์แล้ว' : 'File uploaded.', 'success');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteFile = async (file: StudyFile) => {
    if (!user) return;
    const ok = await confirm({
      title: lang === 'th' ? 'ลบไฟล์นี้หรือไม่?' : 'Delete file?',
      description: `${file.name}`,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteStudyFile(user.uid, file);
      notify(lang === 'th' ? 'ลบไฟล์แล้ว' : 'File deleted.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleSelectAnalyzeFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) return;
    const check = validateUploadFile(file);
    if (!check.valid) {
      setAnalyzeError(check.error ?? 'Invalid file.');
      return;
    }
    setAnalyzeFile(file);
    setAnalyzeError(null);
    setDocSummary(null);
    setDocAnswer(null);
  };

  const handleAnalyzeSummary = async () => {
    if (!analyzeFile) return;
    setAnalyzing('summary');
    setAnalyzeError(null);
    try {
      const res = await analyzeDocumentSummary(analyzeFile, lang);
      setDocSummary(res.result);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Document analysis failed.');
    } finally {
      setAnalyzing(null);
    }
  };

  const handleAnalyzeQa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!analyzeFile || !docQuestion.trim()) return;
    setAnalyzing('qa');
    setAnalyzeError(null);
    try {
      const res = await askDocumentQuestion(analyzeFile, docQuestion.trim(), lang);
      setDocAnswer(res.answer);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Could not answer question.');
    } finally {
      setAnalyzing(null);
    }
  };

  const handleSaveSummaryAsNote = async () => {
    if (!user || !docSummary) return;
    const lines = [
      docSummary.summary,
      '',
      '## Key Points',
      ...docSummary.keyPoints.map((p) => `- ${p}`),
    ];
    if (docSummary.extractedDeadlines.length > 0) {
      lines.push('', '## Deadlines');
      for (const d of docSummary.extractedDeadlines) {
        lines.push(`- **${d.title}**${d.dueDate ? ` (${d.dueDate})` : ''}${d.notes ? ` — ${d.notes}` : ''}`);
      }
    }
    if (docSummary.suggestedSubtasks.length > 0) {
      lines.push('', '## Suggested Steps');
      for (const s of docSummary.suggestedSubtasks) {
        lines.push(`- [ ] ${s}`);
      }
    }
    try {
      const id = await createNote(user.uid, {
        title: docSummary.title || analyzeFile?.name || 'Document Summary',
        content: lines.join('\n'),
        subjectId: uploadSubjectId,
        pinned: false,
        tags: ['summary'],
      });
      setSelectedNoteId(id);
      setTab('notes');
      notify(lang === 'th' ? 'บันทึกสรุปเป็นโน้ตแล้ว' : 'Saved summary as a note.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const acceptStr = ALLOWED_UPLOAD_EXTENSIONS.join(',');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.notes.title}</h1>
        {tab === 'notes' && (
          <button type="button" onClick={() => void handleCreateNote()} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t.notes.newNote}</span>
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="border-b border-[var(--border)] flex items-center gap-6">
        {(
          [
            ['notes', t.notes.notesTab],
            ['files', t.notes.filesTab],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              if (id !== tab && dirty && selectedNote) {
                void handleSaveNote(true);
              }
              setTab(id);
            }}
            className={`border-b-2 pb-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
              tab === id
                ? 'border-[var(--brand)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'notes' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Notes Sidebar */}
          <div className="space-y-3 lg:col-span-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.notes.searchNotes}
                className={`${INPUT_CLS} pl-9 bg-[var(--surface)]`}
              />
            </div>
            <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} aria-label={t.tasks.fields.subject} className={SELECT_CLS}>
              <option value="all">{t.tasks.fields.subject}: {t.common.all}</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            {filteredNotes.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-7 w-7" />}
                title={t.notes.emptyNotes}
                description={t.notes.emptyNotesDesc}
              />
            ) : (
              <ul className="max-h-[540px] overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {filteredNotes.map((note) => {
                  const active = note.id === selectedNoteId;
                  const subj = subjectMap.get(note.subjectId);
                  return (
                    <li key={note.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (dirty) void handleSaveNote(true);
                          setSelectedNoteId(note.id);
                        }}
                        className={`block w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                          active ? 'bg-[var(--brand-soft)]/70' : 'hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{note.title}</p>
                          {note.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] mt-0.5" />}
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                          {note.content.replace(/[#*_`]/g, '').trim() || (lang === 'th' ? 'โน้ตว่าง' : 'Empty note')}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          {subj && <span>{subj.name}</span>}
                          <span>{formatRelativeTimestamp(note.updatedAt, lang)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Note Editor */}
          <div className="lg:col-span-8">
            {!selectedNote ? (
              <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
                <p className="text-sm text-[var(--text-secondary)]">{t.notes.selectNote}</p>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewMode((p) => !p)}
                      className={BTN_SECONDARY}
                    >
                      {previewMode ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{previewMode ? t.notes.write : t.notes.preview}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTogglePin()}
                      aria-label={selectedNote.pinned ? t.notes.unpin : t.notes.pin}
                      className={BTN_SECONDARY}
                    >
                      {selectedNote.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                      <span className="hidden sm:inline">{selectedNote.pinned ? t.notes.unpin : t.notes.pin}</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    {dirty && (
                      <span className="text-xs text-[var(--text-muted)]">
                        {lang === 'th' ? 'ยังไม่บันทึก' : 'Unsaved'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSaveNote(false)}
                      disabled={savingNote || !dirty}
                      className={BTN_PRIMARY}
                    >
                      {savingNote ? t.common.saving : t.common.save}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteNote()}
                      aria-label={t.common.delete}
                      className={BTN_DANGER}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <input
                  type="text"
                  value={draftTitle}
                  maxLength={LIMITS.noteTitle}
                  onChange={(e) => {
                    setDraftTitle(e.target.value);
                    setDirty(true);
                  }}
                  onBlur={() => void handleSaveNote(true)}
                  placeholder={t.notes.noteTitlePlaceholder}
                  className="w-full bg-transparent text-xl font-bold text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <select
                    value={draftSubjectId}
                    onChange={(e) => {
                      setDraftSubjectId(e.target.value);
                      setDirty(true);
                    }}
                    onBlur={() => void handleSaveNote(true)}
                    aria-label={t.tasks.fields.subject}
                    className={SELECT_CLS}
                  >
                    <option value="">{t.common.noSubject}</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={draftTags}
                    onChange={(e) => {
                      setDraftTags(e.target.value);
                      setDirty(true);
                    }}
                    onBlur={() => void handleSaveNote(true)}
                    placeholder={t.notes.tagsPlaceholder}
                    className={INPUT_CLS}
                  />
                </div>

                {previewMode ? (
                  <div className="min-h-[300px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)]/35 p-4">
                    <MarkdownView content={draftContent || (lang === 'th' ? '*ยังไม่มีเนื้อหา*' : '*Nothing written yet.*')} />
                  </div>
                ) : (
                  <textarea
                    rows={14}
                    maxLength={LIMITS.noteContent}
                    value={draftContent}
                    onChange={(e) => {
                      setDraftContent(e.target.value);
                      setDirty(true);
                    }}
                    onBlur={() => void handleSaveNote(true)}
                    placeholder={t.notes.noteBodyPlaceholder}
                    className={`${INPUT_CLS} font-mono text-[13px] leading-relaxed`}
                  />
                )}

                {/* Gemini 3.8 TTS bar */}
                <div className="rounded-xl bg-[var(--bg-secondary)]/45 p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={ttsVoice}
                      onChange={(e) => setTtsVoice(e.target.value as (typeof VOICES)[number])}
                      aria-label="Narrator voice"
                      className={`${SELECT_CLS} w-auto`}
                    >
                      {VOICES.map((v) => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={ttsLoading !== null}
                      onClick={() => void handleTts('single')}
                      className={BTN_SECONDARY}
                    >
                      {ttsLoading === 'single' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Volume2 className="h-4 w-4" />}
                      <span>{ttsLoading === 'single' ? t.notes.generatingAudio : t.notes.readAloud}</span>
                    </button>
                    <button
                      type="button"
                      disabled={ttsLoading !== null}
                      onClick={() => void handleTts('dialogue')}
                      className={BTN_SECONDARY}
                    >
                      {ttsLoading === 'dialogue' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Headphones className="h-4 w-4" />}
                      <span>{ttsLoading === 'dialogue' ? t.notes.generatingAudio : t.notes.podcastRecap}</span>
                    </button>
                  </div>
                  {ttsError && <p className="text-xs text-[var(--danger)]">{ttsError}</p>}
                  {ttsUrl && (
                    <div className="flex flex-wrap items-center gap-3">
                      <audio controls src={ttsUrl} className="flex-1 min-w-[220px]" />
                      <a
                        href={ttsUrl}
                        download={`${(draftTitle || 'note').slice(0, 40)}.wav`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>WAV</span>
                      </a>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Upload Panel */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.notes.filesTab}</h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">{t.notes.allowedFormats}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={uploadSubjectId}
                  onChange={(e) => setUploadSubjectId(e.target.value)}
                  aria-label={t.tasks.fields.subject}
                  className={`${SELECT_CLS} w-auto min-w-[160px]`}
                >
                  <option value="">{t.common.noSubject}</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept={acceptStr}
                  onChange={handleUploadChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => uploadInputRef.current?.click()}
                  className={BTN_PRIMARY}
                >
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  <span>{uploading ? t.notes.uploading : t.notes.uploadFile}</span>
                </button>
              </div>
            </div>

            {uploadError && (
              <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2.5 text-sm text-[var(--danger)]">
                {uploadError}
              </p>
            )}

            {files.length === 0 ? (
              <EmptyState
                icon={<FolderOpen className="h-7 w-7" />}
                title={t.notes.emptyFiles}
                description={t.notes.emptyFilesDesc}
              />
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden">
                {files.map((f) => {
                  const subj = subjectMap.get(f.subjectId);
                  return (
                    <li key={f.id} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-[var(--surface-hover)]">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[var(--text-primary)]">{f.name}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-xs text-[var(--text-muted)] tabular-nums">
                          {subj && (
                            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: subj.color }} />
                              {subj.name}
                            </span>
                          )}
                          <span>{formatFileSize(f.sizeBytes)}</span>
                          <span>{formatRelativeTimestamp(f.createdAt, lang)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isSafeExternalUrl(f.downloadURL) && (
                          <a
                            href={f.downloadURL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>{t.common.open}</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteFile(f)}
                          aria-label={t.common.delete}
                          className="rounded p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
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

          {/* Gemini 4 Hydrogen Document Analyzer */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>{t.notes.analyzeTitle}</span>
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t.notes.analyzeDesc}</p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className={`${BTN_SECONDARY} cursor-pointer max-w-full min-w-0`}>
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="max-w-[220px] sm:max-w-[320px] truncate">
                  {analyzeFile ? analyzeFile.name : lang === 'th' ? 'เลือกไฟล์ที่จะวิเคราะห์' : 'Choose file to analyze'}
                </span>
                <input type="file" accept={acceptStr} onChange={handleSelectAnalyzeFile} className="hidden" />
              </label>
              {analyzeFile && (
                <>
                  <span className="text-xs text-[var(--text-muted)] tabular-nums">{formatFileSize(analyzeFile.size)}</span>
                  <button
                    type="button"
                    disabled={analyzing !== null}
                    onClick={() => void handleAnalyzeSummary()}
                    className={BTN_PRIMARY}
                  >
                    {analyzing === 'summary' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    <span>{analyzing === 'summary' ? t.notes.analyzing : t.notes.analyzeSummary}</span>
                  </button>
                </>
              )}
            </div>

            {analyzeFile && (
              <form onSubmit={handleAnalyzeQa} className="flex gap-2">
                <input
                  type="text"
                  value={docQuestion}
                  onChange={(e) => setDocQuestion(e.target.value)}
                  placeholder={t.notes.analyzeQuestionPlaceholder}
                  className={`${INPUT_CLS} min-w-0 flex-1`}
                />
                <button
                  type="submit"
                  disabled={analyzing !== null || !docQuestion.trim()}
                  className={`${BTN_SECONDARY} shrink-0`}
                >
                  {analyzing === 'qa' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  <span>{t.notes.analyzeQa}</span>
                </button>
              </form>
            )}

            {analyzeError && (
              <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                {analyzeError}
              </p>
            )}

            {docSummary && (
              <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">{docSummary.title}</h3>
                  <button type="button" onClick={() => void handleSaveSummaryAsNote()} className={BTN_SECONDARY}>
                    {t.notes.saveAsNote}
                  </button>
                </div>
                <p className="text-sm leading-relaxed text-[var(--text-secondary)]">{docSummary.summary}</p>

                {docSummary.keyPoints.length > 0 && (
                  <div>
                    <p className={LABEL_CLS}>{lang === 'th' ? 'ประเด็นสำคัญ' : 'Key points'}</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-primary)]">
                      {docSummary.keyPoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {docSummary.extractedDeadlines.length > 0 && (
                  <div>
                    <p className={LABEL_CLS}>{lang === 'th' ? 'กำหนดส่งที่พบ' : 'Extracted deadlines'}</p>
                    <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
                      {docSummary.extractedDeadlines.map((d, i) => (
                        <li key={i} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--text-primary)]">{d.title}</p>
                            <p className="text-xs text-[var(--text-secondary)]">
                              {d.dueDate && <span className="font-mono tabular-nums mr-2">{d.dueDate}</span>}
                              {d.notes}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onCreateTaskFromDoc({
                                title: d.title,
                                dueDate: d.dueDate && isValidDateInput(d.dueDate) ? d.dueDate : '',
                                description: d.notes,
                                subtasks: docSummary.suggestedSubtasks,
                              })
                            }
                            className="text-xs font-semibold text-[var(--brand)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            + {t.notes.createTask}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {docSummary.suggestedSubtasks.length > 0 && (
                  <div>
                    <p className={LABEL_CLS}>{lang === 'th' ? 'ขั้นตอนที่แนะนำ' : 'Suggested subtasks'}</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">
                      {docSummary.suggestedSubtasks.map((st, i) => (
                        <li key={i}>{st}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {docAnswer && (
              <div className="border-t border-[var(--border-subtle)] pt-4">
                <p className={LABEL_CLS}>{lang === 'th' ? 'คำตอบจากไฟล์' : 'Grounded answer'}</p>
                <MarkdownView content={docAnswer} />
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
