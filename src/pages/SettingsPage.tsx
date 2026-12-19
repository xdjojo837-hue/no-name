import React, { useEffect, useState } from 'react';
import { Bell, CheckCircle2, Globe, LogOut, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import type { LanguageCode, NotificationPrefs, ThemePreference } from '../types/models';
import { DEFAULT_TIMEZONE, LIMITS } from '../utils/constants';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, INPUT_CLS, LABEL_CLS } from '../utils/ui';
import { Avatar } from '../components/common/Avatar';

export function SettingsPage() {
  const {
    profile,
    workspaceToken,
    isSigningIn,
    reconnectWorkspace,
    signOut,
    saveProfilePatch,
    lang,
    t,
  } = useAuth();
  const { notify, confirm } = useToast();

  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [focusMin, setFocusMin] = useState(String(profile?.defaultFocusMinutes ?? 25));
  const [breakMin, setBreakMin] = useState(String(profile?.defaultBreakMinutes ?? 5));
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingFocus, setSavingFocus] = useState(false);
  const [browserPerm, setBrowserPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setFocusMin(String(profile.defaultFocusMinutes));
    setBreakMin(String(profile.defaultBreakMinutes));
  }, [profile]);

  if (!profile) return null;

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (!trimmed) {
      notify(lang === 'th' ? 'ชื่อที่แสดงต้องไม่ว่าง' : 'Display name cannot be empty.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await saveProfilePatch({ displayName: trimmed });
      notify(lang === 'th' ? 'บันทึกโปรไฟล์แล้ว' : 'Profile updated.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleTheme = async (theme: ThemePreference) => {
    try {
      await saveProfilePatch({ theme });
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleLanguage = async (language: LanguageCode) => {
    try {
      await saveProfilePatch({ language });
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleSaveFocusDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    const f = Math.max(1, Math.min(180, Math.round(Number(focusMin) || 25)));
    const b = Math.max(1, Math.min(60, Math.round(Number(breakMin) || 5)));
    setFocusMin(String(f));
    setBreakMin(String(b));
    setSavingFocus(true);
    try {
      await saveProfilePatch({ defaultFocusMinutes: f, defaultBreakMinutes: b });
      notify(lang === 'th' ? 'บันทึกค่าเริ่มต้นเวลาโฟกัสแล้ว' : 'Focus defaults saved.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    } finally {
      setSavingFocus(false);
    }
  };

  const handleToggleNotif = async (key: keyof NotificationPrefs, value: boolean) => {
    try {
      await saveProfilePatch({
        notificationPrefs: {
          ...profile.notificationPrefs,
          [key]: value,
        },
      });
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleRequestBrowserPermission = async () => {
    if (typeof Notification === 'undefined') {
      notify(lang === 'th' ? 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน' : 'Notifications are not supported in this browser.', 'error');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setBrowserPerm(perm);
      if (perm === 'granted') {
        await handleToggleNotif('browserNotifications', true);
        notify(lang === 'th' ? 'เปิดการแจ้งเตือนเบราว์เซอร์แล้ว' : 'Browser notifications enabled.', 'success');
      } else {
        notify(lang === 'th' ? 'ไม่ได้รับอนุญาตการแจ้งเตือนจากเบราว์เซอร์' : 'Browser notification permission was not granted.', 'info');
      }
    } catch {
      notify(lang === 'th' ? 'ไม่สามารถขอสิทธิ์การแจ้งเตือนในเบราว์เซอร์นี้ได้' : 'Could not request notification permission in this browser.', 'error');
    }
  };

  const handleSignOut = async () => {
    const ok = await confirm({
      title: t.auth.signOut,
      description: lang === 'th' ? 'คุณต้องการออกจากระบบ StudySpace หรือไม่?' : 'Sign out of your StudySpace account?',
      confirmLabel: t.auth.signOut,
      cancelLabel: t.common.cancel,
    });
    if (!ok) return;
    await signOut();
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.settings.title}</h1>

      {/* Profile */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.settings.profile}</h2>
        <div className="flex items-center gap-4">
          <Avatar name={profile.displayName} photoURL={profile.photoURL} size="lg" />
          <div className="min-w-0">
            <p className="truncate font-semibold text-[var(--text-primary)]">{profile.displayName}</p>
            <p className="truncate text-sm text-[var(--text-secondary)]">{profile.email}</p>
          </div>
        </div>

        <form onSubmit={handleSaveName} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="set-name" className={LABEL_CLS}>{t.settings.displayName}</label>
            <input
              id="set-name"
              type="text"
              required
              maxLength={LIMITS.displayName}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label htmlFor="set-email" className={LABEL_CLS}>{t.settings.email}</label>
            <input
              id="set-email"
              type="email"
              readOnly
              value={profile.email}
              className={`${INPUT_CLS} opacity-70 cursor-not-allowed`}
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" disabled={savingProfile} className={BTN_PRIMARY}>
              {savingProfile ? t.common.saving : t.common.save}
            </button>
          </div>
        </form>
      </section>

      {/* Appearance & Language */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.settings.appearance}</h2>

        <div>
          <p className={LABEL_CLS}>{t.settings.theme}</p>
          <div className="grid grid-cols-3 gap-2">
            {(['light', 'dark', 'system'] as ThemePreference[]).map((th) => (
              <button
                key={th}
                type="button"
                onClick={() => void handleTheme(th)}
                className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  profile.theme === th
                    ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border)] bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.settings.themes[th]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className={LABEL_CLS}>{t.settings.language}</p>
          <div className="grid grid-cols-2 gap-2 max-w-sm">
            {(
              [
                ['en', 'English'],
                ['th', 'ภาษาไทย'],
              ] as Array<[LanguageCode, string]>
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => void handleLanguage(code)}
                className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  profile.language === code
                    ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border)] bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            {lang === 'th' ? 'เขตเวลาเริ่มต้น:' : 'Timezone:'} {profile.timezone || DEFAULT_TIMEZONE}
          </p>
        </div>
      </section>

      {/* Focus Defaults */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.settings.focusDefaults}</h2>
        <form onSubmit={handleSaveFocusDefaults} className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor="def-focus" className={LABEL_CLS}>{t.focus.focusMin}</label>
            <input
              id="def-focus"
              type="number"
              min={1}
              max={180}
              value={focusMin}
              onChange={(e) => setFocusMin(e.target.value)}
              className={`${INPUT_CLS} w-32 tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor="def-break" className={LABEL_CLS}>{t.focus.breakMin}</label>
            <input
              id="def-break"
              type="number"
              min={1}
              max={60}
              value={breakMin}
              onChange={(e) => setBreakMin(e.target.value)}
              className={`${INPUT_CLS} w-32 tabular-nums`}
            />
          </div>
          <button type="submit" disabled={savingFocus} className={BTN_PRIMARY}>
            {savingFocus ? t.common.saving : t.common.save}
          </button>
        </form>
      </section>

      {/* Notifications */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.settings.notifications}</h2>
        <div className="divide-y divide-[var(--border-subtle)]">
          {(
            [
              ['upcomingDeadlines', t.settings.notifUpcoming],
              ['overdueTasks', t.settings.notifOverdue],
              ['classroomComments', t.settings.notifComments],
              ['assignedTasks', t.settings.notifAssigned],
            ] as Array<[keyof NotificationPrefs, string]>
          ).map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-4 py-3 text-sm cursor-pointer">
              <span className="text-[var(--text-primary)]">{label}</span>
              <input
                type="checkbox"
                checked={profile.notificationPrefs[key]}
                onChange={(e) => void handleToggleNotif(key, e.target.checked)}
                className="h-4 w-4 accent-[var(--brand)] rounded cursor-pointer"
              />
            </label>
          ))}
        </div>

        <div className="rounded-lg bg-[var(--bg-secondary)]/45 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">{t.settings.notifBrowser}</p>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{t.settings.notifBrowserNote}</p>
            </div>
            {browserPerm === 'granted' ? (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--success)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={profile.notificationPrefs.browserNotifications}
                  onChange={(e) => void handleToggleNotif('browserNotifications', e.target.checked)}
                  className="h-4 w-4 accent-[var(--brand)] rounded"
                />
                <span>{lang === 'th' ? 'อนุญาตแล้ว' : 'Granted'}</span>
              </label>
            ) : browserPerm !== 'unsupported' ? (
              <button type="button" onClick={() => void handleRequestBrowserPermission()} className={BTN_SECONDARY}>
                <Bell className="h-4 w-4" aria-hidden="true" />
                <span>{t.settings.enableBrowser}</span>
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* Google Workspace */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-3">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.settings.workspace}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            {workspaceToken ? (
              <p className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--success)]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{t.auth.workspaceConnected}</span>
              </p>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">{t.auth.workspaceReconnectHint}</p>
            )}
            <p className="text-xs text-[var(--text-muted)]">
              Google Calendar · Google Tasks · Google Sheets
            </p>
          </div>
          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => void reconnectWorkspace()}
            className={BTN_SECONDARY}
          >
            <RefreshCw className={`h-4 w-4 ${isSigningIn ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t.auth.reconnectWorkspace}</span>
          </button>
        </div>
      </section>

      {/* Account */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">{t.settings.account}</h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">{profile.email}</p>
        </div>
        <button type="button" onClick={() => void handleSignOut()} className={BTN_DANGER}>
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>{t.auth.signOut}</span>
        </button>
      </section>
    </div>
  );
}
