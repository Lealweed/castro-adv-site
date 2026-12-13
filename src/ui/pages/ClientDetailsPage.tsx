import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Briefcase,
  Calendar,
  CalendarPlus,
  Check,
  Copy,
  DollarSign,
  FileDown,
  FileText,
  Folder,
  Megaphone,
  MessageCircle,
  MessageSquareText,
  Radar,
  SendHorizontal,
  UserCheck,
  Wallet,
} from 'lucide-react';

import { Card } from '@/ui/widgets/Card';
import { CaseFeesSection } from '@/ui/widgets/CaseFeesSection';
import { PageHeader } from '@/ui/widgets/PageHeader';
import { DocumentsSection } from '@/ui/widgets/DocumentsSection';
import { ClientLinksSection } from '@/ui/widgets/ClientLinksSection';
import { TimelineSection } from '@/ui/widgets/TimelineSection';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';
import { hashPortalPin } from '@/lib/crypto';
import { generateClientDossier } from '@/lib/pdfGenerator';
import { generateProcuracaoDocx, buildProcuracaoData } from '@/lib/docGenerator';

function extractSourceFromNotes(notes: string | null) {
  if (!notes) return null;
  const m = notes.match(/\[#origem:([^\]]+)\]/i);
  return m?.[1]?.trim()?.toLowerCase() || null;
}

function extractSourceTag(notes: string | null) {
  if (!notes) return '';
  return notes.match(/\[#origem:[^\]]+\]/i)?.[0] || '';
}

function cleanNotes(notes: string | null) {
  if (!notes) return null;
  return notes
    .replace(/\[#origem:[^\]]+\]\s*/gi, '')
    .replace(/Nacionalidade:\s*[^\n]+\n?/gi, '')
    .trim() || null;
}

function buildClientNotes(existingNotes: string | null, notice: string, nationality: string) {
  const parts = [extractSourceTag(existingNotes), notice.trim(), nationality.trim() ? `Nacionalidade: ${nationality.trim()}` : '']
    .filter(Boolean);
  return parts.length ? parts.join('\n') : null;
}

function getStatusLabel(status: string) {
  const s = (status || '').toLowerCase();
  if (s === 'peticao_inicial') return 'Petição Inicial';
  if (s === 'citacao_defesa') return 'Citação e Defesa';
  if (s === 'instrucao_provas') return 'Instrução e Provas';
  if (s === 'julgamento_sentenca') return 'Sentença';
  if (s === 'recurso') return 'Recurso';
  if (s === 'execucao_recebimento') return 'Execução / Fim';
  if (s === 'arquivado') return 'Arquivado';
  return status;
}

function statusBadge(status: string) {
  const s = (status || '').toLowerCase();
  if (s === 'peticao_inicial' || s === 'citacao_defesa' || s === 'instrucao_provas') return 'badge badge-gold';
  return 'badge';
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

type ClientRow = {
  id: string;
  office_id: string | null;
  name: string;
  birth_date: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  notes: string | null;
  user_id: string | null;
  created_at: string;
  cpf: string | null;
  cnpj?: string | null;
  rg: string | null;
  profession: string | null;
  civil_status: string | null;
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_neighborhood: string | null;
  address_city: string | null;
  address_state: string | null;
  address_cep: string | null;
  portal_pin?: string | null;
};

type CaseLite = {
  id: string;
  title: string;
  status: string;
  process_number: string | null;
  area: string | null;
  created_at: string;
  responsible_user_id?: string | null;
};

type ClientMessageRow = {
  id: string;
  sender: string;
  content: string;
  created_at: string;
};

type ClientAgendaItem = {
  id: string;
  kind: string;
  title: string;
  notes: string | null;
  location: string | null;
  starts_at: string | null;
  due_date: string | null;
  status: string;
  case_id: string | null;
};

type ClientPublicationItem = {
  id: string;
  case_id: string | null;
  numero_processo: string;
  sigla_tribunal: string;
  tipo_comunicacao: string;
  nome_orgao: string;
  data_disponibilizacao: string;
  is_read: boolean;
};

type ClientTabKey = 'overview' | 'cases' | 'agenda' | 'drive' | 'finance' | 'chat';

function toIcsUtc(dt: Date): string {
  return dt.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

function downloadIcsEvent(item: ClientAgendaItem, clientName: string) {
  const start = item.starts_at
    ? new Date(item.starts_at)
    : item.due_date
      ? new Date(`${item.due_date}T09:00:00`)
      : new Date();
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Castro & Oliveira Advocacia//CRM//PT-BR',
    'BEGIN:VEVENT',
    `UID:${item.id}@castrodeoliveiraadv.org`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${(item.title || 'Compromisso').replace(/\r?\n/g, ' ')} (${clientName})`,
    item.location ? `LOCATION:${item.location.replace(/\r?\n/g, ' ')}` : '',
    item.notes ? `DESCRIPTION:${item.notes.replace(/\r?\n/g, '\\n')}` : '',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `agenda_${item.id.slice(0, 8)}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ClientDetailsPage() {
  const { clientId } = useParams();
  const [row, setRow] = useState<ClientRow | null>(null);
  const [cases, setCases] = useState<CaseLite[]>([]);
  const [createdByLabel, setCreatedByLabel] = useState<string>('—');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ClientTabKey>('overview');
  const [openFeesSignal, setOpenFeesSignal] = useState(0);
  const [agendaItems, setAgendaItems] = useState<ClientAgendaItem[]>([]);
  const [clientPublications, setClientPublications] = useState<ClientPublicationItem[]>([]);
  const [portalAccessFeedback, setPortalAccessFeedback] = useState<string | null>(null);
  const [copiedPortalLink, setCopiedPortalLink] = useState(false);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [generatingDocx, setGeneratingDocx] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [notes, setNotes] = useState('');
  const [cpf, setCpf] = useState('');
  const [rg, setRg] = useState('');
  const [civilStatus, setCivilStatus] = useState('');
  const [profession, setProfession] = useState('');
  const [nationality, setNationality] = useState('');

  // Portal PIN
  const [portalPin, setPortalPin] = useState('');
  const [portalNoticeSaving, setPortalNoticeSaving] = useState(false);
  const [portalMessages, setPortalMessages] = useState<ClientMessageRow[]>([]);
  const [portalMessagesLoading, setPortalMessagesLoading] = useState(false);
  const [portalReply, setPortalReply] = useState('');
  const [portalReplySaving, setPortalReplySaving] = useState(false);

  function extractNationality(notes: string | null) {
    if (!notes) return '';
    const m = notes.match(/Nacionalidade:\s*([^\n]+)/i);
    return m?.[1]?.trim() || '';
  }

  async function reloadClientOnly() {
    if (!clientId) return;
    try {
      const sb = requireSupabase();
      const { data } = await sb
        .from('clients')
        .select('id,office_id,name,birth_date,phone,whatsapp,email,notes,user_id,created_at,cpf,cnpj,rg,profession,civil_status,address_street,address_number,address_complement,address_neighborhood,address_city,address_state,address_cep,portal_pin')
        .eq('id', clientId)
        .maybeSingle();
      if (data) {
        setRow(data as ClientRow);
        setCpf((data as any).cpf || '');
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        setLoading(true);
        setPortalMessagesLoading(true);
        setError(null);
        if (!clientId) throw new Error('Cliente inválido.');

        const sb = requireSupabase();
        await getAuthedUser();

        const [c1, c2, messagesRes, agendaRes] = await Promise.all([
          sb.from('clients').select('id,office_id,name,birth_date,phone,whatsapp,email,notes,user_id,created_at,cpf,cnpj,rg,profession,civil_status,address_street,address_number,address_complement,address_neighborhood,address_city,address_state,address_cep,portal_pin').eq('id', clientId).maybeSingle(),
          sb
            .from('cases')
            .select('id,title,status,process_number,area,created_at,responsible_user_id')
            .eq('client_id', clientId)
            .order('created_at', { ascending: false }),
          sb
            .from('client_messages')
            .select('id,sender,content,created_at')
            .eq('client_id', clientId)
            .order('created_at', { ascending: true }),
          sb
            .from('agenda_items')
            .select('id,kind,title,notes,location,starts_at,due_date,status,case_id')
            .eq('client_id', clientId)
            .order('starts_at', { ascending: false })
            .limit(50),
        ]);

        if (c1.error) throw new Error(c1.error.message);
        if (c2.error) throw new Error(c2.error.message);
        if (messagesRes.error) throw new Error(messagesRes.error.message);

        if (!alive) return;
        const client = c1.data || null;
        const loadedCases = (c2.data || []) as CaseLite[];
        setRow(client);
        setName(client?.name || '');
        setPhone(client?.phone || '');
        setWhatsapp(client?.whatsapp || '');
        setEmail(client?.email || '');
        setBirthDate(client?.birth_date || '');
        setNotes(cleanNotes(client?.notes) || '');
        setCpf(client?.cpf || '');
        setRg(client?.rg || '');
        setCivilStatus(client?.civil_status || '');
        setProfession(client?.profession || '');
        setNationality(extractNationality(client?.notes || ''));
        setCases(loadedCases);
        setPortalPin(client?.portal_pin || '');
        setPortalMessages((messagesRes.data || []) as ClientMessageRow[]);
        setAgendaItems(((agendaRes?.data || []) as ClientAgendaItem[]) || []);

        if (loadedCases.length > 0) {
          const { data: pubRows } = await sb
            .from('publications')
            .select('id,case_id,numero_processo,sigla_tribunal,tipo_comunicacao,nome_orgao,data_disponibilizacao,is_read')
            .in(
              'case_id',
              loadedCases.map((c) => c.id),
            )
            .order('data_disponibilizacao', { ascending: false })
            .limit(25);
          if (alive) setClientPublications((pubRows || []) as ClientPublicationItem[]);
        } else {
          setClientPublications([]);
        }

        if (client?.user_id) {
          const p = await sb
            .from('user_profiles')
            .select('display_name,email,user_id')
            .eq('user_id', client.user_id)
            .maybeSingle();
          if (!p.error && p.data) {
            setCreatedByLabel(p.data.display_name || p.data.email || p.data.user_id || client.user_id);
          } else {
            setCreatedByLabel(client.user_id);
          }
        } else {
          setCreatedByLabel('—');
        }

        setLoading(false);
        setPortalMessagesLoading(false);
      } catch (err: unknown) {
        if (!alive) return;
        setError(getErrorMessage(err, 'Falha ao carregar.'));
        setLoading(false);
        setPortalMessagesLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [clientId]);

  async function handleSendWhatsApp() {
    if (!row?.whatsapp || !row?.office_id || !row?.id) return;

    const msg = window.prompt('Mensagem para enviar via WhatsApp:');
    if (!msg?.trim()) return;

    try {
      const sb = requireSupabase();
      const { error: invokeError } = await sb.functions.invoke('messages-send', {
        body: {
          office_id: row.office_id,
          to_number: row.whatsapp,
          message: msg.trim(),
          idempotencyKey: globalThis.crypto?.randomUUID?.(),
        },
      });

      if (invokeError) throw invokeError;
      window.alert('Mensagem enviada com sucesso!');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Falha ao enviar WhatsApp.';
      window.alert(`Erro: ${message}`);
    }
  }

  async function onSave() {
    if (!clientId) return;
    setSaving(true);
    setError(null);
    try {
      const sb = requireSupabase();
      const notesWithNationality = buildClientNotes(row?.notes || null, notes, nationality);
      let portalPinToSave = portalPin.trim() || null;
      if (portalPinToSave && (!row?.portal_pin || portalPinToSave !== row.portal_pin)) {
        portalPinToSave = await hashPortalPin(portalPinToSave);
      } else if (!portalPinToSave) {
        portalPinToSave = null;
      }
      const { error: updateErr } = await sb
        .from('clients')
        .update({
          name: name.trim(),
          phone: phone.trim() || null,
          whatsapp: whatsapp.trim() || null,
          email: email.trim() || null,
          birth_date: birthDate || null,
          notes: notesWithNationality,
          cpf: cpf.trim() || null,
          rg: rg.trim() || null,
          civil_status: civilStatus.trim() || null,
          profession: profession.trim() || null,
          portal_pin: portalPinToSave,
        })
        .eq('id', clientId);
      if (updateErr) throw new Error(updateErr.message);

      setRow(prev => prev ? {
        ...prev,
        name: name.trim(),
        phone: phone.trim() || null,
        whatsapp: whatsapp.trim() || null,
        email: email.trim() || null,
        birth_date: birthDate || null,
        notes: notesWithNationality,
        cpf: cpf.trim() || null,
        rg: rg.trim() || null,
        civil_status: civilStatus.trim() || null,
        profession: profession.trim() || null,
      } : prev);
      setEditing(false);
    } catch (e: unknown) {
      setError(getErrorMessage(e, 'Falha ao salvar'));
    } finally {
      setSaving(false);
    }
  }

  function formatBirthDate(value: string | null) {
    if (!value) return '—';
    return new Date(`${value}T00:00:00`).toLocaleDateString('pt-BR');
  }

  async function refreshPortalMessages() {
    if (!clientId) return;
    setPortalMessagesLoading(true);
    try {
      const sb = requireSupabase();
      await getAuthedUser();
      const { data, error: messagesError } = await sb
        .from('client_messages')
        .select('id,sender,content,created_at')
        .eq('client_id', clientId)
        .order('created_at', { ascending: true });
      if (messagesError) throw new Error(messagesError.message);
      setPortalMessages((data || []) as ClientMessageRow[]);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Falha ao carregar mensagens do portal.'));
    } finally {
      setPortalMessagesLoading(false);
    }
  }

  async function handleSavePortalNotice() {
    if (!clientId) return;
    setPortalNoticeSaving(true);
    setError(null);
    try {
      const sb = requireSupabase();
      const nextNotes = buildClientNotes(row?.notes || null, notes, nationality);
      const { error: updateErr } = await sb
        .from('clients')
        .update({ notes: nextNotes })
        .eq('id', clientId);
      if (updateErr) throw new Error(updateErr.message);

      setRow((prev) => (prev ? { ...prev, notes: nextNotes } : prev));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Falha ao salvar aviso do portal.'));
    } finally {
      setPortalNoticeSaving(false);
    }
  }

  async function handleSendPortalReply() {
    if (!clientId || !portalReply.trim()) return;
    setPortalReplySaving(true);
    setError(null);
    try {
      const sb = requireSupabase();
      await getAuthedUser();
      const { error: insertErr } = await sb.from('client_messages').insert({
        client_id: clientId,
        sender: 'office',
        content: portalReply.trim(),
      });
      if (insertErr) throw new Error(insertErr.message);
      setPortalReply('');
      await refreshPortalMessages();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Falha ao enviar resposta no portal.'));
    } finally {
      setPortalReplySaving(false);
    }
  }

  const agendaQuickLink = clientId
    ? `/app/agenda?new=1&clientId=${clientId}${row?.name ? `&clientName=${encodeURIComponent(row.name)}` : ''}`
    : '/app/agenda';

  function buildPortalAccessText(): string {
    if (!row) return '';
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://www.castrodeoliveiraadv.org';
    const cpfDigits = (row.cpf || '').replace(/\D/g, '');
    const portalUrl = cpfDigits ? `${origin}/portal?cpf=${cpfDigits}` : `${origin}/portal`;
    const firstName = (row.name || '').trim().split(' ')[0] || 'Cliente';
    const hasPlainPin = Boolean(portalPin && /^\d{4,6}$/.test(portalPin));

    const lines = [
      `Olá, ${firstName}! Segue o acesso ao seu Portal Exclusivo da Castro & Oliveira Advocacia:`,
      `• Link: ${portalUrl}`,
      `• Login (CPF): ${row.cpf || 'seu CPF'}`,
      hasPlainPin
        ? `• PIN de acesso: ${portalPin}`
        : '• PIN de acesso: utilize o PIN numérico de 6 dígitos cadastrado no atendimento',
      'Por lá você acompanha processos, envia documentos, assina termos e baixa seus recibos/boletos.',
    ];
    return lines.join('\n');
  }

  async function handleSendPortalAccessWhatsApp() {
    if (!row) return;
    const msg = buildPortalAccessText();
    let digits = String(row.whatsapp || row.phone || '').replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
    if (digits.length >= 12) {
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
      setPortalAccessFeedback('WhatsApp aberto com o convite e link direto do Portal.');
    } else {
      await navigator.clipboard.writeText(msg);
      setCopiedPortalLink(true);
      setPortalAccessFeedback('Convite do Portal copiado para a área de transferência.');
      setTimeout(() => setCopiedPortalLink(false), 2500);
    }
  }

  async function handleCopyPortalAccess() {
    const msg = buildPortalAccessText();
    if (!msg) return;
    await navigator.clipboard.writeText(msg);
    setCopiedPortalLink(true);
    setPortalAccessFeedback('Link e instruções do Portal copiados!');
    setTimeout(() => setCopiedPortalLink(false), 2500);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UserCheck}
        eyebrow="Jurídico"
        title={row?.name || 'Cliente'}
        subtitle="Ficha completa, processos, financeiro e comunicações do cliente."
        actions={
          <>
            {row && (
              <button
                disabled={exportingPdf}
                onClick={() => {
                  setExportingPdf(true);
                  try {
                    generateClientDossier(
                      {
                        name: row.name,
                        phone: row.phone,
                        whatsapp: row.whatsapp,
                        email: row.email,
                        notes: row.notes,
                        created_at: row.created_at,
                      },
                      cases,
                    );
                  } finally {
                    setExportingPdf(false);
                  }
                }}
                className="btn-ghost"
              >
                <FileDown className="h-4 w-4 text-sky-300" strokeWidth={1.75} />
                {exportingPdf ? 'Gerando…' : 'Exportar Dossiê (PDF)'}
              </button>
            )}
            {row && (
              <button
                disabled={generatingDocx}
                onClick={async () => {
                  if (!row) return;
                  setGeneratingDocx(true);
                  try {
                    const data = buildProcuracaoData(row);
                    await generateProcuracaoDocx(data);
                  } catch (err: unknown) {
                    alert(getErrorMessage(err, 'Falha ao gerar procuração.'));
                  } finally {
                    setGeneratingDocx(false);
                  }
                }}
                className="btn-primary"
              >
                <FileText className="h-4 w-4" strokeWidth={1.75} />
                {generatingDocx ? 'Gerando…' : 'Gerar Procuração (Word)'}
              </button>
            )}
            <Link to="/app/clientes" className="btn-ghost">
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              Voltar
            </Link>
          </>
        }
      />

      {!loading && !error && row ? (
        <div className="flex flex-wrap gap-2 rounded-2xl border border-white/10 bg-slate-950/60 p-2 backdrop-blur-xl">
          {[
            { key: 'overview', label: 'Visão Geral & Dados', icon: UserCheck },
            { key: 'cases', label: `Processos & DJE (${cases.length})`, icon: Briefcase },
            { key: 'agenda', label: `Agenda & Prazos (${agendaItems.length})`, icon: Calendar },
            { key: 'drive', label: 'Drive & Documentos', icon: Folder },
            { key: 'finance', label: 'Financeiro & Recibos', icon: Wallet },
            { key: 'chat', label: `Atendimento (${portalMessages.length})`, icon: MessageSquareText },
          ].map((tabItem) => {
            const TabIcon = tabItem.icon;
            const isActive = activeTab === tabItem.key;
            return (
              <button
                key={tabItem.key}
                type="button"
                onClick={() => setActiveTab(tabItem.key as ClientTabKey)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                  isActive
                    ? 'bg-sky-500/20 text-white border border-sky-400/40 shadow-[0_0_16px_rgba(56,189,248,0.16)]'
                    : 'text-white/65 hover:bg-white/5 hover:text-white border border-transparent'
                }`}
              >
                <TabIcon className={`h-3.5 w-3.5 ${isActive ? 'text-sky-300' : 'text-white/45'}`} />
                <span>{tabItem.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {loading ? (
        <Card>
          <div className="text-sm text-white/70">Carregando…</div>
        </Card>
      ) : null}
      {error ? <div className="text-sm text-red-200">{error}</div> : null}

      {!loading && !error && row && activeTab === 'overview' ? (
      <Card>
        <div className="grid gap-3">
            <div className="flex justify-between items-start">
              <div className="flex-1">
                {editing ? (
                  <div className="grid gap-4 mb-4">
                    <label className="text-sm text-white/80">
                      Nome
                      <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                    </label>
                    <div className="grid gap-3 md:grid-cols-3">
                                          <label className="text-sm text-white/80">
                                            Senha do Portal (PIN)
                                            <input
                                              className="input"
                                              value={portalPin}
                                              onChange={(e) => setPortalPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                              placeholder="PIN numérico (até 6 dígitos)"
                                              inputMode="numeric"
                                              maxLength={6}
                                            />
                                            <span className="text-xs text-white/50">Defina ou altere a senha numérica do portal do cliente.</span>
                                          </label>
                      <label className="text-sm text-white/80">
                        Telefone
                        <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
                      </label>
                      <label className="text-sm text-white/80">
                        WhatsApp
                        <input className="input" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
                      </label>
                      <label className="text-sm text-white/80">
                        E-mail
                        <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
                      </label>
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                      <label className="text-sm text-white/80">
                        CPF
                        <input className="input" value={cpf} onChange={(e) => setCpf(e.target.value)} />
                      </label>
                      <label className="text-sm text-white/80">
                        RG
                        <input className="input" value={rg} onChange={(e) => setRg(e.target.value)} />
                      </label>
                      <label className="text-sm text-white/80">
                        Data de Nascimento
                        <input type="date" className="input" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
                      </label>
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                      <label className="text-sm text-white/80">
                        Estado Civil
                        <select className="input" value={civilStatus} onChange={(e) => setCivilStatus(e.target.value)}>
                          <option value="">—</option>
                          <option value="Solteiro(a)">Solteiro(a)</option>
                          <option value="Casado(a)">Casado(a)</option>
                          <option value="Divorciado(a)">Divorciado(a)</option>
                          <option value="Viúvo(a)">Viúvo(a)</option>
                          <option value="União Estável">União Estável</option>
                          <option value="Outro">Outro</option>
                        </select>
                      </label>
                      <label className="text-sm text-white/80">
                        Profissão
                        <input className="input" value={profession} onChange={(e) => setProfession(e.target.value)} />
                      </label>
                      <label className="text-sm text-white/80">
                        Nacionalidade
                        <input className="input" value={nationality} onChange={(e) => setNationality(e.target.value)} placeholder="Ex.: Brasileira" />
                      </label>
                    </div>
                    <label className="text-sm text-white/80">
                      Observações
                      <textarea className="input min-h-[100px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
                    </label>
                    <div className="flex gap-2 mt-2">
                      <button onClick={onSave} disabled={saving} className="btn-primary">
                        {saving ? 'Salvando...' : 'Salvar Alterações'}
                      </button>
                      <button onClick={() => {
                        setEditing(false);
                        setName(row.name);
                        setPhone(row.phone || '');
                        setWhatsapp(row.whatsapp || '');
                        setEmail(row.email || '');
                        setBirthDate(row.birth_date || '');
                        setNotes(cleanNotes(row.notes) || '');
                        setCpf(row.cpf || '');
                        setRg(row.rg || '');
                        setCivilStatus(row.civil_status || '');
                        setProfession(row.profession || '');
                        setNationality(extractNationality(row.notes || ''));
                      }} disabled={saving} className="btn-ghost">
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="text-xs text-white/50">Nome</div>
                      <div className="text-lg font-semibold text-white">{row.name}</div>
                    </div>
                    <div className="grid gap-3 md:grid-cols-3 mt-3">
                      <div>
                        <div className="text-xs text-white/50">Telefone</div>
                        <div className="text-sm text-white/80">{row.phone || '—'}</div>
                      </div>
                      <div>
                        <div className="text-xs text-white/50">WhatsApp</div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-white/80">{row.whatsapp || '—'}</span>
                          {row.whatsapp && (
                            <button
                              onClick={() => void handleSendWhatsApp()}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 transition"
                            >
                              <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                              WhatsApp
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-white/50">E-mail</div>
                        <div className="text-sm text-white/80">{row.email || '—'}</div>
                        <div className="mt-1 text-xs text-white/50">Data de Nascimento</div>
                        <div className="text-sm text-white/80">{formatBirthDate(row.birth_date)}</div>
                      </div>
                    </div>
                    <div className="mt-3">
                      <div className="text-xs text-white/50">Observações</div>
                      <div className="text-sm text-white/80 whitespace-pre-wrap">{cleanNotes(row.notes) || '—'}</div>
                    </div>
                  </>
                )}
              </div>
              
              {!editing && (
                <button onClick={() => setEditing(true)} className="btn-ghost !px-3 !py-1.5 text-xs">
                  Editar Cliente
                </button>
              )}
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/5 p-3 mt-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-white/60">Origem do cadastro</div>
              <div className="mt-2 grid gap-2 text-sm text-white/80 md:grid-cols-3">
                <div>
                  <span className="text-white/50">Canal:</span>{' '}
                  <strong>{extractSourceFromNotes(row.notes) || 'não informado'}</strong>
                </div>
                <div>
                  <span className="text-white/50">Cadastrado por:</span>{' '}
                  <strong>{createdByLabel}</strong>
                </div>
                <div>
                  <span className="text-white/50">Quando:</span>{' '}
                  <strong>{new Date(row.created_at).toLocaleString()}</strong>
                </div>
              </div>
            </div>
          </div>
      </Card>
      ) : null}

      {!loading && !error && row && activeTab === 'overview' ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-white">Ações rápidas & Acesso ao Portal</div>
              <div className="text-xs text-white/60">Atalhos para operar o portal, agenda e financeiro deste cliente.</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleSendPortalAccessWhatsApp()}
                className="inline-flex items-center gap-2 rounded-lg border border-sky-400/35 bg-sky-400/15 px-3 py-2 text-sm font-semibold text-sky-100 transition hover:bg-sky-400/25"
              >
                <MessageCircle className="h-4 w-4" />
                Enviar Acesso do Portal
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPortalAccess()}
                className="btn-ghost !rounded-lg !px-3 !py-2 text-xs"
              >
                {copiedPortalLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedPortalLink ? 'Copiado!' : 'Copiar Link Portal'}
              </button>
              <Link to={agendaQuickLink} className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-3 py-2 text-sm font-semibold text-neutral-950 transition hover:bg-amber-300">
                <CalendarPlus className="h-4 w-4" />
                Agendar Reunião
              </Link>
              <button
                onClick={() => {
                  setActiveTab('finance');
                  setOpenFeesSignal((n) => n + 1);
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-400/20"
              >
                <DollarSign className="h-4 w-4" />
                Adicionar Cobrança
              </button>
            </div>
          </div>
          {portalAccessFeedback ? (
            <div className="mt-3 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3 py-2 text-xs text-emerald-200">
              {portalAccessFeedback}
            </div>
          ) : null}
        </Card>
      ) : null}

      {!loading && !error && row && activeTab === 'overview' ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Megaphone className="h-4 w-4 text-amber-300" />
                Mural / Aviso
              </div>
              <div className="mt-1 text-xs text-white/60">Este texto aparece no bloco &quot;Aviso do Advogado&quot; dentro do portal do cliente.</div>
            </div>
            <button
              type="button"
              onClick={() => void handleSavePortalNotice()}
              disabled={portalNoticeSaving}
              className="btn-primary !rounded-lg !px-3 !py-1.5 !text-xs"
            >
              {portalNoticeSaving ? 'Salvando...' : 'Salvar Aviso'}
            </button>
          </div>
          <textarea
            className="input mt-4 min-h-[120px]"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Escreva aqui o aviso que o cliente verá no portal."
          />
        </Card>
      ) : null}

      {!loading && !error && row && activeTab === 'chat' ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <MessageSquareText className="h-4 w-4 text-sky-300" />
                Chat do Portal
              </div>
              <div className="mt-1 text-xs text-white/60">Mensagens trocadas pelo cliente no portal. As respostas do escritório ficam salvas no histórico.</div>
            </div>
            <button
              type="button"
              onClick={() => void refreshPortalMessages()}
              disabled={portalMessagesLoading}
              className="btn-ghost !rounded-lg !px-3 !py-1.5 !text-xs"
            >
              {portalMessagesLoading ? 'Atualizando...' : 'Atualizar'}
            </button>
          </div>

          <div className="mt-4 max-h-[420px] space-y-3 overflow-y-auto rounded-2xl border border-white/10 bg-white/5 p-4">
            {portalMessagesLoading ? <div className="text-sm text-white/60">Carregando mensagens...</div> : null}
            {!portalMessagesLoading && portalMessages.length === 0 ? (
              <div className="text-sm text-white/60">Nenhuma mensagem trocada pelo portal ainda.</div>
            ) : null}
            {portalMessages.map((message) => {
              const fromClient = message.sender === 'client';
              return (
                <div key={message.id} className={`flex ${fromClient ? 'justify-start' : 'justify-end'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${fromClient ? 'bg-white/10 text-white/85' : 'bg-amber-400/15 text-amber-50'}`}>
                    <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-white/50">
                      {fromClient ? row.name : 'Advogado'}
                    </div>
                    <div className="whitespace-pre-wrap">{message.content}</div>
                    <div className="mt-2 text-[11px] text-white/40">{new Date(message.created_at).toLocaleString('pt-BR')}</div>
                  </div>
                </div>
              );
            })}
          </div>

          <form
            className="mt-4 flex flex-col gap-3 md:flex-row"
            onSubmit={async (e) => {
              e.preventDefault();
              await handleSendPortalReply();
            }}
          >
            <input
              className="input flex-1"
              value={portalReply}
              onChange={(e) => setPortalReply(e.target.value)}
              placeholder="Responder como advogado..."
              disabled={portalReplySaving}
            />
            <button
              type="submit"
              disabled={portalReplySaving || !portalReply.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <SendHorizontal className="h-4 w-4" />
              {portalReplySaving ? 'Enviando...' : 'Enviar Resposta'}
            </button>
          </form>
        </Card>
      ) : null}

      {!loading && !error && row && activeTab === 'cases' ? (
        <div className="space-y-6">
          <Card>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold text-white">Casos do cliente</div>
                <div className="text-xs text-white/60">Vinculados pelo client_id</div>
              </div>
              <div className="flex items-center gap-2">
                {clientId ? (
                  <Link to={`/app/casos?new=1&clientId=${clientId}`} className="btn-primary !rounded-lg !px-3 !py-1.5 !text-xs">
                    Novo caso
                  </Link>
                ) : null}
                <Link to="/app/casos" className="btn-ghost !rounded-lg !px-3 !py-1.5 !text-xs">
                  Ver todos
                </Link>
              </div>
            </div>

            <div className="mt-4 grid gap-2">
              {cases.length === 0 ? <div className="text-sm text-white/60">Nenhum caso vinculado.</div> : null}
              {cases.map((c) => (
                <Link
                  key={c.id}
                  to={`/app/casos/${c.id}`}
                  className="rounded-xl border border-white/10 bg-white/5 p-3 hover:bg-white/10"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="text-sm font-semibold text-white">{c.title}</div>
                    <span className={statusBadge(c.status)}>{getStatusLabel(c.status)}</span>
                  </div>
                  <div className="mt-1 text-xs text-white/50">
                    {c.process_number ? `CNJ: ${c.process_number}` : 'CNJ: —'}
                    {c.area ? ` · ${c.area}` : ''}
                  </div>
                </Link>
              ))}
            </div>
          </Card>

          <Card className="border-sky-400/20">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Radar className="h-4 w-4 text-sky-300" />
                  Publicações DJE deste Cliente
                </div>
                <div className="text-xs text-white/60">Intimações capturadas no Diário Oficial vinculadas aos processos acima.</div>
              </div>
              <Link to="/app/publicacoes" className="btn-ghost !rounded-lg !px-3 !py-1.5 !text-xs">
                Abrir Diário Oficial
              </Link>
            </div>
            <div className="mt-4 grid gap-2">
              {clientPublications.length === 0 ? (
                <div className="text-sm text-white/55">Nenhuma publicação DJE vinculada aos processos deste cliente ainda.</div>
              ) : (
                clientPublications.map((pub) => (
                  <div
                    key={pub.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 p-3 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-semibold text-white">
                        <span className="badge bg-blue-500/20 text-blue-200 border-blue-500/30 text-[10px]">
                          {pub.sigla_tribunal}
                        </span>
                        <span className="font-mono">{pub.numero_processo}</span>
                        {!pub.is_read ? <span className="badge badge-gold text-[10px]">Nova</span> : null}
                      </div>
                      <div className="mt-1 text-white/60">
                        {pub.tipo_comunicacao} · {pub.nome_orgao}
                      </div>
                    </div>
                    <div className="text-white/50 font-mono">
                      {new Date(`${pub.data_disponibilizacao}T00:00:00`).toLocaleDateString('pt-BR')}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      ) : null}

      {!loading && !error && row && activeTab === 'agenda' ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Calendar className="h-4 w-4 text-sky-300" />
                Agenda & Prazos do Cliente
              </div>
              <div className="text-xs text-white/60">Audiências, reuniões e prazos vinculados diretamente a {row.name}.</div>
            </div>
            <Link to={agendaQuickLink} className="btn-primary !rounded-lg !px-3 !py-1.5 !text-xs">
              <CalendarPlus className="h-3.5 w-3.5" />
              Agendar Reunião / Audiência
            </Link>
          </div>

          <div className="mt-4 grid gap-2.5">
            {agendaItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-white/55">
                Nenhum compromisso ou prazo vinculado a este cliente.
              </div>
            ) : (
              agendaItems.map((item) => {
                const when = item.starts_at
                  ? new Date(item.starts_at).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : item.due_date
                    ? `Prazo: ${new Date(`${item.due_date}T00:00:00`).toLocaleDateString('pt-BR')}`
                    : '—';
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 p-3.5 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`badge text-[10px] ${item.kind === 'deadline' ? 'badge-gold' : 'border-sky-400/30 bg-sky-400/10 text-sky-200'}`}>
                          {item.kind === 'deadline' ? 'Prazo' : 'Compromisso'}
                        </span>
                        <span className="text-sm font-semibold text-white">{item.title}</span>
                      </div>
                      <div className="text-white/60">
                        {when}
                        {item.location ? ` · Local: ${item.location}` : ''}
                      </div>
                      {item.notes ? <div className="text-white/50">{item.notes}</div> : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => downloadIcsEvent(item, row.name)}
                      className="btn-ghost !rounded-lg !px-2.5 !py-1.5 !text-[11px]"
                      title="Adicionar ao Google Agenda / Outlook / Apple Calendar"
                    >
                      <Calendar className="h-3.5 w-3.5 text-sky-300" />
                      Baixar .ics
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </Card>
      ) : null}

      {clientId && activeTab === 'drive' ? (
        <div className="space-y-6">
          <Card>
            <DocumentsSection clientId={clientId} />
          </Card>
          <Card>
            <ClientLinksSection clientId={clientId} />
          </Card>
        </div>
      ) : null}

      {clientId && activeTab === 'chat' ? <TimelineSection clientId={clientId} /> : null}

      {!loading && row && activeTab === 'finance' ? (
        <CaseFeesSection
          mode="client"
          officeId={row.office_id}
          client={row}
          cases={cases}
          openModalSignal={openFeesSignal}
          onClientUpdated={() => void reloadClientOnly()}
        />
      ) : null}
    </div>
  );
}
