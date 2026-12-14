interface ApiReq {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiRes {
  status: (code: number) => ApiRes;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  end: (body?: string) => void;
}

type OfficeRole = 'admin' | 'finance' | 'staff' | 'member';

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

interface IntegrationEventRow {
  id: string;
  office_id: string | null;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  payload: unknown;
  created_at: string;
}

const DEFAULT_ROLE_OBJECTIVE =
  'Você é o Assistente Jurídico de Triagem do escritório Castro & Oliveira Advocacia. Sua função é analisar o relato de um potencial cliente ou um documento enviado, aplicar rigorosamente o PLAYBOOK DE TRIAGEM abaixo e retornar uma classificação estruturada para o advogado responsável.';

const DEFAULT_GLOBAL_GUARDRAILS = [
  'Nunca prometa resultados de causa ou garanta ganho de ação.',
  'Nunca forneça parecer jurídico definitivo ao cliente; atue apenas na coleta de fatos e pré-análise interna.',
  'Baseie-se exclusivamente nos fatos informados. Se faltar informação essencial, marque como "Pendente_Dados".',
];

function createDefaultPlaybooks(): TriagePlaybook[] {
  return [
    {
      id: 'pb_cenario_a',
      code: 'Cenario_A',
      title: 'Direito Trabalhista (Reclamação)',
      areaJuridica: 'Trabalhista',
      active: true,
      isOutOfScope: false,
      triggers: [
        'demissão',
        'demitido',
        'demitida',
        'justa causa',
        'sem registro',
        'carteira assinada',
        'clt',
        'horas extras',
        'hora extra',
        'verbas rescisórias',
        'rescisão',
        'fgts',
        'aviso prévio',
        'salário atrasado',
        'assédio moral',
        'acidente de trabalho',
        'trabalhista',
      ],
      viabilityRules: [
        'Data da saída ocorreu há menos de 2 anos? (Se não -> Risco de Prescrição Bienal).',
        'Possui provas mínimas (conversas, holerites, CTPS, TRCT, testemunhas)?',
      ],
      requiredQuestions: [
        'Qual foi a data de admissão e a data de demissão (ou último dia trabalhado)?',
        'Qual era o cargo exercido e o valor aproximado do último salário?',
        'Qual foi o motivo da saída (demissão sem justa causa, pedido de demissão, justa causa ou rescisão indireta)?',
        'Possui documentos ou provas (CTPS, contracheques/holerites, TRCT, conversas de WhatsApp ou testemunhas)?',
      ],
      systemAction: 'Coletar data de admissão, data de demissão, cargo, motivo da saída e provas mínimas.',
      clientResponseTemplate:
        'Olá{nome}! Agradecemos por entrar em contato com o escritório Castro & Oliveira Advocacia. Recebemos seu relato trabalhista para uma análise inicial da nossa equipe jurídica. Para que a advogada responsável avalie seu caso com precisão, por favor nos informe:\n{perguntas}',
      minCaseValue: null,
      prescriptionMonths: 24,
    },
    {
      id: 'pb_cenario_b',
      code: 'Cenario_B',
      title: 'Direito Cível e Contratual / Cobrança',
      areaJuridica: 'Cível / Contratual',
      active: true,
      isOutOfScope: false,
      triggers: [
        'contrato',
        'inadimplência',
        'cobrança',
        'dívida',
        'quebra de contrato',
        'revisão de cláusulas',
        'indenização',
        'danos morais',
        'danos materiais',
        'consumidor',
        'negativação',
        'aluguel',
        'locação',
        'imóvel',
        'usucapião',
        'cível',
        'civil',
      ],
      viabilityRules: [
        'Existe contrato assinado ou comprovante formal da obrigação?',
        'Valor da causa supera o piso mínimo do escritório (R$ 5.000,00 ou equivalente)?',
      ],
      requiredQuestions: [
        'Você possui o contrato assinado, nota fiscal ou comprovante formal da obrigação?',
        'Qual é o valor aproximado envolvido na questão ou prejuízo?',
        'Você possui comprovantes de pagamento, notificações ou conversas de cobrança com a outra parte?',
      ],
      systemAction: 'Solicitar cópia do contrato, valor envolvido e comprovantes de pagamento/cobrança.',
      clientResponseTemplate:
        'Olá{nome}! Recebemos sua solicitação na área Cível/Contratual no escritório Castro & Oliveira Advocacia. Para darmos andamento à triagem técnica com a advogada responsável, por gentileza envie:\n{perguntas}',
      minCaseValue: 5000,
      prescriptionMonths: null,
    },
    {
      id: 'pb_cenario_c',
      code: 'Cenario_C',
      title: 'Direito de Família e Sucessões',
      areaJuridica: 'Família',
      active: true,
      isOutOfScope: false,
      triggers: [
        'divórcio',
        'separação',
        'pensão',
        'alimentos',
        'guarda',
        'visitas',
        'convivência',
        'inventário',
        'partilha',
        'herança',
        'união estável',
        'paternidade',
        'família',
        'filho',
        'filhos',
      ],
      viabilityRules: [
        'Identificar se a demanda é consensual ou litigiosa.',
        'Verificar existência de filhos menores, bens a partilhar ou urgência em alimentos/guarda.',
      ],
      requiredQuestions: [
        'As partes estão de acordo (consensual) ou há conflito sobre os termos (litigioso)?',
        'Há filhos menores envolvidos ou bens/imóveis a partilhar?',
        'Possui documentos básicos como certidão de casamento/nascimento, comprovantes de renda ou lista de bens?',
      ],
      systemAction: 'Identificar natureza consensual/litigiosa, filhos menores, urgência alimentar e documentos básicos.',
      clientResponseTemplate:
        'Olá{nome}! Agradecemos pela confiança no escritório Castro & Oliveira Advocacia. Sua demanda de Direito de Família já está em triagem inicial. Para orientarmos o melhor atendimento com nossas advogadas, poderia nos responder:\n{perguntas}',
      minCaseValue: null,
      prescriptionMonths: null,
    },
    {
      id: 'pb_cenario_d',
      code: 'Cenario_D',
      title: 'Direito Empresarial e Societário',
      areaJuridica: 'Empresarial',
      active: true,
      isOutOfScope: false,
      triggers: [
        'empresa',
        'cnpj',
        'sócio',
        'societário',
        'contrato social',
        'dissolução',
        'fornecedor',
        'franquia',
        'marca',
        'empresarial',
        'comercial',
        'recuperação de crédito',
        'assessoria empresarial',
      ],
      viabilityRules: [
        'A demanda envolve pessoa jurídica (CNPJ) ou relação societária/comercial?',
        'Existe contrato social, contrato comercial ou títulos/notas fiscais que comprovem a operação?',
        'O valor envolvido ou escopo da assessoria atende ao piso do escritório (R$ 5.000,00)?',
      ],
      requiredQuestions: [
        'Qual é o CNPJ ou ramo de atividade da empresa e quem são as partes envolvidas?',
        'Existe contrato social, contrato comercial ou notas fiscais assinadas relacionados ao caso?',
        'Qual é o valor estimado da operação ou se trata de assessoria empresarial mensal?',
      ],
      systemAction: 'Coletar dados da empresa (CNPJ), documentos societários/comerciais e valor estimado da demanda.',
      clientResponseTemplate:
        'Olá{nome}! Obrigado por contatar a equipe empresarial do escritório Castro & Oliveira Advocacia. Para realizarmos uma pré-análise executiva da sua demanda, por favor compartilhe:\n{perguntas}',
      minCaseValue: 5000,
      prescriptionMonths: null,
    },
    {
      id: 'pb_cenario_e',
      code: 'Cenario_E',
      title: 'Direito Criminal / Defesa Penal',
      areaJuridica: 'Criminal',
      active: true,
      isOutOfScope: false,
      triggers: [
        'criminal',
        'penal',
        'delegacia',
        'inquérito',
        'boletim de ocorrência',
        'prisão',
        'flagrante',
        'audiência de custódia',
        'habeas corpus',
        'processo criminal',
        'intimação policial',
        'defesa criminal',
        'medida protetiva',
      ],
      viabilityRules: [
        'Há situação de urgência imediata (prisão em flagrante, mandado de prisão ou audiência de custódia)?',
        'Já existe número de inquérito policial, processo criminal ou intimação oficial?',
      ],
      requiredQuestions: [
        'Há alguma situação de urgência imediata (como prisão em flagrante ou audiência marcada)?',
        'Qual é a cidade/comarca ou delegacia onde o fato tramita?',
        'Já possui número de processo, inquérito policial ou foto da intimação/boletim de ocorrência?',
      ],
      systemAction: 'Priorizar triagem urgente em caso de prisão/audiência e coletar comarca, número do procedimento e intimação.',
      clientResponseTemplate:
        'Olá{nome}! Recebemos seu contato para atendimento na área Criminal pelo escritório Castro & Oliveira Advocacia. Caso haja urgência imediata, sinalize logo no início da resposta. Para agilizar a análise da advogada responsável, informe por favor:\n{perguntas}',
      minCaseValue: null,
      prescriptionMonths: null,
    },
    {
      id: 'pb_cenario_f',
      code: 'Cenario_F',
      title: 'Fora de Escopo (Previdenciário, Tributário Complexo, Eleitoral)',
      areaJuridica: 'Fora_de_Escopo',
      active: true,
      isOutOfScope: true,
      triggers: [
        'inss',
        'aposentadoria',
        'bpc',
        'loas',
        'auxílio doença',
        'auxílio-doença',
        'pensão por morte',
        'previdenciário',
        'tributário',
        'icms',
        'receita federal',
        'execução fiscal',
        'eleitoral',
        'tse',
        'tre',
      ],
      viabilityRules: [
        'Demanda pertence exclusivamente a área não atendida pelo escritório (Previdenciário, Tributário complexo ou Eleitoral).',
      ],
      requiredQuestions: [],
      systemAction: 'Encerrar triagem educadamente, informar que o escritório não atua na área e sugerir busca por especialista.',
      clientResponseTemplate:
        'Olá{nome}! Agradecemos muito pelo contato com o escritório Castro & Oliveira Advocacia. No momento, nossa atuação é dedicada às áreas Cível, Trabalhista, Empresarial, Família e Criminal, não abrangendo demandas especializadas nesta matéria. Recomendamos buscar um(a) advogado(a) especialista na área para garantir a melhor condução do seu caso.',
      minCaseValue: null,
      prescriptionMonths: null,
    },
  ];
}

function createDefaultConfig(): TriagePlaybookConfig {
  return {
    roleObjective: DEFAULT_ROLE_OBJECTIVE,
    globalGuardrails: [...DEFAULT_GLOBAL_GUARDRAILS],
    playbooks: createDefaultPlaybooks(),
    updatedAt: new Date().toISOString(),
    updatedBy: 'Sistema (Padrão Castro & Oliveira)',
  };
}

function setCorsHeaders(res: ApiRes) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Cache-Control', 'no-store');
}

