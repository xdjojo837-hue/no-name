import { useEffect, useRef, useState } from 'react';
import type {
  AppNotification,
  CalendarEvent,
  FocusSession,
  Note,
  StudyFile,
  Subject,
  Task,
  UserMembership,
  UserProfile,
} from '../types/models';
import {
  createNotificationIfMissing,
  subscribeEvents,
  subscribeFiles,
  subscribeFocusSessions,
  subscribeMemberships,
  subscribeNotes,
  subscribeNotifications,
  subscribeSubjects,
  subscribeTasks,
} from '../services/firestore';
import { formatFriendlyFirestoreError } from '../services/firebase';
import { diffDays, getTodayDateString, isTaskOverdue } from '../utils/dates';

export interface StudyDataState {
  subjects: Subject[];
  tasks: Task[];
  events: CalendarEvent[];
  notes: Note[];
  files: StudyFile[];
  focusSessions: FocusSession[];
  notifications: AppNotification[];
  memberships: UserMembership[];
  loading: boolean;
  error: string | null;
}

export function useStudyData(profile: UserProfile | null): StudyDataState {
  const uid = profile?.uid ?? null;
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [files, setFiles] = useState<StudyFile[]>([]);
  const [focusSessions, setFocusSessions] = useState<FocusSession[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [readyFlags, setReadyFlags] = useState({ subjects: false, tasks: false });
  const [error, setError] = useState<string | null>(null);
  const checkedRemindersRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!uid) {
      setSubjects([]);
      setTasks([]);
      setEvents([]);
      setNotes([]);
      setFiles([]);
      setFocusSessions([]);
      setNotifications([]);
      setMemberships([]);
      setReadyFlags({ subjects: false, tasks: false });
      setError(null);
      checkedRemindersRef.current.clear();
      return;
    }

    setError(null);
    const onErr = (err: unknown) => {
      setError(formatFriendlyFirestoreError(err));
    };

    const unsubs = [
      subscribeSubjects(
        uid,
        (items) => {
          setSubjects(items);
          setReadyFlags((f) => ({ ...f, subjects: true }));
        },
        onErr,
      ),
      subscribeTasks(
        uid,
        (items) => {
          setTasks(items);
          setReadyFlags((f) => ({ ...f, tasks: true }));
        },
        onErr,
      ),
      subscribeEvents(uid, setEvents, onErr),
      subscribeNotes(uid, setNotes, onErr),
      subscribeFiles(uid, setFiles, onErr),
      subscribeFocusSessions(uid, setFocusSessions, onErr),
      subscribeNotifications(uid, setNotifications, onErr),
      subscribeMemberships(uid, setMemberships, onErr),
    ];

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [uid]);

  // Generate deduplicated overdue / upcoming (<= 24h) notifications in a controlled, non-looping pass
  const notifUpcoming = profile?.notificationPrefs.upcomingDeadlines ?? true;
  const notifOverdue = profile?.notificationPrefs.overdueTasks ?? true;
  const notifBrowser = profile?.notificationPrefs.browserNotifications ?? false;
  const lang = profile?.language ?? 'en';
  const timeZone = profile?.timezone;

  useEffect(() => {
    if (!uid || !readyFlags.tasks || tasks.length === 0) return;
    const today = getTodayDateString(new Date(), timeZone);

    const candidates = tasks.filter((t) => t.status !== 'completed' && t.dueDate).slice(0, 40);
    for (const task of candidates) {
      const overdue = isTaskOverdue(task.dueDate, task.dueTime, task.status, new Date(), timeZone);
      const days = diffDays(today, task.dueDate);

      if (overdue && notifOverdue) {
        const key = `overdue_${task.id}_${today}`;
        if (!checkedRemindersRef.current.has(key)) {
          checkedRemindersRef.current.add(key);
          const title = lang === 'th' ? `เลยกำหนดส่ง: ${task.title}` : `Overdue: ${task.title}`;
          const body =
            lang === 'th'
              ? `ครบกำหนดวันที่ ${task.dueDate}`
              : `Was due on ${task.dueDate}${task.dueTime ? ` at ${task.dueTime}` : ''}.`;
          void createNotificationIfMissing(uid, key, {
            type: 'overdue_task',
            title,
            body,
            linkType: 'task',
            linkId: task.id,
          }).then((created) => {
            if (created && notifBrowser && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification(title, { body });
            }
          }).catch(() => {});
        }
      } else if (!overdue && days >= 0 && days <= 1 && notifUpcoming) {
        const key = `upcoming_${task.id}_${today}`;
        if (!checkedRemindersRef.current.has(key)) {
          checkedRemindersRef.current.add(key);
          const whenLabel =
            days === 0 ? (lang === 'th' ? 'วันนี้' : 'today') : lang === 'th' ? 'พรุ่งนี้' : 'tomorrow';
          const title = lang === 'th' ? `ใกล้ถึงกำหนด: ${task.title}` : `Due ${whenLabel}: ${task.title}`;
          const body =
            lang === 'th'
              ? `กำหนดส่ง ${whenLabel}${task.dueTime ? ` เวลา ${task.dueTime}` : ''}`
              : `Deadline is ${whenLabel}${task.dueTime ? ` at ${task.dueTime}` : ''}.`;
          void createNotificationIfMissing(uid, key, {
            type: 'upcoming_deadline',
            title,
            body,
            linkType: 'task',
            linkId: task.id,
          }).then((created) => {
            if (created && notifBrowser && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification(title, { body });
            }
          }).catch(() => {});
        }
      }
    }
  }, [uid, readyFlags.tasks, tasks, notifUpcoming, notifOverdue, notifBrowser, lang, timeZone]);

  return {
    subjects,
    tasks,
    events,
    notes,
    files,
    focusSessions,
    notifications,
    memberships,
    loading: Boolean(uid) && (!readyFlags.subjects || !readyFlags.tasks) && !error,
    error,
  };
}
