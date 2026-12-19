import { ALLOWED_UPLOAD_EXTENSIONS, ALLOWED_UPLOAD_MIMES, LIMITS, MAX_FILE_SIZE_BYTES } from './constants';
import { parseDateOnly } from './dates';

export function isValidHexColor(color: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(color);
}

export function isValidDateInput(date: string): boolean {
  return date === '' || parseDateOnly(date) !== null;
}

export function isValidTimeInput(time: string): boolean {
  if (time === '') return true;
  const match = time.match(/^(\d{2}):(\d{2})$/);
  if (!match) return false;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
}

export function isValidInviteCodeFormat(code: string): boolean {
  return /^[A-Z0-9]{6,10}$/.test(code.trim().toUpperCase());
}

export function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeString(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

export function validateUploadFile(file: { name: string; size: number; type: string }): FileValidationResult {
  if (!file.name || file.size <= 0) {
    return { valid: false, error: 'Selected file is empty.' };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return { valid: false, error: 'File exceeds the 15 MB size limit.' };
  }
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const mime = (file.type || '').trim().toLowerCase().split(';')[0] ?? '';
  const hasAllowedMime = !mime || mime === 'application/octet-stream' ? hasAllowedExt : ALLOWED_UPLOAD_MIMES.has(mime);
  if (!hasAllowedExt || !hasAllowedMime) {
    return {
      valid: false,
      error: 'Unsupported format. Allowed: PDF, DOCX, XLSX, PPTX, PNG, JPG, WEBP, TXT.',
    };
  }
  return { valid: true };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateTaskInput(input: {
  title: string;
  description: string;
  dueDate: string;
  dueTime: string;
  estimatedMinutes: number;
}): string | null {
  const title = input.title.trim();
  if (!title) return 'Assignment title is required.';
  if (title.length > LIMITS.taskTitle) return `Title must be ${LIMITS.taskTitle} characters or fewer.`;
  if (input.description.length > LIMITS.taskDescription) {
    return `Description must be ${LIMITS.taskDescription} characters or fewer.`;
  }
  if (!isValidDateInput(input.dueDate)) return 'Due date must use YYYY-MM-DD format.';
  if (!isValidTimeInput(input.dueTime)) return 'Due time must use HH:mm format.';
  if (!Number.isFinite(input.estimatedMinutes) || input.estimatedMinutes < 0 || input.estimatedMinutes > 10000) {
    return 'Estimated minutes must be between 0 and 10,000.';
  }
  return null;
}

export function validateSubjectInput(input: { name: string; color: string }): string | null {
  if (!input.name.trim()) return 'Subject name is required.';
  if (input.name.trim().length > LIMITS.subjectName) {
    return `Subject name must be ${LIMITS.subjectName} characters or fewer.`;
  }
  if (!isValidHexColor(input.color)) return 'Please choose a valid color swatch.';
  return null;
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9_-]{15,100}$/.test(trimmed)) return trimmed;
  return null;
}

export function makeLocalId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
