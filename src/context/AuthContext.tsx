import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import type { LanguageCode, ThemePreference, UserProfile } from '../types/models';
import {
  clearWorkspaceAccessToken,
  formatFriendlyFirestoreError,
  googleSignIn,
  logoutUser,
  subscribeToAuth,
} from '../services/firebase';
import { ensureUserProfile, updateUserProfile } from '../services/firestore';
import { getTranslations, type TranslationDict } from '../utils/i18n';

interface AuthContextValue {
  isCheckingAuth: boolean;
  needsAuth: boolean;
  user: User | null;
  profile: UserProfile | null;
  workspaceToken: string | null;
  isSigningIn: boolean;
  authNotice: string | null;
  lang: LanguageCode;
  t: TranslationDict;
  signIn: () => Promise<void>;
  reconnectWorkspace: () => Promise<boolean>;
  invalidateWorkspaceToken: () => void;
  signOut: () => Promise<void>;
  saveProfilePatch: (
    patch: Partial<
      Pick<
        UserProfile,
        | 'displayName'
        | 'photoURL'
        | 'theme'
        | 'language'
        | 'timezone'
        | 'defaultFocusMinutes'
        | 'defaultBreakMinutes'
        | 'notificationPrefs'
      >
    >,
  ) => Promise<void>;
  setLocalLanguage: (lang: LanguageCode) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function applyThemeToDocument(theme: ThemePreference): void {
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else if (theme === 'light') {
    root.classList.remove('dark');
  } else {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.classList.toggle('dark', prefersDark);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [guestLang, setGuestLang] = useState<LanguageCode>(() => {
    try {
      return localStorage.getItem('studyspace_lang') === 'th' ? 'th' : 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeToAuth(async (firebaseUser, token) => {
      if (!active) return;
      if (!firebaseUser) {
        setUser(null);
        setProfile(null);
        setWorkspaceToken(null);
        setIsCheckingAuth(false);
        return;
      }
      setUser(firebaseUser);
      setWorkspaceToken(token);
      try {
        const loaded = await ensureUserProfile(firebaseUser);
        if (!active) return;
        setProfile(loaded);
        setAuthNotice(null);
      } catch (err) {
        if (!active) return;
        setAuthNotice(formatFriendlyFirestoreError(err));
      } finally {
        if (active) setIsCheckingAuth(false);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const themePref: ThemePreference = profile?.theme ?? 'light';
  useEffect(() => {
    applyThemeToDocument(themePref);
    if (themePref !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyThemeToDocument('system');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [themePref]);

  const lang: LanguageCode = profile?.language ?? guestLang;
  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('studyspace_lang', lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  const t = useMemo(() => getTranslations(lang), [lang]);

  const signIn = useCallback(async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setWorkspaceToken(result.accessToken);
      const loaded = await ensureUserProfile(result.user);
      setProfile(loaded);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthNotice(t.auth.popupError);
      } else {
        setAuthNotice(err instanceof Error ? err.message : t.auth.popupError);
      }
    } finally {
      setIsSigningIn(false);
    }
  }, [t.auth.popupError]);

  const reconnectWorkspace = useCallback(async (): Promise<boolean> => {
    setIsSigningIn(true);
    try {
      const result = await googleSignIn();
      const switchedAccount = user?.uid !== result.user.uid;
      setUser(result.user);
      setWorkspaceToken(result.accessToken);
      if (switchedAccount) {
        setProfile(null);
        const loaded = await ensureUserProfile(result.user);
        setProfile(loaded);
      }
      return Boolean(result.accessToken);
    } catch {
      return false;
    } finally {
      setIsSigningIn(false);
    }
  }, [user?.uid]);

  const invalidateWorkspaceToken = useCallback(() => {
    clearWorkspaceAccessToken();
    setWorkspaceToken(null);
  }, []);

  const signOut = useCallback(async () => {
    await logoutUser();
    setUser(null);
    setProfile(null);
    setWorkspaceToken(null);
  }, []);

  const saveProfilePatch = useCallback(
    async (
      patch: Partial<
        Pick<
          UserProfile,
          | 'displayName'
          | 'photoURL'
          | 'theme'
          | 'language'
          | 'timezone'
          | 'defaultFocusMinutes'
          | 'defaultBreakMinutes'
          | 'notificationPrefs'
        >
      >,
    ) => {
      if (!user) return;
      await updateUserProfile(user.uid, patch);
      setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
    },
    [user],
  );

  const setLocalLanguage = useCallback(
    (next: LanguageCode) => {
      setGuestLang(next);
      if (user) {
        void saveProfilePatch({ language: next });
      }
    },
    [user, saveProfilePatch],
  );

  return (
    <AuthContext.Provider
      value={{
        isCheckingAuth,
        needsAuth: !user || !profile,
        user,
        profile,
        workspaceToken,
        isSigningIn,
        authNotice,
        lang,
        t,
        signIn,
        reconnectWorkspace,
        invalidateWorkspaceToken,
        signOut,
        saveProfilePatch,
        setLocalLanguage,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