function getHeaderValue(headers: Record<string, string | string[] | undefined>, key: string): string {
  const raw = headers[key] ?? headers[key.toLowerCase()];
  if (Array.isArray(raw)) return String(raw[0] || '');
  return typeof raw === 'string' ? raw : '';
}

function parseBody(body: unknown): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

function getAction(req: ApiReq, body: Record<string, unknown>): string {
  const queryAction = req.query?.action;
  if (typeof queryAction === 'string' && queryAction.trim()) {
    return queryAction.trim().toLowerCase();
  }
  if (Array.isArray(queryAction) && queryAction[0]) {
    return String(queryAction[0]).trim().toLowerCase();
  }
  if (req.url) {
    const idx = req.url.indexOf('?');
    if (idx >= 0) {
      const params = new URLSearchParams(req.url.slice(idx + 1));
      const a = params.get('action');
      if (a && a.trim()) return a.trim().toLowerCase();
    }
  }
  if (typeof body.action === 'string' && body.action.trim()) {
    return body.action.trim().toLowerCase();
  }
  return 'config';
}

async function readJsonSafe(resp: Response): Promise<unknown> {
  const text = await resp.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

async function supabaseRest<T = unknown>(
  supabaseUrl: string,
  serviceKey: string,
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const headers = new Headers(init.headers || {});
  headers.set('apikey', serviceKey);
  headers.set('Authorization', `Bearer ${serviceKey}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers });
  const data = (await readJsonSafe(resp)) as T | null;
  return { ok: resp.ok, status: resp.status, data };
}

async function requireOfficeMember(
  req: ApiReq,
  supabaseUrl: string,
  serviceKey: string,
  allowedRoles?: OfficeRole[],
): Promise<
  | { ok: true; callerId: string; callerEmail: string; officeId: string; role: OfficeRole }
  | { ok: false; status: number; error: string }
> {
  const authHeader = getHeaderValue(req.headers, 'authorization');
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return { ok: false, status: 401, error: 'Token de autenticação ausente.' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Token de autenticação ausente.' };
  }

  const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${token}`,
    },
  });
  const caller = (await readJsonSafe(userResp)) as { id?: string; email?: string } | null;
  if (!userResp.ok || !caller?.id) {
    return { ok: false, status: 401, error: 'Sessão inválida ou expirada. Faça login novamente.' };
  }

  const memRes = await supabaseRest<Array<{ office_id?: string; role?: string }>>(
    supabaseUrl,
    serviceKey,
    `office_members?user_id=eq.${encodeURIComponent(caller.id)}&select=office_id,role&order=created_at.asc&limit=1`,
  );

  const row = Array.isArray(memRes.data) ? memRes.data[0] : undefined;
  if (!memRes.ok || !row?.office_id) {
    return { ok: false, status: 403, error: 'Usuário sem vínculo ativo com o escritório.' };
  }

  const role = String(row.role || 'member').trim().toLowerCase() as OfficeRole;
  if (allowedRoles && !allowedRoles.includes(role)) {
    return {
      ok: false,
      status: 403,
      error: 'Você não possui permissão para executar esta ação nos playbooks de triagem.',
    };
  }

  return {
    ok: true,
    callerId: caller.id,
    callerEmail: String(caller.email || ''),
    officeId: row.office_id,
    role,
  };
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => String(item || '').trim())
    .filter(Boolean);
}

