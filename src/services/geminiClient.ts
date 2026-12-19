import type { DocSummaryResult, LanguageCode, TaskTriageResult } from '../types/models';
import { getFirebaseIdToken } from './firebase';

async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const token = await getFirebaseIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

async function parseError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data.error) return data.error;
  } catch {
    // ignore
  }
  return `Request failed (HTTP ${res.status})`;
}

export async function runTaskTriage(input: {
  title: string;
  description: string;
  dueDate: string;
  estimatedMinutes: number;
  subjectNames: string[];
}): Promise<TaskTriageResult> {
  const res = await fetch('/api/gemini/decide', {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as TaskTriageResult;
}

export async function analyzeDocumentSummary(
  file: File,
  language: LanguageCode,
): Promise<{ fileName: string; result: DocSummaryResult }> {
  const form = new FormData();
  form.append('file', file);
  form.append('mode', 'summary');
  form.append('language', language);
  const res = await fetch('/api/gemini/analyze-doc', {
    method: 'POST',
    headers: await authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as { fileName: string; result: DocSummaryResult };
}

export async function askDocumentQuestion(
  file: File,
  question: string,
  language: LanguageCode,
): Promise<{ fileName: string; answer: string }> {
  const form = new FormData();
  form.append('file', file);
  form.append('mode', 'qa');
  form.append('question', question);
  form.append('language', language);
  const res = await fetch('/api/gemini/analyze-doc', {
    method: 'POST',
    headers: await authHeaders(),
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as { fileName: string; answer: string };
}

export async function runGroundedSearch(input: {
  query: string;
  subjectContext?: string;
  language: LanguageCode;
}): Promise<{ text: string; sources: Array<{ url: string; title: string }> }> {
  const res = await fetch('/api/gemini/search', {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as { text: string; sources: Array<{ url: string; title: string }> };
}

export async function runDeepThinking(input: {
  prompt: string;
  subjectContext?: string;
  language: LanguageCode;
}): Promise<{ text: string; thoughtSummary: string }> {
  const res = await fetch('/api/gemini/think', {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as { text: string; thoughtSummary: string };
}

export async function synthesizeSpeech(input: {
  text: string;
  mode: 'single' | 'dialogue';
  voice?: string;
  language: LanguageCode;
}): Promise<Blob> {
  const res = await fetch('/api/gemini/tts', {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.blob();
}

export async function generateFocusMusic(input: {
  prompt: string;
  format?: 'mp3' | 'wav';
  previousInteractionId?: string;
}): Promise<{ blob: Blob; interactionId: string | null; mimeType: string }> {
  const res = await fetch('/api/gemini/music', {
    method: 'POST',
    headers: await authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const interactionId = res.headers.get('X-Interaction-Id');
  const mimeType = res.headers.get('Content-Type') || 'audio/mpeg';
  const blob = await res.blob();
  return { blob, interactionId, mimeType };
}
