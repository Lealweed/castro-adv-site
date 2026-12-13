import { ArrowLeft, DollarSign, Plus, Scale } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Card } from '@/ui/widgets/Card';
import { CaseFeesSection, type FeesClientLite } from '@/ui/widgets/CaseFeesSection';
import { PageHeader } from '@/ui/widgets/PageHeader';
import { DocumentsSection } from '@/ui/widgets/DocumentsSection';
import { TimelineSection } from '@/ui/widgets/TimelineSection';
import { fetchDatajudLastMovement } from '@/lib/datajud';
import { formatBrPhone } from '@/lib/phone';
import { parseMoneyInput, formatBRL } from '@/lib/money';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';

type CaseRow = {
  id: string;
  office_id: string | null;
  title: string;
  status: string;
  description: string | null;
  created_at: string;
  client_id: string | null;
  client?: FeesClientLite[] | null;
  case_clients?: { client: FeesClientLite }[] | null;

  process_number: string | null;

  // extra
  area: string | null;
  court: string | null;
  district: string | null;
  counterparty_name: string | null;
  counterparty_doc: string | null;
  counterparty_whatsapp: string | null;
  claim_value: number | null;
  distributed_at: string | null;
  responsible_user_id: string | null;

  datajud_last_movement_text: string | null;
  datajud_last_movement_at: string | null;
  datajud_last_checked_at: string | null;
};

