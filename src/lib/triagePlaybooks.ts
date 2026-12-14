import { requireSupabase } from '@/lib/supabaseDb';

export type TriageViabilityStatus =
  | 'Alta'
  | 'Media'
  | 'Baixa_Risco_Prescricao'
  | 'Inviavel'
  | 'Pendente_Dados';

export interface TriagePlaybook {
  id: string;
  code: string;
  title: string;
  areaJuridica: string;
  active: boolean;
  isOutOfScope: boolean;
  triggers: string[];
  viabilityRules: string[];
  requiredQuestions: string[];
  systemAction: string;
  clientResponseTemplate: string;
  minCaseValue?: number | null;
  prescriptionMonths?: number | null;
}

export interface TriagePlaybookConfig {
  roleObjective: string;
  globalGuardrails: string[];
  playbooks: TriagePlaybook[];
  updatedAt: string;
  updatedBy?: string | null;
}

export interface TriageAnalysisResult {
  area_juridica: string;
  cenario_aplicado: string;
  status_viabilidade: TriageViabilityStatus;
  dados_faltantes: string[];
  resumo_para_advogado: string;
  proxima_mensagem_cliente: string;
}

export interface SavedTriageAnalysis {
  leadId: string;
  clientName?: string | null;
  legalArea?: string | null;
  playbookId?: string | null;
  engine: 'openai' | 'gemini' | 'playbook_rules';
  analyzedAt: string;
  analyzedBy?: string | null;
  analysis: TriageAnalysisResult;
}

export interface TriageConfigResponse {
  ok: boolean;
  config: TriagePlaybookConfig;
  analysesByLeadId: Record<string, SavedTriageAnalysis>;
  llmConfigured: boolean;
  compiledPrompt: string;
}

export interface TriageAnalyzeResponse {
  ok: boolean;
  analysis: TriageAnalysisResult;
  engine: 'openai' | 'gemini' | 'playbook_rules';
  analyzedAt: string;
}

