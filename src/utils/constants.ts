import type { AssignmentType, EventType, NotificationPrefs, PriorityLevel, TaskStatus } from '../types/models';

export const DEFAULT_TIMEZONE = 'Asia/Bangkok';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

export const HERO_STUDY_DESK_IMAGE = '/src/assets/images/hero_study_desk_1797590648217.jpg';
export const FOCUS_SANCTUARY_IMAGE = '/src/assets/images/focus_sanctuary_1797590649298.jpg';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  upcomingDeadlines: true,
  overdueTasks: true,
  classroomComments: true,
  assignedTasks: true,
  browserNotifications: false,
};

export const SUBJECT_COLORS = [
  '#8B6B52', // Espresso
  '#B18B6A', // Latte
  '#6E7F63', // Sage
  '#5C748A', // Slate Blue
  '#9A6356', // Terracotta
  '#8C7A4B', // Olive Ochre
  '#7D6482', // Muted Plum
  '#4F7D7B', // Deep Teal
  '#A67B5B', // Warm Caramel
  '#6B635B', // Warm Charcoal
] as const;

export const SUBJECT_ICONS = [
  'book-open',
  'calculator',
  'atom',
  'flask-conical',
  'dna',
  'code',
  'globe',
  'pen-tool',
  'music',
  'landmark',
  'bar-chart-3',
  'languages',
] as const;

export const ASSIGNMENT_TYPES: AssignmentType[] = [
  'homework',
  'exam',
  'project',
  'reading',
  'lab',
  'other',
];

export const PRIORITY_LEVELS: PriorityLevel[] = ['low', 'medium', 'high'];

export const TASK_STATUSES: TaskStatus[] = ['not_started', 'in_progress', 'completed'];

export const EVENT_TYPES: EventType[] = ['exam', 'study', 'class', 'deadline', 'personal'];

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

export const ALLOWED_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
] as const;

export const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

export const LIMITS = {
  displayName: 100,
  subjectName: 100,
  subjectCode: 30,
  teacher: 100,
  subjectDescription: 500,
  taskTitle: 200,
  taskDescription: 4000,
  eventTitle: 200,
  eventDescription: 2000,
  eventLocation: 150,
  noteTitle: 200,
  noteContent: 50000,
  groupName: 120,
  groupDescription: 1000,
  commentContent: 2000,
  maxSubtasks: 50,
  maxAttachments: 20,
  maxTags: 15,
  maxScheduleSlots: 14,
  maxGroupMembers: 50,
} as const;
