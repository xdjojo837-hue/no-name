import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listGoogleCalendarEvents, WorkspaceAuthError } from '../services/workspace';
import type {
  CalendarEvent,
  FocusSession,
  GoogleCalendarEventItem,
  Subject,
  Task,
} from '../types/models';
import {
  addDays,
  buildMonthGrid,
  buildWeekDays,
  extractDateInBangkok,
  formatMinutesHuman,
  formatMonthYear,
  formatShortDate,
  formatWeekdayShort,
  getTodayDateString,
  isTaskUpcoming,
  parseDateOnly,
  toBangkokIsoDateTime,
} from '../utils/dates';
import { BTN_PRIMARY, BTN_SECONDARY, eventTypeColor, SELECT_CLS } from '../utils/ui';
import { isSafeExternalUrl } from '../utils/validation';
import { EventModal } from '../components/calendar/EventModal';

type CalendarView = 'month' | 'week' | 'day';

interface CalendarEntry {
  id: string;
  kind: 'task' | 'event' | 'focus' | 'google';
  date: string;
  time: string;
  title: string;
  color: string;
  subtitle: string;
  completed?: boolean;
  task?: Task;
  event?: CalendarEvent;
  googleUrl?: string;
}

interface Props {
  tasks: Task[];
  events: CalendarEvent[];
  focusSessions: FocusSession[];
  subjects: Subject[];
  onOpenTask: (task: Task) => void;
  onAddTaskForDate: (date: string) => void;
}

