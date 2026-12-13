import { useEffect, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Award,
  BarChart3,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  FileText,
  Landmark,
  Lock,
  MessageSquareText,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlock,
  Users,
  Zap,
} from 'lucide-react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { extractAsaasInfo } from '@/lib/asaas';
import { centsToBRL } from '@/lib/finance';
import { getMyOfficeId, listOfficeMemberProfiles, type OfficeMemberProfile } from '@/lib/officeContext';
import { getMyOfficeRole } from '@/lib/roles';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';
import { cn } from '@/ui/utils/cn';
import { Card } from '@/ui/widgets/Card';

type WeeklyMetrics = {
  deadlinesMet: number;
  attendancesPerformed: number;
  piecesDrafted: number;
  diligencesMeetings: number;
  blockers: string;
};

type WeeklyReportRow = {
  id: string;
  user_id: string;
  week_start: string;
  week_end: string;
  petitions_filed: number;
  hearings_attended: number;
  clients_served: number;
  notes: string | null;
  status: 'draft' | 'submitted' | string;
  metrics?: Record<string, unknown> | null;
};

type OfficeMemberRow = {
  user_id: string;
  role: string;
};

type TeamWeeklyStatus = {
  user_id: string;
  role: string;
  name: string;
  email: string | null;
  report: WeeklyReportRow | null;
};

type ReportDisplayStatus = 'draft' | 'submitted' | 'missing';

type TaskScoreMember = {
  userId: string;
  name: string;
  role: string;
  score: number;
  petitionsCount: number;
  tasksDoneCount: number;
  tasksOverdue: number;
  slaPercent: number;
  activeCases: number;
  agendaCommitments: number;
  agendaDeadlines: number;
  docsUploaded: number;
};

type AccountRevenueRow = {
  accountLabel: string;
  paidCents: number;
  plannedCents: number;
  overdueCount: number;
  txCount: number;
};

type TaskScoreSnapshot = {
  members: TaskScoreMember[];
  revenueByAccount: AccountRevenueRow[];
  totalScore: number;
  totalTasksDone: number;
  totalOverdue: number;
  avgSlaPercent: number;
};

const REPORT_COLUMNS = '*';

function createEmptyMetrics(): WeeklyMetrics {
  return {
    deadlinesMet: 0,
    attendancesPerformed: 0,
    piecesDrafted: 0,
    diligencesMeetings: 0,
    blockers: '',
  };
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function normalizeRole(role: string | null | undefined) {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'owner' || normalized === 'administrator') return 'admin';
  return normalized;
}

function toRoleLabel(role: string) {
  switch (normalizeRole(role)) {
    case 'admin':
      return 'Gestor';
    case 'lawyer':
      return 'Advogado(a)';
    case 'assistant':
      return 'Assistente';
    case 'staff':
      return 'Operacional';
    default:
      return 'Colaborador';
  }
}

function startOfWeek(date: Date) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function addDays(date: Date, amount: number) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + amount);
  return copy;
}

function toDateInput(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateInput(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year || 0, (month || 1) - 1, day || 1);
}

function formatWeekRange(start: string, end: string) {
  const startDate = new Date(`${start}T00:00:00`);
  const endDate = new Date(`${end}T00:00:00`);
  return `${startDate.toLocaleDateString('pt-BR')} ate ${endDate.toLocaleDateString('pt-BR')}`;
}

function normalizeWeekStart(value: string) {
  return toDateInput(startOfWeek(parseDateInput(value)));
}

function badgeClass(status: ReportDisplayStatus) {
  if (status === 'submitted') return 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200';
  if (status === 'draft') return 'border-amber-300/30 bg-amber-300/10 text-amber-100';
  return 'border-red-400/30 bg-red-400/10 text-red-200';
}

function statusLabel(status: ReportDisplayStatus) {
  if (status === 'submitted') return 'Enviado';
  if (status === 'draft') return 'Rascunho';
  return 'Devendo';
}

function toSafeNumber(value: unknown) {
  const numberValue = Number(value || 0);
  return Number.isFinite(numberValue) ? Math.max(0, numberValue) : 0;
}

function extractMetrics(report: WeeklyReportRow | null | undefined): WeeklyMetrics {
  const raw = report?.metrics && typeof report.metrics === 'object' ? report.metrics : {};
  const metrics = raw as Record<string, unknown>;

  return {
    deadlinesMet: toSafeNumber(metrics.deadlinesMet),
    attendancesPerformed: toSafeNumber(metrics.attendancesPerformed ?? report?.clients_served),
    piecesDrafted: toSafeNumber(metrics.piecesDrafted ?? report?.petitions_filed),
    diligencesMeetings: toSafeNumber(metrics.diligencesMeetings ?? report?.hearings_attended),
    blockers: typeof metrics.blockers === 'string' ? metrics.blockers : report?.notes || '',
  };
}

function getOutputScore(metrics: WeeklyMetrics) {
  return metrics.deadlinesMet + metrics.attendancesPerformed + metrics.piecesDrafted + metrics.diligencesMeetings;
}

function isMetricsColumnMissing(message: string) {
  const normalized = message.toLowerCase();
  return normalized.includes('metrics') && normalized.includes('does not exist');
}

function NumberCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: number | string;
  tone?: 'gold' | 'emerald' | 'sky';
}) {
  const toneClass =
    tone === 'emerald'
      ? 'from-emerald-400/15 to-white/5 border-emerald-400/20'
      : tone === 'sky'
        ? 'from-sky-400/15 to-white/5 border-sky-400/20'
        : 'from-amber-400/15 to-white/5 border-amber-300/20';

  return (
    <Card className={cn('bg-gradient-to-br', toneClass)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-white/50">{label}</div>
          <div className="mt-3 text-3xl font-semibold text-white">{value}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
          <Icon className="h-5 w-5 text-amber-300" />
        </div>
      </div>
    </Card>
  );
}

function MetricInputCard({
  icon: Icon,
  label,
  helper,
  value,
  onChange,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  helper: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-semibold text-white">{label}</div>
          <div className="mt-1 text-xs text-white/55">{helper}</div>
        </div>
        <div className="rounded-xl border border-white/10 bg-white/5 p-2">
          <Icon className="h-4 w-4 text-amber-300" />
        </div>
      </div>

      <input
        type="number"
        min={0}
        inputMode="numeric"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Math.max(0, Number(event.target.value || 0)))}
        className="mt-4 w-full rounded-2xl border border-white/10 bg-neutral-950/70 px-3 py-2.5 text-base text-white outline-none transition focus:border-amber-300/40 disabled:cursor-not-allowed disabled:opacity-60"
      />
    </label>
  );
}

