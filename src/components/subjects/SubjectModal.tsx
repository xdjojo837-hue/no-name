import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatFriendlyFirestoreError } from '../../services/firebase';
import { createSubject, updateSubject } from '../../services/firestore';
import type { ScheduleSlot, Subject } from '../../types/models';
import { LIMITS, SUBJECT_COLORS, SUBJECT_ICONS } from '../../utils/constants';
import { formatWeekdayShort } from '../../utils/dates';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLS, LABEL_CLS, SELECT_CLS } from '../../utils/ui';
import { makeLocalId, isValidTimeInput, validateSubjectInput } from '../../utils/validation';
import { Modal } from '../common/Modal';
import { SubjectIcon } from '../common/SubjectIcon';

interface Props {
  open: boolean;
  onClose: () => void;
  editingSubject: Subject | null;
}

export function SubjectModal({ open, onClose, editingSubject }: Props) {
  const { user, lang, t } = useAuth();
  const { notify } = useToast();

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [teacher, setTeacher] = useState('');
  const [color, setColor] = useState<string>(SUBJECT_COLORS[0]);
  const [icon, setIcon] = useState<string>(SUBJECT_ICONS[0]);
  const [description, setDescription] = useState('');
  const [schedule, setSchedule] = useState<ScheduleSlot[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingSubject) {
      setName(editingSubject.name);
      setCode(editingSubject.code);
      setTeacher(editingSubject.teacher);
      setColor(editingSubject.color);
      setIcon(editingSubject.icon);
      setDescription(editingSubject.description);
      setSchedule(editingSubject.schedule.map((s) => ({ ...s })));
    } else {
      setName('');
      setCode('');
      setTeacher('');
      setColor(SUBJECT_COLORS[0]);
      setIcon(SUBJECT_ICONS[0]);
      setDescription('');
      setSchedule([]);
    }
  }, [open, editingSubject]);

  const addSlot = () => {
    if (schedule.length >= LIMITS.maxScheduleSlots) return;
    setSchedule((prev) => [
      ...prev,
      { id: makeLocalId('slot'), day: 1, startTime: '09:00', endTime: '10:30', room: '' },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const err = validateSubjectInput({ name, color });
    if (err) {
      setError(err);
      return;
    }
    for (const slot of schedule) {
      if (!slot.startTime || !slot.endTime || !isValidTimeInput(slot.startTime) || !isValidTimeInput(slot.endTime)) {
        setError(lang === 'th' ? 'กรุณากรอกเวลาเรียนให้ถูกต้อง' : 'Please enter valid class schedule times.');
        return;
      }
      if (slot.endTime <= slot.startTime) {
        setError(lang === 'th' ? 'เวลาเลิกเรียนต้องหลังเวลาเริ่มเรียน' : 'Schedule end time must be after start time.');
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: name.trim(),
        code: code.trim(),
        teacher: teacher.trim(),
        color,
        icon,
        description: description.trim(),
        schedule,
      };
      if (editingSubject) {
        await updateSubject(user.uid, editingSubject.id, payload);
        notify(lang === 'th' ? 'บันทึกรายวิชาแล้ว' : 'Subject updated.', 'success');
      } else {
        await createSubject(user.uid, payload);
        notify(lang === 'th' ? 'เพิ่มรายวิชาแล้ว' : 'Subject created.', 'success');
      }
      onClose();
    } catch (e2) {
      setError(formatFriendlyFirestoreError(e2));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={editingSubject ? t.subjects.editSubject : t.subjects.newSubject} maxWidthClass="max-w-xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p role="alert" className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="subj-name" className={LABEL_CLS}>{t.subjects.fields.name} *</label>
            <input id="subj-name" type="text" required maxLength={LIMITS.subjectName} value={name} onChange={(e) => setName(e.target.value)} className={INPUT_CLS} />
          </div>
          <div>
            <label htmlFor="subj-code" className={LABEL_CLS}>{t.subjects.fields.code}</label>
            <input id="subj-code" type="text" maxLength={LIMITS.subjectCode} value={code} onChange={(e) => setCode(e.target.value)} placeholder="CS101" className={INPUT_CLS} />
          </div>
        </div>

        <div>
          <label htmlFor="subj-teacher" className={LABEL_CLS}>{t.subjects.fields.teacher}</label>
          <input id="subj-teacher" type="text" maxLength={LIMITS.teacher} value={teacher} onChange={(e) => setTeacher(e.target.value)} className={INPUT_CLS} />
        </div>

        {/* Color Swatches */}
        <div>
          <p className={LABEL_CLS}>{t.subjects.fields.color}</p>
          <div className="flex flex-wrap gap-2">
            {SUBJECT_COLORS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                aria-label={`Select color ${swatch}`}
                aria-pressed={color === swatch}
                className={`h-8 w-8 rounded-full border-2 transition-transform cursor-pointer ${
                  color === swatch ? 'scale-110 border-[var(--text-primary)]' : 'border-transparent'
                }`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </div>

        {/* Icon Picker */}
        <div>
          <p className={LABEL_CLS}>{t.subjects.fields.icon}</p>
          <div className="flex flex-wrap gap-2">
            {SUBJECT_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                onClick={() => setIcon(ic)}
                aria-label={`Select icon ${ic}`}
                aria-pressed={icon === ic}
                className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  icon === ic
                    ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SubjectIcon name={ic} className="h-4 w-4" />
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="subj-desc" className={LABEL_CLS}>{t.subjects.fields.description}</label>
          <textarea id="subj-desc" rows={2} maxLength={LIMITS.subjectDescription} value={description} onChange={(e) => setDescription(e.target.value)} className={INPUT_CLS} />
        </div>

        {/* Weekly Schedule */}
        <div className="border-t border-[var(--border-subtle)] pt-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-medium text-[var(--text-secondary)]">{t.subjects.fields.schedule}</p>
            <button type="button" onClick={addSlot} className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] hover:underline cursor-pointer">
              <Plus className="h-3.5 w-3.5" />
              <span>{t.subjects.fields.addSlot}</span>
            </button>
          </div>
          {schedule.length > 0 && (
            <div className="space-y-2">
              {schedule.map((slot) => (
                <div key={slot.id} className="grid grid-cols-6 items-center gap-2 sm:grid-cols-12">
                  <select
                    value={slot.day}
                    onChange={(e) =>
                      setSchedule((prev) => prev.map((s) => (s.id === slot.id ? { ...s, day: Number(e.target.value) } : s)))
                    }
                    className={`${SELECT_CLS} col-span-2 sm:col-span-3 px-2`}
                  >
                    {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                      <option key={d} value={d}>{formatWeekdayShort(d, lang)}</option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={slot.startTime}
                    onChange={(e) =>
                      setSchedule((prev) => prev.map((s) => (s.id === slot.id ? { ...s, startTime: e.target.value } : s)))
                    }
                    className={`${INPUT_CLS} col-span-2 sm:col-span-3 px-2`}
                  />
                  <input
                    type="time"
                    value={slot.endTime}
                    onChange={(e) =>
                      setSchedule((prev) => prev.map((s) => (s.id === slot.id ? { ...s, endTime: e.target.value } : s)))
                    }
                    className={`${INPUT_CLS} col-span-2 sm:col-span-3 px-2`}
                  />
                  <input
                    type="text"
                    value={slot.room}
                    placeholder={t.subjects.fields.room}
                    maxLength={40}
                    onChange={(e) =>
                      setSchedule((prev) => prev.map((s) => (s.id === slot.id ? { ...s, room: e.target.value } : s)))
                    }
                    className={`${INPUT_CLS} col-span-5 sm:col-span-2 px-2`}
                  />
                  <button
                    type="button"
                    onClick={() => setSchedule((prev) => prev.filter((s) => s.id !== slot.id))}
                    aria-label="Remove slot"
                    className="col-span-1 flex justify-center rounded p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>{t.common.cancel}</button>
          <button type="submit" disabled={saving} className={BTN_PRIMARY}>
            {saving ? t.common.saving : editingSubject ? t.common.save : t.common.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
