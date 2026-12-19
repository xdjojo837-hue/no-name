import { useState } from 'react';
import { BookOpen, Check, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { HERO_STUDY_DESK_IMAGE } from '../../utils/constants';
import { GoogleSignInButton } from '../common/Primitives';

export function SignedOutLanding() {
  const { signIn, isSigningIn, authNotice, lang, setLocalLanguage, t } = useAuth();
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col">
      {/* Strict 3-zone top bar */}
      <header className="w-full border-b border-[var(--border)] bg-[var(--bg-primary)]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0"
          >
            StudySpace
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[var(--text-secondary)]">
            <a href="#capabilities" className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0">
              {lang === 'th' ? 'ความสามารถ' : 'Capabilities'}
            </a>
            <a href="#connections" className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0">
              {lang === 'th' ? 'การเชื่อมต่อ' : 'Integrations'}
            </a>
            <a href="#classrooms" className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0">
              {t.nav.classroom}
            </a>
            <button
              type="button"
              onClick={() => setLocalLanguage(lang === 'en' ? 'th' : 'en')}
              className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {lang === 'en' ? 'ภาษาไทย' : 'English'}
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => void signIn()}
              disabled={isSigningIn}
              className="rounded-lg bg-[var(--brand)] px-4 py-2 text-sm font-medium text-[var(--brand-contrast)] hover:bg-[var(--brand-hover)] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSigningIn ? t.auth.signingIn : lang === 'th' ? 'เข้าสู่ระบบ' : 'Sign in'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Split Hero */}
        <section className="mx-auto max-w-6xl px-6 py-12 lg:py-20">
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-sm font-medium text-[var(--brand)]">
                {lang === 'th' ? 'พื้นที่จัดการการเรียนและการบ้าน' : 'Academic workspace & study planner'}
              </p>
              <h1 className="mt-3 text-[clamp(2.25rem,3.8vw,3.35rem)] font-bold leading-[1.1] tracking-tight text-[var(--text-primary)]">
                {t.auth.heroHeadline}
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--text-secondary)]">
                {t.auth.heroBody}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <GoogleSignInButton
                  onClick={() => void signIn()}
                  disabled={isSigningIn}
                  label={isSigningIn ? t.auth.signingIn : t.auth.signIn}
                />
                <button
                  type="button"
                  onClick={() => setLocalLanguage(lang === 'en' ? 'th' : 'en')}
                  className="md:hidden rounded-lg border border-[var(--border)] px-3.5 py-2.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {lang === 'en' ? 'ภาษาไทย' : 'English'}
                </button>
              </div>

              {authNotice && (
                <p
                  role="alert"
                  className="mt-4 max-w-lg rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-4 py-2.5 text-sm text-[var(--danger)]"
                >
                  {authNotice}
                </p>
              )}

              <div id="connections" className="mt-10 border-t border-[var(--border)] pt-6">
                <p className="text-sm font-semibold text-[var(--text-primary)]">{t.auth.connectsWith}</p>
                <ul className="mt-3 space-y-2.5 text-sm text-[var(--text-secondary)]">
                  {[t.auth.featureFirestore, t.auth.featureCalendar, t.auth.featureTasks, t.auth.featureSheets].map(
                    (line) => (
                      <li key={line} className="flex items-start gap-2.5">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                        <span>{line}</span>
                      </li>
                    ),
                  )}
                </ul>
                <p className="mt-4 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t.auth.privacyNote}</span>
                </p>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[320px] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-secondary)]">
                {!imgFailed ? (
                  <img
                    src={HERO_STUDY_DESK_IMAGE}
                    alt="Minimalist walnut study desk with open notebook, brass pen, and ceramic cup of coffee in warm morning sunlight"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full min-h-[360px] flex-col items-center justify-center bg-gradient-to-br from-[var(--bg-secondary)] to-[var(--brand-soft)] p-10 text-center">
                    <BookOpen className="h-12 w-12 text-[var(--brand)]" aria-hidden="true" />
                    <p className="mt-4 text-lg font-semibold text-[var(--text-primary)]">StudySpace</p>
                    <p className="mt-1 text-sm text-[var(--text-secondary)]">{t.tagline}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities Strip */}
        <section id="capabilities" className="border-t border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto max-w-6xl px-6 py-16">
            <h2 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
              {t.auth.capabilitiesTitle}
            </h2>
            <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { num: '01.', title: t.auth.cap1Title, desc: t.auth.cap1Desc },
                { num: '02.', title: t.auth.cap2Title, desc: t.auth.cap2Desc },
                { num: '03.', title: t.auth.cap3Title, desc: t.auth.cap3Desc, id: 'classrooms' },
                { num: '04.', title: t.auth.cap4Title, desc: t.auth.cap4Desc },
              ].map((item) => (
                <div key={item.num} id={item.id} className="border-t border-[var(--border-subtle)] pt-5">
                  <p className="font-mono text-xs text-[var(--brand)]">{item.num}</p>
                  <h3 className="mt-2 text-base font-semibold text-[var(--text-primary)]">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)] bg-[var(--bg-primary)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-5 text-xs text-[var(--text-muted)]">
          <span>StudySpace · {new Date().getFullYear()}</span>
          <span>{lang === 'th' ? 'เขตเวลาเริ่มต้น: Asia/Bangkok (UTC+7)' : 'Default timezone: Asia/Bangkok (UTC+7)'}</span>
        </div>
      </footer>
    </div>
  );
}
