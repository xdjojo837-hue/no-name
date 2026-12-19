import { useMemo, useState } from 'react';
import { BarChart3, ExternalLink, FileSpreadsheet, Loader2 } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportStudySpaceToSheet, WorkspaceAuthError } from '../services/workspace';
import type { FocusSession, Subject, Task } from '../types/models';
import {
  computeCompletionTrend,
  computeSubjectBreakdowns,
  computeSummaryMetrics,
  computeWeeklyStudyHours,
} from '../utils/analytics';
import { formatMinutesHuman } from '../utils/dates';
import { BTN_PRIMARY, INPUT_CLS } from '../utils/ui';
import { extractSpreadsheetId, isSafeExternalUrl } from '../utils/validation';
import { EmptyState } from '../components/common/Primitives';

interface Props {
  tasks: Task[];
  subjects: Subject[];
  sessions: FocusSession[];
}

export function StatisticsPage({ tasks, subjects, sessions }: Props) {
  const { profile, workspaceToken, reconnectWorkspace, invalidateWorkspaceToken, lang, t } = useAuth();
  const { notify, confirm } = useToast();
  const timeZone = profile?.timezone;

  const [sheetInput, setSheetInput] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);

  const metrics = useMemo(
    () => computeSummaryMetrics(tasks, sessions, new Date(), timeZone),
    [tasks, sessions, timeZone],
  );
  const weeklyHours = useMemo(
    () => computeWeeklyStudyHours(sessions, lang, new Date(), timeZone),
    [sessions, lang, timeZone],
  );
  const trend = useMemo(
    () => computeCompletionTrend(tasks, lang, 14, new Date(), timeZone),
    [tasks, lang, timeZone],
  );
  const breakdown = useMemo(
    () => computeSubjectBreakdowns(subjects, tasks, sessions, t.common.noSubject),
    [subjects, tasks, sessions, t.common.noSubject],
  );

  const hasData = tasks.length > 0 || sessions.length > 0;
  const focusHoursStr = (metrics.totalFocusMinutes / 60).toFixed(1);

  const handleExportSheets = async () => {
    const existingId = sheetInput.trim() ? extractSpreadsheetId(sheetInput) : null;
    if (sheetInput.trim() && !existingId) {
      notify(
        lang === 'th' ? 'ลิงก์หรือ ID ของ Google Sheet ไม่ถูกต้อง' : 'Invalid Google Sheet URL or spreadsheet ID.',
        'error',
      );
      return;
    }
    if (!workspaceToken) {
      const ok = await reconnectWorkspace();
      if (!ok) {
        notify(t.auth.workspaceReconnectHint, 'info');
        return;
      }
    }
    const approved = await confirm({
      title: t.statistics.exportSheets,
      description: existingId
        ? lang === 'th'
          ? `อัปเดตสเปรดชีตที่มีอยู่ด้วย ${tasks.length} งาน และ ${sessions.length} เซสชันโฟกัสหรือไม่?`
          : `Update the target spreadsheet with ${tasks.length} assignments and ${sessions.length} focus sessions?`
        : lang === 'th'
          ? `สร้าง Google Sheet ใหม่ในบัญชีของคุณพร้อม ${tasks.length} งาน และ ${sessions.length} เซสชันโฟกัสหรือไม่?`
          : `Create a new Google Sheet in your account with ${tasks.length} assignments and ${sessions.length} focus sessions?`,
      confirmLabel: t.common.confirm,
      cancelLabel: t.common.cancel,
    });
    if (!approved) return;

    setExporting(true);
    try {
      const res = await exportStudySpaceToSheet({
        tasks,
        subjects,
        sessions,
        existingSpreadsheetId: existingId,
      });
      setExportedUrl(res.spreadsheetUrl);
      notify(lang === 'th' ? 'ส่งออกไปยัง Google Sheets แล้ว' : 'Exported to Google Sheets.', 'success');
    } catch (err) {
      if (err instanceof WorkspaceAuthError) invalidateWorkspaceToken();
      notify(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const tooltipStyle = {
    backgroundColor: 'var(--surface)',
    border: '1px solid var(--border)',
    borderRadius: '10px',
    fontSize: '12px',
    color: 'var(--text-primary)',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">{t.statistics.title}</h1>
      </div>

      {/* Google Sheets Export Bar */}
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="text"
            value={sheetInput}
            onChange={(e) => setSheetInput(e.target.value)}
            placeholder={t.statistics.sheetUrlPlaceholder}
            aria-label={t.statistics.sheetUrlPlaceholder}
            className={`${INPUT_CLS} min-w-0 flex-1`}
          />
          <button type="button" disabled={exporting} onClick={() => void handleExportSheets()} className={`${BTN_PRIMARY} shrink-0`}>
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
            <span>{exporting ? t.statistics.exporting : t.statistics.exportSheets}</span>
          </button>
        </div>
        {exportedUrl && isSafeExternalUrl(exportedUrl) && (
          <p className="text-xs text-[var(--success)]">
            <a href={exportedUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline">
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{lang === 'th' ? 'เปิด Google Sheet ที่ส่งออก' : 'Open exported Google Sheet'}</span>
            </a>
          </p>
        )}
      </section>

      {!hasData ? (
        <EmptyState
          icon={<BarChart3 className="h-8 w-8" />}
          title={t.statistics.emptyTitle}
          description={t.statistics.emptyDesc}
        />
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: t.statistics.completionRate, value: `${metrics.completionRate}%` },
              { label: t.statistics.onTimeRate, value: metrics.onTimeRate === null ? '—' : `${metrics.onTimeRate}%` },
              { label: t.statistics.focusHours, value: `${focusHoursStr}h` },
              { label: t.statistics.sessions, value: String(metrics.focusSessionCount) },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
                <p className="text-xs text-[var(--text-secondary)]">{kpi.label}</p>
                <p className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.statistics.weeklyHours}</h2>
              <div className="mt-4 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={weeklyHours}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={32} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar dataKey="hours" name={t.statistics.focusHours} fill="#8B6B52" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.statistics.completionTrend}</h2>
              <div className="mt-4 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} interval={2} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={28} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Area type="monotone" dataKey="due" name={lang === 'th' ? 'ครบกำหนด' : 'Due'} stroke="#B18B6A" fill="#B18B6A" fillOpacity={0.18} />
                    <Area type="monotone" dataKey="completed" name={t.home.completed} stroke="#3E7853" fill="#3E7853" fillOpacity={0.22} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.statistics.bySubject}</h2>
              <div className="mt-4 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={breakdown.slice(0, 8)} layout="vertical" margin={{ left: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 12, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar dataKey="totalTasks" name={t.home.total} radius={[0, 6, 6, 0]}>
                      {breakdown.slice(0, 8).map((entry) => (
                        <Cell key={entry.subjectId || 'none'} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.statistics.focusBySubject}</h2>
              <div className="mt-4 h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={breakdown.slice(0, 8)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={36} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar dataKey="focusMinutes" name={lang === 'th' ? 'นาที' : 'Minutes'} radius={[6, 6, 0, 0]}>
                      {breakdown.slice(0, 8).map((entry) => (
                        <Cell key={entry.subjectId || 'none'} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Breakdown Table */}
          {breakdown.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <div className="border-b border-[var(--border-subtle)] px-5 py-4">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t.statistics.subjectTable}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/35 text-xs text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-5 py-3 font-medium">{t.tasks.fields.subject}</th>
                      <th className="px-4 py-3 font-medium text-right">{t.home.total}</th>
                      <th className="px-4 py-3 font-medium text-right">{t.home.completed}</th>
                      <th className="px-4 py-3 font-medium text-right">{t.statistics.completionRate}</th>
                      <th className="px-5 py-3 font-medium text-right">{t.subjects.studyTime}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {breakdown.map((row) => (
                      <tr key={row.subjectId || 'none'}>
                        <td className="px-5 py-3 font-medium text-[var(--text-primary)]">
                          <span className="inline-flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: row.color }} />
                            <span>{row.name}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-[var(--text-secondary)]">{row.totalTasks}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-[var(--text-secondary)]">{row.completedTasks}</td>
                        <td className="px-4 py-3 text-right tabular-nums font-medium text-[var(--text-primary)]">{row.completionRate}%</td>
                        <td className="px-5 py-3 text-right tabular-nums text-[var(--text-secondary)]">{formatMinutesHuman(row.focusMinutes, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