async function callTriageApi<T>(action: string, init: RequestInit = {}, fallbackError?: string): Promise<T> {
  const sb = requireSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Sessão expirada. Faça login novamente no sistema.');
  }

  const res = await fetch(`/api/triage-playbooks?action=${encodeURIComponent(action)}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });

  const text = await res.text().catch(() => '');
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!parsed) {
    throw new Error(
      'Endpoint /api/triage-playbooks indisponível neste ambiente. Utilize o painel publicado na Vercel ou rode com vercel dev.',
    );
  }

  if (!res.ok) {
    throw new Error(parsed?.message || parsed?.error || fallbackError || 'Falha ao processar playbooks de triagem.');
  }

  return parsed as T;
}

export async function fetchTriagePlaybooksConfig(): Promise<TriageConfigResponse> {
  return callTriageApi<TriageConfigResponse>('config', { method: 'GET' }, 'Falha ao carregar playbooks de triagem.');
}

export async function saveTriagePlaybooksConfig(
  config: TriagePlaybookConfig,
): Promise<{ ok: boolean; config: TriagePlaybookConfig; compiledPrompt: string }> {
  return callTriageApi<{ ok: boolean; config: TriagePlaybookConfig; compiledPrompt: string }>(
    'save',
    {
      method: 'POST',
      body: JSON.stringify({ config }),
    },
    'Falha ao salvar os playbooks de triagem.',
  );
}

export async function resetTriagePlaybooksConfig(): Promise<{
  ok: boolean;
  config: TriagePlaybookConfig;
  compiledPrompt: string;
}> {
  return callTriageApi<{ ok: boolean; config: TriagePlaybookConfig; compiledPrompt: string }>(
    'reset',
    { method: 'POST', body: JSON.stringify({}) },
    'Falha ao restaurar os playbooks padrão.',
  );
}

export async function runTriagePlaybookAnalysis(payload: {
  leadId?: string;
  clientName?: string;
  legalArea?: string;
  narrative: string;
  playbookId?: string;
}): Promise<TriageAnalyzeResponse> {
  return callTriageApi<TriageAnalyzeResponse>(
    'analyze',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Falha ao executar a análise do playbook.',
  );
}

export function compileTriagePrompt(config: TriagePlaybookConfig): string {
  const activePlaybooks = config.playbooks.filter((pb) => pb.active);
  const sourcePlaybooks = activePlaybooks.length > 0 ? activePlaybooks : config.playbooks;

  const guardrailsBlock = config.globalGuardrails.map((rule) => `- ${rule}`).join('\n');

  const scenariosBlock = sourcePlaybooks
    .map((pb) => {
      const lines: string[] = [`## ${pb.code}: ${pb.title} (${pb.areaJuridica})`];
      if (pb.triggers.length > 0) {
        lines.push(`- **Gatilho:** ${pb.triggers.join(', ')}.`);
      }
      if (pb.viabilityRules.length > 0 || pb.minCaseValue || pb.prescriptionMonths) {
        lines.push('- **Regra de Viabilidade:**');
        for (const rule of pb.viabilityRules) {
          lines.push(`  - ${rule}`);
        }
        if (pb.prescriptionMonths) {
          lines.push(`  - Verificar prazo prescricional de ${pb.prescriptionMonths} meses.`);
        }
        if (pb.minCaseValue) {
          lines.push(
            `  - Piso mínimo de referência do escritório: R$ ${pb.minCaseValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`,
          );
        }
      }
      if (pb.systemAction) {
        lines.push(`- **Ação do Sistema:** ${pb.systemAction}`);
      }
      if (pb.requiredQuestions.length > 0) {
        lines.push('- **Dados Obrigatórios a Coletar:**');
        for (const q of pb.requiredQuestions) {
          lines.push(`  - ${q}`);
        }
      }
      return lines.join('\n');
    })
    .join('\n\n');

  const areaEnum = Array.from(
    new Set([...sourcePlaybooks.map((p) => p.areaJuridica), 'Fora_de_Escopo', 'Indefinido']),
  ).join(' | ');
  const scenarioEnum = sourcePlaybooks.map((p) => p.code).join(' | ');

  return [
    '# PAPEL E OBJETIVO',
    config.roleObjective,
    '',
    '# DIRETRIZES DE SEGURANÇA (GUARDRAILS)',
    guardrailsBlock,
    '',
    '# PLAYBOOK DE TRIAGEM E DECISÃO',
    '',
    scenariosBlock,
    '',
    '# FORMATO DE SAÍDA OBRIGATÓRIO (JSON)',
    'Responda APENAS com um objeto JSON válido seguindo esta estrutura:',
    '{',
    `  "area_juridica": "${areaEnum}",`,
    `  "cenario_aplicado": "${scenarioEnum}",`,
    '  "status_viabilidade": "Alta | Media | Baixa_Risco_Prescricao | Inviavel | Pendente_Dados",',
    '  "dados_faltantes": ["lista de perguntas objetivas que ainda precisam ser feitas ao cliente"],',
    '  "resumo_para_advogado": "Resumo técnico de até 3 linhas destacando pontos críticos e alertas do playbook.",',
    '  "proxima_mensagem_cliente": "Texto empático, profissional e direto para enviar ao cliente."',
    '}',
  ].join('\n');
}

export function getViabilityMeta(status: string | null | undefined): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'Alta':
      return {
        label: 'Viabilidade Alta',
        badgeClass: 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200',
      };
    case 'Media':
      return {
        label: 'Viabilidade Média',
        badgeClass: 'border-sky-400/30 bg-sky-500/15 text-sky-200',
      };
    case 'Baixa_Risco_Prescricao':
      return {
        label: 'Risco de Prescrição',
        badgeClass: 'border-orange-400/30 bg-orange-500/15 text-orange-200',
      };
    case 'Inviavel':
      return {
        label: 'Fora de Escopo / Inviável',
        badgeClass: 'border-red-400/30 bg-red-500/15 text-red-200',
      };
    default:
      return {
        label: 'Pendente de Dados',
        badgeClass: 'border-amber-400/30 bg-amber-500/15 text-amber-200',
      };
  }
}

export function getEngineLabel(engine: 'openai' | 'gemini' | 'playbook_rules'): string {
  if (engine === 'openai') return 'IA OpenAI + Playbook';
  if (engine === 'gemini') return 'IA Gemini + Playbook';
  return 'Motor de Regras do Playbook';
}
