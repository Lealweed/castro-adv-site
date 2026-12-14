import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpenCheck,
  Bot,
  Briefcase,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Copy,
  Edit3,
  FileCode2,
  Inbox,
  Mail,
  MessageSquare,
  PauseCircle,
  Phone,
  Play,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { formatCpf, onlyDigits } from '@/lib/cpf';
import { formatBrPhone } from '@/lib/phone';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';
import {
  compileTriagePrompt,
  fetchTriagePlaybooksConfig,
  getEngineLabel,
  getViabilityMeta,
  resetTriagePlaybooksConfig,
  runTriagePlaybookAnalysis,
  saveTriagePlaybooksConfig,
  type SavedTriageAnalysis,
  type TriageAnalysisResult,
  type TriagePlaybook,
  type TriagePlaybookConfig,
} from '@/lib/triagePlaybooks';
import { Card } from '@/ui/widgets/Card';
import { PageHeader } from '@/ui/widgets/PageHeader';

type TriageLeadRow = {
  id: string;
  name: string;
  phone: string | null;
  phone_e64?: string | null;
  whatsapp: string | null;
  email: string | null;
  legal_area: string | null;
  case_description: string | null;
  created_at: string;
  cpf: string | null;
};

type ActiveTab = 'leads' | 'playbooks' | 'simulator';

const SIMULATOR_SAMPLES: Array<{
  label: string;
  clientName: string;
  legalArea: string;
  narrative: string;
}> = [
  {
    label: 'Trabalhista recente',
    clientName: 'Mariana Souza',
    legalArea: 'Trabalhista',
    narrative:
      'Fui demitida sem justa causa há 3 meses após trabalhar 4 anos como auxiliar administrativa. Fazia 2 horas extras por dia sem receber e ainda não depositaram meu FGTS nem pagaram as verbas rescisórias. Tenho holerites e conversas no WhatsApp.',
  },
  {
    label: 'Trabalhista (> 2 anos)',
    clientName: 'Carlos Ferreira',
    legalArea: 'Trabalhista',
    narrative:
      'Saí da empresa em 10/03/2022 porque não aguentava mais trabalhar sem registro. Quero saber se ainda posso entrar com processo trabalhista pelas verbas da rescisão.',
  },
  {
    label: 'Cível / Contrato',
    clientName: 'Fernanda Lima',
    legalArea: 'Cível',
    narrative:
      'Fechei um contrato de reforma residencial no valor de R$ 18.000,00, paguei 70% antecipado e o prestador abandonou a obra após quebra de contrato. Tenho o contrato assinado e os comprovantes de PIX.',
  },
  {
    label: 'Família (Divórcio/Pensão)',
    clientName: 'Juliana Alves',
    legalArea: 'Família',
    narrative:
      'Preciso entrar com divórcio litigioso, pedido de pensão alimentícia e regulamentação de guarda de 2 filhos menores. Temos um imóvel financiado.',
  },
  {
    label: 'Criminal urgente',
    clientName: 'Roberto Mendes',
    legalArea: 'Criminal',
    narrative:
      'Meu irmão recebeu intimação policial da delegacia e há um inquérito em andamento, precisamos de defesa criminal com urgência.',
  },
  {
    label: 'Fora de Escopo (INSS)',
    clientName: 'José Ribeiro',
    legalArea: 'Previdenciário',
    narrative:
      'Tive minha aposentadoria por invalidez e pedido de BPC LOAS negados pelo INSS e quero entrar com recurso previdenciário.',
  },
];

function formatDateTime(value: string) {
  if (!value) return '—';

  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}

function resolveLeadPhone(row: TriageLeadRow) {
  return row.phone_e64 || row.whatsapp || row.phone || '';
}

