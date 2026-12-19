export const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
};

/**
 * Resolves a validated document MIME type for uploaded study files.
 * Allows empty or generic application/octet-stream MIME types ONLY when
 * the filename extension matches an allow-listed academic format.
 */
export function resolveEffectiveDocMime(originalname: string, mimetype: string): string | null {
  const normalizedMime = (mimetype || '').trim().toLowerCase().split(';')[0] ?? '';
  if (ALLOWED_DOC_MIMES.has(normalizedMime)) {
    return normalizedMime;
  }
  if (!normalizedMime || normalizedMime === 'application/octet-stream') {
    const lower = (originalname || '').trim().toLowerCase();
    for (const [ext, mime] of Object.entries(EXT_TO_MIME)) {
      if (lower.endsWith(ext)) {
        return mime;
      }
    }
  }
  return null;
}

/**
 * Safely parses JSON returned from a model response, stripping optional
 * markdown code fences (```json ... ```) without throwing SyntaxError.
 */
export function parseModelJson<T = unknown>(
  raw: string | undefined | null,
): { ok: true; value: T } | { ok: false } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { ok: false };
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return { ok: true, value: JSON.parse(stripped) as T };
  } catch {
    return { ok: false };
  }
}

/**
 * Reads the unverified JWT `exp` claim strictly to cap server-side cache TTL.
 * Never used for authentication or authorization decisions.
 */
export function getJwtExpMs(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp * 1000;
    }
  } catch {
    return null;
  }
  return null;
}