export function CalendarPage({
  tasks,
  events,
  focusSessions,
  subjects,
  onOpenTask,
  onAddTaskForDate,
}: Props) {
  const { profile, workspaceToken, reconnectWorkspace, invalidateWorkspaceToken, lang, t } = useAuth();
  const { notify } = useToast();
  const timeZone = profile?.timezone;

  const today = getTodayDateString(new Date(), timeZone);
  const [view, setView] = useState<CalendarView>('month');
  const [selectedDate, setSelectedDate] = useState(today);
  const [subjectFilter, setSubjectFilter] = useState('all');

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);

  const [showGoogle, setShowGoogle] = useState(false);
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [loadingGoogle, setLoadingGoogle] = useState(false);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const parsedAnchor = parseDateOnly(selectedDate) ?? parseDateOnly(today)!;
  const year = parsedAnchor.getUTCFullYear();
  const monthIndex = parsedAnchor.getUTCMonth();

  const monthCells = useMemo(() => buildMonthGrid(year, monthIndex), [year, monthIndex]);
  const weekDays = useMemo(() => buildWeekDays(selectedDate), [selectedDate]);

  const rangeStart = view === 'month' ? monthCells[0]?.date ?? today : view === 'week' ? weekDays[0] ?? today : selectedDate;
  const rangeEnd = view === 'month' ? monthCells[41]?.date ?? today : view === 'week' ? weekDays[6] ?? today : selectedDate;

  const loadGoogle = useCallback(async () => {
    if (!workspaceToken) return;
    setLoadingGoogle(true);
    try {
      const items = await listGoogleCalendarEvents(
        toBangkokIsoDateTime(rangeStart, '00:00'),
        toBangkokIsoDateTime(addDays(rangeEnd, 1), '00:00'),
      );
      setGoogleEvents(items);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        invalidateWorkspaceToken();
        setShowGoogle(false);
      }
      notify(err instanceof Error ? err.message : 'Failed to load Google Calendar.', 'error');
    } finally {
      setLoadingGoogle(false);
    }
  }, [workspaceToken, rangeStart, rangeEnd, invalidateWorkspaceToken, notify]);

  useEffect(() => {
    if (showGoogle && workspaceToken) {
      void loadGoogle();
    }
  }, [showGoogle, workspaceToken, loadGoogle]);

  const handleToggleGoogle = async () => {
    if (showGoogle) {
      setShowGoogle(false);
      setGoogleEvents([]);
      return;
    }
    if (!workspaceToken) {
      const ok = await reconnectWorkspace();
      if (!ok) {
        notify(t.auth.workspaceReconnectHint, 'info');
        return;
      }
    }
    setShowGoogle(true);
  };

  const entriesByDate = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    const push = (entry: CalendarEntry) => {
      if (!entry.date) return;
      const list = map.get(entry.date);
      if (list) list.push(entry);
      else map.set(entry.date, [entry]);
    };

    for (const task of tasks) {
      if (!task.dueDate) continue;
      if (subjectFilter !== 'all' && task.subjectId !== subjectFilter) continue;
      const subj = subjectMap.get(task.subjectId);
      push({
        id: `t_${task.id}`,
        kind: 'task',
        date: task.dueDate,
        time: task.dueTime || '',
        title: task.title,
        color: subj?.color ?? '#8B6B52',
        subtitle: `${t.tasks.types[task.assignmentType]}${subj ? ` · ${subj.name}` : ''}`,
        completed: task.status === 'completed',
        task,
      });
    }

    for (const ev of events) {
      if (subjectFilter !== 'all' && ev.subjectId !== subjectFilter) continue;
      const subj = subjectMap.get(ev.subjectId);
      push({
        id: `e_${ev.id}`,
        kind: 'event',
        date: ev.date,
        time: ev.startTime,
        title: ev.title,
        color: subj?.color ?? eventTypeColor(ev.eventType),
        subtitle: `${ev.startTime}–${ev.endTime} · ${t.calendar.eventTypes[ev.eventType]}${ev.location ? ` · ${ev.location}` : ''}`,
        event: ev,
      });
    }

    for (const s of focusSessions) {
      if (s.sessionType !== 'focus') continue;
      if (subjectFilter !== 'all' && s.subjectId !== subjectFilter) continue;
      const d = extractDateInBangkok(s.endTime || s.startTime, timeZone);
      const subj = subjectMap.get(s.subjectId);
      push({
        id: `f_${s.id}`,
        kind: 'focus',
        date: d,
        time: '',
        title: `${t.focus.focusLabel} · ${formatMinutesHuman(s.durationMinutes, lang)}`,
        color: '#3E7853',
        subtitle: subj ? subj.name : t.common.noSubject,
      });
    }

    if (showGoogle && subjectFilter === 'all') {
      for (const ge of googleEvents) {
        const rawStart = ge.start?.dateTime || ge.start?.date || '';
        const d = extractDateInBangkok(rawStart, timeZone);
        let time = '';
        if (ge.start?.dateTime) {
          const parsedStart = new Date(ge.start.dateTime);
          if (!Number.isNaN(parsedStart.getTime())) {
            try {
              time = new Intl.DateTimeFormat('en-GB', {
                timeZone: timeZone || 'Asia/Bangkok',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }).format(parsedStart);
            } catch {
              time = new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Bangkok',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }).format(parsedStart);
            }
          }
        }
        push({
          id: `g_${ge.id}`,
          kind: 'google',
          date: d,
          time,
          title: ge.summary || '(Untitled Google event)',
          color: '#5C748A',
          subtitle: `Google Calendar${ge.location ? ` · ${ge.location}` : ''}`,
          googleUrl: ge.htmlLink,
        });
      }
    }

    for (const list of map.values()) {
      list.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    }
    return map;
  }, [tasks, events, focusSessions, googleEvents, showGoogle, subjectFilter, subjectMap, t, lang, timeZone]);

  const selectedEntries = entriesByDate.get(selectedDate) ?? [];

  const upcomingDeadlines = useMemo(
    () =>
      tasks
        .filter((tk) => isTaskUpcoming(tk.dueDate, tk.status, new Date(), timeZone))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 5),
    [tasks, timeZone],
  );

  const shiftDate = (dir: -1 | 1) => {
    if (view === 'month') {
      const next = new Date(Date.UTC(year, monthIndex + dir, 1, 12, 0, 0));
      setSelectedDate(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-01`);
    } else if (view === 'week') {
      setSelectedDate(addDays(selectedDate, dir * 7));
    } else {
      setSelectedDate(addDays(selectedDate, dir));
    }
  };

  const openEntry = (entry: CalendarEntry) => {
    if (entry.kind === 'task' && entry.task) {
      onOpenTask(entry.task);
    } else if (entry.kind === 'event' && entry.event) {
      setEditingEvent(entry.event);
      setEventModalOpen(true);
    }
  };

  const headingLabel =
    view === 'month'
      ? formatMonthYear(year, monthIndex, lang)
      : view === 'week'
        ? `${formatShortDate(weekDays[0] ?? today, lang)} – ${formatShortDate(weekDays[6] ?? today, lang)}`
        : formatShortDate(selectedDate, lang);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.calendar.title}</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{t.calendar.timezoneNote}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleGoogle()}
            className={`${BTN_SECONDARY} ${showGoogle ? 'border-[var(--brand)] bg-[var(--brand-soft)]' : ''}`}
          >
            {loadingGoogle ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{showGoogle ? `${t.calendar.showGoogle}: ON` : t.calendar.syncGoogle}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingEvent(null);
              setEventModalOpen(true);
            }}
            className={BTN_PRIMARY}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t.calendar.newEvent}</span>
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => shiftDate(-1)} aria-label="Previous period" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 hover:bg-[var(--surface-hover)] cursor-pointer">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setSelectedDate(today)} className={BTN_SECONDARY}>
            {t.common.today}
          </button>
          <button type="button" onClick={() => shiftDate(1)} aria-label="Next period" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 hover:bg-[var(--surface-hover)] cursor-pointer">
            <ChevronRight className="h-4 w-4" />
          </button>
          <h2 className="ml-2 text-base font-semibold text-[var(--text-primary)]">{headingLabel}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            aria-label={t.tasks.fields.subject}
            className={`${SELECT_CLS} w-auto min-w-[160px]`}
          >
            <option value="all">{t.tasks.fields.subject}: {t.common.all}</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
            {(['month', 'week', 'day'] as CalendarView[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  view === v ? 'bg-[var(--brand)] text-[var(--brand-contrast)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.calendar.views[v]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Calendar Grid */}
        <div className="lg:col-span-8">
          {view === 'month' && (
            <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <div className="grid grid-cols-7 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/35">
                {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                  <div key={d} className="px-2 py-2.5 text-center text-xs font-medium text-[var(--text-secondary)]">
                    {formatWeekdayShort(d, lang)}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-[var(--border-subtle)]">
                {monthCells.map((cell) => {
                  const items = entriesByDate.get(cell.date) ?? [];
                  const isToday = cell.date === today;
                  const isSelected = cell.date === selectedDate;
                  const dayNum = Number(cell.date.slice(8, 10));
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => setSelectedDate(cell.date)}
                      className={`flex min-h-[82px] sm:min-h-[104px] flex-col p-1.5 sm:p-2 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--brand-soft)]/70'
                          : cell.inMonth
                            ? 'bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                            : 'bg-[var(--bg-primary)]/45 text-[var(--text-muted)]'
                      }`}
                    >
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums ${
                          isToday
                            ? 'bg-[var(--brand)] text-[var(--brand-contrast)]'
                            : cell.inMonth
                              ? 'text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {dayNum}
                      </span>
                      <div className="mt-1 space-y-1 w-full min-w-0">
                        {items.slice(0, 2).map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center gap-1 truncate text-[11px] leading-tight text-[var(--text-primary)]"
                          >
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                            <span className={`truncate ${item.completed ? 'line-through text-[var(--text-muted)]' : ''}`}>
                              {item.title}
                            </span>
                          </div>
                        ))}
                        {items.length > 2 && (
                          <p className="text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
                            +{items.length - 2}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {view === 'week' && (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <div className="grid min-w-[640px] grid-cols-7 divide-x divide-[var(--border-subtle)]">
                {weekDays.map((d, idx) => {
                  const items = entriesByDate.get(d) ?? [];
                  const isToday = d === today;
                  const isSelected = d === selectedDate;
                  return (
                    <div
                      key={d}
                      className={`min-h-[340px] p-2.5 ${isSelected ? 'bg-[var(--brand-soft)]/50' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedDate(d)}
                        aria-pressed={isSelected}
                        className="w-full rounded-lg border-b border-[var(--border-subtle)] pb-2 text-center hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                      >
                        <p className="text-[11px] text-[var(--text-muted)]">{formatWeekdayShort(idx, lang)}</p>
                        <p
                          className={`mx-auto mt-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${
                            isToday ? 'bg-[var(--brand)] text-[var(--brand-contrast)]' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {Number(d.slice(8, 10))}
                        </p>
                      </button>
                      <div className="mt-2.5 space-y-2">
                        {items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEntry(item);
                            }}
                            className="block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2 text-left hover:bg-[var(--surface-hover)] cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                              <span className="truncate text-xs font-medium text-[var(--text-primary)]">{item.title}</span>
                            </div>
                            {item.time && (
                              <p className="mt-0.5 pl-3 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                                {item.time}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {view === 'day' && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {formatShortDate(selectedDate, lang)}
                </h3>
                <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">{selectedDate}</span>
              </div>
              {selectedEntries.length === 0 ? (
                <p className="py-12 text-center text-sm text-[var(--text-secondary)]">{t.calendar.noItemsDay}</p>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {selectedEntries.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => openEntry(item)}
                        className="flex min-w-0 flex-1 items-start gap-3 text-left cursor-pointer"
                      >
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                        <div className="min-w-0">
                          <p className={`text-sm font-medium ${item.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                            {item.title}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.subtitle}</p>
                        </div>
                      </button>
                      {item.kind === 'google' && item.googleUrl && isSafeExternalUrl(item.googleUrl) && (
                        <a
                          href={item.googleUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-[var(--brand)] hover:underline inline-flex items-center gap-1 shrink-0"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>{t.common.open}</span>
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Side Panel: Selected Date Agenda + Upcoming */}
        <div className="space-y-6 lg:col-span-4">
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{formatShortDate(selectedDate, lang)}</h3>
                <p className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">{selectedDate}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onAddTaskForDate(selectedDate)}
                  className="text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
                >
                  + {t.tasks.types.homework}
                </button>
                <span className="text-[var(--border)]">|</span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingEvent(null);
                    setEventModalOpen(true);
                  }}
                  className="text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
                >
                  + {lang === 'th' ? 'กิจกรรม' : 'Event'}
                </button>
              </div>
            </div>

            {selectedEntries.length === 0 ? (
              <p className="py-6 text-sm text-[var(--text-secondary)]">{t.calendar.noItemsDay}</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {selectedEntries.map((item) => (
                  <li key={item.id} className="py-3">
                    <button
                      type="button"
                      onClick={() => openEntry(item)}
                      className="flex w-full items-start gap-2.5 text-left cursor-pointer group"
                    >
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm font-medium group-hover:text-[var(--brand)] ${item.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                          {item.title}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{item.subtitle}</p>
                      </div>
                      {item.time && (
                        <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums shrink-0">{item.time}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t.home.upcomingDeadlines}</h3>
            {upcomingDeadlines.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--text-secondary)]">{t.home.noUpcoming}</p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
                {upcomingDeadlines.map((tk) => (
                  <li key={tk.id}>
                    <button
                      type="button"
                      onClick={() => onOpenTask(tk)}
                      className="flex w-full items-center justify-between gap-2 py-2.5 text-left hover:text-[var(--brand)] cursor-pointer"
                    >
                      <span className="truncate text-sm text-[var(--text-primary)]">{tk.title}</span>
                      <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatShortDate(tk.dueDate, lang)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <EventModal
        open={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        editingEvent={editingEvent}
        defaultDate={selectedDate}
        subjects={subjects}
      />
    </div>
  );
}