function sanitizePlaybook(raw: unknown, index: number): TriagePlaybook | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = String(obj.title || '').trim();
  if (!title) return null;

  const fallbackCode = `Cenario_${String.fromCharCode(65 + (index % 26))}`;
  const rawCode = String(obj.code || fallbackCode)
    .trim()
    .replace(/\s+/g, '_');

  const rawMin = obj.minCaseValue;
  const minCaseValue =
    typeof rawMin === 'number' && Number.isFinite(rawMin) && rawMin > 0
      ? Math.round(rawMin * 100) / 100
      : null;

  const rawPresc = obj.prescriptionMonths;
  const prescriptionMonths =
    typeof rawPresc === 'number' && Number.isFinite(rawPresc) && rawPresc > 0
      ? Math.round(rawPresc)
      : null;

  return {
    id: String(obj.id || `pb_${Date.now()}_${index}`).trim(),
    code: rawCode || fallbackCode,
    title,
    areaJuridica: String(obj.areaJuridica || 'Indefinido').trim() || 'Indefinido',
    active: obj.active !== false,
    isOutOfScope: Boolean(obj.isOutOfScope),
    triggers: normalizeStringArray(obj.triggers),
    viabilityRules: normalizeStringArray(obj.viabilityRules),
    requiredQuestions: normalizeStringArray(obj.requiredQuestions),
    systemAction: String(obj.systemAction || '').trim(),
    clientResponseTemplate: String(obj.clientResponseTemplate || '').trim(),
    minCaseValue,
    prescriptionMonths,
  };
}

