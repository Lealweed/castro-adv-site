import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  Globe,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Scale,
  Search,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';

import {
  addMonitoredOab,
  importPjePublication,
  listMonitoredOabs,
  removeMonitoredOab,
  searchPjeLive,
  syncPjePublications,
  type MonitoredOab,
  type PjeSearchItem,
  type PjeSyncResult,
} from '@/lib/pje';
import { loadCasesLite, type CaseLite } from '@/lib/loadCasesLite';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';
import { Card } from '@/ui/widgets/Card';
import { PageHeader } from '@/ui/widgets/PageHeader';

type PublicationRow = {
  id: string;
  case_id: string | null;
  numero_processo: string;
  sigla_tribunal: string;
  tipo_comunicacao: string;
  nome_orgao: string;
  texto: string;
  data_disponibilizacao: string;
  meio: string;
  link: string;
  destinatarios: any[];
  destinatario_advogados: any[];
  is_read: boolean;
  created_at: string;

  case?: { title: string; id: string }[] | null;
};

const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

function onlyDigits(val: string | null | undefined): string {
  return String(val || '').replace(/\D/g, '');
}

function formatDateOnlyBR(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const clean = String(dateStr).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return new Date(dateStr).toLocaleDateString('pt-BR');
}

function formatDateTimeBR(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sanitizePublicationHtml(rawHtml: string | null | undefined): string {
  if (!rawHtml) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return rawHtml.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
  }

  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const forbiddenTags = ['script', 'iframe', 'object', 'embed', 'form', 'style', 'link', 'meta', 'svg', 'math'];
  forbiddenTags.forEach((tag) => {
    doc.querySelectorAll(tag).forEach((el) => el.remove());
  });

  doc.body.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim().toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
      } else if (
        (name === 'href' || name === 'src' || name === 'xlink:href') &&
        (value.startsWith('javascript:') || value.startsWith('data:text/html'))
      ) {
        el.removeAttribute(attr.name);
      }
    });
  });

  return doc.body.innerHTML;
}

function publicationMatchesOab(pub: PublicationRow, oab: MonitoredOab): boolean {
  const targetDigits = onlyDigits(oab.oabNumber);
  if (!targetDigits) return false;
  const targetUf = oab.oabUf.toUpperCase();

  const advList = Array.isArray(pub.destinatario_advogados) ? pub.destinatario_advogados : [];
  for (const entry of advList) {
    const adv = entry?.advogado || entry;
    const advNum = onlyDigits(adv?.numero_oab || adv?.numeroOab || '');
    const advUf = String(adv?.uf_oab || adv?.ufOab || '').trim().toUpperCase();
    if (advNum && advNum === targetDigits && (!advUf || advUf === targetUf)) {
      return true;
    }
  }

  const textPlain = String(pub.texto || '');
  return textPlain.includes(oab.oabNumber) || textPlain.includes(targetDigits);
}

