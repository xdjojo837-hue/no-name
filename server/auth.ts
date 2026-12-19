import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { getJwtExpMs } from './utils.ts';

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedUser;
}

interface CacheEntry {
  user: VerifiedUser;
  expiresAt: number;
}

const tokenCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

let cachedApiKey: string | null = null;

function getFirebaseApiKey(): string | null {
  if (cachedApiKey) return cachedApiKey;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    if (typeof parsed.apiKey === 'string' && parsed.apiKey.length > 0) {
      cachedApiKey = parsed.apiKey;
      return cachedApiKey;
    }
  } catch {
    return null;
  }
  return null;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function pruneCache(): void {
  const now = Date.now();
  for (const [key, entry] of tokenCache.entries()) {
    if (entry.expiresAt <= now) {
      tokenCache.delete(key);
    }
  }
  if (tokenCache.size > MAX_CACHE_ENTRIES) {
    const overflow = tokenCache.size - MAX_CACHE_ENTRIES;
    const keys = tokenCache.keys();
    for (let i = 0; i < overflow; i += 1) {
      const next = keys.next();
      if (!next.done) tokenCache.delete(next.value);
    }
  }
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser | null> {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 8192) {
    return null;
  }
  const key = hashToken(idToken);
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  const apiKey = getFirebaseApiKey();
  if (!apiKey) {
    throw new Error('Firebase configuration is unavailable on the server.');
  }

  const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    return null;
  }

  const data = (await response.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const account = data.users?.[0];
  if (!account?.localId) {
    return null;
  }

  const user: VerifiedUser = {
    uid: account.localId,
    email: account.email ?? '',
    emailVerified: Boolean(account.emailVerified),
  };

  const now = Date.now();
  const jwtExpMs = getJwtExpMs(idToken);
  const expiresAt = jwtExpMs ? Math.min(now + CACHE_TTL_MS, jwtExpMs) : now + CACHE_TTL_MS;
  if (expiresAt > now) {
    pruneCache();
    tokenCache.set(key, { user, expiresAt });
  }
  return user;
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sign in is required to use this feature.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const user = await verifyFirebaseIdToken(token);
    if (!user) {
      res.status(401).json({ error: 'Your session expired. Please sign in again.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({ error: 'A verified email account is required.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to verify authentication.';
    res.status(503).json({ error: message });
  }
}