function ChecklistItem({ done, title, hint }: { done: boolean; title: string; hint: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-3">
      <div className={cn('mt-0.5 rounded-full p-1', done ? 'bg-emerald-400/15 text-emerald-300' : 'bg-white/10 text-white/40')}>
        <CheckCircle2 className="h-4 w-4" />
      </div>
      <div>
        <div className="text-sm font-medium text-white">{title}</div>
        <div className="text-xs text-white/55">{hint}</div>
      </div>
    </div>
  );
}

export function ProductivityPage() {
  const [role, setRole] = useState('');
  const [userId, setUserId] = useState('');
  const [officeId, setOfficeId] = useState<string | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [myLoading, setMyLoading] = useState(false);
  const [teamLoading, setTeamLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [managerTab, setManagerTab] = useState<'mine' | 'team' | 'taskscore'>('team');
  const [tsPeriod, setTsPeriod] = useState<'7d' | '30d' | 'month'>('month');
  const [tsLoading, setTsLoading] = useState(false);
  const [tsSnapshot, setTsSnapshot] = useState<TaskScoreSnapshot | null>(null);

  const [selectedWeekStart, setSelectedWeekStart] = useState(() => toDateInput(startOfWeek(new Date())));
  const [currentReportId, setCurrentReportId] = useState<string | null>(null);
  const [form, setForm] = useState<WeeklyMetrics>(() => createEmptyMetrics());
  const [currentStatus, setCurrentStatus] = useState<'draft' | 'submitted'>('draft');
  const [history, setHistory] = useState<WeeklyReportRow[]>([]);
  const [teamRows, setTeamRows] = useState<TeamWeeklyStatus[]>([]);

  const selectedWeekEnd = useMemo(() => toDateInput(addDays(parseDateInput(selectedWeekStart), 6)), [selectedWeekStart]);
  const isManager = role === 'admin';
  const isLocked = currentStatus === 'submitted';

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        setBootLoading(true);
        setError(null);

        const [user, roleNow, officeNow] = await Promise.all([
          getAuthedUser(),
          getMyOfficeRole().catch(() => ''),
          getMyOfficeId().catch(() => null),
        ]);

        if (!alive) return;
        setUserId(user.id);
        setRole(normalizeRole(roleNow));
        setOfficeId(officeNow);
        setBootLoading(false);
      } catch (err: unknown) {
        if (!alive) return;
        setError(getErrorMessage(err, 'Nao foi possivel carregar o modulo de produtividade.'));
        setBootLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (isManager) {
      setManagerTab('team');
    }
  }, [isManager]);

  async function loadTaskScore(period: '7d' | '30d' | 'month', oid: string) {
    setTsLoading(true);
    try {
      const sb = requireSupabase();
      const now = new Date();
      let startDateObj: Date;
      if (period === '7d') {
        startDateObj = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      } else if (period === '30d') {
        startDateObj = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      } else {
        startDateObj = new Date(now.getFullYear(), now.getMonth(), 1);
      }
      const startIso = startDateObj.toISOString();
      const startYmd = startIso.slice(0, 10);
      const todayYmd = now.toISOString().slice(0, 10);

      const [membersRes, profiles, tasksRes, casesRes, agendaRes, docsRes, finRes] = await Promise.all([
        sb.from('office_members').select('user_id,role').eq('office_id', oid).limit(100),
        listOfficeMemberProfiles(oid).catch(() => [] as OfficeMemberProfile[]),
        sb.from('tasks').select('id,title,assigned_to_user_id,status_v2,done_at,due_at').limit(3000),
        sb.from('cases').select('id,responsible_user_id,status').eq('office_id', oid).limit(2000),
        sb.from('agenda_items').select('id,kind,responsible_user_id,starts_at,due_date,status').eq('office_id', oid).limit(2000),
        sb.from('documents').select('id,user_id,created_at').gte('created_at', startIso).limit(2000),
        sb.from('finance_transactions').select('id,type,status,amount_cents,occurred_on,due_date,notes').eq('office_id', oid).limit(2000),
      ]);

      const profMap = new Map<string, OfficeMemberProfile>(profiles.map((p) => [p.user_id, p]));
      const memberRows = (membersRes.data || []) as OfficeMemberRow[];
      const allTasks = (tasksRes.data || []) as any[];
      const allCases = (casesRes.data || []) as any[];
      const allAgenda = (agendaRes.data || []) as any[];
      const periodDocs = (docsRes.data || []) as any[];
      const allFin = (finRes.data || []) as any[];

      const pieceRegex = /peti[cç]|recurso|contesta[cç]|contrato|minuta|parecer|inicial/i;
      const nowMs = now.getTime();
      const startMs = startDateObj.getTime();

      const scoredMembers: TaskScoreMember[] = memberRows.map((m) => {
        const prof = profMap.get(m.user_id);
        const name = prof?.display_name || prof?.email || 'Colaborador';

        const myTasks = allTasks.filter((t) => t.assigned_to_user_id === m.user_id);
        const doneInPeriod = myTasks.filter((t) => {
          if (String(t.status_v2 || '').toLowerCase() !== 'done') return false;
          if (!t.done_at) return true;
          return new Date(t.done_at).getTime() >= startMs;
        });

        let petitionsCount = 0;
        let otherTasksCount = 0;
        let doneOnTime = 0;

        for (const t of doneInPeriod) {
          if (pieceRegex.test(String(t.title || ''))) {
            petitionsCount += 1;
          } else {
            otherTasksCount += 1;
          }
          if (!t.due_at || !t.done_at || new Date(t.done_at).getTime() <= new Date(t.due_at).getTime()) {
            doneOnTime += 1;
          }
        }

        const tasksOverdue = myTasks.filter((t) => {
          const st = String(t.status_v2 || '').toLowerCase();
          return st !== 'done' && st !== 'cancelled' && t.due_at && new Date(t.due_at).getTime() < nowMs;
        }).length;

        const slaBase = doneInPeriod.length + tasksOverdue;
        const slaPercent = slaBase > 0 ? Math.round((doneOnTime / slaBase) * 100) : 100;

        const activeCases = allCases.filter(
          (c) =>
            c.responsible_user_id === m.user_id &&
            !['arquivado', 'encerrado', 'closed'].includes(String(c.status || '').toLowerCase()),
        ).length;

        const agendaCommitments = allAgenda.filter(
          (a) =>
            a.responsible_user_id === m.user_id &&
            a.kind === 'commitment' &&
            a.starts_at &&
            String(a.starts_at).slice(0, 10) >= startYmd,
        ).length;

        const agendaDeadlines = allAgenda.filter(
          (a) =>
            a.responsible_user_id === m.user_id &&
            a.kind === 'deadline' &&
            String(a.status || '').toLowerCase() === 'done' &&
            a.due_date &&
            a.due_date >= startYmd,
        ).length;

        const docsUploaded = periodDocs.filter((d) => d.user_id === m.user_id).length;

        const score =
          petitionsCount * 35 +
          otherTasksCount * 15 +
          agendaCommitments * 30 +
          agendaDeadlines * 25 +
          docsUploaded * 10;

        return {
          userId: m.user_id,
          name,
          role: m.role,
          score,
          petitionsCount,
          tasksDoneCount: doneInPeriod.length,
          tasksOverdue,
          slaPercent,
          activeCases,
          agendaCommitments,
          agendaDeadlines,
          docsUploaded,
        };
      });

      scoredMembers.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'pt-BR'));

      const accMap = new Map<string, AccountRevenueRow>();
      for (const tx of allFin) {
        if (tx.type !== 'income' || tx.status === 'cancelled') continue;
        const info = extractAsaasInfo(tx.notes);
        const label = info.accountLabel || (info.isAsaas ? 'Asaas (Principal)' : 'Lançamento Direto / PDV');
        if (!accMap.has(label)) {
          accMap.set(label, { accountLabel: label, paidCents: 0, plannedCents: 0, overdueCount: 0, txCount: 0 });
        }
        const entry = accMap.get(label)!;
        entry.txCount += 1;
        const cents = Number(tx.amount_cents || 0);
        if (tx.status === 'paid') {
          entry.paidCents += cents;
        } else {
          entry.plannedCents += cents;
          if (tx.due_date && tx.due_date < todayYmd) {
            entry.overdueCount += 1;
          }
        }
      }

      const revenueByAccount = Array.from(accMap.values()).sort(
        (a, b) => b.paidCents + b.plannedCents - (a.paidCents + a.plannedCents),
      );

      const totalScore = scoredMembers.reduce((s, m) => s + m.score, 0);
      const totalTasksDone = scoredMembers.reduce((s, m) => s + m.tasksDoneCount, 0);
      const totalOverdue = scoredMembers.reduce((s, m) => s + m.tasksOverdue, 0);
      const avgSlaPercent = scoredMembers.length
        ? Math.round(scoredMembers.reduce((s, m) => s + m.slaPercent, 0) / scoredMembers.length)
        : 100;

      setTsSnapshot({
        members: scoredMembers,
        revenueByAccount,
        totalScore,
        totalTasksDone,
        totalOverdue,
        avgSlaPercent,
      });
    } catch {
      // keep silent if analytics query fails partially
    } finally {
      setTsLoading(false);
    }
  }

  useEffect(() => {
    if (!officeId) return;
    void loadTaskScore(tsPeriod, officeId);
  }, [officeId, tsPeriod]);

  useEffect(() => {
    if (!userId) return;

    let alive = true;

    async function loadMyReports() {
      setMyLoading(true);
      setError(null);
      setSuccessMessage(null);

      try {
        const sb = requireSupabase();
        await getAuthedUser();

        const [currentRes, historyRes] = await Promise.all([
          sb
            .from('weekly_reports')
            .select(REPORT_COLUMNS)
            .eq('user_id', userId)
            .eq('week_start', selectedWeekStart)
            .order('week_end', { ascending: false })
            .limit(1),
          sb
            .from('weekly_reports')
            .select(REPORT_COLUMNS)
            .eq('user_id', userId)
            .order('week_start', { ascending: false })
            .limit(24),
        ]);

        if (currentRes.error) throw new Error(currentRes.error.message);
        if (historyRes.error) throw new Error(historyRes.error.message);
        if (!alive) return;

        const current = ((currentRes.data || []) as WeeklyReportRow[])[0] || null;
        const rows = (historyRes.data || []) as WeeklyReportRow[];

        setHistory(rows);
        setCurrentReportId(current?.id || null);
        setForm(extractMetrics(current));
        setCurrentStatus(current?.status === 'submitted' ? 'submitted' : 'draft');
      } catch (err: unknown) {
        if (!alive) return;
        setError(getErrorMessage(err, 'Nao foi possivel carregar seus relatorios semanais.'));
      } finally {
        if (alive) setMyLoading(false);
      }
    }

    void loadMyReports();
    return () => {
      alive = false;
    };
  }, [selectedWeekStart, userId]);

  useEffect(() => {
    if (!isManager || !officeId) return;

    const officeIdNow = officeId;
    let alive = true;

    async function loadTeamReports() {
      setTeamLoading(true);
      setError(null);

      try {
        const sb = requireSupabase();
        await getAuthedUser();

        const { data: membersData, error: membersError } = await sb
          .from('office_members')
          .select('user_id,role')
          .eq('office_id', officeId)
          .limit(500);

        if (membersError) throw new Error(membersError.message);

        const officeMembers = (membersData || []) as OfficeMemberRow[];
        const profiles = await listOfficeMemberProfiles(officeIdNow);
        const profilesMap = new Map<string, OfficeMemberProfile>(profiles.map((profile) => [profile.user_id, profile]));

        // Inclui todos os membros do escritório (inclusive gestores/admins que também preenchem produtividade)
        const reportingMembers = officeMembers.length > 0 ? officeMembers : [];

        const memberIds = Array.from(new Set(reportingMembers.map((member) => member.user_id).filter(Boolean)));

        let reportRows: WeeklyReportRow[] = [];
        if (memberIds.length) {
          const { data: reportsData, error: reportsError } = await sb
            .from('weekly_reports')
            .select(REPORT_COLUMNS)
            .in('user_id', memberIds)
            .eq('week_start', selectedWeekStart);

          if (reportsError) throw new Error(reportsError.message);
          reportRows = (reportsData || []) as WeeklyReportRow[];
        }

        const reportMap = new Map<string, WeeklyReportRow>();
        for (const report of reportRows) {
          const existing = reportMap.get(report.user_id);
          if (!existing || (existing.status !== 'submitted' && report.status === 'submitted')) {
            reportMap.set(report.user_id, report);
          }
        }

        const rows = reportingMembers
          .map((member) => {
            const profile = profilesMap.get(member.user_id);
            return {
              user_id: member.user_id,
              role: normalizeRole(member.role),
              name: profile?.display_name || profile?.email?.split('@')[0] || 'Colaborador',
              email: profile?.email || null,
              report: reportMap.get(member.user_id) || null,
            } satisfies TeamWeeklyStatus;
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

        if (!alive) return;
        setTeamRows(rows);
      } catch (err: unknown) {
        if (!alive) return;
        setError(getErrorMessage(err, 'Nao foi possivel carregar o painel gerencial da equipe.'));
      } finally {
        if (alive) setTeamLoading(false);
      }
    }

    void loadTeamReports();
    return () => {
      alive = false;
    };
  }, [isManager, officeId, selectedWeekStart]);

  async function saveReport(status: 'draft' | 'submitted') {
    if (!userId) return;

    setSaving(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const sb = requireSupabase();
      await getAuthedUser();

      const basePayload = {
        user_id: userId,
        week_start: selectedWeekStart,
        week_end: selectedWeekEnd,
        petitions_filed: form.piecesDrafted,
        hearings_attended: form.diligencesMeetings,
        clients_served: form.attendancesPerformed,
        notes: form.blockers.trim() || null,
        status,
      };

      const payload: typeof basePayload & { metrics?: Record<string, unknown> } = {
        ...basePayload,
        metrics: {
          deadlinesMet: form.deadlinesMet,
          attendancesPerformed: form.attendancesPerformed,
          piecesDrafted: form.piecesDrafted,
          diligencesMeetings: form.diligencesMeetings,
          blockers: form.blockers.trim(),
        },
      };

      if (currentReportId) {
        let { error: updateError } = await sb.from('weekly_reports').update(payload).eq('id', currentReportId);

        if (updateError && isMetricsColumnMissing(updateError.message)) {
          ({ error: updateError } = await sb.from('weekly_reports').update(basePayload).eq('id', currentReportId));
        }

        if (updateError) throw new Error(updateError.message);
      } else {
        let { error: insertError } = await sb.from('weekly_reports').insert(payload);

        if (insertError && isMetricsColumnMissing(insertError.message)) {
          ({ error: insertError } = await sb.from('weekly_reports').insert(basePayload));
        }

        if (insertError) throw new Error(insertError.message);
      }

      setCurrentStatus(status);
      setSuccessMessage(status === 'submitted' ? 'Relatório enviado com sucesso!' : 'Rascunho salvo com sucesso.');

      const { data: latestRows, error: latestError } = await sb
        .from('weekly_reports')
        .select(REPORT_COLUMNS)
        .eq('user_id', userId)
        .order('week_start', { ascending: false })
        .limit(24);

      if (latestError) throw new Error(latestError.message);

      const latest = (latestRows || []) as WeeklyReportRow[];
      const current = latest.find((report) => report.week_start === selectedWeekStart) || null;
      setHistory(latest);
      setCurrentReportId(current?.id || null);
      setForm(extractMetrics(current));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Nao foi possivel salvar o relatorio semanal.'));
    } finally {
      setSaving(false);
    }
  }

  function updateMetric<K extends keyof WeeklyMetrics>(key: K, value: WeeklyMetrics[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  const [autoFilling, setAutoFilling] = useState(false);

  async function autoFillFromCrmData() {
    if (!userId || isLocked) return;
    setAutoFilling(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const sb = requireSupabase();
      await getAuthedUser();

      const startIso = `${selectedWeekStart}T00:00:00.000Z`;
      const endIso = `${selectedWeekEnd}T23:59:59.999Z`;

      const [tasksRes, agendaRes, docsRes] = await Promise.all([
        sb
          .from('tasks')
          .select('id,title,status_v2,done_at,due_at')
          .eq('assigned_to_user_id', userId)
          .gte('done_at', startIso)
          .lte('done_at', endIso),
        sb
          .from('agenda_items')
          .select('id,kind,title,starts_at,due_date,status')
          .eq('responsible_user_id', userId),
        sb
          .from('documents')
          .select('id,kind,title,created_at')
          .eq('user_id', userId)
          .gte('created_at', startIso)
          .lte('created_at', endIso),
      ]);

      const doneTasks = (tasksRes.data || []) as any[];
      const allAgenda = (agendaRes.data || []) as any[];
      const weekDocs = (docsRes.data || []) as any[];

      const agendaDeadlinesInWeek = allAgenda.filter(
        (a) => a.kind === 'deadline' && a.due_date && a.due_date >= selectedWeekStart && a.due_date <= selectedWeekEnd,
      );
      const agendaCommitmentsInWeek = allAgenda.filter((a) => {
        if (a.kind !== 'commitment' || !a.starts_at) return false;
        const d = String(a.starts_at).slice(0, 10);
        return d >= selectedWeekStart && d <= selectedWeekEnd;
      });

      const computedDeadlines = doneTasks.length + agendaDeadlinesInWeek.length;
      const computedPieces =
        weekDocs.length +
        doneTasks.filter((t) => /peti[cç][aã]o|pe[cç]a|minuta|contrato|recurso|contesta[cç][aã]o|manifesta[cç][aã]o/i.test(String(t.title || ''))).length;
      const computedDiligences = agendaCommitmentsInWeek.length;
      const computedAttendances =
        agendaCommitmentsInWeek.filter((a) => /atendimento|reuni[aã]o|consulta|cliente/i.test(String(a.title || ''))).length ||
        doneTasks.filter((t) => /atendimento|cliente|retorno|triagem/i.test(String(t.title || ''))).length;

      setForm((prev) => ({
        ...prev,
        deadlinesMet: Math.max(prev.deadlinesMet, computedDeadlines),
        attendancesPerformed: Math.max(prev.attendancesPerformed, computedAttendances),
        piecesDrafted: Math.max(prev.piecesDrafted, computedPieces),
        diligencesMeetings: Math.max(prev.diligencesMeetings, computedDiligences),
      }));

      setSuccessMessage(
        `Dados sincronizados com o CRM na semana (${doneTasks.length} tarefas concluídas, ${agendaCommitmentsInWeek.length} compromissos na agenda e ${weekDocs.length} documentos gerados).`,
      );
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Não foi possível calcular automaticamente a produção da semana.'));
    } finally {
      setAutoFilling(false);
    }
  }

  function exportTeamCsv() {
    if (!rankedTeamRows.length) return;
    const headers = ['Colaborador', 'E-mail', 'Cargo', 'Score Total', 'Prazos', 'Atendimentos', 'Peças', 'Diligências', 'Status', 'Observações'];
    const csvLines = rankedTeamRows.map((r) =>
      [
        `"${(r.name || '').replace(/"/g, '""')}"`,
        `"${(r.email || '').replace(/"/g, '""')}"`,
        `"${toRoleLabel(r.role)}"`,
        r.score,
        r.metrics.deadlinesMet,
        r.metrics.attendancesPerformed,
        r.metrics.piecesDrafted,
        r.metrics.diligencesMeetings,
        `"${statusLabel(r.reportStatus)}"`,
        `"${(r.metrics.blockers || '').replace(/"/g, '""').replace(/\r?\n/g, ' | ')}"`,
      ].join(','),
    );
    const csvContent = '\uFEFF' + [headers.join(','), ...csvLines].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `produtividade_equipe_${selectedWeekStart}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function appendNoteTemplate(template: string) {
    if (isLocked || saving) return;
    setForm((current) => ({
      ...current,
      blockers: current.blockers.trim() ? `${current.blockers.replace(/\s+$/, '')}\n${template}` : template,
    }));
  }

  const checklistProgress = useMemo(() => {
    const completedItems = [
      form.deadlinesMet > 0,
      form.attendancesPerformed > 0,
      form.piecesDrafted > 0,
      form.diligencesMeetings > 0,
      form.blockers.trim().length > 0,
    ].filter(Boolean).length;

    return {
      completedItems,
      totalItems: 5,
      percentage: Math.round((completedItems / 5) * 100),
    };
  }, [form]);

  const rankedTeamRows = useMemo(() => {
    return teamRows
      .map((row) => {
        const metrics = extractMetrics(row.report);
        const reportStatus: ReportDisplayStatus =
          row.report?.status === 'submitted' ? 'submitted' : row.report?.status === 'draft' ? 'draft' : 'missing';

        return {
          ...row,
          metrics,
          score: getOutputScore(metrics),
          reportStatus,
        };
      })
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.name.localeCompare(b.name, 'pt-BR');
      });
  }, [teamRows]);

  const teamSummary = useMemo(() => {
    const submitted = rankedTeamRows.filter((row) => row.reportStatus === 'submitted');
    const draft = rankedTeamRows.filter((row) => row.reportStatus === 'draft');
    const missing = rankedTeamRows.filter((row) => row.reportStatus === 'missing');

    return {
      submittedCount: submitted.length,
      draftCount: draft.length,
      missingCount: missing.length,
      deadlines: submitted.reduce((sum, row) => sum + row.metrics.deadlinesMet, 0),
      attendances: submitted.reduce((sum, row) => sum + row.metrics.attendancesPerformed, 0),
      pieces: submitted.reduce((sum, row) => sum + row.metrics.piecesDrafted, 0),
      diligences: submitted.reduce((sum, row) => sum + row.metrics.diligencesMeetings, 0),
    };
  }, [rankedTeamRows]);

  const topPerformers = rankedTeamRows.filter((row) => row.score > 0).slice(0, 3);

  const myContent = (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <NumberCard icon={ShieldCheck} label="Prazos cumpridos" value={form.deadlinesMet} tone="gold" />
        <NumberCard icon={Users} label="Atendimentos" value={form.attendancesPerformed} tone="emerald" />
        <NumberCard icon={FileText} label="Pecas redigidas" value={form.piecesDrafted} tone="sky" />
        <NumberCard icon={Clock3} label="Diligencias / reunioes" value={form.diligencesMeetings} tone="gold" />
      </div>

      <Card className="border-amber-300/20 bg-gradient-to-br from-amber-400/10 to-white/5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-white">Checklist diario / semanal do colaborador</div>
            <div className="mt-1 text-xs text-white/60">
              Lance a producao da semana ou puxe automaticamente das suas tarefas, agenda e documentos do CRM.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isLocked ? (
              <button
                type="button"
                onClick={() => void autoFillFromCrmData()}
                disabled={autoFilling || saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-400/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-400/25 disabled:opacity-50"
              >
                <Zap className={`h-3.5 w-3.5 ${autoFilling ? 'animate-spin' : ''}`} strokeWidth={1.75} />
                {autoFilling ? 'Calculando do CRM...' : 'Puxar Produção Real do CRM'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void saveReport('draft')}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/15"
              >
                <Unlock className="h-3.5 w-3.5 text-amber-300" />
                Reabrir para Edição
              </button>
            )}
            <span className={cn('inline-flex rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide', badgeClass(currentStatus))}>
              {statusLabel(currentStatus)}
            </span>
          </div>
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-[1.45fr_0.9fr]">
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <MetricInputCard
                icon={ShieldCheck}
                label="Prazos cumpridos"
                helper="Total de prazos entregues sem pendencia nesta semana."
                value={form.deadlinesMet}
                disabled={isLocked || saving}
                onChange={(value) => updateMetric('deadlinesMet', value)}
              />
              <MetricInputCard
                icon={Users}
                label="Atendimentos realizados"
                helper="Reunioes, retornos e atendimentos concluidos."
                value={form.attendancesPerformed}
                disabled={isLocked || saving}
                onChange={(value) => updateMetric('attendancesPerformed', value)}
              />
              <MetricInputCard
                icon={FileText}
                label="Pecas redigidas"
                helper="Minutas, manifestacoes, contratos e peticoes."
                value={form.piecesDrafted}
                disabled={isLocked || saving}
                onChange={(value) => updateMetric('piecesDrafted', value)}
              />
              <MetricInputCard
                icon={Clock3}
                label="Diligencias / reunioes"
                helper="Audiencias, diligencias externas e alinhamentos."
                value={form.diligencesMeetings}
                disabled={isLocked || saving}
                onChange={(value) => updateMetric('diligencesMeetings', value)}
              />
            </div>

            <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Observacoes / bloqueios</div>
                  <div className="mt-1 text-xs text-white/55">Use o campo abaixo para relatar gargalos, riscos ou proximos passos.</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2">
                  <MessageSquareText className="h-4 w-4 text-amber-300" />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isLocked || saving}
                  onClick={() => appendNoteTemplate('• Entregas concluidas:\n')}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  + Entregas
                </button>
                <button
                  type="button"
                  disabled={isLocked || saving}
                  onClick={() => appendNoteTemplate('• Bloqueios identificados:\n')}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  + Bloqueios
                </button>
                <button
                  type="button"
                  disabled={isLocked || saving}
                  onClick={() => appendNoteTemplate('• Proximos passos:\n')}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  + Proximos passos
                </button>
              </div>

              <textarea
                className="mt-3 min-h-[160px] w-full rounded-2xl border border-white/10 bg-neutral-950/70 px-3 py-3 text-sm text-white outline-none transition focus:border-amber-300/40 disabled:cursor-not-allowed disabled:opacity-60"
                value={form.blockers}
                disabled={isLocked || saving}
                onChange={(event) => updateMetric('blockers', event.target.value)}
                placeholder="Ex.: atraso de documento do cliente, dependencia do forum, demanda urgente da semana, alinhamentos necessarios."
              />
            </div>
          </div>

          <div className="space-y-4">
            <Card className="border-white/10 bg-white/5">
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/55">Checklist antes do envio</div>
              <div className="mt-3 space-y-3">
                <ChecklistItem done={form.deadlinesMet > 0} title="Prazos registrados" hint="Confirme os prazos realmente cumpridos na semana." />
                <ChecklistItem done={form.attendancesPerformed > 0} title="Atendimentos contabilizados" hint="Lance os retornos e reunioes concluidos." />
                <ChecklistItem done={form.piecesDrafted > 0} title="Pecas documentadas" hint="Informe a producao juridica realizada." />
                <ChecklistItem done={form.blockers.trim().length > 0} title="Bloqueios sinalizados" hint="Avise o gestor sobre travas ou riscos relevantes." />
              </div>
            </Card>

            <Card className="border-emerald-400/20 bg-gradient-to-br from-emerald-400/10 to-transparent">
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/55">Progresso do checklist</div>
              <div className="mt-3 flex items-end justify-between gap-3">
                <div>
                  <div className="text-3xl font-semibold text-white">{checklistProgress.percentage}%</div>
                  <div className="text-xs text-white/60">{checklistProgress.completedItems} de {checklistProgress.totalItems} itens preenchidos</div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/80">
                  Score: <strong>{getOutputScore(form)}</strong>
                </div>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-emerald-300 via-amber-300 to-sky-300" style={{ width: `${checklistProgress.percentage}%` }} />
              </div>
            </Card>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void saveReport('draft')}
            disabled={saving || isLocked}
            className="btn-ghost disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && !isLocked ? 'Salvando...' : 'Salvar como Rascunho'}
          </button>

          <button
            type="button"
            onClick={() => {
              if (window.confirm('Tem certeza? Apos enviar, a edicao desta semana sera bloqueada.')) {
                void saveReport('submitted');
              }
            }}
            disabled={saving || isLocked}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60',
              isLocked ? 'bg-emerald-500 text-white' : 'bg-amber-400 text-neutral-950 hover:bg-amber-300',
            )}
          >
            {isLocked ? <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} /> : <Send className="h-4 w-4" strokeWidth={1.75} />}
            {isLocked ? 'Relatório Enviado' : saving ? 'Enviando...' : 'Enviar Relatório Final'}
          </button>
        </div>

        {isLocked ? (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
            <Lock className="mt-0.5 h-4 w-4" />
            <div>
              <div className="font-semibold">Relatorio final enviado com sucesso.</div>
              <div className="text-emerald-100/80">Os campos ficaram bloqueados para manter a integridade do fechamento semanal.</div>
            </div>
          </div>
        ) : null}
      </Card>

      <Card>
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-amber-300" />
          <div className="text-sm font-semibold text-white">Historico semanal</div>
        </div>
        <div className="mt-1 text-xs text-white/60">Clique em uma semana passada para revisar um rascunho ou consultar um envio final.</div>

        <div className="mt-4 grid gap-3">
          {history.length === 0 ? <div className="text-sm text-white/60">Nenhum relatorio semanal encontrado ainda.</div> : null}
          {history.map((report) => {
            const metrics = extractMetrics(report);
            const status = report.status === 'submitted' ? 'submitted' : 'draft';
            return (
              <button
                key={report.id}
                type="button"
                onClick={() => setSelectedWeekStart(report.week_start)}
                className={cn(
                  'rounded-2xl border px-4 py-3 text-left transition',
                  report.week_start === selectedWeekStart
                    ? 'border-amber-300/40 bg-amber-400/10'
                    : 'border-white/10 bg-white/5 hover:bg-white/10',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-white">{formatWeekRange(report.week_start, report.week_end)}</div>
                    <div className="mt-2 text-xs text-white/60">
                      Prazos: {metrics.deadlinesMet} · Atendimentos: {metrics.attendancesPerformed} · Pecas: {metrics.piecesDrafted} · Diligencias: {metrics.diligencesMeetings}
                    </div>
                  </div>
                  <span className={cn('inline-flex rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide', badgeClass(status))}>
                    {statusLabel(status)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </Card>
    </>
  );

  const teamContent = (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
        <NumberCard icon={Send} label="Enviados" value={teamSummary.submittedCount} tone="emerald" />
        <NumberCard icon={Clock3} label="Rascunhos" value={teamSummary.draftCount} tone="gold" />
        <NumberCard icon={ClipboardList} label="Devendo" value={teamSummary.missingCount} tone="sky" />
        <NumberCard icon={ShieldCheck} label="Prazos" value={teamSummary.deadlines} tone="gold" />
        <NumberCard icon={Users} label="Atendimentos" value={teamSummary.attendances} tone="emerald" />
        <NumberCard icon={BarChart3} label="Pecas / diligencias" value={teamSummary.pieces + teamSummary.diligences} tone="sky" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {topPerformers.length === 0 ? (
          <Card className="lg:col-span-3 border-white/10 bg-white/5">
            <div className="text-sm text-white/70">Ainda nao ha entregas registradas nesta semana para destacar no ranking.</div>
          </Card>
        ) : (
          topPerformers.map((row, index) => (
            <Card key={row.user_id} className="border-amber-300/20 bg-gradient-to-br from-amber-400/10 to-white/5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs uppercase tracking-[0.18em] text-white/55">Top {index + 1}</div>
                  <div className="mt-2 text-lg font-semibold text-white">{row.name}</div>
                  <div className="text-xs text-white/60">{toRoleLabel(row.role)}</div>
                </div>
                <span className={cn('inline-flex rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide', badgeClass(row.reportStatus))}>
                  {statusLabel(row.reportStatus)}
                </span>
              </div>
              <div className="mt-4 text-3xl font-semibold text-white">{row.score}</div>
              <div className="mt-1 text-xs text-white/60">entregas somadas na semana</div>
              <div className="mt-3 text-xs text-white/70">
                Prazos {row.metrics.deadlinesMet} · Atendimentos {row.metrics.attendancesPerformed} · Pecas {row.metrics.piecesDrafted}
              </div>
            </Card>
          ))
        )}
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-white">Painel gerencial da produtividade semanal</div>
            <div className="mt-1 text-xs text-white/60">
              Ordenado por volume de producao para facilitar a leitura e o acompanhamento do time.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/80">
              Equipe acompanhada: <strong>{rankedTeamRows.length}</strong>
            </div>
            <button
              type="button"
              onClick={exportTeamCsv}
              disabled={rankedTeamRows.length === 0}
              className="btn-ghost inline-flex items-center gap-1.5 !py-2 !text-xs border-amber-400/30 text-amber-200"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-white/50">
                <th className="px-3 py-3 font-medium">Colaborador</th>
                <th className="px-3 py-3 font-medium">Cargo</th>
                <th className="px-3 py-3 font-medium">Score</th>
                <th className="px-3 py-3 font-medium">Prazos</th>
                <th className="px-3 py-3 font-medium">Atendimentos</th>
                <th className="px-3 py-3 font-medium">Pecas</th>
                <th className="px-3 py-3 font-medium">Diligencias</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 font-medium">Observacoes / bloqueios</th>
              </tr>
            </thead>
            <tbody>
              {rankedTeamRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-sm text-white/60">
                    Nenhum colaborador elegivel para relatorio semanal foi encontrado neste escritorio.
                  </td>
                </tr>
              ) : null}

              {rankedTeamRows.map((row) => (
                <tr key={row.user_id} className="border-b border-white/5 align-top text-white/80">
                  <td className="px-3 py-3">
                    <div className="font-medium text-white">{row.name}</div>
                    <div className="mt-1 text-xs text-white/50">{row.email || 'Sem e-mail'}</div>
                  </td>
                  <td className="px-3 py-3 text-white/60">{toRoleLabel(row.role)}</td>
                  <td className="px-3 py-3 font-semibold text-white">{row.score || '-'}</td>
                  <td className="px-3 py-3">{row.metrics.deadlinesMet || '-'}</td>
                  <td className="px-3 py-3">{row.metrics.attendancesPerformed || '-'}</td>
                  <td className="px-3 py-3">{row.metrics.piecesDrafted || '-'}</td>
                  <td className="px-3 py-3">{row.metrics.diligencesMeetings || '-'}</td>
                  <td className="px-3 py-3">
                    <span className={cn('inline-flex rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide', badgeClass(row.reportStatus))}>
                      {statusLabel(row.reportStatus)}
                    </span>
                  </td>
                  <td className="max-w-[280px] px-3 py-3 whitespace-pre-line text-xs text-white/65">
                    {row.metrics.blockers.trim() || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );

  const topScore = Math.max(1, ...(tsSnapshot?.members.map((m) => m.score) || [1]));

  const taskScoreContent = (
    <div className="space-y-6">
      <Card className="border-sky-400/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Award className="h-4 w-4 text-amber-300" />
              <span>TaskScore Automático (Tempo Real do CRM)</span>
            </div>
            <p className="mt-0.5 text-xs text-white/60">
              Pontuação calculada automaticamente: Peças/Minutas (35 pts) · Tarefas (15 pts) · Audiências/Reuniões (30 pts) · Prazos (25 pts) · Documentos (10 pts).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-1">
              {[
                { id: '7d', label: '7 dias' },
                { id: '30d', label: '30 dias' },
                { id: 'month', label: 'Mês Atual' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTsPeriod(opt.id as '7d' | '30d' | 'month')}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                    tsPeriod === opt.id ? 'bg-sky-500/25 text-sky-100 border border-sky-400/40' : 'text-white/65 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {officeId ? (
              <button
                type="button"
                onClick={() => void loadTaskScore(tsPeriod, officeId)}
                disabled={tsLoading}
                className="btn-ghost !py-1.5 !px-3 !text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${tsLoading ? 'animate-spin' : ''}`} />
                Atualizar
              </button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <NumberCard icon={Award} label="TaskScore da Equipe" value={tsSnapshot?.totalScore ?? 0} tone="gold" />
        <NumberCard icon={CheckCircle2} label="Tarefas Concluídas" value={tsSnapshot?.totalTasksDone ?? 0} tone="emerald" />
        <NumberCard icon={ShieldCheck} label="SLA Médio no Prazo" value={`${tsSnapshot?.avgSlaPercent ?? 100}%`} tone="sky" />
        <NumberCard icon={Clock3} label="Tarefas Atrasadas" value={tsSnapshot?.totalOverdue ?? 0} tone="gold" />
      </div>

      <Card>
        <div className="text-sm font-semibold text-white mb-4">Ranking Automático por Colaborador</div>
        {tsLoading && !tsSnapshot ? (
          <div className="text-sm text-white/60 py-4">Calculando métricas do CRM…</div>
        ) : (tsSnapshot?.members.length ?? 0) === 0 ? (
          <div className="text-sm text-white/60 py-4">Nenhum membro encontrado.</div>
        ) : (
          <div className="space-y-3">
            {tsSnapshot?.members.map((m, idx) => {
              const widthPct = Math.max(4, Math.round((m.score / topScore) * 100));
              return (
                <div key={m.userId} className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex size-7 items-center justify-center rounded-lg border border-amber-400/30 bg-amber-400/15 font-mono text-xs font-bold text-amber-200">
                        #{idx + 1}
                      </span>
                      <div>
                        <div className="text-sm font-semibold text-white">{m.name}</div>
                        <div className="text-[11px] text-white/55">{toRoleLabel(m.role)} · {m.activeCases} caso(s) ativo(s)</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`badge text-[10px] ${m.tasksOverdue > 0 ? 'border-rose-400/30 bg-rose-500/15 text-rose-200' : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'}`}>
                        SLA {m.slaPercent}% {m.tasksOverdue > 0 ? `(${m.tasksOverdue} atras.)` : ''}
                      </span>
                      <span className="rounded-lg bg-amber-400/15 border border-amber-400/30 px-2.5 py-1 text-xs font-bold text-amber-200">
                        {m.score} pts
                      </span>
                    </div>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-emerald-400 transition-all duration-500"
                      style={{ width: `${m.score > 0 ? widthPct : 2}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px] text-white/65">
                    <span>Peças/Minutas: <b className="text-white">{m.petitionsCount}</b></span>
                    <span>· Tarefas: <b className="text-white">{m.tasksDoneCount}</b></span>
                    <span>· Agenda: <b className="text-white">{m.agendaCommitments + m.agendaDeadlines}</b></span>
                    <span>· Documentos: <b className="text-white">{m.docsUploaded}</b></span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card className="border-emerald-400/20">
        <div className="flex items-center gap-2 text-sm font-semibold text-white mb-1">
          <Landmark className="h-4 w-4 text-emerald-300" />
          <span>Receitas por Conta Asaas / Origem</span>
        </div>
        <p className="text-xs text-white/60 mb-4">
          Consolidado financeiro por conta receptora (útil para separar recebimentos do Escritório e de cada advogada).
        </p>

        {(tsSnapshot?.revenueByAccount.length ?? 0) === 0 ? (
          <div className="text-sm text-white/55">Nenhuma receita lançada ainda.</div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {tsSnapshot?.revenueByAccount.map((acc) => (
              <div key={acc.accountLabel} className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-white text-sm">
                    <Briefcase className="h-4 w-4 text-amber-300" />
                    <span>{acc.accountLabel}</span>
                  </div>
                  <span className="badge text-[10px]">{acc.txCount} parcela(s)</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/20 p-2.5">
                    <div className="text-emerald-200/75 text-[10px] uppercase">Recebido</div>
                    <div className="mt-0.5 font-bold text-emerald-200 text-sm">{centsToBRL(acc.paidCents)}</div>
                  </div>
                  <div className="rounded-lg bg-amber-500/10 border border-amber-400/20 p-2.5">
                    <div className="text-amber-200/75 text-[10px] uppercase">
                      A Receber {acc.overdueCount > 0 ? `(${acc.overdueCount} venc.)` : ''}
                    </div>
                    <div className="mt-0.5 font-bold text-amber-200 text-sm">{centsToBRL(acc.plannedCents)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-slate-950/60 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_12px_32px_-12px_rgba(0,0,0,0.5)] backdrop-blur-xl sm:p-6">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/45 to-transparent" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(560px_220px_at_0%_0%,rgba(56,189,248,0.14),transparent_60%)]" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 sm:items-center">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-400/10 text-sky-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
              <Activity className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-300/90">Produtividade semanal</p>
              <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-white sm:text-3xl">Checklist do time jurídico</h1>
              <p className="mt-0.5 text-sm text-white/60">
                {isManager
                  ? 'Acompanhe a semana em um painel estratégico e mantenha sua própria entrega registrada em aba dedicada.'
                  : 'Preencha sua rotina da semana em um formato simples, visual e rápido de revisar.'}
              </p>
            </div>
          </div>

          <Card className="min-w-[240px] border-sky-400/20 bg-slate-950/70">
            <div className="flex items-start gap-3">
              <div className="rounded-xl border border-sky-400/20 bg-sky-400/10 p-2.5">
                <CalendarDays className="h-5 w-5 text-sky-300" strokeWidth={1.75} />
              </div>
              <div>
                <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-white/50">Semana selecionada</div>
                <div className="mt-1.5 text-lg font-semibold text-white tabular-nums">{formatWeekRange(selectedWeekStart, selectedWeekEnd)}</div>
                <div className="mt-1 text-xs text-white/55">Selecione a data inicial da semana.</div>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {error ? <div className="rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">{error}</div> : null}
      {successMessage ? <div className="rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100">{successMessage}</div> : null}

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-white">Filtro semanal</div>
            <div className="text-xs text-white/60">
              {isManager ? 'Troque a semana para revisar a equipe ou preencher o seu proprio checklist.' : 'Escolha a semana para preencher ou revisar seu relatorio.'}
            </div>
          </div>

          <label className="text-sm text-white/80">
            Inicio da semana
            <input
              type="date"
              className="input mt-1 min-w-[210px]"
              value={selectedWeekStart}
              onChange={(event) => {
                if (!event.target.value) return;
                setSelectedWeekStart(normalizeWeekStart(event.target.value));
              }}
            />
          </label>
        </div>
      </Card>

      {bootLoading ? (
        <Card>
          <div className="text-sm text-white/70">Carregando produtividade semanal...</div>
        </Card>
      ) : null}

      {!bootLoading && !isManager ? (
        myLoading ? (
          <Card>
            <div className="text-sm text-white/70">Carregando seu checklist semanal...</div>
          </Card>
        ) : (
          myContent
        )
      ) : null}

      {!bootLoading && isManager ? (
        <Tabs value={managerTab} onValueChange={(value) => setManagerTab(value as 'mine' | 'team' | 'taskscore')} className="w-full">
          <TabsList className="grid w-full max-w-[640px] grid-cols-3 rounded-2xl border border-white/15 bg-gradient-to-r from-white/10 to-white/5 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
            <TabsTrigger value="taskscore" className="rounded-xl text-white/75 data-[state=active]:bg-white data-[state=active]:text-neutral-950">
              TaskScore Automático (CRM)
            </TabsTrigger>
            <TabsTrigger value="team" className="rounded-xl text-white/75 data-[state=active]:bg-white data-[state=active]:text-neutral-950">
              Painel da equipe
            </TabsTrigger>
            <TabsTrigger value="mine" className="rounded-xl text-white/75 data-[state=active]:bg-white data-[state=active]:text-neutral-950">
              Meu checklist
            </TabsTrigger>
          </TabsList>

          <TabsContent value="taskscore" className="mt-4 space-y-6">
            {taskScoreContent}
          </TabsContent>

          <TabsContent value="team" className="mt-4 space-y-6">
            {teamLoading ? (
              <Card>
                <div className="text-sm text-white/70">Carregando visao gerencial da equipe...</div>
              </Card>
            ) : (
              teamContent
            )}
          </TabsContent>

          <TabsContent value="mine" className="mt-4 space-y-6">
            {myLoading ? (
              <Card>
                <div className="text-sm text-white/70">Carregando seu checklist semanal...</div>
              </Card>
            ) : (
              myContent
            )}
          </TabsContent>
        </Tabs>
      ) : null}
    </div>
  );
}
