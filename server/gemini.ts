import { GoogleGenAI } from '@google/genai';

const USER_AGENT_HEADERS = { 'User-Agent': 'aistudio-build' };

export function hasGeminiApiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

let sharedAi: GoogleGenAI | null = null;
let sharedDecisionsAi: GoogleGenAI | null = null;
let sharedMediaBetaAi: GoogleGenAI | null = null;
let sharedAudioAi: GoogleGenAI | null = null;
let sharedLiveAi: GoogleGenAI | null = null;

function requireKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    const error = new Error(
      'Gemini API key is not configured. Select or attach an API key in Settings > Secrets.',
    ) as Error & { status?: number };
    error.status = 503;
    throw error;
  }
  return key;
}

export function getAi(): GoogleGenAI {
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey: requireKey(),
      httpOptions: { headers: USER_AGENT_HEADERS },
    });
  }
  return sharedAi;
}

export function getDecisionsAi(): GoogleGenAI {
  if (!sharedDecisionsAi) {
    sharedDecisionsAi = new GoogleGenAI({
      apiKey: requireKey(),
      apiVersion: 'v1beta',
      httpOptions: { headers: USER_AGENT_HEADERS },
    });
  }
  return sharedDecisionsAi;
}

export function getMediaBetaAi(): GoogleGenAI {
  if (!sharedMediaBetaAi) {
    sharedMediaBetaAi = new GoogleGenAI({
      apiKey: requireKey(),
      apiVersion: 'v1beta',
      httpOptions: { timeout: 300_000, headers: USER_AGENT_HEADERS },
    });
  }
  return sharedMediaBetaAi;
}

export function getAudioAi(): GoogleGenAI {
  if (!sharedAudioAi) {
    sharedAudioAi = new GoogleGenAI({
      apiKey: requireKey(),
      apiVersion: 'v1beta',
      httpOptions: { headers: USER_AGENT_HEADERS },
    });
  }
  return sharedAudioAi;
}

export function getLiveAi(): GoogleGenAI {
  if (!sharedLiveAi) {
    sharedLiveAi = new GoogleGenAI({
      apiKey: requireKey(),
      apiVersion: 'v1beta',
      httpOptions: { headers: USER_AGENT_HEADERS },
    });
  }
  return sharedLiveAi;
}

export interface MappedApiError {
  status: number;
  message: string;
  code?: string;
}

export function mapGeminiError(err: unknown): MappedApiError {
  const anyErr = err as { status?: number; code?: string | number; message?: string } | null;
  const rawMessage = anyErr?.message ?? 'The AI service could not complete this request.';
  const numericStatus = typeof anyErr?.status === 'number' ? anyErr.status : undefined;

  if (numericStatus === 503) {
    return { status: 503, message: rawMessage, code: 'MISSING_API_KEY' };
  }
  if (rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED') || numericStatus === 403) {
    return {
      status: 403,
      message: 'API key was rejected or lacks permission for this model. Check Settings > Secrets.',
      code: 'PERMISSION_DENIED',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || numericStatus === 429) {
    return {
      status: 429,
      message:
        'Rate limit or quota reached. Paid-tier models (such as deep thinking and Lyria music) require a billing-enabled API key in Settings > Secrets.',
      code: 'RESOURCE_EXHAUSTED',
    };
  }
  if (rawMessage.includes('NOT_FOUND') || numericStatus === 404) {
    return {
      status: 404,
      message: 'The requested model or resource was not found for this API version.',
      code: 'NOT_FOUND',
    };
  }
  if (
    numericStatus === 400 ||
    rawMessage.includes('INVALID_ARGUMENT') ||
    rawMessage.includes('PROHIBITED_CONTENT') ||
    rawMessage.includes('safety')
  ) {
    return {
      status: 400,
      message: 'The request could not be processed due to invalid input or safety restrictions.',
      code: 'BAD_REQUEST',
    };
  }
  return {
    status: numericStatus && numericStatus >= 400 && numericStatus < 600 ? numericStatus : 502,
    message: rawMessage.slice(0, 300),
    code: 'UPSTREAM_ERROR',
  };
}