function buildWhatsappHref(phoneRaw: string, text: string) {
  const digits = onlyDigits(phoneRaw);
  if (!digits) return '';
  const withCountry = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(text)}`;
}

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function splitTriggers(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function AnalysisResultPanel({
  analysis,
  engine,
  analyzedAt,
  whatsappPhone,
}: {
  analysis: TriageAnalysisResult;
  engine: 'openai' | 'gemini' | 'playbook_rules';
  analyzedAt?: string;
  whatsappPhone?: string;
}) {
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const viability = getViabilityMeta(analysis.status_viabilidade);
  const jsonText = useMemo(() => JSON.stringify(analysis, null, 2), [analysis]);
  const waHref = whatsappPhone ? buildWhatsappHref(whatsappPhone, analysis.proxima_mensagem_cliente) : '';

  async function copyText(text: string, which: 'msg' | 'json') {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'msg') {
        setCopiedMsg(true);
        setTimeout(() => setCopiedMsg(false), 2000);
      } else {
        setCopiedJson(true);
        setTimeout(() => setCopiedJson(false), 2000);
      }
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-amber-400/25 bg-amber-400/[0.04] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-white">
            <BookOpenCheck className="h-3.5 w-3.5 text-amber-300" />
            {analysis.area_juridica}
          </span>
          <span className="inline-flex items-center rounded-full border border-white/10 bg-neutral-900 px-2.5 py-1 font-mono text-[11px] text-white/80">
            {analysis.cenario_aplicado}
          </span>
          <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${viability.badgeClass}`}>
            {viability.label}
          </span>
        </div>
        <div className="text-[11px] text-white/50">
          {getEngineLabel(engine)}
          {analyzedAt ? ` · ${formatDateTime(analyzedAt)}` : ''}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-neutral-950/70 p-3.5">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-200/80">
          Resumo Técnico para a Advogada
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-white/90">{analysis.resumo_para_advogado}</p>
      </div>

      <div className="rounded-xl border border-white/10 bg-neutral-950/70 p-3.5">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/60">
          Dados Faltantes / Perguntas Objetivas ({analysis.dados_faltantes.length})
        </div>
        {analysis.dados_faltantes.length === 0 ? (
          <div className="mt-2 flex items-center gap-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Nenhuma pergunta adicional obrigatória pendente neste cenário.
          </div>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {analysis.dados_faltantes.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2 text-sm text-white/85">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-[11px] font-semibold text-amber-200">
                  {idx + 1}
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-200/90">
            Próxima Mensagem Sugerida para o Cliente
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(analysis.proxima_mensagem_cliente, 'msg')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/15"
            >
              {copiedMsg ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
              {copiedMsg ? 'Copiada!' : 'Copiar Mensagem'}
            </button>
            {waHref ? (
              <a
                href={waHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-100 transition hover:bg-emerald-500/30"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Enviar no WhatsApp
              </a>
            ) : null}
          </div>
        </div>
        <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-white/90">
          {analysis.proxima_mensagem_cliente}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => setShowJson((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs text-white/60 transition hover:text-white"
        >
          <Code2 className="h-3.5 w-3.5" />
          {showJson ? 'Ocultar saída JSON' : 'Ver saída estruturada (JSON)'}
        </button>
        {showJson ? (
          <button
            type="button"
            onClick={() => void copyText(jsonText, 'json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/80 hover:bg-white/10"
          >
            {copiedJson ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedJson ? 'JSON copiado' : 'Copiar JSON'}
          </button>
        ) : null}
      </div>

      {showJson ? (
        <pre className="max-h-64 overflow-auto rounded-xl border border-white/10 bg-black/60 p-3 font-mono text-xs text-amber-100/90">
          {jsonText}
        </pre>
      ) : null}
    </div>
  );
}

function DataTable({
  rows,
  loading,
  analysesByLeadId,
  onSelect,
}: {
  rows: TriageLeadRow[];
  loading: boolean;
  analysesByLeadId: Record<string, SavedTriageAnalysis>;
  onSelect: (row: TriageLeadRow) => void;
}) {
  return (
    <div className="w-full overflow-x-auto">
      <table className="min-w-[1480px] w-full border-separate border-spacing-0 text-left text-sm text-white/85">
        <thead className="bg-white/5 text-[11px] uppercase tracking-[0.18em] text-white/55">
          <tr>
            <th className="min-w-[200px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium first:rounded-tl-2xl">Nome</th>
            <th className="min-w-[155px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">Telefone</th>
            <th className="min-w-[190px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">E-mail</th>
            <th className="min-w-[155px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">Área</th>
            <th className="min-w-[210px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">Playbook / Viabilidade</th>
            <th className="min-w-[280px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">Caso</th>
            <th className="min-w-[160px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">Data/Hora</th>
            <th className="min-w-[145px] whitespace-nowrap border-b border-white/10 px-4 py-3 font-medium">CPF</th>
            <th className="sticky right-0 min-w-[145px] whitespace-nowrap border-b border-white/10 bg-neutral-950 px-4 py-3 font-medium last:rounded-tr-2xl">AÇÕES</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={9} className="px-4 py-8 text-center text-sm text-white/60">
                Carregando leads...
              </td>
            </tr>
          ) : null}

          {!loading && rows.length === 0 ? (
            <tr>
              <td colSpan={9} className="px-4 py-8 text-center text-sm text-white/60">
                Nenhum lead encontrado na fila de triagem.
              </td>
            </tr>
          ) : null}

          {!loading
            ? rows.map((row) => {
                const saved = analysesByLeadId[row.id];
                const meta = saved ? getViabilityMeta(saved.analysis.status_viabilidade) : null;
                return (
                  <tr
                    key={row.id}
                    onClick={() => onSelect(row)}
                    className="cursor-pointer bg-transparent align-top transition-colors hover:bg-slate-800/50"
                  >
                    <td className="min-w-[200px] border-b border-white/10 px-4 py-3 font-medium text-white">
                      <div>{row.name || 'Sem nome'}</div>
                      <div className="mt-1 text-[11px] font-normal text-amber-200/70">Clique para ver a ficha</div>
                    </td>
                    <td className="min-w-[155px] whitespace-nowrap border-b border-white/10 px-4 py-3 text-white/80">
                      {formatBrPhone(resolveLeadPhone(row)) || '—'}
                    </td>
                    <td className="min-w-[190px] border-b border-white/10 px-4 py-3 text-white/80">{row.email || '—'}</td>
                    <td className="min-w-[155px] border-b border-white/10 px-4 py-3 text-white/80">{row.legal_area || '—'}</td>
                    <td className="min-w-[210px] border-b border-white/10 px-4 py-3 text-white/80">
                      {saved && meta ? (
                        <div className="space-y-1">
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                          <div className="font-mono text-[11px] text-white/55">{saved.analysis.cenario_aplicado}</div>
                        </div>
                      ) : (
                        <span className="text-xs text-white/40">Não analisado</span>
                      )}
                    </td>
                    <td className="min-w-[280px] border-b border-white/10 px-4 py-3 text-white/80">
                      <div className="max-w-[300px] overflow-hidden text-ellipsis line-clamp-2" title={row.case_description || ''}>
                        {row.case_description || '—'}
                      </div>
                    </td>
                    <td className="min-w-[160px] whitespace-nowrap border-b border-white/10 px-4 py-3 text-white/80">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="min-w-[145px] border-b border-white/10 px-4 py-3 text-white/80">{row.cpf ? formatCpf(row.cpf) : '—'}</td>
                    <td className="sticky right-0 min-w-[145px] border-b border-white/10 bg-neutral-950/95 px-4 py-3 text-white/80">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(row);
                        }}
                      >
                        Ver Detalhes
                      </Button>
                    </td>
                  </tr>
                );
              })
            : null}
        </tbody>
      </table>
    </div>
  );
}

function LeadDetailsModal({
  lead,
  playbooks,
  savedAnalysis,
  analyzing,
  onAnalyze,
  onClose,
  onConvertToCase,
  converting,
}: {
  lead: TriageLeadRow | null;
  playbooks: TriagePlaybook[];
  savedAnalysis?: SavedTriageAnalysis;
  analyzing: boolean;
  onAnalyze: (lead: TriageLeadRow, playbookId?: string) => Promise<void>;
  onClose: () => void;
  onConvertToCase: (lead: TriageLeadRow) => void;
  converting: boolean;
}) {
  const [selectedPlaybookId, setSelectedPlaybookId] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPlaybookId('');
    setLocalError(null);
  }, [lead?.id]);

  if (!lead) return null;

  const phone = resolveLeadPhone(lead);

  async function handleRunClick() {
    if (!lead) return;
    setLocalError(null);
    try {
      await onAnalyze(lead, selectedPlaybookId || undefined);
    } catch (err: any) {
      setLocalError(err?.message || 'Não foi possível analisar o relato com o Playbook.');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-neutral-950/95 shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-white/10 bg-neutral-950/95 px-5 py-4 backdrop-blur sm:px-6">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-amber-200/80">Ficha de Atendimento</div>
            <h2 className="mt-1 text-xl font-semibold text-white">{lead.name || 'Lead sem nome'}</h2>
            <p className="mt-1 text-sm text-white/60">Cadastro em {formatDateTime(lead.created_at)}</p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/70 transition hover:bg-white/10 hover:text-white"
            aria-label="Fechar detalhes"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-6 p-5 sm:p-6">
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <UserRound className="h-4 w-4 text-amber-300" />
              Informações de Contato
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-xs uppercase tracking-[0.16em] text-white/45">Nome</div>
                <div className="mt-2 text-sm text-white">{lead.name || '—'}</div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-white/45">
                  <Phone className="h-3.5 w-3.5" />
                  Telefone
                </div>
                <div className="mt-2 text-sm text-white">{formatBrPhone(phone) || '—'}</div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-white/45">
                  <Mail className="h-3.5 w-3.5" />
                  E-mail
                </div>
                <div className="mt-2 break-all text-sm text-white">{lead.email || '—'}</div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-xs uppercase tracking-[0.16em] text-white/45">CPF</div>
                <div className="mt-2 text-sm text-white">{lead.cpf ? formatCpf(lead.cpf) : '—'}</div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4">
            <div className="text-xs uppercase tracking-[0.16em] text-amber-200/80">Área do Direito</div>
            <div className="mt-3">
              <span className="inline-flex items-center rounded-full border border-amber-400/20 bg-amber-400/10 px-3 py-1 text-sm font-medium text-amber-100">
                {lead.legal_area || 'Não informada'}
              </span>
            </div>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-xs uppercase tracking-[0.16em] text-white/45">Relato Completo do Caso</div>
            <div className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-white/85">
              {lead.case_description || 'Nenhum relato informado até o momento.'}
            </div>
          </section>

          {/* Triagem Inteligente por Playbook */}
          <section className="space-y-3 rounded-2xl border border-white/15 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Sparkles className="h-4 w-4 text-amber-300" />
                  Análise pelo Playbook de Triagem
                </div>
                <p className="mt-0.5 text-xs text-white/55">
                  Classifica área, checa prescrição/piso, lista dados faltantes e monta a mensagem de resposta.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedPlaybookId}
                onChange={(e) => setSelectedPlaybookId(e.target.value)}
                className="select min-w-[230px] flex-1"
              >
                <option value="">Detecção Automática pelo Playbook</option>
                {playbooks.map((pb) => (
                  <option key={pb.id} value={pb.id}>
                    {pb.code} — {pb.title} {!pb.active ? '(Pausado)' : ''}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={analyzing || !lead.case_description}
                onClick={() => void handleRunClick()}
                className="btn-primary inline-flex items-center gap-2"
              >
                <Bot className="h-4 w-4" />
                {analyzing ? 'Analisando...' : savedAnalysis ? 'Reanalisar com Playbook' : 'Analisar com Playbook'}
              </button>
            </div>

            {!lead.case_description ? (
              <div className="text-xs text-amber-200/80">
                Este lead ainda não possui descrição do caso para executar a triagem automática.
              </div>
            ) : null}

            {localError ? (
              <div className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-xs text-red-100">{localError}</div>
            ) : null}

            {savedAnalysis ? (
              <AnalysisResultPanel
                analysis={savedAnalysis.analysis}
                engine={savedAnalysis.engine}
                analyzedAt={savedAnalysis.analyzedAt}
                whatsappPhone={phone}
              />
            ) : null}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-2">
            <div className="text-sm text-white/60">Data/Hora do cadastro: {formatDateTime(lead.created_at)}</div>
            <div className="flex flex-wrap items-center gap-2">
              <Link className="btn-ghost" to={`/app/clientes/${lead.id}`} onClick={onClose}>
                Abrir cadastro completo
              </Link>
              <button
                type="button"
                disabled={converting}
                onClick={() => onConvertToCase(lead)}
                className="btn-primary inline-flex items-center gap-2"
              >
                <Briefcase className="h-4 w-4" />
                {converting ? 'Criando Caso...' : 'Converter em Caso / Processo'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlaybookEditorModal({
  playbook,
  onClose,
  onSave,
}: {
  playbook: TriagePlaybook | null;
  onClose: () => void;
  onSave: (updated: TriagePlaybook) => void;
}) {
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [areaJuridica, setAreaJuridica] = useState('');
  const [active, setActive] = useState(true);
  const [isOutOfScope, setIsOutOfScope] = useState(false);
  const [triggersText, setTriggersText] = useState('');
  const [viabilityText, setViabilityText] = useState('');
  const [questionsText, setQuestionsText] = useState('');
  const [systemAction, setSystemAction] = useState('');
  const [clientResponseTemplate, setClientResponseTemplate] = useState('');
  const [minCaseValue, setMinCaseValue] = useState('');
  const [prescriptionMonths, setPrescriptionMonths] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!playbook) return;
    setTitle(playbook.title);
    setCode(playbook.code);
    setAreaJuridica(playbook.areaJuridica);
    setActive(playbook.active);
    setIsOutOfScope(playbook.isOutOfScope);
    setTriggersText(playbook.triggers.join(', '));
    setViabilityText(playbook.viabilityRules.join('\n'));
    setQuestionsText(playbook.requiredQuestions.join('\n'));
    setSystemAction(playbook.systemAction);
    setClientResponseTemplate(playbook.clientResponseTemplate);
    setMinCaseValue(playbook.minCaseValue ? String(playbook.minCaseValue) : '');
    setPrescriptionMonths(playbook.prescriptionMonths ? String(playbook.prescriptionMonths) : '');
    setFormError(null);
  }, [playbook]);

  if (!playbook) return null;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!playbook) return;

    if (!title.trim()) {
      setFormError('Informe um título para o Playbook.');
      return;
    }
    if (!areaJuridica.trim()) {
      setFormError('Informe a área jurídica do Playbook.');
      return;
    }

    const parsedMin = minCaseValue.trim() ? Number(minCaseValue.replace(',', '.')) : null;
    const parsedPresc = prescriptionMonths.trim() ? Number(prescriptionMonths) : null;

    onSave({
      ...playbook,
      title: title.trim(),
      code: (code.trim() || 'Cenario_Custom').replace(/\s+/g, '_'),
      areaJuridica: areaJuridica.trim(),
      active,
      isOutOfScope,
      triggers: splitTriggers(triggersText),
      viabilityRules: splitLines(viabilityText),
      requiredQuestions: splitLines(questionsText),
      systemAction: systemAction.trim(),
      clientResponseTemplate: clientResponseTemplate.trim(),
      minCaseValue: parsedMin && Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : null,
      prescriptionMonths: parsedPresc && Number.isFinite(parsedPresc) && parsedPresc > 0 ? Math.round(parsedPresc) : null,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-neutral-950 shadow-[0_30px_120px_rgba(0,0,0,0.6)]"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-white/10 bg-neutral-950/95 px-6 py-4 backdrop-blur">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-amber-200/80">Editor de Playbook</div>
            <h2 className="mt-0.5 text-lg font-semibold text-white">{title || 'Novo Playbook de Triagem'}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          {formError ? (
            <div className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm text-red-100">{formError}</div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-white/70">Título do Cenário *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Direito Trabalhista (Reclamação)"
                className="input mt-1 w-full"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-white/70">Código do Cenário</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Ex: Cenario_A"
                className="input mt-1 w-full font-mono"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="text-xs font-medium text-white/70">Área Jurídica *</label>
              <input
                type="text"
                value={areaJuridica}
                onChange={(e) => setAreaJuridica(e.target.value)}
                placeholder="Ex: Trabalhista, Cível, Família..."
                className="input mt-1 w-full"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-white/70">Piso Mínimo (R$, opcional)</label>
              <input
                type="number"
                min="0"
                step="100"
                value={minCaseValue}
                onChange={(e) => setMinCaseValue(e.target.value)}
                placeholder="Ex: 5000"
                className="input mt-1 w-full"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-white/70">Prazo Prescricional (meses)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={prescriptionMonths}
                onChange={(e) => setPrescriptionMonths(e.target.value)}
                placeholder="Ex: 24"
                className="input mt-1 w-full"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-white">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
              Playbook ativo na triagem
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-white/85">
              <input
                type="checkbox"
                checked={isOutOfScope}
                onChange={(e) => setIsOutOfScope(e.target.checked)}
                className="h-4 w-4 accent-red-400"
              />
              Marcar como área Fora de Escopo (encerrar e indicar especialista)
            </label>
          </div>

          <div>
            <label className="text-xs font-medium text-white/70">
              Gatilhos / Palavras-chave (separadas por vírgula ou quebra de linha)
            </label>
            <textarea
              rows={3}
              value={triggersText}
              onChange={(e) => setTriggersText(e.target.value)}
              placeholder="demissão, falta de registro, horas extras, verbas rescisórias, fgts..."
              className="input mt-1 w-full"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-white/70">Regras de Viabilidade (uma regra por linha)</label>
            <textarea
              rows={3}
              value={viabilityText}
              onChange={(e) => setViabilityText(e.target.value)}
              placeholder={'Data da saída ocorreu há menos de 2 anos?\nPossui provas mínimas (conversas, holerites, testemunhas)?'}
              className="input mt-1 w-full"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-white/70">
              Perguntas Obrigatórias / Dados Faltantes (uma pergunta por linha)
            </label>
            <textarea
              rows={4}
              value={questionsText}
              onChange={(e) => setQuestionsText(e.target.value)}
              placeholder={'Qual foi a data de admissão e a data de demissão?\nQual era o cargo e salário?\nPossui holerites, CTPS ou conversas?'}
              className="input mt-1 w-full"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-white/70">Ação do Sistema</label>
            <input
              type="text"
              value={systemAction}
              onChange={(e) => setSystemAction(e.target.value)}
              placeholder="Ex: Coletar data de admissão, data de demissão, cargo e motivo da saída."
              className="input mt-1 w-full"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-white/70">
              Modelo de Resposta ao Cliente (use <code className="text-amber-300">{'{nome}'}</code> e{' '}
              <code className="text-amber-300">{'{perguntas}'}</code>)
            </label>
            <textarea
              rows={4}
              value={clientResponseTemplate}
              onChange={(e) => setClientResponseTemplate(e.target.value)}
              placeholder="Olá{nome}! Agradecemos o contato com o escritório Castro & Oliveira Advocacia..."
              className="input mt-1 w-full"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 pt-4">
            <button type="button" onClick={onClose} className="btn-ghost">
              Cancelar
            </button>
            <button type="submit" className="btn-primary inline-flex items-center gap-2">
              <Save className="h-4 w-4" />
              Salvar Playbook
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function PromptPreviewModal({
  open,
  promptText,
  onClose,
}: {
  open: boolean;
  promptText: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-neutral-950 shadow-[0_30px_120px_rgba(0,0,0,0.65)]"
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-6 py-4">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-amber-200/80">Prompt Compilado em Tempo Real</div>
            <h2 className="mt-0.5 text-lg font-semibold text-white">
              Prompt Completo do Assistente de Triagem (ChatGPT / n8n / WhatsApp)
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void handleCopy()} className="btn-primary inline-flex items-center gap-2">
              {copied ? <Check className="h-4 w-4" /> : <ClipboardCopy className="h-4 w-4" />}
              {copied ? 'Copiado!' : 'Copiar Prompt'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-6">
          <pre className="whitespace-pre-wrap rounded-2xl border border-white/10 bg-black/50 p-4 font-mono text-xs leading-relaxed text-amber-100/90">
            {promptText}
          </pre>
        </div>
      </div>
    </div>
  );
}

export function TriagePage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<ActiveTab>('leads');

  // Leads state
  const [rows, setRows] = useState<TriageLeadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedLead, setSelectedLead] = useState<TriageLeadRow | null>(null);
  const [converting, setConverting] = useState(false);

  // Playbooks state
  const [config, setConfig] = useState<TriagePlaybookConfig | null>(null);
  const [analysesByLeadId, setAnalysesByLeadId] = useState<Record<string, SavedTriageAnalysis>>({});
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [playbooksLoading, setPlaybooksLoading] = useState(true);
  const [playbooksSaving, setPlaybooksSaving] = useState(false);
  const [playbooksFeedback, setPlaybooksFeedback] = useState<string | null>(null);
  const [editingPlaybook, setEditingPlaybook] = useState<TriagePlaybook | null>(null);
  const [showPromptModal, setShowPromptModal] = useState(false);
  const [showGuardrailsEditor, setShowGuardrailsEditor] = useState(false);
  const [guardrailsObjectiveDraft, setGuardrailsObjectiveDraft] = useState('');
  const [guardrailsListDraft, setGuardrailsListDraft] = useState('');
  const [analyzingLead, setAnalyzingLead] = useState(false);

  // Simulator state
  const [simClientName, setSimClientName] = useState('');
  const [simLegalArea, setSimLegalArea] = useState('');
  const [simPlaybookId, setSimPlaybookId] = useState('');
  const [simNarrative, setSimNarrative] = useState('');
  const [simRunning, setSimRunning] = useState(false);
  const [simResult, setSimResult] = useState<{
    analysis: TriageAnalysisResult;
    engine: 'openai' | 'gemini' | 'playbook_rules';
    analyzedAt: string;
  } | null>(null);

  async function handleConvertToCase(lead: TriageLeadRow) {
    setConverting(true);
    setError(null);
    try {
      const sb = requireSupabase();
      const user = await getAuthedUser();
      const caseTitle = `${lead.legal_area ? `${lead.legal_area} — ` : 'Processo — '}${lead.name || 'Cliente'}`;

      const { data: createdCase, error: insErr } = await sb
        .from('cases')
        .insert({
          user_id: user.id,
          client_id: lead.id,
          title: caseTitle,
          status: 'peticao_inicial',
          area: lead.legal_area || null,
          description: lead.case_description || null,
        } as any)
        .select('id')
        .single();

      if (insErr) throw new Error(insErr.message);

      await sb.from('case_clients').insert({ case_id: createdCase.id, client_id: lead.id } as any).then(() => null, () => null);

      setSelectedLead(null);
      navigate(`/app/casos/${createdCase.id}`);
    } catch (err: any) {
      setError(err?.message || 'Falha ao converter lead em caso.');
    } finally {
      setConverting(false);
    }
  }

  async function loadLeads() {
    setLoading(true);
    setError(null);

    try {
      const sb = requireSupabase();
      await getAuthedUser();

      const { data, error: qErr } = await sb
        .from('clients')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);

      if (qErr) throw new Error(qErr.message);
      setRows((data || []) as TriageLeadRow[]);
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar fila de triagem.');
    } finally {
      setLoading(false);
    }
  }

  async function loadPlaybooks() {
    setPlaybooksLoading(true);
    try {
      const res = await fetchTriagePlaybooksConfig();
      setConfig(res.config);
      setAnalysesByLeadId(res.analysesByLeadId || {});
      setLlmConfigured(Boolean(res.llmConfigured));
      setGuardrailsObjectiveDraft(res.config.roleObjective);
      setGuardrailsListDraft(res.config.globalGuardrails.join('\n'));
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar Playbooks de Triagem.');
    } finally {
      setPlaybooksLoading(false);
    }
  }

  async function loadAll() {
    await Promise.all([loadLeads(), loadPlaybooks()]);
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedLead && !editingPlaybook && !showPromptModal) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (editingPlaybook) setEditingPlaybook(null);
        else if (showPromptModal) setShowPromptModal(false);
        else setSelectedLead(null);
      }
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [selectedLead, editingPlaybook, showPromptModal]);

  async function persistConfig(nextConfig: TriagePlaybookConfig, feedbackText: string) {
    setPlaybooksSaving(true);
    setError(null);
    setPlaybooksFeedback(null);
    try {
      const res = await saveTriagePlaybooksConfig(nextConfig);
      setConfig(res.config);
      setGuardrailsObjectiveDraft(res.config.roleObjective);
      setGuardrailsListDraft(res.config.globalGuardrails.join('\n'));
      setPlaybooksFeedback(feedbackText);
      setTimeout(() => setPlaybooksFeedback(null), 3500);
    } catch (err: any) {
      setError(err?.message || 'Falha ao salvar configuração de playbooks.');
    } finally {
      setPlaybooksSaving(false);
    }
  }

  function handleCreateNewPlaybook() {
    const nextIdx = (config?.playbooks.length || 0) + 1;
    const letter = String.fromCharCode(64 + Math.min(26, nextIdx));
    setEditingPlaybook({
      id: `pb_${Date.now()}`,
      code: `Cenario_${letter}`,
      title: '',
      areaJuridica: '',
      active: true,
      isOutOfScope: false,
      triggers: [],
      viabilityRules: [],
      requiredQuestions: [],
      systemAction: '',
      clientResponseTemplate:
        'Olá{nome}! Agradecemos por entrar em contato com o escritório Castro & Oliveira Advocacia. Para analisarmos seu caso com precisão, por favor informe:\n{perguntas}',
      minCaseValue: null,
      prescriptionMonths: null,
    });
  }

  function handleSavePlaybookFromModal(updated: TriagePlaybook) {
    if (!config) return;
    const exists = config.playbooks.some((pb) => pb.id === updated.id);
    const nextPlaybooks = exists
      ? config.playbooks.map((pb) => (pb.id === updated.id ? updated : pb))
      : [...config.playbooks, updated];

    setEditingPlaybook(null);
    void persistConfig(
      { ...config, playbooks: nextPlaybooks },
      exists ? `Playbook "${updated.title}" atualizado e salvo!` : `Playbook "${updated.title}" criado com sucesso!`,
    );
  }

  function handleTogglePlaybookActive(pb: TriagePlaybook) {
    if (!config) return;
    const nextPlaybooks = config.playbooks.map((item) =>
      item.id === pb.id ? { ...item, active: !item.active } : item,
    );
    void persistConfig(
      { ...config, playbooks: nextPlaybooks },
      `Playbook "${pb.title}" ${pb.active ? 'pausado' : 'ativado'}.`,
    );
  }

  function handleDuplicatePlaybook(pb: TriagePlaybook) {
    if (!config) return;
    const copy: TriagePlaybook = {
      ...pb,
      id: `pb_${Date.now()}`,
      code: `${pb.code}_Copia`,
      title: `${pb.title} (Cópia)`,
    };
    void persistConfig(
      { ...config, playbooks: [...config.playbooks, copy] },
      `Playbook "${pb.title}" duplicado.`,
    );
  }

  function handleDeletePlaybook(pb: TriagePlaybook) {
    if (!config) return;
    if (config.playbooks.length <= 1) {
      setError('Mantenha pelo menos um Playbook cadastrado.');
      return;
    }
    if (!window.confirm(`Deseja realmente excluir o Playbook "${pb.title}"?`)) return;
    const nextPlaybooks = config.playbooks.filter((item) => item.id !== pb.id);
    void persistConfig({ ...config, playbooks: nextPlaybooks }, `Playbook "${pb.title}" removido.`);
  }

  function handleSaveGuardrails() {
    if (!config) return;
    const nextGuardrails = splitLines(guardrailsListDraft);
    void persistConfig(
      {
        ...config,
        roleObjective: guardrailsObjectiveDraft.trim() || config.roleObjective,
        globalGuardrails: nextGuardrails.length > 0 ? nextGuardrails : config.globalGuardrails,
      },
      'Diretrizes globais e Guardrails salvos!',
    );
  }

  async function handleResetPlaybooks() {
    if (!window.confirm('Restaurar os 6 Playbooks padrão do escritório Castro & Oliveira?')) return;
    setPlaybooksSaving(true);
    setError(null);
    setPlaybooksFeedback(null);
    try {
      const res = await resetTriagePlaybooksConfig();
      setConfig(res.config);
      setGuardrailsObjectiveDraft(res.config.roleObjective);
      setGuardrailsListDraft(res.config.globalGuardrails.join('\n'));
      setPlaybooksFeedback('Playbooks padrão restaurados com sucesso.');
      setTimeout(() => setPlaybooksFeedback(null), 3500);
    } catch (err: any) {
      setError(err?.message || 'Falha ao restaurar playbooks padrão.');
    } finally {
      setPlaybooksSaving(false);
    }
  }

  async function handleAnalyzeLead(lead: TriageLeadRow, playbookId?: string) {
    setAnalyzingLead(true);
    try {
      const res = await runTriagePlaybookAnalysis({
        leadId: lead.id,
        clientName: lead.name || undefined,
        legalArea: lead.legal_area || undefined,
        narrative: lead.case_description || '',
        playbookId,
      });

      const saved: SavedTriageAnalysis = {
        leadId: lead.id,
        clientName: lead.name,
        legalArea: lead.legal_area,
        playbookId: playbookId || null,
        engine: res.engine,
        analyzedAt: res.analyzedAt,
        analysis: res.analysis,
      };
      setAnalysesByLeadId((prev) => ({ ...prev, [lead.id]: saved }));
    } finally {
      setAnalyzingLead(false);
    }
  }

  async function handleRunSimulator(e: React.FormEvent) {
    e.preventDefault();
    if (!simNarrative.trim()) {
      setError('Cole ou digite o relato do cliente no Simulador para testar o Playbook.');
      return;
    }
    setSimRunning(true);
    setError(null);
    try {
      const res = await runTriagePlaybookAnalysis({
        clientName: simClientName.trim() || undefined,
        legalArea: simLegalArea.trim() || undefined,
        narrative: simNarrative.trim(),
        playbookId: simPlaybookId || undefined,
      });
      setSimResult({
        analysis: res.analysis,
        engine: res.engine,
        analyzedAt: res.analyzedAt,
      });
    } catch (err: any) {
      setError(err?.message || 'Falha ao executar simulação do playbook.');
    } finally {
      setSimRunning(false);
    }
  }

  const stats = useMemo(() => {
    const withArea = rows.filter((row) => Boolean(row.legal_area)).length;
    const withCase = rows.filter((row) => Boolean(row.case_description)).length;
    const analyzedCount = rows.filter((row) => Boolean(analysesByLeadId[row.id])).length;
    const activePlaybooksCount = config ? config.playbooks.filter((p) => p.active).length : 0;

    return {
      total: rows.length,
      withArea,
      withCase,
      analyzedCount,
      activePlaybooksCount,
      totalPlaybooksCount: config?.playbooks.length || 0,
    };
  }, [rows, analysesByLeadId, config]);

  const compiledPromptText = useMemo(() => {
    if (!config) return '';
    return compileTriagePrompt(config);
  }, [config]);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Inbox}
        eyebrow="Jurídico · Inteligência de Triagem"
        title="Triagem / Leads & Playbooks"
        subtitle="Gerencie os leads iniciais, crie seus próprios Playbooks de triagem e gere pré-análises estruturadas com resposta pronta."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setShowPromptModal(true)} disabled={!config} className="btn-ghost">
              <FileCode2 className="h-4 w-4" strokeWidth={1.75} />
              Prompt Completo
            </button>
            <button type="button" onClick={() => void loadAll()} disabled={loading || playbooksLoading} className="btn-ghost">
              <RefreshCw className={`h-4 w-4 ${loading || playbooksLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              Atualizar
            </button>
          </div>
        }
      />

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1.5 rounded-2xl border border-white/10 bg-white/[0.04] p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('leads')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeTab === 'leads'
                ? 'bg-amber-400 text-neutral-950 shadow'
                : 'text-white/70 hover:bg-white/5 hover:text-white'
            }`}
          >
            <Inbox className="h-4 w-4" />
            Fila de Triagem ({rows.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('playbooks')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeTab === 'playbooks'
                ? 'bg-amber-400 text-neutral-950 shadow'
                : 'text-white/70 hover:bg-white/5 hover:text-white'
            }`}
          >
            <BookOpenCheck className="h-4 w-4" />
            Playbooks de Triagem ({stats.activePlaybooksCount}/{stats.totalPlaybooksCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('simulator')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeTab === 'simulator'
                ? 'bg-amber-400 text-neutral-950 shadow'
                : 'text-white/70 hover:bg-white/5 hover:text-white'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            Simulador de Triagem
          </button>
        </div>

        <div className="text-xs text-white/55">
          Motor ativo:{' '}
          <span className="font-medium text-amber-200">
            {llmConfigured ? 'IA + Playbook do Escritório' : 'Motor de Regras dos Playbooks'}
          </span>
        </div>
      </div>

      {error ? <div className="rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-100">{error}</div> : null}
      {playbooksFeedback ? (
        <div className="rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-4 text-sm text-emerald-100">
          {playbooksFeedback}
        </div>
      ) : null}

      {/* TAB 1: LEADS */}
      {activeTab === 'leads' ? (
        <>
          <div className="grid gap-3 md:grid-cols-4">
            <Card className="border-white/10 bg-white/5">
              <div className="text-xs uppercase tracking-[0.18em] text-white/50">Leads carregados</div>
              <div className="mt-2 text-3xl font-semibold text-white">{loading ? '—' : stats.total}</div>
            </Card>

            <Card className="border-amber-400/20 bg-amber-400/5">
              <div className="text-xs uppercase tracking-[0.18em] text-amber-200/80">Com área definida</div>
              <div className="mt-2 text-3xl font-semibold text-amber-100">{loading ? '—' : stats.withArea}</div>
            </Card>

            <Card className="border-emerald-400/20 bg-emerald-500/5">
              <div className="text-xs uppercase tracking-[0.18em] text-emerald-200/80">Com resumo do caso</div>
              <div className="mt-2 text-3xl font-semibold text-emerald-100">{loading ? '—' : stats.withCase}</div>
            </Card>

            <Card className="border-sky-400/20 bg-sky-500/5">
              <div className="text-xs uppercase tracking-[0.18em] text-sky-200/80">Analisados via Playbook</div>
              <div className="mt-2 text-3xl font-semibold text-sky-100">{loading ? '—' : stats.analyzedCount}</div>
            </Card>
          </div>

          <Card className="px-0 py-0">
            <div className="border-b border-white/10 px-4 py-4 sm:px-5">
              <div className="text-sm font-semibold text-white">Fila em modo planilha</div>
              <div className="mt-1 text-xs text-white/55">
                Ordenação automática por data de cadastro mais recente. Clique em qualquer lead para aplicar o Playbook de Triagem.
              </div>
              <div className="mt-2 text-xs text-amber-200/80">(Deslize a tabela para o lado para ver mais colunas)</div>
            </div>

            <div className="w-full overflow-x-auto">
              <DataTable
                rows={rows}
                loading={loading}
                analysesByLeadId={analysesByLeadId}
                onSelect={setSelectedLead}
              />
            </div>
          </Card>
        </>
      ) : null}

      {/* TAB 2: PLAYBOOKS BUILDER */}
      {activeTab === 'playbooks' ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div>
              <h2 className="text-base font-semibold text-white">Construtor de Playbooks do Escritório</h2>
              <p className="mt-0.5 text-xs text-white/60">
                Crie, edite, pause ou duplique cenários de triagem para as áreas da Castro &amp; Oliveira. Todas as regras alimentam o Simulador, a análise dos leads e o Prompt completo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGuardrailsEditor((prev) => !prev)}
                className="btn-ghost"
              >
                <ShieldCheck className="h-4 w-4 text-amber-300" />
                {showGuardrailsEditor ? 'Ocultar Guardrails' : 'Papel & Guardrails'}
              </button>
              <button
                type="button"
                disabled={playbooksSaving || !config}
                onClick={() => void handleResetPlaybooks()}
                className="btn-ghost"
              >
                <RotateCcw className="h-4 w-4" />
                Restaurar Padrão
              </button>
              <button
                type="button"
                disabled={playbooksSaving || !config}
                onClick={handleCreateNewPlaybook}
                className="btn-primary inline-flex items-center gap-2"
              >
                <Plus className="h-4 w-4" />
                Novo Playbook
              </button>
            </div>
          </div>

          {showGuardrailsEditor && config ? (
            <Card className="space-y-4 border-amber-400/20 bg-amber-400/[0.03]">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="h-4 w-4 text-amber-300" />
                Papel do Assistente e Diretrizes Globais de Segurança (Guardrails)
              </div>
              <div>
                <label className="text-xs font-medium text-white/70">Papel e Objetivo Geral</label>
                <textarea
                  rows={3}
                  value={guardrailsObjectiveDraft}
                  onChange={(e) => setGuardrailsObjectiveDraft(e.target.value)}
                  className="input mt-1 w-full"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-white/70">Guardrails (uma diretriz por linha)</label>
                <textarea
                  rows={4}
                  value={guardrailsListDraft}
                  onChange={(e) => setGuardrailsListDraft(e.target.value)}
                  className="input mt-1 w-full"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={playbooksSaving}
                  onClick={handleSaveGuardrails}
                  className="btn-primary inline-flex items-center gap-2"
                >
                  <Save className="h-4 w-4" />
                  Salvar Diretrizes Globais
                </button>
              </div>
            </Card>
          ) : null}

          {playbooksLoading || !config ? (
            <Card>
              <div className="py-10 text-center text-sm text-white/60">Carregando Playbooks configurados...</div>
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {config.playbooks.map((pb) => (
                <Card
                  key={pb.id}
                  className={`flex flex-col justify-between gap-4 border transition ${
                    pb.active
                      ? pb.isOutOfScope
                        ? 'border-red-400/25 bg-red-500/[0.03]'
                        : 'border-white/10 bg-white/[0.04]'
                      : 'border-white/5 bg-white/[0.02] opacity-65'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md border border-amber-400/25 bg-amber-400/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-200">
                            {pb.code}
                          </span>
                          <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-xs text-white">
                            {pb.areaJuridica}
                          </span>
                          {pb.isOutOfScope ? (
                            <span className="rounded-full border border-red-400/30 bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-red-200">
                              Fora de Escopo
                            </span>
                          ) : null}
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              pb.active
                                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                                : 'border-white/15 bg-white/5 text-white/60'
                            }`}
                          >
                            {pb.active ? 'Ativo' : 'Pausado'}
                          </span>
                        </div>
                        <h3 className="mt-2 text-base font-semibold text-white">{pb.title}</h3>
                      </div>
                    </div>

                    {pb.triggers.length > 0 ? (
                      <div>
                        <div className="text-[11px] uppercase tracking-[0.15em] text-white/45">Gatilhos</div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {pb.triggers.slice(0, 8).map((trig, idx) => (
                            <span
                              key={idx}
                              className="rounded-lg border border-white/10 bg-black/30 px-2 py-0.5 text-xs text-white/80"
                            >
                              {trig}
                            </span>
                          ))}
                          {pb.triggers.length > 8 ? (
                            <span className="px-1.5 py-0.5 text-xs text-white/50">+{pb.triggers.length - 8}</span>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-2 text-xs text-white/70">
                      {pb.prescriptionMonths ? (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-orange-400/25 bg-orange-500/10 px-2.5 py-1 text-orange-200">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Prescrição: {pb.prescriptionMonths} meses
                        </span>
                      ) : null}
                      {pb.minCaseValue ? (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-sky-400/25 bg-sky-500/10 px-2.5 py-1 text-sky-200">
                          Piso: R$ {pb.minCaseValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                        </span>
                      ) : null}
                      <span className="inline-flex items-center rounded-lg border border-white/10 bg-white/5 px-2.5 py-1">
                        {pb.requiredQuestions.length} pergunta(s) obrigatória(s)
                      </span>
                    </div>

                    {pb.systemAction ? (
                      <p className="text-xs leading-relaxed text-white/65">
                        <strong className="text-white/85">Ação:</strong> {pb.systemAction}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                    <button
                      type="button"
                      disabled={playbooksSaving}
                      onClick={() => handleTogglePlaybookActive(pb)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-white/80 transition hover:bg-white/10"
                    >
                      {pb.active ? (
                        <>
                          <PauseCircle className="h-3.5 w-3.5 text-amber-300" />
                          Pausar
                        </>
                      ) : (
                        <>
                          <PlayCircle className="h-3.5 w-3.5 text-emerald-300" />
                          Ativar
                        </>
                      )}
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={playbooksSaving}
                        onClick={() => setEditingPlaybook(pb)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-1.5 text-xs font-medium text-amber-100 transition hover:bg-amber-400/20"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={playbooksSaving}
                        onClick={() => handleDuplicatePlaybook(pb)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-white/80 transition hover:bg-white/10"
                        title="Duplicar Playbook"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Duplicar
                      </button>
                      <button
                        type="button"
                        disabled={playbooksSaving}
                        onClick={() => handleDeletePlaybook(pb)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/20 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200 transition hover:bg-red-500/20"
                        title="Excluir Playbook"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 3: SIMULATOR */}
      {activeTab === 'simulator' ? (
        <div className="grid gap-5 lg:grid-cols-12">
          <Card className="space-y-4 lg:col-span-6">
            <div>
              <h2 className="text-base font-semibold text-white">Testar Playbooks com um Relato ou Documento</h2>
              <p className="mt-1 text-xs text-white/60">
                Simule exatamente como seus Playbooks classificam um caso real antes de usar no atendimento ou no WhatsApp.
              </p>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-200/80">
                Exemplos rápidos (1 clique)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SIMULATOR_SAMPLES.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => {
                      setSimClientName(sample.clientName);
                      setSimLegalArea(sample.legalArea);
                      setSimNarrative(sample.narrative);
                      setSimPlaybookId('');
                    }}
                    className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/80 transition hover:border-amber-400/35 hover:bg-amber-400/10 hover:text-amber-100"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={(e) => void handleRunSimulator(e)} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-white/70">Nome do Cliente (opcional)</label>
                  <input
                    type="text"
                    value={simClientName}
                    onChange={(e) => setSimClientName(e.target.value)}
                    placeholder="Ex: Mariana Souza"
                    className="input mt-1 w-full"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-white/70">Área informada (opcional)</label>
                  <input
                    type="text"
                    value={simLegalArea}
                    onChange={(e) => setSimLegalArea(e.target.value)}
                    placeholder="Ex: Trabalhista"
                    className="input mt-1 w-full"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-white/70">Playbook aplicado</label>
                <select
                  value={simPlaybookId}
                  onChange={(e) => setSimPlaybookId(e.target.value)}
                  className="select mt-1 w-full"
                >
                  <option value="">Detecção Automática (analisar todos os Playbooks ativos)</option>
                  {(config?.playbooks || []).map((pb) => (
                    <option key={pb.id} value={pb.id}>
                      {pb.code} — {pb.title} {!pb.active ? '(Pausado)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-white/70">Relato do Potencial Cliente ou Texto de Documento *</label>
                <textarea
                  rows={6}
                  value={simNarrative}
                  onChange={(e) => setSimNarrative(e.target.value)}
                  placeholder="Cole aqui a mensagem recebida no WhatsApp, o relato do formulário ou o texto de um documento enviado..."
                  className="input mt-1 w-full"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSimClientName('');
                    setSimLegalArea('');
                    setSimNarrative('');
                    setSimPlaybookId('');
                    setSimResult(null);
                  }}
                  className="btn-ghost"
                >
                  Limpar
                </button>
                <button type="submit" disabled={simRunning} className="btn-primary inline-flex items-center gap-2">
                  <Play className="h-4 w-4" />
                  {simRunning ? 'Processando...' : 'Executar Triagem'}
                </button>
              </div>
            </form>
          </Card>

          <div className="lg:col-span-6">
            {simResult ? (
              <AnalysisResultPanel
                analysis={simResult.analysis}
                engine={simResult.engine}
                analyzedAt={simResult.analyzedAt}
              />
            ) : (
              <Card className="flex h-full min-h-[320px] flex-col items-center justify-center border-dashed border-white/15 text-center">
                <Bot className="h-10 w-10 text-amber-300/70" />
                <div className="mt-3 text-sm font-semibold text-white">Resultado Estruturado da Triagem</div>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-white/55">
                  Escolha um exemplo ao lado ou cole o relato de um cliente e clique em{' '}
                  <strong className="text-white/80">Executar Triagem</strong> para ver a classificação, alertas do playbook e resposta pronta.
                </p>
              </Card>
            )}
          </div>
        </div>
      ) : null}

      <LeadDetailsModal
        lead={selectedLead}
        playbooks={config?.playbooks || []}
        savedAnalysis={selectedLead ? analysesByLeadId[selectedLead.id] : undefined}
        analyzing={analyzingLead}
        onAnalyze={handleAnalyzeLead}
        onClose={() => setSelectedLead(null)}
        onConvertToCase={(lead) => void handleConvertToCase(lead)}
        converting={converting}
      />

      <PlaybookEditorModal
        playbook={editingPlaybook}
        onClose={() => setEditingPlaybook(null)}
        onSave={handleSavePlaybookFromModal}
      />

      <PromptPreviewModal
        open={showPromptModal}
        promptText={compiledPromptText}
        onClose={() => setShowPromptModal(false)}
      />
    </div>
  );
}
