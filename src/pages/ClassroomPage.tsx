import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  Send,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatFriendlyFirestoreError } from '../services/firebase';
import {
  addTaskComment,
  createClassroom,
  createGroupTask,
  deleteClassroom,
  deleteGroupTask,
  deleteTaskComment,
  editTaskComment,
  joinClassroomByCode,
  leaveClassroom,
  removeGroupMember,
  removeStaleMembership,
  rotateClassroomInviteCode,
  subscribeGroup,
  subscribeGroupMembers,
  subscribeGroupTasks,
  subscribeTaskComments,
  touchGroupMemberActivity,
  updateGroupTask,
  updateMemberRole,
} from '../services/firestore';
import type {
  Group,
  GroupMember,
  GroupTask,
  PriorityLevel,
  TaskComment,
  TaskStatus,
  UserMembership,
} from '../types/models';
import { LIMITS, PRIORITY_LEVELS, TASK_STATUSES } from '../utils/constants';
import { formatRelativeDue, formatRelativeTimestamp } from '../utils/dates';
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  LABEL_CLS,
  priorityDotClass,
  priorityTextClass,
  SELECT_CLS,
} from '../utils/ui';
import { isValidDateInput, isValidInviteCodeFormat, isValidTimeInput } from '../utils/validation';
import { Avatar } from '../components/common/Avatar';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/Primitives';

interface Props {
  memberships: UserMembership[];
}

