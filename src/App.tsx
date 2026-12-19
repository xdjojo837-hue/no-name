/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { StudyAiDrawer } from './components/ai/StudyAiDrawer';
import { SignedOutLanding } from './components/auth/SignedOutLanding';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { TaskDetailDrawer } from './components/tasks/TaskDetailDrawer';
import { TaskModal, type TaskModalPrefill } from './components/tasks/TaskModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider, useToast } from './context/ToastContext';
import { useStudyData } from './hooks/useStudyData';
import { CalendarPage } from './pages/CalendarPage';
import { ClassroomPage } from './pages/ClassroomPage';
import { FocusPage } from './pages/FocusPage';
import { HomePage } from './pages/HomePage';
import { NotesPage } from './pages/NotesPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatisticsPage } from './pages/StatisticsPage';
import { SubjectsPage } from './pages/SubjectsPage';
import { TasksPage } from './pages/TasksPage';
import { formatFriendlyFirestoreError } from './services/firebase';
import { markAllNotificationsRead, markNotificationRead } from './services/firestore';
import type { AppNotification, NavSection, Task } from './types/models';
import { isTaskOverdue } from './utils/dates';

function StudySpaceWorkspace() {
  const { isCheckingAuth, needsAuth, user, profile, t } = useAuth();
  const { notify } = useToast();
  const data = useStudyData(profile);

  const [section, setSection] = useState<NavSection>('home');
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [taskPrefill, setTaskPrefill] = useState<TaskModalPrefill | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [focusTask, setFocusTask] = useState<Task | null>(null);
  const [initialNoteId, setInitialNoteId] = useState<string | null>(null);
  const [studyAiOpen, setStudyAiOpen] = useState(false);

  const selectedTask = useMemo(
    () => (selectedTaskId ? data.tasks.find((tk) => tk.id === selectedTaskId) ?? null : null),
    [selectedTaskId, data.tasks],
  );

  const overdueCount = useMemo(
    () => data.tasks.filter((tk) => isTaskOverdue(tk.dueDate, tk.dueTime, tk.status, new Date(), profile?.timezone)).length,
    [data.tasks, profile?.timezone],
  );

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-primary)] text-[var(--text-secondary)]">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--brand)]" aria-hidden="true" />
          <span>{t.auth.checkingSession}</span>
        </div>
      </div>
    );
  }

  if (needsAuth) {
    return <SignedOutLanding />;
  }

  const openNewTask = (prefill?: TaskModalPrefill) => {
    setEditingTask(null);
    setTaskPrefill(prefill ?? null);
    setTaskModalOpen(true);
  };

  const openEditTask = (task: Task) => {
    setSelectedTaskId(null);
    setEditingTask(task);
    setTaskPrefill(null);
    setTaskModalOpen(true);
  };

  const handleStartFocus = (task?: Task) => {
    if (task) setFocusTask(task);
    setSelectedTaskId(null);
    setSection('focus');
  };

  const handleNotificationClick = (item: AppNotification) => {
    if (user && !item.read) {
      void markNotificationRead(user.uid, item.id).catch((err) => notify(formatFriendlyFirestoreError(err), 'error'));
    }
    if (item.linkType === 'task' && item.linkId) {
      setSelectedTaskId(item.linkId);
      setSection('tasks');
    } else if (item.linkType === 'calendar') {
      setSection('calendar');
    } else if (item.linkType === 'group' || item.linkType === 'group_task') {
      setSection('classroom');
    }
  };

  const handleMarkAllRead = () => {
    if (!user) return;
    const unreadIds = data.notifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length === 0) return;
    void markAllNotificationsRead(user.uid, unreadIds).catch((err) => notify(formatFriendlyFirestoreError(err), 'error'));
  };

  return (
    <>
      <AppShell
        activeSection={section}
        onNavigate={setSection}
        onQuickAdd={() => openNewTask()}
        onOpenStudyAi={() => setStudyAiOpen(true)}
        notifications={data.notifications}
        onNotificationClick={handleNotificationClick}
        onMarkAllRead={handleMarkAllRead}
        overdueCount={overdueCount}
      >
        {data.error && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
          >
            {data.error}
          </div>
        )}

        {section === 'home' && (
          <HomePage
            tasks={data.tasks}
            subjects={data.subjects}
            focusSessions={data.focusSessions}
            loading={data.loading}
            onQuickAdd={() => openNewTask()}
            onOpenTask={(tk) => setSelectedTaskId(tk.id)}
            onEditTask={openEditTask}
            onNavigate={setSection}
            onOpenStudyAi={() => setStudyAiOpen(true)}
            onStartFocus={handleStartFocus}
          />
        )}

        {section === 'tasks' && (
          <TasksPage
            tasks={data.tasks}
            subjects={data.subjects}
            loading={data.loading}
            onAddTask={() => openNewTask()}
            onOpenTask={(tk) => setSelectedTaskId(tk.id)}
            onEditTask={openEditTask}
            onStartFocus={(tk) => handleStartFocus(tk)}
          />
        )}

        {section === 'calendar' && (
          <CalendarPage
            tasks={data.tasks}
            events={data.events}
            focusSessions={data.focusSessions}
            subjects={data.subjects}
            onOpenTask={(tk) => setSelectedTaskId(tk.id)}
            onAddTaskForDate={(date) => openNewTask({ dueDate: date })}
          />
        )}

        {section === 'subjects' && (
          <SubjectsPage
            subjects={data.subjects}
            tasks={data.tasks}
            notes={data.notes}
            files={data.files}
            focusSessions={data.focusSessions}
            loading={data.loading}
            onOpenTask={(tk) => setSelectedTaskId(tk.id)}
            onAddTaskForSubject={(subjectId) => openNewTask({ subjectId })}
            onOpenNote={(noteId) => {
              setInitialNoteId(noteId);
              setSection('notes');
            }}
          />
        )}

        {section === 'focus' && (
          <FocusPage
            subjects={data.subjects}
            tasks={data.tasks}
            sessions={data.focusSessions}
            initialTask={focusTask}
            onClearInitialTask={() => setFocusTask(null)}
          />
        )}

        {section === 'notes' && (
          <NotesPage
            notes={data.notes}
            files={data.files}
            subjects={data.subjects}
            initialNoteId={initialNoteId}
            onClearInitialNoteId={() => setInitialNoteId(null)}
            onCreateTaskFromDoc={(prefill) => openNewTask(prefill)}
          />
        )}

        {section === 'classroom' && <ClassroomPage memberships={data.memberships} />}

        {section === 'statistics' && (
          <StatisticsPage tasks={data.tasks} subjects={data.subjects} sessions={data.focusSessions} />
        )}

        {section === 'settings' && <SettingsPage />}
      </AppShell>

      <TaskModal
        open={taskModalOpen}
        onClose={() => setTaskModalOpen(false)}
        editingTask={editingTask}
        prefill={taskPrefill}
        subjects={data.subjects}
      />

      <TaskDetailDrawer
        task={selectedTask}
        subjects={data.subjects}
        onClose={() => setSelectedTaskId(null)}
        onEdit={openEditTask}
        onStartFocus={(tk) => handleStartFocus(tk)}
      />

      <StudyAiDrawer
        open={studyAiOpen}
        onClose={() => setStudyAiOpen(false)}
        subjects={data.subjects}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <StudySpaceWorkspace />
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
