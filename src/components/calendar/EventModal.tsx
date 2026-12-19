import React, { useEffect, useState } from 'react';
import { Loader2, Send, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatFriendlyFirestoreError } from '../../services/firebase';
import { createEvent, deleteEvent, updateEvent } from '../../services/firestore';
import { pushEventToGoogleCalendar, WorkspaceAuthError } from '../../services/workspace';
import type { CalendarEvent, EventType, Subject } from '../../types/models';
import { EVENT_TYPES, LIMITS } from '../../utils/constants';
import { getTodayDateString } from '../../utils/dates';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, INPUT_CLS, LABEL_CLS, SELECT_CLS } from '../../utils/ui';
import { isValidDateInput, isValidTimeInput } from '../../utils/validation';
import { Modal } from '../common/Modal';

interface Props {
  open: boolean;
  onClose: () => void;
  editingEvent: CalendarEvent | null;
  defaultDate?: string;
  subjects: Subject[];
}

export function EventModal({ open, onClose, editingEvent, defaultDate, subjects }: Props) {
  const { user, profile, workspaceToken, reconnectWorkspace, invalidateWorkspaceToken, lang, t } = useAuth();
  const { notify, confirm } = useToast();

  const [title, setTitle] = useState('');
  const [eventType, setEventType] = useState<EventType>('study');
  const [subjectId, setSubjectId] = useState('');
  const [date, setDate] = useState(() => getTodayDateString(new Date(), profile?.timezone));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingEvent) {
      setTitle(editingEvent.title);
      setEventType(editingEvent.eventType);
      setSubjectId(editingEvent.subjectId);
      setDate(editingEvent.date);
      setStartTime(editingEvent.startTime);
      setEndTime(editingEvent.endTime);
      setLocation(editingEvent.location);
      setDescription(editingEvent.description);
    } else {
      setTitle('');
      setEventType('study');
      setSubjectId('');
      setDate(defaultDate || getTodayDateString(new Date(), profile?.timezone));
      setStartTime('09:00');
      setEndTime('10:00');
      setLocation('');
      setDescription('');
    }
  }, [open, editingEvent, defaultDate, profile?.timezone]);

  const validate = (): string | null => {
    if (!title.trim()) return lang === 'th' ? 'กรุณากรอกชื่อกิจกรรม' : 'Event title is required.';
    if (!date || !isValidDateInput(date)) return lang === 'th' ? 'วันที่ไม่ถูกต้อง' : 'Invalid date.';
    if (!startTime || !endTime || !isValidTimeInput(startTime) || !isValidTimeInput(endTime)) {
      return lang === 'th' ? 'เวลาไม่ถูกต้อง' : 'Invalid time.';
    }
    if (endTime <= startTime) {
      return lang === 'th' ? 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม' : 'End time must be after start time.';
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const err = validate();
    if (err) {
      setError(err);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        eventType,
        subjectId,
        date,
        startTime,
        endTime,
        location: location.trim(),
        description: description.trim(),
        googleEventId: editingEvent?.googleEventId ?? '',
      };
      if (editingEvent) {
        await updateEvent(user.uid, editingEvent.id, payload);
        notify(lang === 'th' ? 'อัปเดตกิจกรรมแล้ว' : 'Event updated.', 'success');
      } else {
        await createEvent(user.uid, payload);
        notify(lang === 'th' ? 'เพิ่มกิจกรรมแล้ว' : 'Event created.', 'success');
      }
      onClose();
    } catch (e2) {
      setError(formatFriendlyFirestoreError(e2));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !editingEvent) return;
    const ok = await confirm({
      title: t.calendar.deleteConfirmTitle,
      description: t.calendar.deleteConfirmBody,
      confirmLabel: t.common.delete,
      cancelLabel: t.common.cancel,
      destructive: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await deleteEvent(user.uid, editingEvent.id);
      notify(lang === 'th' ? 'ลบกิจกรรมแล้ว' : 'Event deleted.', 'success');
      onClose();
    } catch (e2) {
      notify(formatFriendlyFirestoreError(e2), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePushGoogle = async () => {
    if (!user || !editingEvent) return;
    if (!workspaceToken) {
      const ok = await reconnectWorkspace();
      if (!ok) {
        notify(t.auth.workspaceReconnectHint, 'error');
        return;
      }
    }
    const approved = await confirm({
      title: t.calendar.pushGoogle,
      description:
        lang === 'th'
          ? `ส่ง "${title.trim()}" ไปยัง Google Calendar หลักของคุณ (${date} ${startTime}–${endTime}) หรือไม่?`
          : `${editingEvent.googleEventId ? 'Update' : 'Create'} "${title.trim()}" on your primary Google Calendar (${date} ${startTime}–${endTime})?`,
      confirmLabel: t.common.confirm,
      cancelLabel: t.common.cancel,
    });
    if (!approved) return;

    setPushing(true);
    try {
      const synced = await pushEventToGoogleCalendar({
        ...editingEvent,
        title: title.trim(),
        description: description.trim(),
        location: location.trim(),
        date,
        startTime,
        endTime,
      });
      if (synced.id && synced.id !== editingEvent.googleEventId) {
        await updateEvent(user.uid, editingEvent.id, { googleEventId: synced.id });
      }
      notify(lang === 'th' ? 'ส่งไปยัง Google Calendar แล้ว' : 'Synced with Google Calendar.', 'success');
    } catch (e2) {
      if (e2 instanceof WorkspaceAuthError) invalidateWorkspaceToken();
      notify(e2 instanceof Error ? e2.message : 'Could not push to Google Calendar.', 'error');
    } finally {
      setPushing(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={editingEvent ? t.calendar.editEvent : t.calendar.newEvent}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <div>
          <label htmlFor="ev-title" className={LABEL_CLS}>{t.calendar.fields.title} *</label>
          <input
            id="ev-title"
            type="text"
            required
            maxLength={LIMITS.eventTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={INPUT_CLS}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ev-type" className={LABEL_CLS}>{t.calendar.fields.type}</label>
            <select id="ev-type" value={eventType} onChange={(e) => setEventType(e.target.value as EventType)} className={SELECT_CLS}>
              {EVENT_TYPES.map((tp) => (
                <option key={tp} value={tp}>{t.calendar.eventTypes[tp]}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ev-subject" className={LABEL_CLS}>{t.calendar.fields.subject}</label>
            <select id="ev-subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className={SELECT_CLS}>
              <option value="">{t.common.noSubject}</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ev-date" className={LABEL_CLS}>{t.calendar.fields.date} *</label>
            <input id="ev-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={INPUT_CLS} />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="ev-start" className={LABEL_CLS}>{t.calendar.fields.startTime}</label>
              <input id="ev-start" type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} className={INPUT_CLS} />
            </div>
            <div>
              <label htmlFor="ev-end" className={LABEL_CLS}>{t.calendar.fields.endTime}</label>
              <input id="ev-end" type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} className={INPUT_CLS} />
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="ev-location" className={LABEL_CLS}>{t.calendar.fields.location}</label>
          <input
            id="ev-location"
            type="text"
            maxLength={LIMITS.eventLocation}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className={INPUT_CLS}
          />
        </div>

        <div>
          <label htmlFor="ev-desc" className={LABEL_CLS}>{t.calendar.fields.description}</label>
          <textarea
            id="ev-desc"
            rows={3}
            maxLength={LIMITS.eventDescription}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={INPUT_CLS}
          />
        </div>

        {editingEvent && (
          <button
            type="button"
            onClick={() => void handlePushGoogle()}
            disabled={pushing}
            className={`${BTN_SECONDARY} w-full`}
          >
            {pushing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span>{t.calendar.pushGoogle}</span>
          </button>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4">
          {editingEvent ? (
            <button type="button" onClick={() => void handleDelete()} disabled={saving} className={BTN_DANGER}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>{t.common.delete}</span>
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className={BTN_SECONDARY}>{t.common.cancel}</button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? t.common.saving : editingEvent ? t.common.save : t.common.create}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