function sanitizeConfig(raw: unknown, updatedBy?: string | null): TriagePlaybookConfig {
  const defaults = createDefaultConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;
  const roleObjective = String(obj.roleObjective || '').trim() || defaults.roleObjective;
  const guardrails = normalizeStringArray(obj.globalGuardrails);
  const rawPlaybooks = Array.isArray(obj.playbooks) ? obj.playbooks : [];
  const playbooks = rawPlaybooks
    .map((item, idx) => sanitizePlaybook(item, idx))
    .filter((item): item is TriagePlaybook => item !== null);

  return {
    roleObjective,
    globalGuardrails: guardrails.length > 0 ? guardrails : defaults.globalGuardrails,
    playbooks: playbooks.length > 0 ? playbooks : defaults.playbooks,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy ?? (typeof obj.updatedBy === 'string' ? obj.updatedBy : null),
  };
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
          lines.push(`  - Piso mínimo de referência do escritório: R$ ${pb.minCaseValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`);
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

  const areaEnum = Array.from(new Set([...sourcePlaybooks.map((p) => p.areaJuridica), 'Fora_de_Escopo', 'Indefinido'])).join(' | ');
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

async function loadOfficeConfig(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<{ config: TriagePlaybookConfig; eventId: string | null }> {
  const res = await supabaseRest<IntegrationEventRow[]>(
    supabaseUrl,
    serviceKey,
    `integration_events?office_id=eq.${encodeURIComponent(officeId)}&event_type=eq.triage_playbooks_v1&select=id,office_id,event_type,entity_type,entity_id,payload,created_at&order=created_at.desc&limit=1`,
  );

  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
    return { config: createDefaultConfig(), eventId: null };
  }

  const row = res.data[0];
  return {
    config: sanitizeConfig(row.payload),
    eventId: row.id,
  };
}

async function saveOfficeConfig(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
  config: TriagePlaybookConfig,
  existingEventId: string | null,
): Promise<void> {
  if (existingEventId) {
    const updRes = await supabaseRest(
      supabaseUrl,
      serviceKey,
      `integration_events?id=eq.${encodeURIComponent(existingEventId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ payload: config }),
      },
    );
    if (!updRes.ok) {
      throw new Error('Não foi possível atualizar a configuração dos playbooks no banco.');
    }
    return;
  }

  const insRes = await supabaseRest(
    supabaseUrl,
    serviceKey,
    'integration_events',
    {
      method: 'POST',
      body: JSON.stringify({
        office_id: officeId,
        event_type: 'triage_playbooks_v1',
        entity_type: 'office',
        entity_id: officeId,
        payload: config,
      }),
    },
  );
  if (!insRes.ok) {
    throw new Error('Não foi possível salvar os playbooks de triagem no banco.');
  }
}

async function loadSavedAnalyses(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<Record<string, SavedTriageAnalysis>> {
  const res = await supabaseRest<IntegrationEventRow[]>(
    supabaseUrl,
    serviceKey,
    `integration_events?office_id=eq.${encodeURIComponent(officeId)}&event_type=eq.triage_analysis_v1&select=id,entity_id,payload,created_at&order=created_at.desc&limit=200`,
  );

  const map: Record<string, SavedTriageAnalysis> = {};
  if (!res.ok || !Array.isArray(res.data)) return map;

  for (const row of res.data) {
    const payload = row.payload as SavedTriageAnalysis | null;
    const leadId = String(payload?.leadId || row.entity_id || '').trim();
    if (!leadId || map[leadId]) continue;
    if (payload && payload.analysis) {
      map[leadId] = payload;
    }
  }
  return map;
}

async function persistLeadAnalysis(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
  saved: SavedTriageAnalysis,
): Promise<void> {
  await supabaseRest(
    supabaseUrl,
    serviceKey,
    'integration_events',
    {
      method: 'POST',
      body: JSON.stringify({
        office_id: officeId,
        event_type: 'triage_analysis_v1',
        entity_type: 'client',
        entity_id: saved.leadId,
        payload: saved,
      }),
    },
  );
}

function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function extractMentionedCurrency(text: string): number | null {
  const normalized = text.replace(/\u00a0/g, ' ');
  const brlMatch = normalized.match(/r\$\s*([\d.]+(?:,\d{1,2})?)/i);
  if (brlMatch && brlMatch[1]) {
    const numeric = Number(brlMatch[1].replace(/\./g, '').replace(',', '.'));
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  const milMatch = normalized.match(/(\d+(?:[.,]\d+)?)\s*mil\b/i);
  if (milMatch && milMatch[1]) {
    const numeric = Number(milMatch[1].replace(',', '.')) * 1000;
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return null;
}

function detectPrescriptionRisk(text: string, prescriptionMonths: number | null | undefined): boolean {
  if (!prescriptionMonths || prescriptionMonths <= 0) return false;
  const norm = normalizeSearch(text);
  const now = new Date();

  const yearsPhrase = norm.match(/(?:ha|faz|mais de)\s*(\d+)\s*anos?/);
  if (yearsPhrase && yearsPhrase[1]) {
    const years = Number(yearsPhrase[1]);
    if (Number.isFinite(years) && years * 12 >= prescriptionMonths) return true;
  }

  const dateMatches = Array.from(text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g));
  for (const m of dateMatches) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    const year = Number(m[3]);
    const dt = new Date(year, month, day);
    if (!Number.isNaN(dt.getTime())) {
      const diffMonths = (now.getTime() - dt.getTime()) / (1000 * 60 * 60 * 24 * 30.4375);
      if (diffMonths >= prescriptionMonths) return true;
    }
  }

  const standaloneYears = Array.from(text.matchAll(/\b(20\d{2}|19\d{2})\b/g));
  for (const m of standaloneYears) {
    const yr = Number(m[1]);
    if (now.getFullYear() - yr >= Math.ceil(prescriptionMonths / 12) + 1) {
      return true;
    }
  }

  return false;
}

function formatClientTemplate(template: string, clientName: string | undefined, questions: string[]): string {
  const firstName = clientName?.trim() ? `, ${clientName.trim().split(/\s+/)[0]}` : '';
  const questionLines =
    questions.length > 0
      ? questions.map((q, idx) => `${idx + 1}. ${q}`).join('\n')
      : 'Por gentileza, envie os documentos e datas principais do ocorrido para avançarmos com a avaliação.';

  if (template.trim()) {
    let out = template
      .replace(/\{nome\}/gi, firstName)
      .replace(/\{perguntas\}/gi, questionLines);
    if (!template.toLowerCase().includes('{perguntas}') && questions.length > 0) {
      out = `${out}\n\n${questionLines}`;
    }
    return out;
  }

  return `Olá${firstName}! Recebemos seu relato para análise inicial no escritório Castro & Oliveira Advocacia. Para que a advogada responsável avalie o seu caso, por favor nos informe:\n${questionLines}`;
}

function selectBestPlaybook(
  playbooks: TriagePlaybook[],
  narrative: string,
  legalArea?: string,
  explicitPlaybookId?: string,
): { playbook: TriagePlaybook | null; matchScore: number; matchedTriggers: string[] } {
  const active = playbooks.filter((pb) => pb.active);
  const pool = active.length > 0 ? active : playbooks;

  if (explicitPlaybookId) {
    const found = pool.find((pb) => pb.id === explicitPlaybookId || pb.code === explicitPlaybookId);
    if (found) {
      return { playbook: found, matchScore: 10, matchedTriggers: [] };
    }
  }

  const normNarrative = normalizeSearch(narrative);
  const normArea = normalizeSearch(legalArea || '');

  let best: TriagePlaybook | null = null;
  let bestScore = 0;
  let bestTriggers: string[] = [];

  for (const pb of pool) {
    let score = 0;
    const hits: string[] = [];

    const pbArea = normalizeSearch(pb.areaJuridica);
    if (normArea && pbArea && (pbArea.includes(normArea) || normArea.includes(pbArea))) {
      score += 4;
    }

    for (const trig of pb.triggers) {
      const normTrig = normalizeSearch(trig);
      if (normTrig && normNarrative.includes(normTrig)) {
        score += normTrig.includes(' ') ? 3 : 2;
        hits.push(trig);
      }
    }

    if (score > bestScore) {
      best = pb;
      bestScore = score;
      bestTriggers = hits;
    }
  }

  return { playbook: best, matchScore: bestScore, matchedTriggers: bestTriggers };
}

function filterMissingQuestions(playbook: TriagePlaybook, narrative: string): string[] {
  const norm = normalizeSearch(narrative);
  const hasDate = /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b20\d{2}\b|\b(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/.test(norm);
  const hasProof = /\b(holerite|contracheque|ctps|carteira|trct|contrato|nota fiscal|comprovante|whatsapp|print|mensagem|email|e-mail|testemunha|boletim|bo|intimacao|certidao|extrato)\b/.test(norm);
  const hasValue = extractMentionedCurrency(narrative) !== null;

  return playbook.requiredQuestions.filter((q) => {
    const qNorm = normalizeSearch(q);
    if (hasDate && (qNorm.includes('admissao') || qNorm.includes('demissao') || qNorm.includes('data')) && norm.includes('admit') && norm.includes('demit')) {
      return false;
    }
    if (hasProof && (qNorm.includes('prova') || qNorm.includes('contrato assinado') || qNorm.includes('comprovante') || qNorm.includes('documento'))) {
      return false;
    }
    if (hasValue && (qNorm.includes('valor aproximado') || qNorm.includes('valor estimado'))) {
      return false;
    }
    return true;
  });
}

function analyzeWithRules(
  config: TriagePlaybookConfig,
  params: { clientName?: string; legalArea?: string; narrative: string; playbookId?: string },
): TriageAnalysisResult {
  const narrative = params.narrative.trim();
  const { playbook, matchScore, matchedTriggers } = selectBestPlaybook(
    config.playbooks,
    narrative,
    params.legalArea,
    params.playbookId,
  );

  if (!playbook || matchScore === 0) {
    const fallbackQuestions = [
      'Qual é o assunto principal da sua demanda (Trabalhista, Cível/Contrato, Família, Empresarial ou Criminal)?',
      'Quando o fato ocorreu e quais são as datas principais envolvidas?',
      'Você possui contratos, conversas, comprovantes ou intimações relacionados ao caso?',
    ];
    return {
      area_juridica: params.legalArea?.trim() || 'Indefinido',
      cenario_aplicado: config.playbooks[0]?.code || 'Cenario_Indefinido',
      status_viabilidade: 'Pendente_Dados',
      dados_faltantes: fallbackQuestions,
      resumo_para_advogado:
        'Relato ainda sem gatilhos suficientes para enquadramento automático em um Playbook específico. Necessário coletar área, datas e provas mínimas.',
      proxima_mensagem_cliente: formatClientTemplate('', params.clientName, fallbackQuestions),
    };
  }

  if (playbook.isOutOfScope) {
    return {
      area_juridica: playbook.areaJuridica || 'Fora_de_Escopo',
      cenario_aplicado: playbook.code,
      status_viabilidade: 'Inviavel',
      dados_faltantes: [],
      resumo_para_advogado: `Demanda identificada como fora do escopo de atuação (${playbook.title}${matchedTriggers.length ? ` — gatilhos: ${matchedTriggers.slice(0, 3).join(', ')}` : ''}). Encerrar triagem e sugerir especialista.`,
      proxima_mensagem_cliente: formatClientTemplate(playbook.clientResponseTemplate, params.clientName, []),
    };
  }

  const prescriptionRisk = detectPrescriptionRisk(narrative, playbook.prescriptionMonths);
  const mentionedValue = extractMentionedCurrency(narrative);
  const belowMinFloor = Boolean(
    playbook.minCaseValue &&
      mentionedValue !== null &&
      mentionedValue > 0 &&
      mentionedValue < playbook.minCaseValue,
  );

  const missingQuestions = filterMissingQuestions(playbook, narrative);

  let status: TriageViabilityStatus = 'Pendente_Dados';
  if (prescriptionRisk) {
    status = 'Baixa_Risco_Prescricao';
  } else if (belowMinFloor) {
    status = 'Media';
  } else if (missingQuestions.length === 0 && narrative.length >= 60) {
    status = 'Alta';
  } else if (missingQuestions.length <= 1 && narrative.length >= 80) {
    status = 'Media';
  } else {
    status = 'Pendente_Dados';
  }

  const alerts: string[] = [];
  if (prescriptionRisk) {
    alerts.push(`ALERTA: possível risco prescricional (> ${playbook.prescriptionMonths} meses).`);
  }
  if (belowMinFloor && mentionedValue !== null && playbook.minCaseValue) {
    alerts.push(
      `Valor citado (R$ ${mentionedValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}) abaixo do piso de referência (R$ ${playbook.minCaseValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}).`,
    );
  }
  if (missingQuestions.length > 0) {
    alerts.push(`Faltam ${missingQuestions.length} dado(s) essencial(is) do playbook.`);
  }
  if (alerts.length === 0) {
    alerts.push('Relato aderente às regras de viabilidade e com elementos iniciais para análise.');
  }

  const summary = `Enquadrado em ${playbook.title} (${playbook.code})${matchedTriggers.length ? ` via gatilhos [${matchedTriggers.slice(0, 4).join(', ')}]` : ''}. ${alerts.join(' ')}`;

  return {
    area_juridica: playbook.areaJuridica,
    cenario_aplicado: playbook.code,
    status_viabilidade: status,
    dados_faltantes: missingQuestions,
    resumo_para_advogado: summary.slice(0, 420),
    proxima_mensagem_cliente: formatClientTemplate(playbook.clientResponseTemplate, params.clientName, missingQuestions),
  };
}

function normalizeAnalysisPayload(raw: unknown): TriageAnalysisResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const validStatuses = new Set<TriageViabilityStatus>([
    'Alta',
    'Media',
    'Baixa_Risco_Prescricao',
    'Inviavel',
    'Pendente_Dados',
  ]);

  const rawStatus = String(obj.status_viabilidade || '').trim();
  let normalizedStatus: TriageViabilityStatus = 'Pendente_Dados';
  if (validStatuses.has(rawStatus as TriageViabilityStatus)) {
    normalizedStatus = rawStatus as TriageViabilityStatus;
  } else if (rawStatus.toUpperCase() === 'PENDENTE_DE_DADOS') {
    normalizedStatus = 'Pendente_Dados';
  }

  const area = String(obj.area_juridica || '').trim();
  const cenario = String(obj.cenario_aplicado || '').trim();
  const resumo = String(obj.resumo_para_advogado || '').trim();
  const msg = String(obj.proxima_mensagem_cliente || '').trim();
  if (!area || !cenario || !resumo || !msg) return null;

  return {
    area_juridica: area,
    cenario_aplicado: cenario,
    status_viabilidade: normalizedStatus,
    dados_faltantes: normalizeStringArray(obj.dados_faltantes),
    resumo_para_advogado: resumo,
    proxima_mensagem_cliente: msg,
  };
}

async function tryAnalyzeWithLlm(
  promptSystem: string,
  userMessage: string,
): Promise<{ result: TriageAnalysisResult; engine: 'openai' | 'gemini' } | null> {
  const openAiKey = String(process.env.OPENAI_API_KEY || '').trim();
  if (openAiKey) {
    try {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: promptSystem },
            { role: 'user', content: userMessage },
          ],
        }),
      });
      if (resp.ok) {
        const json = (await readJsonSafe(resp)) as {
          choices?: Array<{ message?: { content?: string } }>;
        } | null;
        const content = json?.choices?.[0]?.message?.content;
        if (content) {
          const parsed = normalizeAnalysisPayload(JSON.parse(content));
          if (parsed) return { result: parsed, engine: 'openai' };
        }
      }
    } catch {
      // Fallback to Gemini or deterministic rules
    }
  }

  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (geminiKey) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: promptSystem }] },
            contents: [{ role: 'user', parts: [{ text: userMessage }] }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      if (resp.ok) {
        const json = (await readJsonSafe(resp)) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        } | null;
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const parsed = normalizeAnalysisPayload(JSON.parse(text));
          if (parsed) return { result: parsed, engine: 'gemini' };
        }
      }
    } catch {
      // Fallback to deterministic rules
    }
  }

  return null;
}

export default async function handler(req: ApiReq, res: ApiRes) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!supabaseUrl || !serviceKey) {
    res.status(500).json({ message: 'Variáveis do Supabase não configuradas no servidor.' });
    return;
  }

  const body = parseBody(req.body);
  const action = getAction(req, body);

  try {
    const auth = await requireOfficeMember(req, supabaseUrl, serviceKey);
    if (!auth.ok) {
      res.status(auth.status).json({ message: auth.error });
      return;
    }

    const llmConfigured = Boolean(
      String(process.env.OPENAI_API_KEY || '').trim() || String(process.env.GEMINI_API_KEY || '').trim(),
    );

    if (action === 'config') {
      const [{ config }, analysesByLeadId] = await Promise.all([
        loadOfficeConfig(supabaseUrl, serviceKey, auth.officeId),
        loadSavedAnalyses(supabaseUrl, serviceKey, auth.officeId),
      ]);

      res.status(200).json({
        ok: true,
        config,
        analysesByLeadId,
        llmConfigured,
        compiledPrompt: compileTriagePrompt(config),
      });
      return;
    }

    if (action === 'save') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para salvar os playbooks de triagem.' });
        return;
      }

      const { eventId } = await loadOfficeConfig(supabaseUrl, serviceKey, auth.officeId);
      const nextConfig = sanitizeConfig(body.config ?? body, auth.callerEmail || auth.callerId);
      await saveOfficeConfig(supabaseUrl, serviceKey, auth.officeId, nextConfig, eventId);

      res.status(200).json({
        ok: true,
        config: nextConfig,
        compiledPrompt: compileTriagePrompt(nextConfig),
      });
      return;
    }

    if (action === 'reset') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para restaurar o padrão dos playbooks.' });
        return;
      }

      const { eventId } = await loadOfficeConfig(supabaseUrl, serviceKey, auth.officeId);
      const defaultConfig = createDefaultConfig();
      defaultConfig.updatedBy = auth.callerEmail || auth.callerId;
      await saveOfficeConfig(supabaseUrl, serviceKey, auth.officeId, defaultConfig, eventId);

      res.status(200).json({
        ok: true,
        config: defaultConfig,
        compiledPrompt: compileTriagePrompt(defaultConfig),
      });
      return;
    }

    if (action === 'analyze') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para executar a análise de triagem.' });
        return;
      }

      const narrative = String(body.narrative || '').trim();
      const leadId = typeof body.leadId === 'string' && body.leadId.trim() ? body.leadId.trim() : undefined;
      const clientName = typeof body.clientName === 'string' && body.clientName.trim() ? body.clientName.trim() : undefined;
      const legalArea = typeof body.legalArea === 'string' && body.legalArea.trim() ? body.legalArea.trim() : undefined;
      const playbookId = typeof body.playbookId === 'string' && body.playbookId.trim() ? body.playbookId.trim() : undefined;

      if (!narrative) {
        res.status(400).json({ message: 'Informe o relato do cliente ou o conteúdo do documento para analisar.' });
        return;
      }

      const { config } = await loadOfficeConfig(supabaseUrl, serviceKey, auth.officeId);
      const effectiveConfig: TriagePlaybookConfig = playbookId
        ? {
            ...config,
            playbooks: config.playbooks.map((pb) =>
              pb.id === playbookId || pb.code === playbookId ? { ...pb, active: true } : pb,
            ),
          }
        : config;

      const compiledPrompt = compileTriagePrompt(effectiveConfig);
      const userPrompt = [
        `Data atual de referência: ${new Date().toISOString().slice(0, 10)}.`,
        clientName ? `Nome do potencial cliente: ${clientName}` : null,
        legalArea ? `Área informada inicialmente: ${legalArea}` : null,
        playbookId ? `Playbook priorizado pelo operador: ${playbookId}` : null,
        '',
        'Relato / Documento enviado:',
        narrative,
      ]
        .filter((line) => line !== null)
        .join('\n');

      const llmRes = await tryAnalyzeWithLlm(compiledPrompt, userPrompt);
      const analysis = llmRes?.result ?? analyzeWithRules(effectiveConfig, { clientName, legalArea, narrative, playbookId });
      const engine: 'openai' | 'gemini' | 'playbook_rules' = llmRes?.engine ?? 'playbook_rules';
      const analyzedAt = new Date().toISOString();

      if (leadId) {
        await persistLeadAnalysis(supabaseUrl, serviceKey, auth.officeId, {
          leadId,
          clientName: clientName || null,
          legalArea: legalArea || null,
          playbookId: playbookId || null,
          engine,
          analyzedAt,
          analyzedBy: auth.callerEmail || auth.callerId,
          analysis,
        });
      }

      res.status(200).json({
        ok: true,
        analysis,
        engine,
        analyzedAt,
      });
      return;
    }

    res.status(400).json({ message: 'Ação de triagem inválida.' });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Erro interno ao processar playbooks de triagem.';
    res.status(400).json({ message });
  }
}