export function PublicationsPage() {
  const [rows, setRows] = useState<PublicationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<PjeSyncResult | null>(null);

  const [oabs, setOabs] = useState<MonitoredOab[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [oabFilterId, setOabFilterId] = useState<string>('all');
  const [showAddOab, setShowAddOab] = useState(false);
  const [newOabNumber, setNewOabNumber] = useState('');
  const [newOabUf, setNewOabUf] = useState('PA');
  const [newOabLabel, setNewOabLabel] = useState('');
  const [savingOab, setSavingOab] = useState(false);

  // Pesquisa avulsa direta no Comunica PJe
  const [showLiveSearch, setShowLiveSearch] = useState(false);
  const [liveMode, setLiveMode] = useState<'oab' | 'process'>('oab');
  const [liveOabNum, setLiveOabNum] = useState('');
  const [liveOabUf, setLiveOabUf] = useState('PA');
  const [liveProcess, setLiveProcess] = useState('');
  const [liveSearching, setLiveSearching] = useState(false);
  const [liveItems, setLiveItems] = useState<PjeSearchItem[] | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [importedIds, setImportedIds] = useState<Set<string>>(new Set());

  const [q, setQ] = useState('');
  const [filterRead, setFilterRead] = useState<'all' | 'unread' | 'read'>('unread');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // States for linking to cases
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [casesList, setCasesList] = useState<CaseLite[]>([]);
  const [casesLoading, setCasesLoading] = useState(false);
  const [caseSearchQuery, setCaseSearchQuery] = useState('');
  const [linkingInProgress, setLinkingInProgress] = useState(false);

  async function loadOabs() {
    try {
      const data = await listMonitoredOabs();
      setOabs(data.oabs || []);
      setLastSyncedAt(data.lastSyncedAt || null);
    } catch {
      // silencioso no carregamento inicial caso endpoint ainda não responda
    }
  }

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const sb = requireSupabase();
      await getAuthedUser();

      const { data, error: fetchErr } = await sb
        .from('publications')
        .select(
          'id, case_id, numero_processo, sigla_tribunal, tipo_comunicacao, nome_orgao, texto, data_disponibilizacao, meio, link, destinatarios, destinatario_advogados, is_read, created_at, case:cases(id,title)',
        )
        .order('data_disponibilizacao', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(150);

      if (fetchErr) throw new Error(fetchErr.message);

      setRows((data || []) as PublicationRow[]);
      setLoading(false);
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar intimações.');
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    void loadOabs();
  }, []);

  async function handleSync(specific?: MonitoredOab) {
    setSyncing(true);
    setError(null);
    setSyncResult(null);
    try {
      const res = await syncPjePublications(
        specific ? { oabNumber: specific.oabNumber, oabUf: specific.oabUf } : undefined,
      );
      setSyncResult(res);
      setLastSyncedAt(res.syncedAt);
      await load();
      await loadOabs();
    } catch (err: any) {
      setError(err?.message || 'Erro durante a sincronização com o DJE (PJe).');
    } finally {
      setSyncing(false);
    }
  }

  async function handleAddOab(e: React.FormEvent) {
    e.preventDefault();
    if (!newOabNumber.trim()) return;
    setSavingOab(true);
    setError(null);
    try {
      const res = await addMonitoredOab({
        oabNumber: newOabNumber.trim(),
        oabUf: newOabUf.trim().toUpperCase(),
        label: newOabLabel.trim() || undefined,
      });
      setOabs(res.oabs || []);
      setNewOabNumber('');
      setNewOabLabel('');
      setShowAddOab(false);
    } catch (err: any) {
      setError(err?.message || 'Não foi possível adicionar a OAB.');
    } finally {
      setSavingOab(false);
    }
  }

  async function handleRemoveOab(oab: MonitoredOab) {
    if (!confirm(`Remover a OAB ${oab.oabNumber}/${oab.oabUf} (${oab.label}) do monitoramento?`)) return;
    setError(null);
    try {
      const res = await removeMonitoredOab(oab.id);
      setOabs(res.oabs || []);
      if (oabFilterId === oab.id) setOabFilterId('all');
    } catch (err: any) {
      setError(err?.message || 'Não foi possível remover a OAB.');
    }
  }

  async function handleLiveSearch(e: React.FormEvent) {
    e.preventDefault();
    setLiveSearching(true);
    setLiveError(null);
    setLiveItems(null);
    try {
      const res = await searchPjeLive(
        liveMode === 'oab'
          ? { oabNumber: liveOabNum.trim(), oabUf: liveOabUf.trim().toUpperCase() }
          : { numeroProcesso: liveProcess.trim() },
      );
      setLiveItems(res.items || []);
    } catch (err: any) {
      setLiveError(err?.message || 'Erro ao pesquisar no Comunica PJe.');
    } finally {
      setLiveSearching(false);
    }
  }

  async function handleImportSearchItem(item: PjeSearchItem) {
    const key = String(item.id || item.numero_processo || Math.random());
    setImportingKey(key);
    try {
      await importPjePublication(item);
      setImportedIds((prev) => new Set(prev).add(key));
      await load();
    } catch (err: any) {
      setLiveError(err?.message || 'Falha ao importar publicação.');
    } finally {
      setImportingKey(null);
    }
  }

  async function handleMonitorSearchedOab() {
    if (!liveOabNum.trim()) return;
    setSavingOab(true);
    setLiveError(null);
    try {
      const res = await addMonitoredOab({
        oabNumber: liveOabNum.trim(),
        oabUf: liveOabUf.trim().toUpperCase(),
      });
      setOabs(res.oabs || []);
    } catch (err: any) {
      setLiveError(err?.message || 'Falha ao adicionar OAB ao monitoramento.');
    } finally {
      setSavingOab(false);
    }
  }

  const activeOabFilter = useMemo(
    () => oabs.find((o) => o.id === oabFilterId) || null,
    [oabs, oabFilterId],
  );

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();

    return rows
      .filter((r) => {
        if (filterRead === 'unread') return !r.is_read;
        if (filterRead === 'read') return r.is_read;
        return true;
      })
      .filter((r) => {
        if (!activeOabFilter) return true;
        return publicationMatchesOab(r, activeOabFilter);
      })
      .filter((r) => {
        if (!term) return true;
        const hay = [r.numero_processo, r.sigla_tribunal, r.texto, r.nome_orgao, r.case?.[0]?.title]
          .join(' ')
          .toLowerCase();
        return hay.includes(term);
      });
  }, [rows, q, filterRead, activeOabFilter]);

  async function markAsRead(id: string) {
    try {
      const sb = requireSupabase();
      const { error } = await sb.from('publications').update({ is_read: true } as any).eq('id', id);
      if (error) throw new Error(error.message);

      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, is_read: true } : r)));
    } catch (err: any) {
      alert('Falha ao marcar como lida: ' + err.message);
    }
  }

  async function openLinkModal() {
    setIsLinkModalOpen(true);
    if (casesList.length === 0) {
      setCasesLoading(true);
      try {
        const list = await loadCasesLite();
        setCasesList(list);
      } catch (err: any) {
        alert('Erro ao carregar casos: ' + err.message);
      } finally {
        setCasesLoading(false);
      }
    }
  }

  async function handleAssociateCase(caseId: string, caseTitle: string) {
    if (!selectedId) return;
    setLinkingInProgress(true);
    try {
      const sb = requireSupabase();
      const { error } = await sb
        .from('publications')
        .update({ case_id: caseId } as any)
        .eq('id', selectedId);

      if (error) throw new Error(error.message);

      setRows((prev) =>
        prev.map((r) =>
          r.id === selectedId
            ? {
                ...r,
                case_id: caseId,
                case: [{ id: caseId, title: caseTitle }],
              }
            : r,
        ),
      );
      setIsLinkModalOpen(false);
      setCaseSearchQuery('');
    } catch (err: any) {
      alert('Falha ao vincular caso: ' + err.message);
    } finally {
      setLinkingInProgress(false);
    }
  }

  const filteredCases = useMemo(() => {
    const term = caseSearchQuery.trim().toLowerCase();
    if (!term) return casesList;
    return casesList.filter((c) => {
      const hay = [c.title, c.process_number || '', c.client?.[0]?.name || ''].join(' ').toLowerCase();
      return hay.includes(term);
    });
  }, [casesList, caseSearchQuery]);

  const selectedItem = rows.find((r) => r.id === selectedId) || null;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Radar}
        eyebrow="Jurídico"
        title="Diário Oficial (DJE / PJe)"
        subtitle="Monitoramento multi-OAB, pesquisa direta no Comunica PJe e captura diária automática."
        actions={
          <>
            <button
              type="button"
              onClick={() => setShowLiveSearch((v) => !v)}
              className="btn-ghost"
            >
              <Globe className="h-4 w-4 text-amber-300" strokeWidth={1.75} />
              Pesquisa Avulsa (OAB / CNJ)
            </button>
            <button
              onClick={() => void handleSync()}
              disabled={loading || syncing}
              className="btn-primary"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              {syncing ? 'Sincronizando DJE…' : 'Atualizar agora'}
            </button>
          </>
        }
      />

      {error ? (
        <div className="text-sm text-red-200 bg-red-500/10 p-3 rounded-xl border border-red-500/20">{error}</div>
      ) : null}

      {syncResult ? (
        <div className="rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-4 text-xs text-emerald-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              Sincronização concluída ({syncResult.oabsCount} OAB{syncResult.oabsCount === 1 ? '' : 's'} consultada{syncResult.oabsCount === 1 ? '' : 's'}):{' '}
              {syncResult.totalFetched} publicações encontradas · {syncResult.totalInserted} novas importadas.
            </div>
            <button
              type="button"
              onClick={() => setSyncResult(null)}
              className="text-emerald-200/70 hover:text-white underline"
            >
              Fechar
            </button>
          </div>
          {syncResult.results?.length ? (
            <div className="flex flex-wrap gap-2">
              {syncResult.results.map((r) => (
                <div
                  key={`${r.oabNumber}-${r.oabUf}`}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                    r.error
                      ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-400/25 bg-black/25 text-emerald-100'
                  }`}
                >
                  <b>
                    {r.label} ({r.oabNumber}/{r.oabUf})
                  </b>
                  : {r.error ? r.error : `${r.fetched} encontradas, ${r.inserted} novas`}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Card OABs Monitoradas */}
      <Card className="p-4 border-sky-400/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <UserCheck className="h-4 w-4 text-sky-400" />
              <span>OABs Monitoradas no DJE</span>
              <span className="badge bg-white/10 text-white/70 text-[10px]">{oabs.length}</span>
            </div>
            <p className="mt-0.5 text-xs text-white/55">
              Busca automática pelas OABs da equipe e OABs extras (outros estados ou parceiros). Clique em uma OAB para filtrar.
              {lastSyncedAt ? ` Última sincronização: ${formatDateTimeBR(lastSyncedAt)}.` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddOab((v) => !v)}
            className="btn-ghost !py-1.5 !px-3 !text-xs border-sky-400/30 text-sky-200"
          >
            <Plus className="h-3.5 w-3.5" />
            {showAddOab ? 'Fechar' : 'Adicionar OAB'}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOabFilterId('all')}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              oabFilterId === 'all'
                ? 'border-sky-400/60 bg-sky-400/20 text-sky-100'
                : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
            }`}
          >
            Todas as OABs
          </button>

          {oabs.map((oab) => {
            const active = oabFilterId === oab.id;
            return (
              <div
                key={oab.id}
                className={`inline-flex items-center gap-1.5 rounded-full border pl-3 pr-2 py-1 text-xs transition-colors ${
                  active
                    ? 'border-amber-400/60 bg-amber-400/20 text-amber-100'
                    : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setOabFilterId(active ? 'all' : oab.id)}
                  className="font-medium text-left"
                >
                  {oab.label} · <span className="font-mono text-sky-300">{oab.oabNumber}/{oab.oabUf}</span>
                </button>
                {oab.source === 'custom' ? (
                  <button
                    type="button"
                    onClick={() => void handleRemoveOab(oab)}
                    className="rounded-full p-0.5 text-white/45 hover:bg-rose-500/20 hover:text-rose-200"
                    title="Remover OAB extra"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
            );
          })}

          {oabs.length === 0 ? (
            <span className="text-xs text-amber-200/80">
              Nenhuma OAB encontrada ainda — cadastre em Equipe ou clique em &quot;Adicionar OAB&quot;.
            </span>
          ) : null}
        </div>

        {showAddOab ? (
          <form onSubmit={handleAddOab} className="mt-4 grid gap-3 sm:grid-cols-4 items-end border-t border-white/10 pt-3">
            <label className="text-xs text-white/75">
              Número da OAB
              <input
                className="input !mt-1 !py-1.5 !text-xs"
                placeholder="Ex: 15388-A"
                value={newOabNumber}
                onChange={(e) => setNewOabNumber(e.target.value)}
                required
              />
            </label>
            <label className="text-xs text-white/75">
              UF
              <select
                className="select !mt-1 !py-1.5 !text-xs"
                value={newOabUf}
                onChange={(e) => setNewOabUf(e.target.value)}
              >
                {BRAZIL_UFS.map((uf) => (
                  <option key={uf} value={uf}>
                    {uf}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-white/75">
              Nome / Identificação (opcional)
              <input
                className="input !mt-1 !py-1.5 !text-xs"
                placeholder="Ex: Dra. Zuleide (SP)"
                value={newOabLabel}
                onChange={(e) => setNewOabLabel(e.target.value)}
              />
            </label>
            <button type="submit" disabled={savingOab} className="btn-primary !py-2 !text-xs">
              {savingOab ? 'Salvando…' : 'Monitorar OAB'}
            </button>
          </form>
        ) : null}
      </Card>

      {/* Painel Pesquisa Avulsa Direta */}
      {showLiveSearch ? (
        <Card className="p-5 border-amber-400/25 bg-amber-400/[0.03] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-amber-200 flex items-center gap-2">
                <Globe className="h-4 w-4 text-amber-400" />
                Pesquisa Avulsa no Comunica PJe (Tempo Real)
              </h3>
              <p className="text-xs text-white/60">
                Consulte qualquer OAB de qualquer estado ou número de processo (CNJ) sem precisar salvar antes.
              </p>
            </div>
            <div className="flex gap-1.5 rounded-lg bg-black/30 p-1 border border-white/10">
              <button
                type="button"
                onClick={() => setLiveMode('oab')}
                className={`rounded-md px-3 py-1 text-xs font-semibold ${
                  liveMode === 'oab' ? 'bg-amber-400 text-slate-950' : 'text-white/70 hover:text-white'
                }`}
              >
                Por OAB
              </button>
              <button
                type="button"
                onClick={() => setLiveMode('process')}
                className={`rounded-md px-3 py-1 text-xs font-semibold ${
                  liveMode === 'process' ? 'bg-amber-400 text-slate-950' : 'text-white/70 hover:text-white'
                }`}
              >
                Por Nº Processo (CNJ)
              </button>
            </div>
          </div>

          <form onSubmit={handleLiveSearch} className="flex flex-wrap items-end gap-3">
            {liveMode === 'oab' ? (
              <>
                <label className="text-xs text-white/75 flex-1 min-w-[160px]">
                  Número da OAB
                  <input
                    className="input !mt-1 !py-2 !text-xs"
                    placeholder="Ex: 28811 ou 15388-A"
                    value={liveOabNum}
                    onChange={(e) => setLiveOabNum(e.target.value)}
                    required
                  />
                </label>
                <label className="text-xs text-white/75 w-24">
                  UF
                  <select
                    className="select !mt-1 !py-2 !text-xs"
                    value={liveOabUf}
                    onChange={(e) => setLiveOabUf(e.target.value)}
                  >
                    {BRAZIL_UFS.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <label className="text-xs text-white/75 flex-1 min-w-[240px]">
                Número do Processo (CNJ)
                <input
                  className="input !mt-1 !py-2 !text-xs font-mono"
                  placeholder="0000000-00.0000.0.00.0000"
                  value={liveProcess}
                  onChange={(e) => setLiveProcess(e.target.value)}
                  required
                />
              </label>
            )}

            <button type="submit" disabled={liveSearching} className="btn-primary !py-2 !text-xs">
              <Search className="h-3.5 w-3.5" />
              {liveSearching ? 'Consultando PJe…' : 'Pesquisar no DJE'}
            </button>

            {liveMode === 'oab' && liveOabNum.trim() ? (
              <button
                type="button"
                disabled={savingOab}
                onClick={() => void handleMonitorSearchedOab()}
                className="btn-ghost !py-2 !text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Salvar esta OAB
              </button>
            ) : null}
          </form>

          {liveError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {liveError}
            </div>
          ) : null}

          {liveItems !== null ? (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              <div className="text-xs text-white/60">
                {liveItems.length === 0
                  ? 'Nenhuma comunicação localizada no Comunica PJe para os parâmetros informados.'
                  : `${liveItems.length} publicação(ões) retornada(s) pelo Comunica PJe:`}
              </div>
              {liveItems.map((it, idx) => {
                const key = String(it.id || it.numero_processo || idx);
                const already = importedIds.has(key);
                const cleanSnippet = String(it.texto || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="badge bg-blue-500/20 text-blue-200 border-blue-500/30 text-[10px]">
                          {it.siglaTribunal || 'PJe'}
                        </span>
                        <span className="font-mono font-semibold text-white">
                          {it.numeroprocessocommascara || it.numero_processo}
                        </span>
                        <span className="text-white/45">
                          {formatDateOnlyBR(it.data_disponibilizacao || it.datadisponibilizacao)}
                        </span>
                      </div>
                      <div className="text-white/60">
                        {it.tipoComunicacao} · {it.nomeOrgao}
                      </div>
                      <p className="text-white/75 line-clamp-2">{cleanSnippet}</p>
                    </div>
                    <button
                      type="button"
                      disabled={importingKey === key || already}
                      onClick={() => void handleImportSearchItem(it)}
                      className="btn-ghost !py-1.5 !px-2.5 !text-[11px] shrink-0"
                    >
                      {already ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          Importada
                        </>
                      ) : (
                        <>
                          <Download className="h-3.5 w-3.5" />
                          {importingKey === key ? 'Salvando…' : 'Salvar na Caixa'}
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Lista Inbox */}
        <Card className="lg:col-span-1 p-0 overflow-hidden flex flex-col h-[calc(100vh-200px)]">
          <div className="p-4 border-b border-white/5 space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  className="w-full bg-black/20 border border-white/10 rounded-lg pl-9 pr-3 py-2 text-sm outline-none focus:border-amber-400"
                  placeholder="Buscar processo..."
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
            </div>
            <div className="flex gap-2 p-1 bg-black/20 rounded-lg border border-white/5">
              <button
                onClick={() => setFilterRead('unread')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  filterRead === 'unread' ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white/80'
                }`}
              >
                Não Lidas ({rows.filter((r) => !r.is_read).length})
              </button>
              <button
                onClick={() => setFilterRead('all')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  filterRead === 'all' ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white/80'
                }`}
              >
                Todas ({rows.length})
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/5">
            {loading && rows.length === 0 ? (
              <div className="p-8 text-center text-white/50 text-sm">Carregando diário...</div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-white/50 text-sm space-y-2">
                <div>Nenhuma intimação neste filtro.</div>
                {rows.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleSync()}
                    className="text-xs text-sky-300 underline hover:text-sky-200"
                  >
                    Clique para buscar publicações agora
                  </button>
                ) : null}
              </div>
            ) : (
              filtered.map((pub) => (
                <button
                  key={pub.id}
                  onClick={() => {
                    setSelectedId(pub.id);
                    if (!pub.is_read) void markAsRead(pub.id);
                  }}
                  className={`w-full text-left p-4 transition-colors flex gap-3 ${
                    selectedId === pub.id ? 'bg-amber-400/10' : 'hover:bg-white/5'
                  }`}
                >
                  <div className="pt-1">
                    {!pub.is_read ? (
                      <div className="w-2.5 h-2.5 rounded-full bg-sky-400 mt-1 shadow-[0_0_8px_rgba(56,189,248,0.65)]" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500/50" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-300 bg-blue-500/10 px-2 py-0.5 rounded">
                        {pub.sigla_tribunal}
                      </span>
                      <span className="text-xs text-white/40 font-mono">
                        {formatDateOnlyBR(pub.data_disponibilizacao)}
                      </span>
                    </div>
                    <div className={`text-sm truncate ${!pub.is_read ? 'font-semibold text-white' : 'text-white/80'}`}>
                      {pub.case?.[0]?.title || pub.numero_processo}
                    </div>
                    <div className="text-xs text-white/50 mt-1 line-clamp-2">
                      {pub.tipo_comunicacao}: {pub.nome_orgao}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </Card>

        {/* Leitor de Publicação */}
        <Card className="lg:col-span-2 p-0 overflow-hidden flex flex-col h-[calc(100vh-200px)]">
          {!selectedItem ? (
            <div className="flex-1 flex flex-col items-center justify-center text-white/30 p-10 text-center">
              <Scale className="w-16 h-16 mb-4 opacity-20" />
              <p>Selecione uma intimação na lista para realizar a leitura.</p>
            </div>
          ) : (
            <>
              <div className="p-6 border-b border-white/5 bg-gradient-to-r from-blue-900/20 to-transparent">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="badge bg-blue-500/20 text-blue-200 border-blue-500/30">
                        {selectedItem.sigla_tribunal}
                      </span>
                      <span className="text-xs text-white/50">{selectedItem.tipo_comunicacao}</span>
                    </div>
                    <h2 className="text-lg font-bold text-white font-mono">
                      {selectedItem.numero_processo.replace(
                        /^(\d{7})(\d{2})(\d{4})(\d{1})(\d{2})(\d{4})$/,
                        '$1-$2.$3.$4.$5.$6',
                      )}
                    </h2>
                  </div>

                  {selectedItem.case_id ? (
                    <Link
                      to={`/app/casos/${selectedItem.case_id}`}
                      className="btn-primary !py-1.5 !px-3 !text-xs shrink-0 flex items-center gap-1"
                    >
                      Ver Caso <ChevronRight className="w-3 h-3" />
                    </Link>
                  ) : (
                    <button
                      onClick={() => void openLinkModal()}
                      className="btn-ghost !border-amber-500/30 !text-amber-200 !py-1.5 !px-3 !text-xs shrink-0 hover:bg-amber-500/10 transition-colors"
                    >
                      Vincular a um Caso
                    </button>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-white/40 block text-xs mb-0.5">Órgão</span>
                    <span className="text-white/90">{selectedItem.nome_orgao}</span>
                  </div>
                  <div>
                    <span className="text-white/40 block text-xs mb-0.5">Disponibilização</span>
                    <span className="text-white/90">{formatDateOnlyBR(selectedItem.data_disponibilizacao)}</span>
                  </div>
                </div>
              </div>

              <div className="flex-1 p-6 overflow-y-auto custom-scrollbar bg-neutral-950/50">
                <div className="flex items-center gap-2 mb-4">
                  <FileText className="w-4 h-4 text-white/40" />
                  <span className="text-sm font-semibold text-white/70 uppercase tracking-wider">
                    Teor da Publicação
                  </span>
                </div>

                <div
                  className="prose prose-invert prose-sm max-w-none text-white/80 p-5 bg-black/40 rounded-xl border border-white/5 leading-relaxed"
                  dangerouslySetInnerHTML={{
                    __html: sanitizePublicationHtml(selectedItem.texto),
                  }}
                />

                <div className="mt-6 flex flex-wrap justify-end gap-3">
                  {selectedItem.link ? (
                    <a href={selectedItem.link} target="_blank" rel="noreferrer" className="btn-ghost">
                      Ver no PJe
                    </a>
                  ) : null}
                  <Link
                    to={`/app/calculadora?dataPublicacao=${selectedItem.data_disponibilizacao}&dias=15`}
                    className="btn-ghost border-amber-500/20 text-amber-300 hover:bg-amber-500/10"
                  >
                    Calcular Prazo no CPC
                  </Link>
                  <Link
                    to={`/app/tarefas?new=1&caseId=${selectedItem.case_id || ''}&title=Analisar intimação: ${selectedItem.numero_processo}`}
                    className="btn-primary"
                  >
                    Criar Tarefa no CRM
                  </Link>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Modal de Vinculação */}
      {isLinkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-950 border border-white/[0.1] rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col max-h-[85vh] animate-slideIn">
            {/* Cabeçalho */}
            <div className="p-5 border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <h3 className="font-bold text-white text-base">Vincular a um Caso</h3>
                <p className="text-xs text-white/50">Selecione o processo correspondente no CRM</p>
              </div>
              <button
                onClick={() => {
                  setIsLinkModalOpen(false);
                  setCaseSearchQuery('');
                }}
                className="text-white/40 hover:text-white/80 p-1.5 hover:bg-white/5 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Busca */}
            <div className="p-4 border-b border-white/[0.08] bg-slate-950/60">
              <div className="relative">
                <Search className="w-4 h-4 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  className="input !mt-0 pl-9"
                  placeholder="Buscar por título, número ou cliente..."
                  value={caseSearchQuery}
                  onChange={(e) => setCaseSearchQuery(e.target.value)}
                  autoFocus
                />
              </div>
            </div>

            {/* Lista de Casos */}
            <div className="flex-1 overflow-y-auto p-3 min-h-[200px] max-h-[400px] custom-scrollbar">
              {casesLoading ? (
                <div className="flex flex-col items-center justify-center py-10 text-white/50 gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                  <span className="text-sm">Carregando casos...</span>
                </div>
              ) : filteredCases.length === 0 ? (
                <div className="text-center py-10 text-white/40 text-sm">
                  {caseSearchQuery ? 'Nenhum caso encontrado para esta busca.' : 'Nenhum caso disponível.'}
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredCases.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => void handleAssociateCase(c.id, c.title)}
                      disabled={linkingInProgress}
                      className="w-full text-left p-3 rounded-xl hover:bg-white/5 border border-transparent hover:border-white/5 transition-all flex items-start justify-between group"
                    >
                      <div className="min-w-0 pr-4">
                        <div className="text-sm font-semibold text-white group-hover:text-amber-400 transition-colors truncate">
                          {c.title}
                        </div>
                        {c.process_number && (
                          <div className="text-xs text-white/40 font-mono mt-0.5">CNJ: {c.process_number}</div>
                        )}
                        {c.client?.[0]?.name && (
                          <div className="text-[10px] text-blue-300 bg-blue-500/10 inline-block px-1.5 py-0.5 rounded mt-1 font-medium">
                            Cliente: {c.client[0].name}
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 pt-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <ChevronRight className="w-4 h-4 text-amber-400" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Rodapé */}
            <div className="p-4 border-t border-white/5 bg-black/20 flex justify-end gap-2">
              <button
                onClick={() => {
                  setIsLinkModalOpen(false);
                  setCaseSearchQuery('');
                }}
                disabled={linkingInProgress}
                className="btn-ghost !text-white/60 hover:!text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
