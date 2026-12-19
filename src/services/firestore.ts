import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import type {
  AppNotification,
  CalendarEvent,
  FocusSession,
  Group,
  GroupMember,
  GroupRole,
  GroupTask,
  Note,
  StudyFile,
  Subject,
  Task,
  TaskComment,
  UserMembership,
  UserProfile,
} from '../types/models';
import { DEFAULT_NOTIFICATION_PREFS, DEFAULT_TIMEZONE, LIMITS } from '../utils/constants';
import { generateInviteCode } from '../utils/dates';
import { clampInt, sanitizeString } from '../utils/validation';
import { db, handleFirestoreError, OperationType, storage } from './firebase';

function tsToIso(value: unknown): string | undefined {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return undefined;
}

// ---- User Profile ----
const inFlightProfiles = new Map<string, Promise<UserProfile>>();

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const existing = inFlightProfiles.get(user.uid);
  if (existing) return existing;

  const task = (async (): Promise<UserProfile> => {
    const path = `users/${user.uid}`;
    const docRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const d = snap.data();
        return {
          uid: user.uid,
          displayName: String(d.displayName || user.displayName || 'Student'),
          email: String(d.email || user.email || ''),
          photoURL: String(d.photoURL || user.photoURL || ''),
          theme: d.theme === 'dark' || d.theme === 'system' ? d.theme : 'light',
          language: d.language === 'th' ? 'th' : 'en',
          timezone: String(d.timezone || DEFAULT_TIMEZONE),
          defaultFocusMinutes: clampInt(Number(d.defaultFocusMinutes ?? 25), 1, 180),
          defaultBreakMinutes: clampInt(Number(d.defaultBreakMinutes ?? 5), 1, 60),
          notificationPrefs: {
            ...DEFAULT_NOTIFICATION_PREFS,
            ...(typeof d.notificationPrefs === 'object' && d.notificationPrefs ? d.notificationPrefs : {}),
          },
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
        };
      }

      const newProfile = {
        uid: user.uid,
        displayName: sanitizeString(user.displayName || user.email?.split('@')[0] || 'Student', LIMITS.displayName) || 'Student',
        email: sanitizeString(user.email || '', 200),
        photoURL: sanitizeString(user.photoURL || '', 500),
        theme: 'light' as const,
        language: 'en' as const,
        timezone: DEFAULT_TIMEZONE,
        defaultFocusMinutes: 25,
        defaultBreakMinutes: 5,
        notificationPrefs: { ...DEFAULT_NOTIFICATION_PREFS },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(docRef, newProfile);
      return {
        ...newProfile,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  })();

  inFlightProfiles.set(user.uid, task);
  try {
    return await task;
  } finally {
    inFlightProfiles.delete(user.uid);
  }
}