export function ClassroomPage({ memberships }: Props) {
  const { user, profile, lang, t } = useAuth();
  const { notify, confirm } = useToast();

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [groupLoaded, setGroupLoaded] = useState(false);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [groupTasks, setGroupTasks] = useState<GroupTask[]>([]);
  const [subTab, setSubTab] = useState<'tasks' | 'members'>('tasks');
  const [copiedCode, setCopiedCode] = useState(false);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [inviteInput, setInviteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Shared Task modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<GroupTask | null>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskDueTime, setTaskDueTime] = useState('');
  const [taskPriority, setTaskPriority] = useState<PriorityLevel>('medium');
  const [taskAssignees, setTaskAssignees] = useState<string[]>([]);

  // Comments drawer / section
  const [commentTaskId, setCommentTaskId] = useState<string | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [replyTo, setReplyTo] = useState<TaskComment | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');

  useEffect(() => {
    if (!selectedGroupId && memberships.length > 0) {
      setSelectedGroupId(memberships[0].groupId);
    } else if (selectedGroupId && !memberships.some((m) => m.groupId === selectedGroupId)) {
      setSelectedGroupId(memberships[0]?.groupId ?? null);
    }
  }, [memberships, selectedGroupId]);

  useEffect(() => {
    if (!selectedGroupId || !user) {
      setGroup(null);
      setGroupLoaded(false);
      setMembers([]);
      setGroupTasks([]);
      setCommentTaskId(null);
      return;
    }

    setGroupLoaded(false);
    setCommentTaskId(null);
    const onErr = (err: unknown) => {
      setGroupLoaded(true);
      notify(formatFriendlyFirestoreError(err), 'error');
    };

    const unsubs = [
      subscribeGroup(
        selectedGroupId,
        (g) => {
          setGroup(g);
          setGroupLoaded(true);
        },
        onErr,
      ),
      subscribeGroupMembers(selectedGroupId, setMembers, onErr),
      subscribeGroupTasks(selectedGroupId, setGroupTasks, onErr),
    ];

    void touchGroupMemberActivity(user.uid, selectedGroupId);

    return () => {
      for (const u of unsubs) u();
    };
  }, [selectedGroupId, user, notify]);

  useEffect(() => {
    setReplyTo(null);
    setCommentText('');
    setEditingCommentId(null);
    setEditingCommentText('');
    if (!selectedGroupId || !commentTaskId) {
      setComments([]);
      return;
    }
    return subscribeTaskComments(selectedGroupId, commentTaskId, setComments, (err) =>
      notify(formatFriendlyFirestoreError(err), 'error'),
    );
  }, [selectedGroupId, commentTaskId, notify]);

  const myMember = members.find((m) => m.userId === user?.uid);
  const isOwner = myMember?.role === 'owner' || group?.ownerId === user?.uid;
  const isAdminOrOwner = isOwner || myMember?.role === 'admin';
  const memberMap = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  const activeCommentTask = groupTasks.find((tk) => tk.id === commentTaskId) ?? null;

  const handleCreateClassroom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const { groupId } = await createClassroom(profile, newName, newDesc);
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setSelectedGroupId(groupId);
      notify(lang === 'th' ? 'สร้างห้องเรียนแล้ว' : 'Classroom created.', 'success');
    } catch (err) {
      setModalError(formatFriendlyFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinClassroom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const trimmedCode = inviteInput.trim().toUpperCase();
    if (!isValidInviteCodeFormat(trimmedCode)) {
      setModalError(lang === 'th' ? 'กรุณากรอกรหัสเชิญ 6–10 ตัวอักษร' : 'Enter a valid 6–10 character code.');
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      const groupId = await joinClassroomByCode(profile, trimmedCode);
      setJoinOpen(false);
      setInviteInput('');
      setSelectedGroupId(groupId);
      notify(lang === 'th' ? 'เข้าร่วมห้องเรียนแล้ว' : 'Joined classroom.', 'success');
    } catch (err) {
      setModalError(formatFriendlyFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = async () => {
    if (!group?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(group.inviteCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      notify(group.inviteCode, 'info');
    }
  };

  const handleRotateCode = async () => {
    if (!user || !group || !isAdminOrOwner) return;
    try {
      await rotateClassroomInviteCode(user.uid, group);
      notify(lang === 'th' ? 'สร้างรหัสเชิญใหม่แล้ว' : 'Invite code rotated.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleLeave = async () => {
    if (!user || !group) return;
    const ok = await confirm({
      title: t.classroom.leaveConfirmTitle,
      description: t.classroom.leaveConfirmBody,
      confirmLabel: t.classroom.leave,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await leaveClassroom(user.uid, group.id);
      notify(lang === 'th' ? 'ออกจากห้องเรียนแล้ว' : 'Left classroom.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleDeleteGroup = async () => {
    if (!user || !group || !isOwner) return;
    const ok = await confirm({
      title: t.classroom.deleteConfirmTitle,
      description: t.classroom.deleteConfirmBody,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteClassroom(user.uid, group);
      notify(lang === 'th' ? 'ลบห้องเรียนแล้ว' : 'Classroom deleted.', 'success');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const openTaskModal = (task: GroupTask | null) => {
    setEditingTask(task);
    setTaskTitle(task?.title ?? '');
    setTaskDesc(task?.description ?? '');
    setTaskDueDate(task?.dueDate ?? '');
    setTaskDueTime(task?.dueTime ?? '');
    setTaskPriority(task?.priority ?? 'medium');
    setTaskAssignees(task?.assigneeIds ?? []);
    setModalError(null);
    setTaskModalOpen(true);
  };

  const handleSaveGroupTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !group) return;
    if (!taskTitle.trim()) {
      setModalError(lang === 'th' ? 'กรุณากรอกชื่องาน' : 'Task title is required.');
      return;
    }
    if (!isValidDateInput(taskDueDate)) {
      setModalError(lang === 'th' ? 'วันที่ครบกำหนดไม่ถูกต้อง' : 'Due date must be a valid YYYY-MM-DD date.');
      return;
    }
    if (taskDueDate && !isValidTimeInput(taskDueTime)) {
      setModalError(lang === 'th' ? 'เวลาครบกำหนดไม่ถูกต้อง' : 'Due time must use HH:mm format.');
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      if (editingTask) {
        await updateGroupTask(group.id, editingTask.id, {
          title: taskTitle.trim(),
          description: taskDesc.trim(),
          dueDate: taskDueDate,
          dueTime: taskDueDate ? taskDueTime : '',
          priority: taskPriority,
          assigneeIds: taskAssignees,
        });
      } else {
        await createGroupTask(group.id, profile, {
          title: taskTitle.trim(),
          description: taskDesc.trim(),
          dueDate: taskDueDate,
          dueTime: taskDueDate ? taskDueTime : '',
          priority: taskPriority,
          assigneeIds: taskAssignees,
        });
      }
      setTaskModalOpen(false);
    } catch (err) {
      setModalError(formatFriendlyFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (task: GroupTask, status: TaskStatus) => {
    if (!group) return;
    try {
      await updateGroupTask(group.id, task.id, { status });
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleDeleteGroupTask = async (task: GroupTask) => {
    if (!group) return;
    const ok = await confirm({
      title: t.tasks.deleteConfirmTitle,
      description: task.title,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteGroupTask(group.id, task.id);
      if (commentTaskId === task.id) setCommentTaskId(null);
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !group || !commentTaskId || !commentText.trim()) return;
    try {
      await addTaskComment(group.id, commentTaskId, profile, commentText, replyTo?.id ?? '');
      setCommentText('');
      setReplyTo(null);
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!group || !commentTaskId || !editingCommentText.trim()) return;
    try {
      await editTaskComment(group.id, commentTaskId, commentId, editingCommentText);
      setEditingCommentId(null);
      setEditingCommentText('');
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!group || !commentTaskId) return;
    try {
      await deleteTaskComment(group.id, commentTaskId, commentId);
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    }
  };

  const commentIds = useMemo(() => new Set(comments.map((c) => c.id)), [comments]);
  const topComments = useMemo(
    () => comments.filter((c) => !c.parentCommentId || !commentIds.has(c.parentCommentId)),
    [comments, commentIds],
  );
  const repliesByParent = useMemo(() => {
    const map = new Map<string, TaskComment[]>();
    for (const c of comments) {
      if (!c.parentCommentId || !commentIds.has(c.parentCommentId)) continue;
      const list = map.get(c.parentCommentId);
      if (list) list.push(c);
      else map.set(c.parentCommentId, [c]);
    }
    return map;
  }, [comments, commentIds]);

  const renderComment = (c: TaskComment, isReply = false) => {
    const isAuthor = c.authorId === user?.uid;
    const canDelete = isAuthor || isAdminOrOwner;
    const isEditing = editingCommentId === c.id;
    return (
      <div key={c.id} className={`flex gap-2.5 ${isReply ? 'ml-8 border-t border-[var(--border-subtle)] pt-2.5' : 'py-3'}`}>
        <Avatar name={c.authorName} photoURL={c.authorPhotoURL} size="xs" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">{c.authorName}</span>
            <span className="text-[var(--text-muted)]">{formatRelativeTimestamp(c.createdAt, lang)}</span>
            {c.edited && <span className="text-[var(--text-muted)]">({lang === 'th' ? 'แก้ไขแล้ว' : 'edited'})</span>}
          </div>
          {isEditing ? (
            <div className="mt-1.5 flex gap-2">
              <input
                type="text"
                value={editingCommentText}
                maxLength={LIMITS.commentContent}
                onChange={(e) => setEditingCommentText(e.target.value)}
                className={INPUT_CLS}
              />
              <button type="button" onClick={() => void handleSaveCommentEdit(c.id)} className={BTN_PRIMARY}>
                {t.common.save}
              </button>
              <button type="button" onClick={() => setEditingCommentId(null)} className={BTN_SECONDARY}>
                {t.common.cancel}
              </button>
            </div>
          ) : (
            <p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-primary)] break-words">{c.content}</p>
          )}
          {!isEditing && (
            <div className="mt-1 flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
              {!isReply && (
                <button
                  type="button"
                  onClick={() => setReplyTo(c)}
                  className="inline-flex items-center gap-1 hover:text-[var(--brand)] cursor-pointer"
                >
                  <Reply className="h-3 w-3" />
                  <span>{t.classroom.reply}</span>
                </button>
              )}
              {isAuthor && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCommentId(c.id);
                    setEditingCommentText(c.content);
                  }}
                  className="hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {t.common.edit}
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => void handleDeleteComment(c.id)}
                  className="hover:text-[var(--danger)] cursor-pointer"
                >
                  {t.common.delete}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.classroom.title}</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setInviteInput('');
              setJoinOpen(true);
            }}
            className={BTN_SECONDARY}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>{t.classroom.join}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setNewName('');
              setNewDesc('');
              setCreateOpen(true);
            }}
            className={BTN_PRIMARY}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{t.classroom.create}</span>
          </button>
        </div>
      </div>

      {memberships.length === 0 ? (
        <EmptyState
          icon={<Users className="h-8 w-8" />}
          title={t.classroom.emptyTitle}
          description={t.classroom.emptyDesc}
          action={
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setJoinOpen(true)} className={BTN_SECONDARY}>
                {t.classroom.join}
              </button>
              <button type="button" onClick={() => setCreateOpen(true)} className={BTN_PRIMARY}>
                {t.classroom.create}
              </button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Classroom List */}
          <aside className="lg:col-span-3">
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              {memberships.map((m) => {
                const active = m.groupId === selectedGroupId;
                return (
                  <li key={m.groupId}>
                    <button
                      type="button"
                      onClick={() => setSelectedGroupId(m.groupId)}
                      className={`block w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                        active ? 'bg-[var(--brand-soft)]/70' : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{m.groupName}</p>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">{t.classroom.roles[m.role]}</p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Active Classroom */}
          <div className="lg:col-span-9 space-y-5">
            {groupLoaded && !group && selectedGroupId ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center space-y-3">
                <p className="text-sm text-[var(--text-secondary)]">
                  {lang === 'th'
                    ? 'ห้องเรียนนี้ถูกลบแล้วหรือคุณไม่ได้เป็นสมาชิกแล้ว'
                    : 'This classroom was deleted or you are no longer a member.'}
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    if (!user) return;
                    try {
                      await removeStaleMembership(user.uid, selectedGroupId);
                      notify(lang === 'th' ? 'นำออกจากรายการแล้ว' : 'Removed from your list.', 'success');
                    } catch (err) {
                      notify(formatFriendlyFirestoreError(err), 'error');
                    }
                  }}
                  className={BTN_SECONDARY}
                >
                  {lang === 'th' ? 'นำออกจากรายการของฉัน' : 'Remove from my list'}
                </button>
              </div>
            ) : group ? (
              <>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-xl font-bold text-[var(--text-primary)]">{group.name}</h2>
                      {group.description && (
                        <p className="mt-1 text-sm text-[var(--text-secondary)]">{group.description}</p>
                      )}
                      <p className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                        {members.length || group.memberCount} / {group.maxMembers} {t.classroom.members.toLowerCase()}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)]/50 px-3 py-1.5">
                        <span className="text-xs text-[var(--text-muted)]">{t.classroom.inviteCode}:</span>
                        <span className="font-mono text-sm font-semibold tracking-wider text-[var(--text-primary)]">
                          {group.inviteCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCode()}
                          aria-label={t.common.copy}
                          className="text-[var(--brand)] hover:opacity-80 cursor-pointer"
                        >
                          {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                        {isAdminOrOwner && (
                          <button
                            type="button"
                            onClick={() => void handleRotateCode()}
                            aria-label={t.classroom.rotateCode}
                            title={t.classroom.rotateCode}
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      {isOwner ? (
                        <button type="button" onClick={() => void handleDeleteGroup()} className={BTN_DANGER}>
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span className="hidden sm:inline">{t.common.delete}</span>
                        </button>
                      ) : (
                        <button type="button" onClick={() => void handleLeave()} className={BTN_SECONDARY}>
                          <LogOut className="h-4 w-4" aria-hidden="true" />
                          <span>{t.classroom.leave}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Sub-tabs */}
                <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] overflow-x-auto">
                  <div className="flex items-center gap-6 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSubTab('tasks')}
                      className={`border-b-2 pb-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
                        subTab === 'tasks' ? 'border-[var(--brand)] text-[var(--text-primary)]' : 'border-transparent text-[var(--text-secondary)]'
                      }`}
                    >
                      {t.classroom.tasks} ({groupTasks.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubTab('members')}
                      className={`border-b-2 pb-3 text-sm font-medium whitespace-nowrap cursor-pointer ${
                        subTab === 'members' ? 'border-[var(--brand)] text-[var(--text-primary)]' : 'border-transparent text-[var(--text-secondary)]'
                      }`}
                    >
                      {t.classroom.members} ({members.length})
                    </button>
                  </div>
                  {subTab === 'tasks' && (
                    <button type="button" onClick={() => openTaskModal(null)} className={`${BTN_PRIMARY} mb-2`}>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>{t.classroom.newTask}</span>
                    </button>
                  )}
                </div>

                {subTab === 'tasks' ? (
                  <div className="space-y-4">
                    {groupTasks.length === 0 ? (
                      <EmptyState title={lang === 'th' ? 'ยังไม่มีงานกลุ่ม' : 'No shared tasks yet'} />
                    ) : (
                      <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
                        {groupTasks.map((tk) => {
                          const canEditFull = isAdminOrOwner || tk.createdBy === user?.uid;
                          const canUpdateStatus =
                            canEditFull ||
                            tk.assigneeIds.length === 0 ||
                            (user ? tk.assigneeIds.includes(user.uid) : false);
                          const assignees = tk.assigneeIds.map((id) => memberMap.get(id)).filter((m): m is GroupMember => Boolean(m));
                          const commentsOpen = commentTaskId === tk.id;

                          return (
                            <li key={tk.id} className="p-4 sm:px-5 space-y-3">
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                <div className="min-w-0 flex-1">
                                  <p className={`text-sm font-semibold ${tk.status === 'completed' ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                                    {tk.title}
                                  </p>
                                  {tk.description && (
                                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">{tk.description}</p>
                                  )}
                                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                                    <span className={`inline-flex items-center gap-1 ${priorityTextClass(tk.priority)}`}>
                                      <span className={`h-1.5 w-1.5 rounded-full ${priorityDotClass(tk.priority)}`} />
                                      {t.tasks.priority[tk.priority]}
                                    </span>
                                    <span className="tabular-nums">{formatRelativeDue(tk.dueDate, tk.dueTime, lang, new Date(), profile?.timezone)}</span>
                                    <span>
                                      {assignees.length === 0
                                        ? t.classroom.everyone
                                        : assignees.map((a) => a.displayName).join(', ')}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <select
                                    value={tk.status}
                                    disabled={!canUpdateStatus}
                                    onChange={(e) => void handleStatusChange(tk, e.target.value as TaskStatus)}
                                    aria-label={`Status for ${tk.title}`}
                                    className={`${SELECT_CLS} w-auto py-1.5 text-xs disabled:opacity-55`}
                                  >
                                    {TASK_STATUSES.map((s) => (
                                      <option key={s} value={s}>{t.tasks.status[s]}</option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => setCommentTaskId(commentsOpen ? null : tk.id)}
                                    className={`rounded-lg border p-1.5 cursor-pointer ${
                                      commentsOpen
                                        ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                    }`}
                                    aria-label={t.classroom.comments}
                                    title={t.classroom.comments}
                                  >
                                    <MessageSquare className="h-4 w-4" />
                                  </button>
                                  {canEditFull && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => openTaskModal(tk)}
                                        aria-label={t.common.edit}
                                        className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteGroupTask(tk)}
                                        aria-label={t.common.delete}
                                        className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>

                              {/* Threaded comments panel */}
                              {commentsOpen && activeCommentTask && (
                                <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-primary)]/40 -mx-4 sm:-mx-5 -mb-4 px-4 sm:px-5 py-4 space-y-3">
                                  <p className="text-xs font-semibold text-[var(--text-secondary)]">
                                    {t.classroom.comments} ({comments.length})
                                  </p>
                                  {topComments.length === 0 ? (
                                    <p className="text-xs text-[var(--text-muted)]">
                                      {lang === 'th' ? 'ยังไม่มีความคิดเห็น' : 'No comments yet.'}
                                    </p>
                                  ) : (
                                    <div className="divide-y divide-[var(--border-subtle)]">
                                      {topComments.map((c) => (
                                        <div key={c.id} className="space-y-2 pb-2">
                                          {renderComment(c, false)}
                                          {(repliesByParent.get(c.id) ?? []).map((r) => renderComment(r, true))}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {replyTo && (
                                    <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                                      <span>
                                        {t.classroom.replyingTo} <strong>{replyTo.authorName}</strong>
                                      </span>
                                      <button type="button" onClick={() => setReplyTo(null)} className="text-[var(--brand)] hover:underline cursor-pointer">
                                        {t.common.cancel}
                                      </button>
                                    </div>
                                  )}
                                  <form onSubmit={handleAddComment} className="flex gap-2">
                                    <input
                                      type="text"
                                      value={commentText}
                                      maxLength={LIMITS.commentContent}
                                      onChange={(e) => setCommentText(e.target.value)}
                                      placeholder={t.classroom.writeComment}
                                      className={`${INPUT_CLS} bg-[var(--surface)]`}
                                    />
                                    <button type="submit" disabled={!commentText.trim()} className={BTN_PRIMARY}>
                                      <Send className="h-4 w-4" aria-hidden="true" />
                                      <span>{t.common.send}</span>
                                    </button>
                                  </form>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-[var(--text-muted)]">{t.classroom.presenceNote}</p>
                    <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
                      {members.map((m) => {
                        const assigned = groupTasks.filter((tk) => tk.assigneeIds.includes(m.userId));
                        const done = assigned.filter((tk) => tk.status === 'completed').length;
                        const canChangeRole = isOwner && m.userId !== user?.uid && m.role !== 'owner';
                        const canRemove =
                          (isOwner && m.userId !== user?.uid && m.role !== 'owner') ||
                          (myMember?.role === 'admin' && m.role === 'member');
                        return (
                          <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                            <div className="flex items-center gap-3 min-w-0">
                              <Avatar name={m.displayName} photoURL={m.photoURL} size="sm" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                                  {m.displayName}
                                  {m.userId === user?.uid ? ` (${lang === 'th' ? 'คุณ' : 'You'})` : ''}
                                </p>
                                <p className="text-xs text-[var(--text-muted)]">
                                  {t.classroom.roles[m.role]} ·{' '}
                                  {lang === 'th' ? 'ใช้งานล่าสุด' : 'Last active'}{' '}
                                  {formatRelativeTimestamp(m.lastActiveAt, lang)} ·{' '}
                                  <span className="tabular-nums">
                                    {done}/{assigned.length} {t.classroom.tasks.toLowerCase()}
                                  </span>
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {canChangeRole && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateMemberRole(group.id, m.userId, m.role === 'admin' ? 'member' : 'admin').catch((err) =>
                                      notify(formatFriendlyFirestoreError(err), 'error'),
                                    )
                                  }
                                  className="text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer"
                                >
                                  {m.role === 'admin' ? t.classroom.demoteMember : t.classroom.promoteAdmin}
                                </button>
                              )}
                              {canRemove && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const ok = await confirm({
                                      title: `${t.classroom.removeMember} ${m.displayName}?`,
                                      description:
                                        lang === 'th'
                                          ? 'สมาชิกจะไม่สามารถเข้าถึงห้องเรียนนี้ได้อีก'
                                          : 'This member will lose access to the classroom.',
                                      confirmLabel: t.classroom.removeMember,
                                      cancelLabel: t.common.cancel,
                                      destructive: true,
                                    });
                                    if (!ok) return;
                                    try {
                                      await removeGroupMember(group.id, m.userId);
                                    } catch (err) {
                                      notify(formatFriendlyFirestoreError(err), 'error');
                                    }
                                  }}
                                  aria-label={`${t.classroom.removeMember} ${m.displayName}`}
                                  className="rounded p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                                >
                                  <UserMinus className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Create Classroom Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t.classroom.create} maxWidthClass="max-w-md">
        <form onSubmit={handleCreateClassroom} className="space-y-4">
          {modalError && <p className="text-xs text-[var(--danger)]">{modalError}</p>}
          <div>
            <label htmlFor="cls-name" className={LABEL_CLS}>{t.classroom.name} *</label>
            <input id="cls-name" type="text" required maxLength={LIMITS.groupName} value={newName} onChange={(e) => setNewName(e.target.value)} className={INPUT_CLS} />
          </div>
          <div>
            <label htmlFor="cls-desc" className={LABEL_CLS}>{t.classroom.description}</label>
            <textarea id="cls-desc" rows={3} maxLength={LIMITS.groupDescription} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className={INPUT_CLS} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={BTN_SECONDARY}>{t.common.cancel}</button>
            <button type="submit" disabled={submitting} className={BTN_PRIMARY}>{submitting ? t.common.saving : t.common.create}</button>
          </div>
        </form>
      </Modal>

      {/* Join Classroom Modal */}
      <Modal open={joinOpen} onClose={() => setJoinOpen(false)} title={t.classroom.join} maxWidthClass="max-w-md">
        <form onSubmit={handleJoinClassroom} className="space-y-4">
          {modalError && <p className="text-xs text-[var(--danger)]">{modalError}</p>}
          <div>
            <label htmlFor="cls-code" className={LABEL_CLS}>{t.classroom.enterCode}</label>
            <input
              id="cls-code"
              type="text"
              required
              maxLength={10}
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value.toUpperCase())}
              placeholder="A7K3M9Q"
              className={`${INPUT_CLS} font-mono tracking-widest uppercase`}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setJoinOpen(false)} className={BTN_SECONDARY}>{t.common.cancel}</button>
            <button type="submit" disabled={submitting} className={BTN_PRIMARY}>{submitting ? t.common.loading : t.classroom.join}</button>
          </div>
        </form>
      </Modal>

      {/* Shared Task Modal */}
      <Modal open={taskModalOpen} onClose={() => setTaskModalOpen(false)} title={editingTask ? t.common.edit : t.classroom.newTask} maxWidthClass="max-w-lg">
        <form onSubmit={handleSaveGroupTask} className="space-y-4">
          {modalError && <p className="text-xs text-[var(--danger)]">{modalError}</p>}
          <div>
            <label htmlFor="gt-title" className={LABEL_CLS}>{t.tasks.fields.title} *</label>
            <input id="gt-title" type="text" required maxLength={LIMITS.taskTitle} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} className={INPUT_CLS} />
          </div>
          <div>
            <label htmlFor="gt-desc" className={LABEL_CLS}>{t.tasks.fields.description}</label>
            <textarea id="gt-desc" rows={3} maxLength={LIMITS.taskDescription} value={taskDesc} onChange={(e) => setTaskDesc(e.target.value)} className={INPUT_CLS} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="gt-date" className={LABEL_CLS}>{t.tasks.fields.dueDate}</label>
              <input id="gt-date" type="date" value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)} className={INPUT_CLS} />
            </div>
            <div>
              <label htmlFor="gt-time" className={LABEL_CLS}>{t.tasks.fields.dueTime}</label>
              <input id="gt-time" type="time" value={taskDueTime} disabled={!taskDueDate} onChange={(e) => setTaskDueTime(e.target.value)} className={INPUT_CLS} />
            </div>
            <div>
              <label htmlFor="gt-prio" className={LABEL_CLS}>{t.tasks.fields.priority}</label>
              <select id="gt-prio" value={taskPriority} onChange={(e) => setTaskPriority(e.target.value as PriorityLevel)} className={SELECT_CLS}>
                {PRIORITY_LEVELS.map((p) => (
                  <option key={p} value={p}>{t.tasks.priority[p]}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <p className={LABEL_CLS}>{t.classroom.assignees}</p>
            <div className="max-h-40 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {members.map((m) => {
                const checked = taskAssignees.includes(m.userId);
                return (
                  <label key={m.userId} className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-[var(--surface-hover)]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setTaskAssignees((prev) =>
                          e.target.checked ? [...prev, m.userId] : prev.filter((id) => id !== m.userId),
                        );
                      }}
                      className="h-4 w-4 accent-[var(--brand)] rounded"
                    />
                    <span className="truncate text-[var(--text-primary)]">{m.displayName}</span>
                  </label>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              {lang === 'th' ? 'ไม่เลือกใคร = เปิดให้สมาชิกทุกคนอัปเดตสถานะได้' : 'Leave empty to keep open for all members.'}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setTaskModalOpen(false)} className={BTN_SECONDARY}>{t.common.cancel}</button>
            <button type="submit" disabled={submitting} className={BTN_PRIMARY}>{submitting ? t.common.saving : t.common.save}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