export function CaseDetailsPage() {
  const { caseId } = useParams();
  const [row, setRow] = useState<CaseRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);

  const [processNumber, setProcessNumber] = useState('');
  const [checking, setChecking] = useState(false);

  const [officeMembers, setOfficeMembers] = useState<{ user_id: string; display_name: string | null; email: string | null }[]>([]);

  // editable fields
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('');
  const [description, setDescription] = useState('');

  const [area, setArea] = useState('');
  const [court, setCourt] = useState('');
  const [district, setDistrict] = useState('');

  const [counterpartyName, setCounterpartyName] = useState('');
  const [counterpartyDoc, setCounterpartyDoc] = useState('');
  const [counterpartyWhatsapp, setCounterpartyWhatsapp] = useState('');

  const [claimValue, setClaimValue] = useState('');
  const [distributedAt, setDistributedAt] = useState('');
  const [responsibleUserId, setResponsibleUserId] = useState('');

  // vincular cliente
  const [linkClientOpen, setLinkClientOpen] = useState(false);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [linkingSaving, setLinkingSaving] = useState(false);
  const [openFeesSignal, setOpenFeesSignal] = useState(0);

  async function loadClients() {
    try {
      const sb = requireSupabase();
      const { data } = await sb.from('clients').select('id, name').order('name');
      setClients((data || []) as { id: string; name: string }[]);
    } catch {
      // silencia erros de carregamento
    }
  }

  async function linkClient() {
    if (!caseId) return;
    setLinkingSaving(true);
    setError(null);
    try {
      const sb = requireSupabase();
      await getAuthedUser();
      const { error: uErr } = await sb
        .from('cases')
        .update({ client_id: selectedClientId || null } as any)
        .eq('id', caseId);
      if (uErr) throw new Error(uErr.message);
      setLinkClientOpen(false);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Falha ao vincular cliente.');
    } finally {
      setLinkingSaving(false);
    }
  }

  async function load() {
    if (!caseId) return;

    try {
      setLoading(true);
      setError(null);

      const sb = requireSupabase();
      await getAuthedUser();

      // Fetch the case and its primary client (explicit FK hint to avoid ambiguity)
      const { data, error: qErr } = await sb
        .from('cases')
        .select(
          'id,office_id,title,status,description,created_at,client_id, client:clients!cases_client_id_fkey(id,name,cpf,cnpj,email,whatsapp,phone), process_number, area,court,district,counterparty_name,counterparty_doc,counterparty_whatsapp,claim_value,distributed_at,responsible_user_id, datajud_last_movement_text, datajud_last_movement_at, datajud_last_checked_at',
        )
        .eq('id', caseId)
        .maybeSingle();

      if (qErr) throw new Error(qErr.message);
      const r = (data as any) || null;

      // Fetch additional linked clients separately to avoid FK ambiguity
      const { data: caseClientsData } = await sb
        .from('case_clients')
        .select('client_id, client:clients(id,name,cpf,cnpj,email,whatsapp,phone)')
        .eq('case_id', caseId);

      // Merge case_clients into the row object
      const rowWithClients = r ? { ...r, case_clients: caseClientsData || [] } : null;
      setRow(rowWithClients);

      setTitle(r?.title || '');
      setStatus(r?.status || '');
      setDescription(r?.description || '');

      setProcessNumber(r?.process_number || '');

      setArea(r?.area || '');
      setCourt(r?.court || '');
      setDistrict(r?.district || '');
      setCounterpartyName(r?.counterparty_name || '');
      setCounterpartyDoc(r?.counterparty_doc || '');
      setCounterpartyWhatsapp(r?.counterparty_whatsapp ? formatBrPhone(r.counterparty_whatsapp) : '');
      setClaimValue(r?.claim_value !== null && r?.claim_value !== undefined ? String(r.claim_value) : '');
      setDistributedAt(r?.distributed_at || '');
      setResponsibleUserId(r?.responsible_user_id || '');

      // Load office members for Responsible dropdown
      setOfficeMembers([]);
      if (r?.office_id) {
        const { data: ms } = await sb.from('office_members').select('user_id').eq('office_id', r.office_id).limit(200);
        const ids = Array.from(new Set((ms || []).map((m: any) => m.user_id).filter(Boolean)));
        if (ids.length) {
          const { data: profs } = await sb.from('user_profiles').select('user_id,email,display_name').in('user_id', ids).limit(500);
          const sorted = (profs || []) as any[];
          sorted.sort((a, b) => String(a.display_name || a.email || '').localeCompare(String(b.display_name || b.email || '')));
          setOfficeMembers(sorted as any);
        }
      }

      setLoading(false);
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar.');
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  async function saveCase() {
    if (!caseId) return;
    setSaving(true);
    setError(null);

    try {
      const sb = requireSupabase();
      await getAuthedUser();

      const claim = parseMoneyInput(claimValue);

      const { error: uErr } = await sb
        .from('cases')
        .update({
          title: title.trim() || null,
          status: status.trim() || 'aberto',
          description: description.trim() || null,
          process_number: processNumber.trim() || null,
          area: area.trim() || null,
          court: court.trim() || null,
          district: district.trim() || null,
          counterparty_name: counterpartyName.trim() || null,
          counterparty_doc: counterpartyDoc.trim() || null,
          counterparty_whatsapp: counterpartyWhatsapp.trim() || null,
          claim_value: claim,
          distributed_at: distributedAt || null,
          responsible_user_id: responsibleUserId || null,
        } as any)
        .eq('id', caseId);

      if (uErr) throw new Error(uErr.message);
      await load();
      setSaving(false);
    } catch (err: any) {
      setError(err?.message || 'Falha ao salvar.');
      setSaving(false);
    }
  }

  async function consultDatajud() {
    if (!caseId) return;
    if (!processNumber.trim()) {
      setError('Informe o número CNJ do processo.');
      return;
    }

    setChecking(true);
    setError(null);

    try {
      const res = await fetchDatajudLastMovement(processNumber.trim());

      const sb = requireSupabase();
      await getAuthedUser();

      const { error: uErr } = await sb
        .from('cases')
        .update({
          process_number: processNumber.trim(),
          datajud_last_movement_text: res.last_movement_text,
          datajud_last_movement_at: res.last_movement_at,
          datajud_last_checked_at: new Date().toISOString(),
        })
        .eq('id', caseId);

      if (uErr) throw new Error(uErr.message);
      await load();
      setChecking(false);
    } catch (err: any) {
      setError(err?.message || 'Falha ao consultar DataJud.');
      setChecking(false);
    }
  }

  const primaryClient: FeesClientLite | null =
    row?.client?.[0] || row?.case_clients?.[0]?.client || null;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Scale}
        eyebrow="Jurídico"
        title={title || 'Caso'}
        subtitle="Andamento processual, documentos, checklist e linha do tempo."
        actions={
          <>
            <button
              type="button"
              onClick={() => setOpenFeesSignal((n) => n + 1)}
              className="btn-ghost"
            >
              <DollarSign className="h-4 w-4 text-emerald-400" strokeWidth={1.75} />
              Honorários / Asaas
            </button>
            <Link to={`/app/tarefas/kanban?new=1&caseId=${caseId || ''}`} className="btn-primary">
              <Plus className="h-4 w-4" strokeWidth={2} />
              Nova Tarefa
            </Link>
            <Link to="/app/casos" className="btn-ghost">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              Voltar
            </Link>
          </>
        }
      />

      {error ? <div className="text-sm text-red-200">{error}</div> : null}

      <Card>
        {loading ? <div className="text-sm text-white/70">Carregando…</div> : null}

        {!loading && row ? (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="text-xs text-white/50">Título</div>
                <input className="input mt-1" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <button onClick={() => void saveCase()} disabled={saving} className="btn-primary">
                {saving ? 'Salvando…' : 'Salvar'}
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm text-white/80">
                Status
                <select className="select mt-1 w-full" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="peticao_inicial">Petição Inicial (Protocolo)</option>
                  <option value="citacao_defesa">Citação do Réu e Defesa</option>
                  <option value="instrucao_provas">Instrução e Provas</option>
                  <option value="julgamento_sentenca">Julgamento (Sentença)</option>
                  <option value="recurso">Recurso ao Tribunal</option>
                  <option value="execucao_recebimento">Execução e Recebimento (Final)</option>
                  <option value="arquivado">Arquivado</option>
                  {status && !['peticao_inicial', 'citacao_defesa', 'instrucao_provas', 'julgamento_sentenca', 'recurso', 'execucao_recebimento', 'arquivado'].includes(status) && (
                    <option value={status}>{status}</option>
                  )}
                </select>
              </label>
              <div>
                <div className="flex items-center gap-2">
                  <div className="text-sm text-white/80">Clientes Vinculados</div>
                  <button
                    type="button"
                    className="btn-ghost !rounded-lg !px-2 !py-1 !text-xs"
                    onClick={() => {
                      // inicializa o select com o cliente atual
                      const firstClient = row.client?.[0];
                      setSelectedClientId(firstClient?.id || '');
                      void loadClients();
                      setLinkClientOpen(true);
                    }}
                  >
                    Alterar Cliente
                  </button>
                </div>
                <div className="mt-2 flex flex-col gap-1">
                  {(() => {
                    const allClients = new Map<string, {id: string, name: string}>();
                    if (row.client?.[0]) allClients.set(row.client[0].id, row.client[0]);
                    row.case_clients?.forEach(cc => {
                      if (cc.client) allClients.set(cc.client.id, cc.client);
                    });
                    const clientList = Array.from(allClients.values());
                    if (clientList.length === 0) return <div className="text-sm text-white/70">—</div>;
                    return clientList.map(c => (
                      <Link key={c.id} to={`/app/clientes/${c.id}`} className="link-accent text-sm">
                        {c.name}
                      </Link>
                    ));
                  })()}
                </div>

                {linkClientOpen && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-3">
                    <select
                      className="select flex-1 text-sm"
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                    >
                      <option value="">— Sem cliente —</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={linkingSaving}
                      onClick={() => void linkClient()}
                      className="btn-primary !rounded-lg !px-3 !py-1.5 !text-xs"
                    >
                      {linkingSaving ? 'Salvando…' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      disabled={linkingSaving}
                      onClick={() => setLinkClientOpen(false)}
                      className="btn-ghost !rounded-lg !px-3 !py-1.5 !text-xs"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>

              <label className="text-sm text-white/80">
                Número do processo (CNJ)
                <input className="input mt-1" value={processNumber} onChange={(e) => setProcessNumber(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Área
                <input className="input mt-1" value={area} onChange={(e) => setArea(e.target.value)} placeholder="Ex.: Previdenciário" />
              </label>

              <label className="text-sm text-white/80">
                Vara / Tribunal
                <input className="input mt-1" value={court} onChange={(e) => setCourt(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Comarca / Cidade
                <input className="input mt-1" value={district} onChange={(e) => setDistrict(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Data de distribuição
                <input className="input mt-1" type="date" value={distributedAt} onChange={(e) => setDistributedAt(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Responsável
                <select className="select mt-1" value={responsibleUserId} onChange={(e) => setResponsibleUserId(e.target.value)}>
                  <option value="">Sem responsável</option>
                  {officeMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.display_name || m.email || m.user_id}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-sm text-white/80">
                Valor da causa
                <input className="input mt-1" value={claimValue} onChange={(e) => setClaimValue(e.target.value)} placeholder="Ex.: 10.000,00" inputMode="decimal" />
                <div className="mt-1 text-xs text-white/50">Atual: {formatBRL(parseMoneyInput(claimValue) ?? row.claim_value)}</div>
              </label>
            </div>

            <label className="text-sm text-white/80">
              Descrição
              <textarea className="input mt-1 min-h-[92px]" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>

            <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <div className="text-sm font-semibold text-white">Parte contrária (opcional)</div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label className="text-sm text-white/80">
                  Nome
                  <input className="input mt-1" value={counterpartyName} onChange={(e) => setCounterpartyName(e.target.value)} />
                </label>
                <label className="text-sm text-white/80">
                  Documento
                  <input className="input mt-1" value={counterpartyDoc} onChange={(e) => setCounterpartyDoc(e.target.value)} />
                </label>
                <label className="text-sm text-white/80">
                  WhatsApp
                  <input
                    className="input mt-1"
                    value={counterpartyWhatsapp}
                    onChange={(e) => setCounterpartyWhatsapp(formatBrPhone(e.target.value))}
                    inputMode="tel"
                    placeholder="(00) 90000-0000"
                  />
                </label>
              </div>
            </div>
          </div>
        ) : null}
      </Card>

      {!loading && row ? (
        <CaseFeesSection
          mode="case"
          officeId={row.office_id}
          caseId={row.id}
          caseTitle={title || row.title}
          responsibleUserId={row.responsible_user_id}
          client={primaryClient}
          openModalSignal={openFeesSignal}
          onClientUpdated={() => void load()}
        />
      ) : null}

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-white">DataJud (consulta sob demanda)</div>
            <div className="text-xs text-white/60">Consulta por número CNJ e salva a última movimentação.</div>
          </div>
          <button onClick={() => void consultDatajud()} disabled={checking} className="btn-primary">
            {checking ? 'Consultando…' : 'Consultar DataJud'}
          </button>
        </div>

        <div className="mt-4 grid gap-2">
          <div className="rounded-xl border border-white/10 bg-white/5 p-3">
            <div className="text-xs text-white/60">Última movimentação</div>
            <div className="mt-1 text-sm font-semibold text-white">{row?.datajud_last_movement_text || '—'}</div>
            <div className="mt-1 text-xs text-white/50">
              Mov.: {row?.datajud_last_movement_at ? new Date(row.datajud_last_movement_at).toLocaleString() : '—'} · Consultado em:{' '}
              {row?.datajud_last_checked_at ? new Date(row.datajud_last_checked_at).toLocaleString() : '—'}
            </div>
          </div>
        </div>
      </Card>

      {!loading && row?.client_id ? <DocumentsSection clientId={row.client_id} caseId={row.id} /> : null}

      {!loading && row ? <TimelineSection caseId={row.id} clientId={row.client_id} /> : null}
    </div>
  );
}