export async function updateUserProfile(
  uid: string,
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
): Promise<void> {
  const path = `users/${uid}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.displayName !== undefined) {
    const trimmed = sanitizeString(patch.displayName, LIMITS.displayName);
    if (!trimmed) throw new Error('Display name cannot be empty.');
    clean.displayName = trimmed;
  }
  if (patch.photoURL !== undefined) clean.photoURL = sanitizeString(patch.photoURL, 500);
  if (patch.theme !== undefined) clean.theme = patch.theme;
  if (patch.language !== undefined) clean.language = patch.language;
  if (patch.timezone !== undefined) clean.timezone = sanitizeString(patch.timezone, 64) || DEFAULT_TIMEZONE;
  if (patch.defaultFocusMinutes !== undefined) clean.defaultFocusMinutes = clampInt(patch.defaultFocusMinutes, 1, 180);
  if (patch.defaultBreakMinutes !== undefined) clean.defaultBreakMinutes = clampInt(patch.defaultBreakMinutes, 1, 60);
  if (patch.notificationPrefs !== undefined) clean.notificationPrefs = patch.notificationPrefs;

  try {
    await updateDoc(doc(db, 'users', uid), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---- Subjects ----
export function subscribeSubjects(
  uid: string,
  onData: (items: Subject[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/subjects`;
  const q = query(collection(db, 'users', uid, 'subjects'), where('ownerId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              ownerId: String(v.ownerId),
              name: String(v.name || ''),
              code: String(v.code || ''),
              teacher: String(v.teacher || ''),
              color: String(v.color || '#8B6B52'),
              icon: String(v.icon || 'book-open'),
              description: String(v.description || ''),
              schedule: Array.isArray(v.schedule) ? v.schedule : [],
              createdAt: tsToIso(v.createdAt),
              updatedAt: tsToIso(v.updatedAt),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function createSubject(
  uid: string,
  input: Omit<Subject, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'subjects'));
  const path = `users/${uid}/subjects/${ref.id}`;
  try {
    await setDoc(ref, {
      ownerId: uid,
      name: sanitizeString(input.name, LIMITS.subjectName),
      code: sanitizeString(input.code, LIMITS.subjectCode),
      teacher: sanitizeString(input.teacher, LIMITS.teacher),
      color: input.color,
      icon: sanitizeString(input.icon || 'book-open', 40),
      description: sanitizeString(input.description, LIMITS.subjectDescription),
      schedule: input.schedule.slice(0, LIMITS.maxScheduleSlots),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSubject(
  uid: string,
  subjectId: string,
  input: Omit<Subject, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<void> {
  const path = `users/${uid}/subjects/${subjectId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'subjects', subjectId), {
      name: sanitizeString(input.name, LIMITS.subjectName),
      code: sanitizeString(input.code, LIMITS.subjectCode),
      teacher: sanitizeString(input.teacher, LIMITS.teacher),
      color: input.color,
      icon: sanitizeString(input.icon || 'book-open', 40),
      description: sanitizeString(input.description, LIMITS.subjectDescription),
      schedule: input.schedule.slice(0, LIMITS.maxScheduleSlots),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSubjectSafely(uid: string, subjectId: string): Promise<void> {
  const path = `users/${uid}/subjects/${subjectId}`;
  try {
    // Unlink subjectId from tasks, notes, events, and files in chunked batches
    const targets: Array<{ col: string; hasUpdatedAt: boolean }> = [
      { col: 'tasks', hasUpdatedAt: true },
      { col: 'notes', hasUpdatedAt: true },
      { col: 'events', hasUpdatedAt: true },
      { col: 'files', hasUpdatedAt: false },
    ];
    let batch = writeBatch(db);
    let ops = 0;
    for (const target of targets) {
      const q = query(
        collection(db, 'users', uid, target.col),
        where('ownerId', '==', uid),
        where('subjectId', '==', subjectId),
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
        batch.update(
          d.ref,
          target.hasUpdatedAt ? { subjectId: '', updatedAt: serverTimestamp() } : { subjectId: '' },
        );
        ops += 1;
      }
    }
    batch.delete(doc(db, 'users', uid, 'subjects', subjectId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Tasks ----
export function subscribeTasks(
  uid: string,
  onData: (items: Task[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/tasks`;
  const q = query(collection(db, 'users', uid, 'tasks'), where('ownerId', '==', uid), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              ownerId: String(v.ownerId),
              title: String(v.title || ''),
              description: String(v.description || ''),
              subjectId: String(v.subjectId || ''),
              assignmentType: v.assignmentType || 'homework',
              dueDate: String(v.dueDate || ''),
              dueTime: String(v.dueTime || ''),
              priority: v.priority || 'medium',
              status: v.status || 'not_started',
              estimatedMinutes: clampInt(Number(v.estimatedMinutes ?? 0), 0, 10000),
              scope: v.scope === 'group' ? ('group' as const) : ('personal' as const),
              attachments: Array.isArray(v.attachments) ? v.attachments : [],
              subtasks: Array.isArray(v.subtasks) ? v.subtasks : [],
              completedAt: String(v.completedAt || ''),
              googleTaskId: String(v.googleTaskId || ''),
              createdAt: tsToIso(v.createdAt),
              updatedAt: tsToIso(v.updatedAt),
            };
          })
          .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function createTask(
  uid: string,
  input: Omit<Task, 'id' | 'ownerId' | 'createdAt' | 'updatedAt' | 'completedAt'> & { completedAt?: string },
): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'tasks'));
  const path = `users/${uid}/tasks/${ref.id}`;
  const isDone = input.status === 'completed';
  try {
    await setDoc(ref, {
      ownerId: uid,
      title: sanitizeString(input.title, LIMITS.taskTitle),
      description: sanitizeString(input.description, LIMITS.taskDescription),
      subjectId: sanitizeString(input.subjectId, 128),
      assignmentType: input.assignmentType,
      dueDate: input.dueDate,
      dueTime: input.dueTime,
      priority: input.priority,
      status: input.status,
      estimatedMinutes: clampInt(input.estimatedMinutes, 0, 10000),
      scope: input.scope,
      attachments: input.attachments.slice(0, LIMITS.maxAttachments),
      subtasks: input.subtasks.slice(0, LIMITS.maxSubtasks),
      completedAt: isDone ? input.completedAt || new Date().toISOString() : '',
      googleTaskId: sanitizeString(input.googleTaskId || '', 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTask(
  uid: string,
  taskId: string,
  patch: Partial<Omit<Task, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const path = `users/${uid}/tasks/${taskId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) clean.title = sanitizeString(patch.title, LIMITS.taskTitle);
  if (patch.description !== undefined) clean.description = sanitizeString(patch.description, LIMITS.taskDescription);
  if (patch.subjectId !== undefined) clean.subjectId = sanitizeString(patch.subjectId, 128);
  if (patch.assignmentType !== undefined) clean.assignmentType = patch.assignmentType;
  if (patch.dueDate !== undefined) clean.dueDate = patch.dueDate;
  if (patch.dueTime !== undefined) clean.dueTime = patch.dueTime;
  if (patch.priority !== undefined) clean.priority = patch.priority;
  if (patch.status !== undefined) {
    clean.status = patch.status;
    if (patch.completedAt === undefined) {
      clean.completedAt = patch.status === 'completed' ? new Date().toISOString() : '';
    }
  }
  if (patch.completedAt !== undefined) clean.completedAt = sanitizeString(patch.completedAt, 64);
  if (patch.estimatedMinutes !== undefined) clean.estimatedMinutes = clampInt(patch.estimatedMinutes, 0, 10000);
  if (patch.scope !== undefined) clean.scope = patch.scope;
  if (patch.attachments !== undefined) clean.attachments = patch.attachments.slice(0, LIMITS.maxAttachments);
  if (patch.subtasks !== undefined) clean.subtasks = patch.subtasks.slice(0, LIMITS.maxSubtasks);
  if (patch.googleTaskId !== undefined) clean.googleTaskId = sanitizeString(patch.googleTaskId, 200);

  try {
    await updateDoc(doc(db, 'users', uid, 'tasks', taskId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTask(uid: string, taskId: string): Promise<void> {
  const path = `users/${uid}/tasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'tasks', taskId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Calendar Events ----
export function subscribeEvents(
  uid: string,
  onData: (items: CalendarEvent[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/events`;
  const q = query(collection(db, 'users', uid, 'events'), where('ownerId', '==', uid), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              ownerId: String(v.ownerId),
              title: String(v.title || ''),
              description: String(v.description || ''),
              eventType: v.eventType || 'personal',
              subjectId: String(v.subjectId || ''),
              date: String(v.date || ''),
              startTime: String(v.startTime || '09:00'),
              endTime: String(v.endTime || '10:00'),
              location: String(v.location || ''),
              googleEventId: String(v.googleEventId || ''),
              createdAt: tsToIso(v.createdAt),
              updatedAt: tsToIso(v.updatedAt),
            };
          })
          .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function createEvent(
  uid: string,
  input: Omit<CalendarEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'events'));
  const path = `users/${uid}/events/${ref.id}`;
  try {
    await setDoc(ref, {
      ownerId: uid,
      title: sanitizeString(input.title, LIMITS.eventTitle),
      description: sanitizeString(input.description, LIMITS.eventDescription),
      eventType: input.eventType,
      subjectId: sanitizeString(input.subjectId, 128),
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      location: sanitizeString(input.location, LIMITS.eventLocation),
      googleEventId: sanitizeString(input.googleEventId || '', 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateEvent(
  uid: string,
  eventId: string,
  patch: Partial<Omit<CalendarEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const path = `users/${uid}/events/${eventId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) clean.title = sanitizeString(patch.title, LIMITS.eventTitle);
  if (patch.description !== undefined) clean.description = sanitizeString(patch.description, LIMITS.eventDescription);
  if (patch.eventType !== undefined) clean.eventType = patch.eventType;
  if (patch.subjectId !== undefined) clean.subjectId = sanitizeString(patch.subjectId, 128);
  if (patch.date !== undefined) clean.date = patch.date;
  if (patch.startTime !== undefined) clean.startTime = patch.startTime;
  if (patch.endTime !== undefined) clean.endTime = patch.endTime;
  if (patch.location !== undefined) clean.location = sanitizeString(patch.location, LIMITS.eventLocation);
  if (patch.googleEventId !== undefined) clean.googleEventId = sanitizeString(patch.googleEventId, 200);
  try {
    await updateDoc(doc(db, 'users', uid, 'events', eventId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteEvent(uid: string, eventId: string): Promise<void> {
  const path = `users/${uid}/events/${eventId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'events', eventId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Notes ----
export function subscribeNotes(
  uid: string,
  onData: (items: Note[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/notes`;
  const q = query(collection(db, 'users', uid, 'notes'), where('ownerId', '==', uid), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              ownerId: String(v.ownerId),
              title: String(v.title || 'Untitled'),
              content: String(v.content || ''),
              subjectId: String(v.subjectId || ''),
              pinned: Boolean(v.pinned),
              tags: Array.isArray(v.tags) ? v.tags.map(String) : [],
              createdAt: tsToIso(v.createdAt),
              updatedAt: tsToIso(v.updatedAt),
            };
          })
          .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function createNote(
  uid: string,
  input: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'notes'));
  const path = `users/${uid}/notes/${ref.id}`;
  try {
    await setDoc(ref, {
      ownerId: uid,
      title: sanitizeString(input.title, LIMITS.noteTitle) || 'Untitled Note',
      content: input.content.slice(0, LIMITS.noteContent),
      subjectId: sanitizeString(input.subjectId, 128),
      pinned: Boolean(input.pinned),
      tags: input.tags.slice(0, LIMITS.maxTags).map((t) => sanitizeString(t, 40)).filter(Boolean),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateNote(
  uid: string,
  noteId: string,
  patch: Partial<Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>,
): Promise<void> {
  const path = `users/${uid}/notes/${noteId}`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) clean.title = sanitizeString(patch.title, LIMITS.noteTitle) || 'Untitled Note';
  if (patch.content !== undefined) clean.content = patch.content.slice(0, LIMITS.noteContent);
  if (patch.subjectId !== undefined) clean.subjectId = sanitizeString(patch.subjectId, 128);
  if (patch.pinned !== undefined) clean.pinned = Boolean(patch.pinned);
  if (patch.tags !== undefined) {
    clean.tags = patch.tags.slice(0, LIMITS.maxTags).map((t) => sanitizeString(t, 40)).filter(Boolean);
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'notes', noteId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', noteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- File Library (Firebase Storage + Firestore metadata) ----
export function subscribeFiles(
  uid: string,
  onData: (items: StudyFile[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/files`;
  const q = query(collection(db, 'users', uid, 'files'), where('ownerId', '==', uid), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              ownerId: String(v.ownerId),
              name: String(v.name || ''),
              mimeType: String(v.mimeType || 'application/octet-stream'),
              sizeBytes: Number(v.sizeBytes || 0),
              subjectId: String(v.subjectId || ''),
              storagePath: String(v.storagePath || ''),
              downloadURL: String(v.downloadURL || ''),
              createdAt: tsToIso(v.createdAt),
            };
          })
          .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function uploadStudyFile(uid: string, file: File, subjectId: string): Promise<string> {
  const docRef = doc(collection(db, 'users', uid, 'files'));
  const safeName = file.name.replace(/[^a-zA-Z0-9._\-\u0E00-\u0E7F]/g, '_').slice(0, 140);
  const sPath = `users/${uid}/files/${docRef.id}_${safeName}`;
  const sRef = storageRef(storage, sPath);

  let downloadURL: string;
  try {
    await uploadBytes(sRef, file, { contentType: file.type || 'application/octet-stream' });
    downloadURL = await getDownloadURL(sRef);
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (
      code.includes('storage/unauthorized') ||
      code.includes('storage/bucket-not-found') ||
      code.includes('storage/project-not-found') ||
      code.includes('storage/unknown')
    ) {
      throw new Error(
        'Firebase Storage is not enabled or lacks storage rules for this project yet. Enable Storage in the Firebase Console to save files permanently. You can still analyze this file directly below.',
      );
    }
    throw err;
  }

  try {
    await setDoc(docRef, {
      ownerId: uid,
      name: sanitizeString(file.name, 200),
      mimeType: sanitizeString(file.type || 'application/octet-stream', 150),
      sizeBytes: Math.round(file.size),
      subjectId: sanitizeString(subjectId, 128),
      storagePath: sPath.slice(0, 400),
      downloadURL: downloadURL.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (err) {
    await deleteObject(sRef).catch(() => undefined);
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/files/${docRef.id}`);
  }
}

export async function deleteStudyFile(uid: string, file: StudyFile): Promise<void> {
  if (file.storagePath) {
    try {
      await deleteObject(storageRef(storage, file.storagePath));
    } catch {
      // If object was already deleted from Storage, still remove metadata record
    }
  }
  const path = `users/${uid}/files/${file.id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'files', file.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Focus Sessions ----
export function subscribeFocusSessions(
  uid: string,
  onData: (items: FocusSession[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/focusSessions`;
  const q = query(collection(db, 'users', uid, 'focusSessions'), where('userId', '==', uid), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              userId: String(v.userId),
              subjectId: String(v.subjectId || ''),
              assignmentId: String(v.assignmentId || ''),
              startTime: String(v.startTime || ''),
              endTime: String(v.endTime || ''),
              durationMinutes: clampInt(Number(v.durationMinutes ?? 1), 1, 300),
              sessionType: v.sessionType === 'break' ? ('break' as const) : ('focus' as const),
              completed: Boolean(v.completed),
              createdAt: tsToIso(v.createdAt),
            };
          })
          .sort((a, b) => (b.endTime || b.createdAt || '').localeCompare(a.endTime || a.createdAt || '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function recordFocusSession(
  uid: string,
  input: Omit<FocusSession, 'id' | 'userId' | 'createdAt'>,
): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'focusSessions'));
  const path = `users/${uid}/focusSessions/${ref.id}`;
  try {
    await setDoc(ref, {
      userId: uid,
      subjectId: sanitizeString(input.subjectId, 128),
      assignmentId: sanitizeString(input.assignmentId, 128),
      startTime: sanitizeString(input.startTime, 64),
      endTime: sanitizeString(input.endTime, 64),
      durationMinutes: clampInt(input.durationMinutes, 1, 300),
      sessionType: input.sessionType,
      completed: Boolean(input.completed),
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteFocusSession(uid: string, sessionId: string): Promise<void> {
  const path = `users/${uid}/focusSessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'focusSessions', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---- Notifications (deduplicated via deterministic ID when supplied) ----
export function subscribeNotifications(
  uid: string,
  onData: (items: AppNotification[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/notifications`;
  const q = query(collection(db, 'users', uid, 'notifications'), where('userId', '==', uid), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              userId: String(v.userId),
              type: v.type || 'group_activity',
              title: String(v.title || ''),
              body: String(v.body || ''),
              read: Boolean(v.read),
              linkType: v.linkType || 'none',
              linkId: String(v.linkId || ''),
              createdAt: tsToIso(v.createdAt),
            };
          })
          .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function createNotificationIfMissing(
  uid: string,
  dedupeId: string,
  input: Omit<AppNotification, 'id' | 'userId' | 'read' | 'createdAt'>,
): Promise<boolean> {
  const safeId = dedupeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const ref = doc(db, 'users', uid, 'notifications', safeId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return false;
    await setDoc(ref, {
      userId: uid,
      type: input.type,
      title: sanitizeString(input.title, 200),
      body: sanitizeString(input.body, 500),
      read: false,
      linkType: input.linkType,
      linkId: sanitizeString(input.linkId, 200),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/notifications/${safeId}`);
  }
}

export async function markNotificationRead(uid: string, notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notificationId), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/notifications/${notificationId}`);
  }
}

export async function markAllNotificationsRead(uid: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const id of ids.slice(0, 100)) {
      batch.update(doc(db, 'users', uid, 'notifications', id), { read: true });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/notifications`);
  }
}

// ---- Collaborative Classrooms ----
export function subscribeMemberships(
  uid: string,
  onData: (items: UserMembership[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `users/${uid}/memberships`;
  const q = query(collection(db, 'users', uid, 'memberships'), where('userId', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              groupId: d.id,
              userId: String(v.userId),
              groupName: String(v.groupName || 'Classroom'),
              role: v.role === 'owner' || v.role === 'admin' ? v.role : 'member',
              joinedAt: tsToIso(v.joinedAt),
            };
          })
          .sort((a, b) => (b.joinedAt ?? '').localeCompare(a.joinedAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeGroup(
  groupId: string,
  onData: (group: Group | null) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}`;
  return onSnapshot(
    doc(db, 'groups', groupId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const v = snap.data();
      onData({
        id: snap.id,
        name: String(v.name || ''),
        description: String(v.description || ''),
        ownerId: String(v.ownerId || ''),
        inviteCode: String(v.inviteCode || ''),
        memberCount: Number(v.memberCount || 1),
        maxMembers: Number(v.maxMembers || 50),
        createdAt: tsToIso(v.createdAt),
        updatedAt: tsToIso(v.updatedAt),
      });
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeGroupMembers(
  groupId: string,
  onData: (items: GroupMember[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}/members`;
  const q = query(
    collection(db, 'groups', groupId, 'members'),
    where('groupId', '==', groupId),
    limit(55),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: GroupMember[] = snap.docs.map((d) => {
        const v = d.data();
        return {
          userId: d.id,
          groupId: String(v.groupId),
          displayName: String(v.displayName || 'Member'),
          photoURL: String(v.photoURL || ''),
          role: v.role === 'owner' || v.role === 'admin' ? v.role : 'member',
          joinedViaCode: v.joinedViaCode ? String(v.joinedViaCode) : undefined,
          joinedAt: tsToIso(v.joinedAt),
          lastActiveAt: tsToIso(v.lastActiveAt),
        };
      });
      const order: Record<GroupRole, number> = { owner: 0, admin: 1, member: 2 };
      items.sort((a, b) => order[a.role] - order[b.role] || a.displayName.localeCompare(b.displayName));
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeGroupTasks(
  groupId: string,
  onData: (items: GroupTask[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}/tasks`;
  const q = query(collection(db, 'groups', groupId, 'tasks'), where('groupId', '==', groupId), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              groupId: String(v.groupId),
              title: String(v.title || ''),
              description: String(v.description || ''),
              dueDate: String(v.dueDate || ''),
              dueTime: String(v.dueTime || ''),
              priority: v.priority || 'medium',
              status: v.status || 'not_started',
              assigneeIds: Array.isArray(v.assigneeIds) ? v.assigneeIds.map(String) : [],
              createdBy: String(v.createdBy || ''),
              createdByName: String(v.createdByName || 'Member'),
              createdAt: tsToIso(v.createdAt),
              updatedAt: tsToIso(v.updatedAt),
            };
          })
          .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeTaskComments(
  groupId: string,
  taskId: string,
  onData: (items: TaskComment[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = `groups/${groupId}/tasks/${taskId}/comments`;
  const q = query(
    collection(db, 'groups', groupId, 'tasks', taskId, 'comments'),
    where('groupId', '==', groupId),
    where('taskId', '==', taskId),
    limit(150),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs
          .map((d) => {
            const v = d.data();
            return {
              id: d.id,
              groupId: String(v.groupId),
              taskId: String(v.taskId),
              authorId: String(v.authorId || ''),
              authorName: String(v.authorName || 'Member'),
              authorPhotoURL: String(v.authorPhotoURL || ''),
              content: String(v.content || ''),
              parentCommentId: String(v.parentCommentId || ''),
              edited: Boolean(v.edited),
              createdAt: tsToIso(v.createdAt),
              updatedAt: tsToIso(v.updatedAt),
            };
          })
          .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '')),
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function createClassroom(
  profile: UserProfile,
  name: string,
  description: string,
): Promise<{ groupId: string; inviteCode: string }> {
  const groupRef = doc(collection(db, 'groups'));
  const inviteCode = generateInviteCode(7);
  const cleanName = sanitizeString(name, LIMITS.groupName);
  const cleanDesc = sanitizeString(description, LIMITS.groupDescription);
  if (!cleanName) throw new Error('Classroom name is required.');

  const batch = writeBatch(db);
  batch.set(groupRef, {
    name: cleanName,
    description: cleanDesc,
    ownerId: profile.uid,
    inviteCode,
    memberCount: 1,
    maxMembers: LIMITS.maxGroupMembers,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'groups', groupRef.id, 'members', profile.uid), {
    userId: profile.uid,
    groupId: groupRef.id,
    displayName: sanitizeString(profile.displayName, LIMITS.displayName) || 'Owner',
    photoURL: sanitizeString(profile.photoURL, 500),
    role: 'owner',
    joinedAt: serverTimestamp(),
    lastActiveAt: serverTimestamp(),
  });
  batch.set(doc(db, 'groupInvites', inviteCode), {
    groupId: groupRef.id,
    groupName: cleanName,
    createdBy: profile.uid,
    active: true,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'users', profile.uid, 'memberships', groupRef.id), {
    userId: profile.uid,
    groupId: groupRef.id,
    groupName: cleanName,
    role: 'owner',
    joinedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { groupId: groupRef.id, inviteCode };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupRef.id}`);
  }
}

export async function joinClassroomByCode(profile: UserProfile, rawCode: string): Promise<string> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6,10}$/.test(code)) {
    throw new Error('Please enter a valid 6–10 character invitation code.');
  }

  let inviteSnap;
  try {
    inviteSnap = await getDoc(doc(db, 'groupInvites', code));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `groupInvites/${code}`);
  }

  if (!inviteSnap.exists() || !inviteSnap.data().active) {
    throw new Error('Invitation code not found or no longer active.');
  }

  const groupId = String(inviteSnap.data().groupId);
  const groupName = String(inviteSnap.data().groupName || 'Classroom');

  // Check if already an active member (also verify group member doc in case user was removed earlier)
  const membershipRef = doc(db, 'users', profile.uid, 'memberships', groupId);
  const existingMembership = await getDoc(membershipRef);
  if (existingMembership.exists()) {
    try {
      const memberSnap = await getDoc(doc(db, 'groups', groupId, 'members', profile.uid));
      if (memberSnap.exists()) {
        return groupId;
      }
    } catch {
      // Removed member lacks read access or doc was deleted — proceed with re-join batch below
    }
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'groups', groupId, 'members', profile.uid), {
    userId: profile.uid,
    groupId,
    displayName: sanitizeString(profile.displayName, LIMITS.displayName) || 'Student',
    photoURL: sanitizeString(profile.photoURL, 500),
    role: 'member',
    joinedViaCode: code,
    joinedAt: serverTimestamp(),
    lastActiveAt: serverTimestamp(),
  });
  batch.update(doc(db, 'groups', groupId), {
    memberCount: increment(1),
    updatedAt: serverTimestamp(),
  });
  if (existingMembership.exists()) {
    batch.update(membershipRef, {
      groupName: sanitizeString(groupName, LIMITS.groupName),
      role: 'member',
    });
  } else {
    batch.set(membershipRef, {
      userId: profile.uid,
      groupId,
      groupName: sanitizeString(groupName, LIMITS.groupName),
      role: 'member',
      joinedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return groupId;
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
      throw new Error('Could not join classroom. It may be full (50 members) or the invite code may have changed.');
    }
    handleFirestoreError(err, OperationType.WRITE, `groups/${groupId}/members/${profile.uid}`);
  }
}

export async function leaveClassroom(uid: string, groupId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups', groupId, 'members', uid));
  batch.update(doc(db, 'groups', groupId), {
    memberCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  batch.delete(doc(db, 'users', uid, 'memberships', groupId));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${groupId}/members/${uid}`);
  }
}

export async function deleteClassroom(uid: string, group: Group): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups', group.id));
  batch.delete(doc(db, 'groups', group.id, 'members', uid));
  if (group.inviteCode) {
    batch.delete(doc(db, 'groupInvites', group.inviteCode));
  }
  batch.delete(doc(db, 'users', uid, 'memberships', group.id));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${group.id}`);
  }
}

export async function rotateClassroomInviteCode(
  uid: string,
  group: Group,
): Promise<string> {
  const newCode = generateInviteCode(7);
  const batch = writeBatch(db);
  batch.set(doc(db, 'groupInvites', newCode), {
    groupId: group.id,
    groupName: group.name,
    createdBy: uid,
    active: true,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'groups', group.id), {
    inviteCode: newCode,
    updatedAt: serverTimestamp(),
  });
  if (group.inviteCode) {
    batch.delete(doc(db, 'groupInvites', group.inviteCode));
  }
  try {
    await batch.commit();
    return newCode;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${group.id}`);
  }
}

export async function touchGroupMemberActivity(uid: string, groupId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'groups', groupId, 'members', uid), {
      lastActiveAt: serverTimestamp(),
    });
  } catch {
    // Non-critical activity timestamp update
  }
}

export async function updateMemberRole(groupId: string, memberId: string, role: 'admin' | 'member'): Promise<void> {
  try {
    await updateDoc(doc(db, 'groups', groupId, 'members', memberId), { role });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}/members/${memberId}`);
  }
}

export async function removeGroupMember(groupId: string, memberId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'groups', groupId, 'members', memberId));
  batch.update(doc(db, 'groups', groupId), {
    memberCount: increment(-1),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${groupId}/members/${memberId}`);
  }
}

export async function createGroupTask(
  groupId: string,
  profile: UserProfile,
  input: {
    title: string;
    description: string;
    dueDate: string;
    dueTime: string;
    priority: 'low' | 'medium' | 'high';
    assigneeIds: string[];
  },
): Promise<string> {
  const ref = doc(collection(db, 'groups', groupId, 'tasks'));
  try {
    await setDoc(ref, {
      groupId,
      title: sanitizeString(input.title, LIMITS.taskTitle),
      description: sanitizeString(input.description, LIMITS.taskDescription),
      dueDate: input.dueDate,
      dueTime: input.dueTime,
      priority: input.priority,
      status: 'not_started',
      assigneeIds: input.assigneeIds.slice(0, LIMITS.maxGroupMembers),
      createdBy: profile.uid,
      createdByName: sanitizeString(profile.displayName, LIMITS.displayName) || 'Member',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupId}/tasks/${ref.id}`);
  }
}

export async function updateGroupTask(
  groupId: string,
  taskId: string,
  patch: Partial<Pick<GroupTask, 'title' | 'description' | 'dueDate' | 'dueTime' | 'priority' | 'status' | 'assigneeIds'>>,
): Promise<void> {
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) clean.title = sanitizeString(patch.title, LIMITS.taskTitle);
  if (patch.description !== undefined) clean.description = sanitizeString(patch.description, LIMITS.taskDescription);
  if (patch.dueDate !== undefined) clean.dueDate = patch.dueDate;
  if (patch.dueTime !== undefined) clean.dueTime = patch.dueTime;
  if (patch.priority !== undefined) clean.priority = patch.priority;
  if (patch.status !== undefined) clean.status = patch.status;
  if (patch.assigneeIds !== undefined) clean.assigneeIds = patch.assigneeIds.slice(0, LIMITS.maxGroupMembers);
  try {
    await updateDoc(doc(db, 'groups', groupId, 'tasks', taskId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}/tasks/${taskId}`);
  }
}

export async function deleteGroupTask(groupId: string, taskId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'groups', groupId, 'tasks', taskId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${groupId}/tasks/${taskId}`);
  }
}

export async function addTaskComment(
  groupId: string,
  taskId: string,
  profile: UserProfile,
  content: string,
  parentCommentId = '',
): Promise<string> {
  const ref = doc(collection(db, 'groups', groupId, 'tasks', taskId, 'comments'));
  const clean = sanitizeString(content, LIMITS.commentContent);
  if (!clean) throw new Error('Comment cannot be empty.');
  try {
    await setDoc(ref, {
      groupId,
      taskId,
      authorId: profile.uid,
      authorName: sanitizeString(profile.displayName, LIMITS.displayName) || 'Member',
      authorPhotoURL: sanitizeString(profile.photoURL, 500),
      content: clean,
      parentCommentId: sanitizeString(parentCommentId, 128),
      edited: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupId}/tasks/${taskId}/comments/${ref.id}`);
  }
}

export async function editTaskComment(
  groupId: string,
  taskId: string,
  commentId: string,
  content: string,
): Promise<void> {
  const clean = sanitizeString(content, LIMITS.commentContent);
  if (!clean) throw new Error('Comment cannot be empty.');
  try {
    await updateDoc(doc(db, 'groups', groupId, 'tasks', taskId, 'comments', commentId), {
      content: clean,
      edited: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}/tasks/${taskId}/comments/${commentId}`);
  }
}

export async function deleteTaskComment(groupId: string, taskId: string, commentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'groups', groupId, 'tasks', taskId, 'comments', commentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${groupId}/tasks/${taskId}/comments/${commentId}`);
  }
}

export async function removeStaleMembership(uid: string, groupId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'memberships', groupId));
  } catch {
    // ignore
  }
}
