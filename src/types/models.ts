export type ThemePreference = 'light' | 'dark' | 'system';
export type LanguageCode = 'en' | 'th';

export type NavSection =
  | 'home'
  | 'tasks'
  | 'calendar'
  | 'subjects'
  | 'focus'
  | 'notes'
  | 'classroom'
  | 'statistics'
  | 'settings';

export type AssignmentType = 'homework' | 'exam' | 'project' | 'reading' | 'lab' | 'other';
export type PriorityLevel = 'low' | 'medium' | 'high';
export type TaskStatus = 'not_started' | 'in_progress' | 'completed';
export type TaskScope = 'personal' | 'group';
export type EventType = 'exam' | 'study' | 'personal' | 'class' | 'deadline';
export type SessionType = 'focus' | 'break';
export type GroupRole = 'owner' | 'admin' | 'member';
export type NotificationType =
  | 'new_assignment'
  | 'upcoming_deadline'
  | 'overdue_task'
  | 'classroom_invite'
  | 'new_comment'
  | 'assigned_task'
  | 'group_activity';

export interface NotificationPrefs {
  upcomingDeadlines: boolean;
  overdueTasks: boolean;
  classroomComments: boolean;
  assignedTasks: boolean;
  browserNotifications: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  theme: ThemePreference;
  language: LanguageCode;
  timezone: string;
  defaultFocusMinutes: number;
  defaultBreakMinutes: number;
  notificationPrefs: NotificationPrefs;
  createdAt?: string;
  updatedAt?: string;
}

export interface ScheduleSlot {
  id: string;
  day: number; // 0 = Sun ... 6 = Sat
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  room: string;
}

export interface Subject {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  teacher: string;
  color: string;
  icon: string;
  description: string;
  schedule: ScheduleSlot[];
  createdAt?: string;
  updatedAt?: string;
}

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export interface TaskAttachment {
  id: string;
  name: string;
  url: string;
  mimeType: string;
}

export interface Task {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  subjectId: string;
  assignmentType: AssignmentType;
  dueDate: string; // YYYY-MM-DD or ""
  dueTime: string; // HH:mm or ""
  priority: PriorityLevel;
  status: TaskStatus;
  estimatedMinutes: number;
  scope: TaskScope;
  attachments: TaskAttachment[];
  subtasks: Subtask[];
  completedAt: string; // ISO string or ""
  googleTaskId: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CalendarEvent {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  eventType: EventType;
  subjectId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  location: string;
  googleEventId: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Note {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  subjectId: string;
  pinned: boolean;
  tags: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface StudyFile {
  id: string;
  ownerId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  subjectId: string;
  storagePath: string;
  downloadURL: string;
  createdAt?: string;
}

export interface FocusSession {
  id: string;
  userId: string;
  subjectId: string;
  assignmentId: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  sessionType: SessionType;
  completed: boolean;
  createdAt?: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  read: boolean;
  linkType: 'task' | 'group_task' | 'group' | 'calendar' | 'none';
  linkId: string;
  createdAt?: string;
}

export interface UserMembership {
  groupId: string;
  userId: string;
  groupName: string;
  role: GroupRole;
  joinedAt?: string;
}

export interface Group {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  inviteCode: string;
  memberCount: number;
  maxMembers: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface GroupMember {
  userId: string;
  groupId: string;
  displayName: string;
  photoURL: string;
  role: GroupRole;
  joinedViaCode?: string;
  joinedAt?: string;
  lastActiveAt?: string;
}

export interface GroupTask {
  id: string;
  groupId: string;
  title: string;
  description: string;
  dueDate: string;
  dueTime: string;
  priority: PriorityLevel;
  status: TaskStatus;
  assigneeIds: string[];
  createdBy: string;
  createdByName: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TaskComment {
  id: string;
  groupId: string;
  taskId: string;
  authorId: string;
  authorName: string;
  authorPhotoURL: string;
  content: string;
  parentCommentId: string;
  edited: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface GoogleCalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  htmlLink?: string;
}

export interface GoogleTaskListItem {
  id: string;
  title: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  status: 'needsAction' | 'completed';
}

export interface DecisionNoulAnswer {
  type: 'noul';
  noul: number;
  confidence: number;
}

export interface DecisionChoiceAnswer {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
}

export interface DecisionScoreAnswer {
  type: 'score';
  score: number;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
  confidence: number;
}

export interface TaskTriageResult {
  answers: {
    needs_subtasks?: DecisionNoulAnswer;
    high_grade_impact?: DecisionNoulAnswer;
    suggested_type?: DecisionChoiceAnswer;
    suggested_priority?: DecisionChoiceAnswer;
    complexity_rubric?: DecisionScoreAnswer;
    suggested_subject?: DecisionChoiceAnswer;
  };
  complexityCriteria: string[];
  subjectKeyToName: Record<string, string>;
}

export interface DocSummaryResult {
  title: string;
  summary: string;
  keyPoints: string[];
  extractedDeadlines: Array<{ title: string; dueDate: string; notes: string }>;
  suggestedSubtasks: string[];
}
