import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  Home,
  LogOut,
  Menu,
  MoreHorizontal,
  Plus,
  Settings,
  Sparkles,
  Timer,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { AppNotification, NavSection } from '../../types/models';
import { formatRelativeTimestamp } from '../../utils/dates';
import { Avatar } from '../common/Avatar';

interface Props {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  onQuickAdd: () => void;
  onOpenStudyAi: () => void;
  notifications: AppNotification[];
  onNotificationClick: (item: AppNotification) => void;
  onMarkAllRead: () => void;
  overdueCount: number;
  children: React.ReactNode;
}

export function AppShell({
  activeSection,
  onNavigate,
  onQuickAdd,
  onOpenStudyAi,
  notifications,
  onNotificationClick,
  onMarkAllRead,
  overdueCount,
  children,
}: Props) {
  const { profile, signOut, lang, t } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!notifOpen && !mobileMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (notifOpen && notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (notifOpen) setNotifOpen(false);
        if (mobileMenuOpen) setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [notifOpen, mobileMenuOpen]);

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'home', label: t.nav.home, icon: <Home className="h-[18px] w-[18px]" aria-hidden="true" /> },
    {
      id: 'tasks',
      label: t.nav.tasks,
      icon: <CheckSquare className="h-[18px] w-[18px]" aria-hidden="true" />,
      count: overdueCount > 0 ? overdueCount : undefined,
    },
    { id: 'calendar', label: t.nav.calendar, icon: <CalendarDays className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { id: 'subjects', label: t.nav.subjects, icon: <BookOpen className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { id: 'focus', label: t.nav.focus, icon: <Timer className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { id: 'notes', label: t.nav.notes, icon: <FileText className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { id: 'classroom', label: t.nav.classroom, icon: <Users className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { id: 'statistics', label: t.nav.statistics, icon: <BarChart3 className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { id: 'settings', label: t.nav.settings, icon: <Settings className="h-[18px] w-[18px]" aria-hidden="true" /> },
  ];

  const mobilePrimary: NavSection[] = ['home', 'tasks', 'calendar', 'focus'];
  const activeLabel = navItems.find((n) => n.id === activeSection)?.label ?? 'StudySpace';

  const handleSelect = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:shrink-0 border-r border-[var(--border)] bg-[var(--bg-secondary)]/55 transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[248px]'
        } sticky top-0 h-screen`}
      >
        <div className="flex h-16 items-center justify-between px-4 border-b border-[var(--border-subtle)]">
          {!collapsed && (
            <button
              type="button"
              onClick={() => handleSelect('home')}
              className="text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
            >
              StudySpace
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? t.nav.expand : t.nav.collapse}
            className={`rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] cursor-pointer ${
              collapsed ? 'mx-auto' : ''
            }`}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                title={collapsed ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-[var(--shadow-soft)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface)]/65 hover:text-[var(--text-primary)]'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                <span className={active ? 'text-[var(--brand)]' : ''}>{item.icon}</span>
                {!collapsed && <span className="flex-1 truncate text-left">{item.label}</span>}
                {!collapsed && item.count !== undefined && (
                  <span className="font-mono text-xs tabular-nums text-[var(--danger)]">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[var(--border-subtle)] p-3 space-y-2">
          <button
            type="button"
            onClick={onOpenStudyAi}
            title={collapsed ? t.nav.studyAi : undefined}
            className={`flex w-full items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer ${
              collapsed ? 'justify-center px-0' : ''
            }`}
          >
            <Sparkles className="h-4 w-4 text-[var(--brand)] shrink-0" aria-hidden="true" />
            {!collapsed && <span className="truncate">{t.nav.studyAi}</span>}
          </button>

          {profile && (
            <div className={`flex items-center gap-2.5 pt-1 ${collapsed ? 'justify-center' : 'px-1'}`}>
              <Avatar name={profile.displayName} photoURL={profile.photoURL} size="sm" />
              {!collapsed && (
                <>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">{profile.displayName}</p>
                    <p className="truncate text-xs text-[var(--text-muted)]">{profile.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    aria-label={t.auth.signOut}
                    title={t.auth.signOut}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (52px mobile, 64px desktop) */}
        <header className="sticky top-0 z-30 flex h-[52px] md:h-16 items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--bg-primary)]/95 px-4 md:px-8 backdrop-blur-sm">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="hidden md:inline-flex lg:hidden rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--surface)]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-base font-semibold tracking-tight text-[var(--text-primary)] truncate">
              {activeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenStudyAi}
              aria-label={t.nav.studyAi}
              className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--brand)] hover:bg-[var(--surface-hover)]"
            >
              <Sparkles className="h-4 w-4" />
            </button>

            {/* Notification Bell */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label={`${t.notifications.title}${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
                aria-expanded={notifOpen}
                className="relative inline-flex h-9 w-9 md:h-10 md:w-10 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--danger)]" aria-hidden="true" />
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-elevated)] overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">{t.notifications.title}</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={onMarkAllRead}
                        className="text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
                      >
                        {t.notifications.markAllRead}
                      </button>
                    )}
                  </div>
                  <div className="max-h-96 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-8 text-center text-sm text-[var(--text-secondary)]">
                        {t.notifications.empty}
                      </p>
                    ) : (
                      notifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onNotificationClick(item);
                            setNotifOpen(false);
                          }}
                          className={`flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-hover)] cursor-pointer ${
                            item.read ? 'opacity-75' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-sm font-medium text-[var(--text-primary)] leading-snug">
                              {item.title}
                            </span>
                            {!item.read && (
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand)]" aria-hidden="true" />
                            )}
                          </div>
                          {item.body && (
                            <span className="text-xs text-[var(--text-secondary)] line-clamp-2">{item.body}</span>
                          )}
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            {formatRelativeTimestamp(item.createdAt, lang)}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onQuickAdd}
              className="inline-flex h-9 md:h-10 items-center gap-1.5 rounded-lg bg-[var(--brand)] px-3 md:px-4 text-sm font-medium text-[var(--brand-contrast)] hover:bg-[var(--brand-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t.home.quickAdd}</span>
            </button>
          </div>
        </header>

        {/* Workspace Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 md:px-8 md:py-8 md:pb-12">
          {children}
        </main>
      </div>

      {/* Tablet / Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden bg-black/45 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="flex h-full w-72 max-w-[85vw] flex-col bg-[var(--surface)] border-r border-[var(--border)] shadow-[var(--shadow-elevated)]">
            <div className="flex h-16 items-center justify-between border-b border-[var(--border-subtle)] px-5">
              <span className="text-lg font-bold tracking-tight text-[var(--text-primary)]">StudySpace</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {navItems.map((item) => {
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                      active
                        ? 'bg-[var(--brand-soft)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <span className={active ? 'text-[var(--brand)]' : ''}>{item.icon}</span>
                    <span className="flex-1 text-left">{item.label}</span>
                  </button>
                );
              })}
            </nav>
            {profile && (
              <div className="flex items-center gap-3 border-t border-[var(--border-subtle)] p-4">
                <Avatar name={profile.displayName} photoURL={profile.photoURL} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--text-primary)]">{profile.displayName}</p>
                  <p className="truncate text-xs text-[var(--text-muted)]">{profile.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  aria-label={t.auth.signOut}
                  className="rounded-lg p-2 text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation (60px height) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 flex h-[60px] items-center justify-around border-t border-[var(--border)] bg-[var(--surface)]/95 px-1 backdrop-blur-sm md:hidden"
      >
        {mobilePrimary.map((id) => {
          const item = navItems.find((n) => n.id === id)!;
          const active = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSelect(id)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-w-[56px] flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-medium ${
                active ? 'text-[var(--brand)]' : 'text-[var(--text-muted)]'
              }`}
            >
              {item.icon}
              <span className="truncate max-w-[64px]">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className={`flex min-w-[56px] flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-medium ${
            !mobilePrimary.includes(activeSection) ? 'text-[var(--brand)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
          <span>{t.nav.more}</span>
        </button>
      </nav>
    </div>
  );
}
