import type {
  CalendarEvent,
  FocusSession,
  GoogleCalendarEventItem,
  GoogleTaskItem,
  GoogleTaskListItem,
  Subject,
  Task,
} from '../types/models';
import { DEFAULT_TIMEZONE } from '../utils/constants';
import { toBangkokIsoDateTime } from '../utils/dates';
import { clearWorkspaceAccessToken, getWorkspaceAccessToken } from './firebase';

export class WorkspaceAuthError extends Error {
  constructor(message = 'Google Workspace session expired. Please reconnect your Google account.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

async function workspaceFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getWorkspaceAccessToken();
  if (!token) {
    throw new WorkspaceAuthError();
  }
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (res.status === 401 || res.status === 403) {
    clearWorkspaceAccessToken();
    throw new WorkspaceAuthError(
      res.status === 401
        ? 'Your Google Workspace access token expired. Please reconnect.'
        : 'Permission was not granted for this Google Workspace action. Please reconnect and allow access.',
    );
  }
  if (!res.ok) {
    let detail = `Google API returned HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) detail = body.error.message;
    } catch {
      // ignore parse failure
    }
    throw new Error(detail);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---- Google Calendar ----
export async function listGoogleCalendarEvents(timeMinIso: string, timeMaxIso: string): Promise<GoogleCalendarEventItem[]> {
  const params = new URLSearchParams({
    timeMin: timeMinIso,
    timeMax: timeMaxIso,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '150',
    timeZone: DEFAULT_TIMEZONE,
  });
  const data = await workspaceFetch<{ items?: GoogleCalendarEventItem[] }>(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
  );
  return data.items ?? [];
}

export async function pushEventToGoogleCalendar(event: CalendarEvent): Promise<GoogleCalendarEventItem> {
  const body = {
    summary: event.title,
    description: event.description || undefined,
    location: event.location || undefined,
    start: {
      dateTime: toBangkokIsoDateTime(event.date, event.startTime),
      timeZone: DEFAULT_TIMEZONE,
    },
    end: {
      dateTime: toBangkokIsoDateTime(event.date, event.endTime),
      timeZone: DEFAULT_TIMEZONE,
    },
  };
  if (event.googleEventId) {
    return workspaceFetch<GoogleCalendarEventItem>(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(event.googleEventId)}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    );
  }
  return workspaceFetch<GoogleCalendarEventItem>(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    { method: 'POST', body: JSON.stringify(body) },
  );
}

// ---- Google Tasks ----
export async function listGoogleTaskLists(): Promise<GoogleTaskListItem[]> {
  const data = await workspaceFetch<{ items?: GoogleTaskListItem[] }>(
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=20',
  );
  return data.items ?? [];
}

export async function listGoogleTasks(taskListId: string): Promise<GoogleTaskItem[]> {
  const params = new URLSearchParams({ maxResults: '100', showCompleted: 'true' });
  const data = await workspaceFetch<{ items?: GoogleTaskItem[] }>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?${params.toString()}`,
  );
  return data.items ?? [];
}

export async function pushTaskToGoogleTasks(task: Task, taskListId = '@default'): Promise<GoogleTaskItem> {
  const body: Record<string, unknown> = {
    title: task.title,
    notes: task.description || undefined,
    status: task.status === 'completed' ? 'completed' : 'needsAction',
  };
  if (task.dueDate) {
    body.due = `${task.dueDate}T00:00:00.000Z`;
  }
  if (task.googleTaskId) {
    return workspaceFetch<GoogleTaskItem>(
      `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(task.googleTaskId)}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    );
  }
  return workspaceFetch<GoogleTaskItem>(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks`,
    { method: 'POST', body: JSON.stringify(body) },
  );
}

// ---- Google Sheets ----
export async function exportStudySpaceToSheet(params: {
  tasks: Task[];
  subjects: Subject[];
  sessions: FocusSession[];
  existingSpreadsheetId?: string | null;
}): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const subjectName = new Map(params.subjects.map((s) => [s.id, s.name]));

  const assignmentRows: string[][] = [
    ['Title', 'Subject', 'Type', 'Due Date', 'Due Time', 'Priority', 'Status', 'Estimated (min)', 'Scope', 'Subtasks Done'],
    ...params.tasks.map((t) => [
      t.title,
      subjectName.get(t.subjectId) ?? 'No subject',
      t.assignmentType,
      t.dueDate,
      t.dueTime,
      t.priority,
      t.status,
      String(t.estimatedMinutes),
      t.scope,
      `${t.subtasks.filter((st) => st.completed).length}/${t.subtasks.length}`,
    ]),
  ];

  const focusRows: string[][] = [
    ['Type', 'Subject', 'Start Time', 'End Time', 'Duration (min)', 'Completed'],
    ...params.sessions.map((s) => [
      s.sessionType,
      subjectName.get(s.subjectId) ?? 'No subject',
      s.startTime,
      s.endTime,
      String(s.durationMinutes),
      s.completed ? 'Yes' : 'No',
    ]),
  ];

  let spreadsheetId = params.existingSpreadsheetId ?? '';
  let spreadsheetUrl = '';
  let firstSheetTitle = 'Assignments';

  if (!spreadsheetId) {
    const created = await workspaceFetch<{ spreadsheetId: string; spreadsheetUrl: string }>(
      'https://sheets.googleapis.com/v4/spreadsheets',
      {
        method: 'POST',
        body: JSON.stringify({
          properties: {
            title: `StudySpace Export (${new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TIMEZONE })})`,
            timeZone: DEFAULT_TIMEZONE,
          },
          sheets: [
            { properties: { title: 'Assignments' } },
            { properties: { title: 'Focus Sessions' } },
          ],
        }),
      },
    );
    spreadsheetId = created.spreadsheetId;
    spreadsheetUrl = created.spreadsheetUrl;
  } else {
    // Inspect actual tab names rather than hardcoding "Sheet1"
    const meta = await workspaceFetch<{
      spreadsheetId: string;
      spreadsheetUrl: string;
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,sheets.properties.title`,
    );
    spreadsheetUrl = meta.spreadsheetUrl;
    const titles = (meta.sheets ?? []).map((s) => s.properties?.title).filter((t): t is string => Boolean(t));
    if (titles.includes('Assignments')) {
      firstSheetTitle = 'Assignments';
    } else if (titles[0]) {
      firstSheetTitle = titles[0];
    }
    if (!titles.includes('Focus Sessions')) {
      await workspaceFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
        {
          method: 'POST',
          body: JSON.stringify({
            requests: [{ addSheet: { properties: { title: 'Focus Sessions' } } }],
          }),
        },
      );
    }
  }

  const safeSheet = (name: string) => `'${name.replace(/'/g, "''")}'`;
  const targetRanges = [
    `${safeSheet(firstSheetTitle)}!A:Z`,
    `'Focus Sessions'!A:Z`,
  ];
  await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    {
      method: 'POST',
      body: JSON.stringify({ ranges: targetRanges }),
    },
  );
  await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          { range: `${safeSheet(firstSheetTitle)}!A1`, values: assignmentRows },
          { range: `'Focus Sessions'!A1`, values: focusRows },
        ],
      }),
    },
  );

  return { spreadsheetId, spreadsheetUrl };
}
