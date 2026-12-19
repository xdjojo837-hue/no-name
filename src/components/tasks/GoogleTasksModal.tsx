import { useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatFriendlyFirestoreError } from '../../services/firebase';
import { createTask } from '../../services/firestore';
import { listGoogleTaskLists, listGoogleTasks, WorkspaceAuthError } from '../../services/workspace';
import type { GoogleTaskItem, GoogleTaskListItem, Task } from '../../types/models';
import { BTN_PRIMARY, BTN_SECONDARY, SELECT_CLS } from '../../utils/ui';
import { Modal } from '../common/Modal';

interface Props {
  open: boolean;
  onClose: () => void;
  existingTasks: Task[];
}

export function GoogleTasksModal({ open, onClose, existingTasks }: Props) {
  const { user, workspaceToken, reconnectWorkspace, invalidateWorkspaceToken, lang, t } = useAuth();
  const { notify } = useToast();

  const [lists, setLists] = useState<GoogleTaskListItem[]>([]);
  const [selectedListId, setSelectedListId] = useState('');
  const [items, setItems] = useState<GoogleTaskItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const importedGoogleIds = new Set(existingTasks.map((tk) => tk.googleTaskId).filter(Boolean));

  const loadLists = async () => {
    setLoading(true);
    setError(null);
    try {
      const fetched = await listGoogleTaskLists();
      setLists(fetched);
      const firstId = fetched[0]?.id ?? '';
      setSelectedListId(firstId);
      if (firstId) {
        const taskItems = await listGoogleTasks(firstId);
        setItems(taskItems.filter((i) => i.title && i.title.trim()));
      } else {
        setItems([]);
      }
      setSelectedIds(new Set());
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        invalidateWorkspaceToken();
      }
      setError(err instanceof Error ? err.message : 'Could not load Google Tasks.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (workspaceToken) {
      void loadLists();
    } else {
      setLists([]);
      setItems([]);
      setSelectedIds(new Set());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspaceToken]);

  const handleListChange = async (listId: string) => {
    setSelectedListId(listId);
    setSelectedIds(new Set());
    if (!listId) return;
    setLoading(true);
    setError(null);
    try {
      const taskItems = await listGoogleTasks(listId);
      setItems(taskItems.filter((i) => i.title && i.title.trim()));
    } catch (err) {
      if (err instanceof WorkspaceAuthError) invalidateWorkspaceToken();
      setError(err instanceof Error ? err.message : 'Could not load tasks from this list.');
    } finally {
      setLoading(false);
    }
  };

  const handleImport = async () => {
    if (!user || selectedIds.size === 0) return;
    setImporting(true);
    let count = 0;
    try {
      for (const item of items) {
        if (!selectedIds.has(item.id) || importedGoogleIds.has(item.id)) continue;
        const dueDate = item.due && /^\d{4}-\d{2}-\d{2}/.test(item.due) ? item.due.slice(0, 10) : '';
        await createTask(user.uid, {
          title: item.title.trim().slice(0, 200),
          description: (item.notes ?? '').trim().slice(0, 4000),
          subjectId: '',
          assignmentType: 'homework',
          dueDate,
          dueTime: '',
          priority: 'medium',
          status: item.status === 'completed' ? 'completed' : 'not_started',
          estimatedMinutes: 30,
          scope: 'personal',
          attachments: [],
          subtasks: [],
          googleTaskId: item.id,
        });
        count += 1;
      }
      notify(
        lang === 'th' ? `นำเข้า ${count} งานจาก Google Tasks แล้ว` : `Imported ${count} task${count === 1 ? '' : 's'} from Google Tasks.`,
        'success',
      );
      onClose();
    } catch (err) {
      notify(formatFriendlyFirestoreError(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.tasks.importGoogleTasks} maxWidthClass="max-w-lg">
      {!workspaceToken ? (
        <div className="space-y-4 py-4 text-center">
          <p className="text-sm text-[var(--text-secondary)]">{t.auth.workspaceReconnectHint}</p>
          <button
            type="button"
            onClick={() => void reconnectWorkspace()}
            className={BTN_PRIMARY}
          >
            {t.auth.reconnectWorkspace}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <select
              value={selectedListId}
              onChange={(e) => void handleListChange(e.target.value)}
              disabled={loading || lists.length === 0}
              aria-label="Google Task List"
              className={SELECT_CLS}
            >
              {lists.length === 0 && <option value="">{lang === 'th' ? 'ไม่พบรายการ' : 'No task lists'}</option>}
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadLists()}
              disabled={loading}
              aria-label="Refresh lists"
              className={BTN_SECONDARY}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {error && (
            <p className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
              {error}
            </p>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-10 text-sm text-[var(--text-secondary)] gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t.common.loading}</span>
            </div>
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-sm text-[var(--text-secondary)]">
              {lang === 'th' ? 'ไม่มีงานในรายการนี้' : 'No tasks in this Google Tasks list.'}
            </p>
          ) : (
            <ul className="max-h-80 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
              {items.map((item) => {
                const already = importedGoogleIds.has(item.id);
                const checked = selectedIds.has(item.id);
                return (
                  <li key={item.id} className="flex items-start gap-3 px-3.5 py-2.5">
                    <input
                      type="checkbox"
                      disabled={already}
                      checked={checked}
                      onChange={(e) => {
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(item.id);
                          else next.delete(item.id);
                          return next;
                        });
                      }}
                      className="mt-1 h-4 w-4 accent-[var(--brand)] rounded cursor-pointer disabled:opacity-40"
                    />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm ${item.status === 'completed' ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
                        {item.title}
                      </p>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                        {item.due && <span className="tabular-nums">{item.due.slice(0, 10)}</span>}
                        {already && <span>· {lang === 'th' ? 'นำเข้าแล้ว' : 'Already imported'}</span>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            <button type="button" onClick={onClose} className={BTN_SECONDARY}>
              {t.common.cancel}
            </button>
            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={importing || selectedIds.size === 0}
              className={BTN_PRIMARY}
            >
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              <span>
                {lang === 'th' ? `นำเข้า (${selectedIds.size})` : `Import (${selectedIds.size})`}
              </span>
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
