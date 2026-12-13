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

interface CustomOabStored {
  id: string;
  oabNumber: string;
  oabUf: string;
  label: string;
  createdAt: string;
  createdBy?: string | null;
}

export interface MonitoredOab {
  id: string;
  oabNumber: string;
  oabUf: string;
  label: string;
  source: 'team' | 'custom';
  userId?: string;
}

interface PjeAdvogadoItem {
  advogado?: {
    nome?: string;
    numero_oab?: string;
    uf_oab?: string;
  };
}

interface PjeComunicacaoItem {
  id?: number | string;
  numero_processo?: string;
  numeroprocessocommascara?: string;
  siglaTribunal?: string;
  tipoComunicacao?: string;
  nomeOrgao?: string;
  texto?: string;
  data_disponibilizacao?: string;
  datadisponibilizacao?: string;
  meio?: string;
  link?: string;
  hash?: string;
  destinatarios?: unknown[];
  destinatarioadvogados?: PjeAdvogadoItem[];
}

interface PjeApiResponse {
  status?: string;
  message?: string;
  count?: number;
  items?: PjeComunicacaoItem[];
}

const VALID_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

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

function isServiceRoleJwt(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr) as { role?: string };
    return payload.role === 'service_role';
  } catch {
    return false;
  }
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

function resolveAction(req: ApiReq, body: Record<string, unknown>): string {
  const queryAction = req.query?.action;
  if (typeof queryAction === 'string' && queryAction.trim()) {
    return queryAction.trim().toLowerCase();
  }
  if (Array.isArray(queryAction) && queryAction[0]) {
    return String(queryAction[0]).trim().toLowerCase();
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      const fromUrl = parsed.searchParams.get('action');
      if (fromUrl && fromUrl.trim()) {
        return fromUrl.trim().toLowerCase();
      }
    } catch {
      // ignore malformed url
    }
  }
  if (typeof body.action === 'string' && body.action.trim()) {
    return body.action.trim().toLowerCase();
  }
  return 'oabs';
}

function onlyDigits(value: string | null | undefined): string {
  return String(value || '').replace(/\D/g, '');
}

function normalizeOabDisplay(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function normalizeOabAlnum(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function normalizeDateIso(raw: string | null | undefined): string {
  const text = String(raw || '').trim();
  if (!text) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return text.slice(0, 10);
  }
  const brMatch = text.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }
  const dt = new Date(text);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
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
      error: 'Você não possui permissão para executar esta ação no DJE.',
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

async function loadCustomOabs(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<CustomOabStored[]> {
  const evRes = await supabaseRest<Array<{ payload?: { oabs?: unknown } }>>(
    supabaseUrl,
    serviceKey,
    `integration_events?office_id=eq.${encodeURIComponent(officeId)}&event_type=eq.pje_monitored_oabs&order=created_at.desc&limit=1&select=payload`,
  );
  const rawList = Array.isArray(evRes.data) ? evRes.data[0]?.payload?.oabs : undefined;
  if (!Array.isArray(rawList)) return [];

  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: String(item.id || `${onlyDigits(String(item.oabNumber || ''))}-${String(item.oabUf || '')}`),
      oabNumber: normalizeOabDisplay(String(item.oabNumber || '')),
      oabUf: String(item.oabUf || '').trim().toUpperCase().slice(0, 2),
      label: String(item.label || '').trim() || `OAB ${item.oabNumber}/${item.oabUf}`,
      createdAt: String(item.createdAt || new Date().toISOString()),
      createdBy: typeof item.createdBy === 'string' ? item.createdBy : null,
    }))
    .filter((item) => Boolean(onlyDigits(item.oabNumber)) && VALID_UFS.has(item.oabUf));
}

async function saveCustomOabs(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
  oabs: CustomOabStored[],
  updatedBy: string,
): Promise<boolean> {
  const res = await supabaseRest(supabaseUrl, serviceKey, 'integration_events', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      office_id: officeId,
      event_type: 'pje_monitored_oabs',
      entity_type: 'office',
      entity_id: officeId,
      processed: true,
      payload: {
        oabs,
        updatedBy,
        updatedAt: new Date().toISOString(),
      },
    }),
  });
  return res.ok;
}

async function loadLastSyncedAt(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<string | null> {
  const evRes = await supabaseRest<Array<{ payload?: { syncedAt?: string }; created_at?: string }>>(
    supabaseUrl,
    serviceKey,
    `integration_events?office_id=eq.${encodeURIComponent(officeId)}&event_type=eq.pje_last_sync&order=created_at.desc&limit=1&select=payload,created_at`,
  );
  const row = Array.isArray(evRes.data) ? evRes.data[0] : undefined;
  return row?.payload?.syncedAt || row?.created_at || null;
}

async function recordLastSync(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
  summary: { syncedAt: string; totalFetched: number; totalInserted: number; by: string },
) {
  await supabaseRest(supabaseUrl, serviceKey, 'integration_events', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      office_id: officeId,
      event_type: 'pje_last_sync',
      entity_type: 'office',
      entity_id: officeId,
      processed: true,
      payload: summary,
    }),
  }).catch(() => null);
}

async function loadOfficeMonitoredOabs(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<MonitoredOab[]> {
  const [memRes, customOabs] = await Promise.all([
    supabaseRest<Array<{ user_id?: string }>>(
      supabaseUrl,
      serviceKey,
      `office_members?office_id=eq.${encodeURIComponent(officeId)}&select=user_id&limit=100`,
    ),
    loadCustomOabs(supabaseUrl, serviceKey, officeId),
  ]);

  const memberIds = Array.from(
    new Set((Array.isArray(memRes.data) ? memRes.data : []).map((m) => m.user_id).filter(Boolean) as string[]),
  );

  let teamProfiles: Array<{
    user_id: string;
    display_name?: string | null;
    email?: string | null;
    oab_number?: string | null;
    oab_uf?: string | null;
  }> = [];

  if (memberIds.length > 0) {
    const idList = memberIds.join(',');
    const profRes = await supabaseRest<typeof teamProfiles>(
      supabaseUrl,
      serviceKey,
      `user_profiles?user_id=in.(${idList})&select=user_id,display_name,email,oab_number,oab_uf`,
    );
    if (Array.isArray(profRes.data)) {
      teamProfiles = profRes.data;
    }
  }

  const dedup = new Map<string, MonitoredOab>();

  for (const p of teamProfiles) {
    const rawNum = normalizeOabDisplay(p.oab_number);
    const uf = String(p.oab_uf || '').trim().toUpperCase().slice(0, 2);
    const digits = onlyDigits(rawNum);
    if (!digits || !VALID_UFS.has(uf)) continue;
    const key = `${digits}|${uf}`;
    dedup.set(key, {
      id: `team:${p.user_id}`,
      oabNumber: rawNum,
      oabUf: uf,
      label: (p.display_name || p.email || `OAB ${rawNum}/${uf}`).trim(),
      source: 'team',
      userId: p.user_id,
    });
  }

  for (const c of customOabs) {
    const digits = onlyDigits(c.oabNumber);
    if (!digits || !VALID_UFS.has(c.oabUf)) continue;
    const key = `${digits}|${c.oabUf}`;
    if (!dedup.has(key)) {
      dedup.set(key, {
        id: c.id,
        oabNumber: c.oabNumber,
        oabUf: c.oabUf,
        label: c.label,
        source: 'custom',
      });
    }
  }

  return Array.from(dedup.values());
}

async function fetchComunicaPje(params: {
  numeroOab?: string;
  ufOab?: string;
  numeroProcesso?: string;
  dataInicio?: string;
  dataFim?: string;
  itensPorPagina?: number;
}): Promise<{ ok: boolean; status: number; items: PjeComunicacaoItem[]; error?: string }> {
  const sp = new URLSearchParams();
  if (params.numeroOab) sp.set('numeroOab', params.numeroOab);
  if (params.ufOab) sp.set('ufOab', params.ufOab);
  if (params.numeroProcesso) sp.set('numeroProcesso', params.numeroProcesso);
  if (params.dataInicio) sp.set('dataDisponibilizacaoInicio', params.dataInicio);
  if (params.dataFim) sp.set('dataDisponibilizacaoFim', params.dataFim);
  sp.set('itensPorPagina', String(params.itensPorPagina || 100));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(`https://comunicaapi.pje.jus.br/api/v1/comunicacao?${sp.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CastroOliveiraCRM/1.0',
      },
      signal: controller.signal,
    });

    const data = (await readJsonSafe(resp)) as PjeApiResponse | null;
    if (!resp.ok) {
      if (resp.status === 403) {
        return {
          ok: false,
          status: 403,
          items: [],
          error: 'A API do CNJ/PJe bloqueou temporariamente a requisição (403). Verifique se a função está rodando na região Brasil (gru1).',
        };
      }
      if (resp.status === 429) {
        return {
          ok: false,
          status: 429,
          items: [],
          error: 'Limite de consultas da API do PJe atingido (429). Aguarde alguns minutos e tente novamente.',
        };
      }
      return {
        ok: false,
        status: resp.status,
        items: [],
        error: data?.message || `Erro HTTP ${resp.status} ao consultar Comunica PJe.`,
      };
    }

    const items = Array.isArray(data?.items) ? data.items : [];
    return { ok: true, status: resp.status, items };
  } catch (err: unknown) {
    const msg = err instanceof Error && err.name === 'AbortError'
      ? 'Tempo limite excedido ao consultar Comunica PJe (15s).'
      : err instanceof Error && err.message
        ? err.message
        : 'Falha de conexão com a API Comunica PJe.';
    return { ok: false, status: 502, items: [], error: msg };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchPjeForOab(
  oabNumber: string,
  oabUf: string,
): Promise<{ ok: boolean; items: PjeComunicacaoItem[]; error?: string }> {
  const digits = onlyDigits(oabNumber);
  const alnum = normalizeOabAlnum(oabNumber);
  const uf = oabUf.trim().toUpperCase().slice(0, 2);

  if (!digits || !VALID_UFS.has(uf)) {
    return { ok: false, items: [], error: `OAB inválida: ${oabNumber}/${uf}` };
  }

  const first = await fetchComunicaPje({ numeroOab: digits, ufOab: uf, itensPorPagina: 100 });
  if (!first.ok) {
    return { ok: false, items: [], error: first.error };
  }

  if (first.items.length === 0 && alnum && alnum !== digits) {
    const second = await fetchComunicaPje({ numeroOab: alnum, ufOab: uf, itensPorPagina: 100 });
    if (second.ok && second.items.length > 0) {
      return { ok: true, items: second.items };
    }
  }

  return { ok: true, items: first.items };
}

async function loadCaseProcessMap(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const res = await supabaseRest<Array<{ id: string; process_number?: string | null }>>(
    supabaseUrl,
    serviceKey,
    `cases?office_id=eq.${encodeURIComponent(officeId)}&process_number=not.is.null&select=id,process_number&limit=2000`,
  );
  for (const c of Array.isArray(res.data) ? res.data : []) {
    const clean = onlyDigits(c.process_number);
    if (clean && c.id && !map.has(clean)) {
      map.set(clean, c.id);
    }
  }
  return map;
}

async function upsertPublicationsBatch(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
  items: PjeComunicacaoItem[],
  caseMap: Map<string, string>,
): Promise<{ inserted: number; failed: number }> {
  if (!items.length) return { inserted: 0, failed: 0 };

  const records: Array<Record<string, unknown>> = [];
  const seenIds = new Set<string>();

  for (const item of items) {
    if (item?.id === undefined || item?.id === null) continue;
    const rawIdStr = String(item.id).trim();
    if (!rawIdStr || seenIds.has(rawIdStr)) continue;
    seenIds.add(rawIdStr);

    const processRaw = String(item.numero_processo || item.numeroprocessocommascara || '').trim();
    const cleanProc = onlyDigits(processRaw);
    const caseId = cleanProc ? caseMap.get(cleanProc) || null : null;
    const pjeIdValue = /^\d+$/.test(rawIdStr) ? Number(rawIdStr) : rawIdStr;

    records.push({
      office_id: officeId,
      case_id: caseId,
      pje_comunicacao_id: pjeIdValue,
      numero_processo: processRaw || 'Não informado',
      sigla_tribunal: String(item.siglaTribunal || 'PJe').trim(),
      tipo_comunicacao: String(item.tipoComunicacao || 'Comunicação').trim(),
      nome_orgao: String(item.nomeOrgao || '').trim(),
      texto: String(item.texto || ''),
      data_disponibilizacao: normalizeDateIso(item.data_disponibilizacao || item.datadisponibilizacao),
      meio: item.meio ? String(item.meio) : null,
      link: item.link ? String(item.link) : null,
      hash: item.hash ? String(item.hash) : null,
      destinatarios: Array.isArray(item.destinatarios) ? item.destinatarios : [],
      destinatario_advogados: Array.isArray(item.destinatarioadvogados) ? item.destinatarioadvogados : [],
    });
  }

  if (!records.length) return { inserted: 0, failed: 0 };

  let inserted = 0;
  let failed = 0;
  const chunkSize = 50;

  for (let i = 0; i < records.length; i += chunkSize) {
    const chunk = records.slice(i, i + chunkSize);
    const res = await supabaseRest<Array<{ id: string }>>(
      supabaseUrl,
      serviceKey,
      'publications?on_conflict=pje_comunicacao_id',
      {
        method: 'POST',
        headers: {
          Prefer: 'resolution=ignore-duplicates,return=representation',
        },
        body: JSON.stringify(chunk),
      },
    );
    if (res.ok) {
      inserted += Array.isArray(res.data) ? res.data.length : 0;
    } else {
      failed += chunk.length;
    }
  }

  return { inserted, failed };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function syncOfficeOabs(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
  actorLabel: string,
  specific?: { oabNumber: string; oabUf: string } | null,
) {
  const monitored = specific
    ? [
        {
          id: `adhoc:${onlyDigits(specific.oabNumber)}-${specific.oabUf}`,
          oabNumber: normalizeOabDisplay(specific.oabNumber),
          oabUf: specific.oabUf.trim().toUpperCase().slice(0, 2),
          label: `OAB ${normalizeOabDisplay(specific.oabNumber)}/${specific.oabUf.trim().toUpperCase().slice(0, 2)}`,
          source: 'custom' as const,
        },
      ]
    : await loadOfficeMonitoredOabs(supabaseUrl, serviceKey, officeId);

  const caseMap = await loadCaseProcessMap(supabaseUrl, serviceKey, officeId);

  let totalFetched = 0;
  let totalInserted = 0;
  const results: Array<{
    oabNumber: string;
    oabUf: string;
    label: string;
    fetched: number;
    inserted: number;
    error?: string;
  }> = [];

  for (let idx = 0; idx < monitored.length; idx += 1) {
    const target = monitored[idx]!;
    if (idx > 0) await sleep(200);

    const fetchRes = await fetchPjeForOab(target.oabNumber, target.oabUf);
    if (!fetchRes.ok) {
      results.push({
        oabNumber: target.oabNumber,
        oabUf: target.oabUf,
        label: target.label,
        fetched: 0,
        inserted: 0,
        error: fetchRes.error || 'Erro ao consultar Comunica PJe.',
      });
      continue;
    }

    const fetched = fetchRes.items.length;
    const saved = await upsertPublicationsBatch(supabaseUrl, serviceKey, officeId, fetchRes.items, caseMap);
    totalFetched += fetched;
    totalInserted += saved.inserted;

    results.push({
      oabNumber: target.oabNumber,
      oabUf: target.oabUf,
      label: target.label,
      fetched,
      inserted: saved.inserted,
      ...(saved.failed > 0 ? { error: `Falha ao gravar ${saved.failed} publicações no banco.` } : {}),
    });
  }

  const syncedAt = new Date().toISOString();
  await recordLastSync(supabaseUrl, serviceKey, officeId, {
    syncedAt,
    totalFetched,
    totalInserted,
    by: actorLabel,
  });

  return {
    ok: true,
    syncedAt,
    oabsCount: monitored.length,
    totalFetched,
    totalInserted,
    results,
  };
}

export default async function handler(req: ApiReq, res: ApiRes) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ message: 'Método não permitido.' });
    return;
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!supabaseUrl || !serviceKey || !isServiceRoleJwt(serviceKey)) {
    res.status(500).json({
      message: 'Configure SUPABASE_SERVICE_ROLE_KEY nas variáveis de ambiente da Vercel para operar o DJE.',
    });
    return;
  }

  const body = req.method === 'POST' ? parseBody(req.body) : {};
  const action = resolveAction(req, body);

  try {
    // Sincronização automática diária (Vercel Cron)
    if (action === 'cron') {
      const cronSecret = (process.env.CRON_SECRET || '').trim();
      const authHeader = getHeaderValue(req.headers, 'authorization');
      const isVercelCron = getHeaderValue(req.headers, 'x-vercel-cron') === '1';

      if (cronSecret) {
        if (authHeader !== `Bearer ${cronSecret}` && !isVercelCron) {
          res.status(401).json({ message: 'Não autorizado para executar cron PJe.' });
          return;
        }
      } else if (!isVercelCron) {
        res.status(401).json({ message: 'Cabeçalho x-vercel-cron ausente.' });
        return;
      }

      const offRes = await supabaseRest<Array<{ id?: string }>>(
        supabaseUrl,
        serviceKey,
        'offices?select=id&order=created_at.asc&limit=50',
      );
      const offices = Array.isArray(offRes.data) ? offRes.data.filter((o) => Boolean(o.id)) : [];
      const summaries = [];

      for (const off of offices) {
        const summary = await syncOfficeOabs(supabaseUrl, serviceKey, off.id!, 'vercel-cron');
        summaries.push({ officeId: off.id, ...summary });
      }

      res.status(200).json({ ok: true, officesProcessed: summaries.length, summaries });
      return;
    }

    if (action === 'oabs') {
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const [oabs, lastSyncedAt] = await Promise.all([
        loadOfficeMonitoredOabs(supabaseUrl, serviceKey, auth.officeId),
        loadLastSyncedAt(supabaseUrl, serviceKey, auth.officeId),
      ]);

      res.status(200).json({ oabs, lastSyncedAt });
      return;
    }

    if (action === 'add_oab') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para adicionar uma OAB.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const oabNumber = normalizeOabDisplay(typeof body.oabNumber === 'string' ? body.oabNumber : '');
      const oabUf = String(typeof body.oabUf === 'string' ? body.oabUf : '').trim().toUpperCase().slice(0, 2);
      const label = typeof body.label === 'string' ? body.label.trim() : '';

      if (onlyDigits(oabNumber).length < 2) {
        res.status(400).json({ message: 'Informe um número da OAB válido (ex: 28811 ou 15388-A).' });
        return;
      }
      if (!VALID_UFS.has(oabUf)) {
        res.status(400).json({ message: 'Informe uma UF da OAB válida (ex: PA, SP, MA).' });
        return;
      }

      const existing = await loadCustomOabs(supabaseUrl, serviceKey, auth.officeId);
      const targetKey = `${onlyDigits(oabNumber)}|${oabUf}`;
      const filtered = existing.filter((item) => `${onlyDigits(item.oabNumber)}|${item.oabUf}` !== targetKey);

      const nextList: CustomOabStored[] = [
        ...filtered,
        {
          id: `custom:${onlyDigits(oabNumber)}-${oabUf}`,
          oabNumber,
          oabUf,
          label: label || `OAB ${oabNumber}/${oabUf}`,
          createdAt: new Date().toISOString(),
          createdBy: auth.callerEmail,
        },
      ];

      const saved = await saveCustomOabs(supabaseUrl, serviceKey, auth.officeId, nextList, auth.callerEmail);
      if (!saved) {
        res.status(500).json({ message: 'Falha ao salvar a nova OAB monitorada.' });
        return;
      }

      const oabs = await loadOfficeMonitoredOabs(supabaseUrl, serviceKey, auth.officeId);
      res.status(200).json({ ok: true, oabs });
      return;
    }

    if (action === 'remove_oab') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para remover uma OAB.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        res.status(400).json({ message: 'Informe o identificador da OAB para remover.' });
        return;
      }
      if (id.startsWith('team:')) {
        res.status(400).json({
          message: 'Esta OAB vem do perfil do advogado em Equipe. Edite ou limpe por lá.',
        });
        return;
      }

      const existing = await loadCustomOabs(supabaseUrl, serviceKey, auth.officeId);
      const nextList = existing.filter((item) => item.id !== id);

      const saved = await saveCustomOabs(supabaseUrl, serviceKey, auth.officeId, nextList, auth.callerEmail);
      if (!saved) {
        res.status(500).json({ message: 'Falha ao remover a OAB monitorada.' });
        return;
      }

      const oabs = await loadOfficeMonitoredOabs(supabaseUrl, serviceKey, auth.officeId);
      res.status(200).json({ ok: true, oabs });
      return;
    }

    if (action === 'sync') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para sincronizar publicações do DJE.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const oabNumber = typeof body.oabNumber === 'string' ? body.oabNumber.trim() : '';
      const oabUf = typeof body.oabUf === 'string' ? body.oabUf.trim().toUpperCase() : '';
      const specific = oabNumber && oabUf ? { oabNumber, oabUf } : null;

      const summary = await syncOfficeOabs(supabaseUrl, serviceKey, auth.officeId, auth.callerEmail, specific);
      res.status(200).json(summary);
      return;
    }

    if (action === 'search') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para consultar o Comunica PJe.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const oabNumber = normalizeOabDisplay(typeof body.oabNumber === 'string' ? body.oabNumber : '');
      const oabUf = String(typeof body.oabUf === 'string' ? body.oabUf : '').trim().toUpperCase().slice(0, 2);
      const numeroProcesso = onlyDigits(typeof body.numeroProcesso === 'string' ? body.numeroProcesso : '');
      const dataInicio = typeof body.dataInicio === 'string' ? body.dataInicio.trim() : undefined;
      const dataFim = typeof body.dataFim === 'string' ? body.dataFim.trim() : undefined;

      if (!oabNumber && !numeroProcesso) {
        res.status(400).json({ message: 'Informe um número de OAB ou número do processo (CNJ).' });
        return;
      }
      if (oabNumber && !VALID_UFS.has(oabUf)) {
        res.status(400).json({ message: 'Informe a UF da OAB (ex: PA, SP, RJ).' });
        return;
      }

      let fetchRes: { ok: boolean; items: PjeComunicacaoItem[]; error?: string };
      if (oabNumber) {
        fetchRes = await fetchPjeForOab(oabNumber, oabUf);
      } else {
        const procRes = await fetchComunicaPje({
          numeroProcesso,
          dataInicio,
          dataFim,
          itensPorPagina: 50,
        });
        fetchRes = { ok: procRes.ok, items: procRes.items, error: procRes.error };
      }

      if (!fetchRes.ok) {
        res.status(502).json({ message: fetchRes.error || 'Falha ao consultar Comunica PJe.' });
        return;
      }

      res.status(200).json({
        ok: true,
        count: fetchRes.items.length,
        items: fetchRes.items,
      });
      return;
    }

    if (action === 'import_item') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para importar publicação.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const item = body.item as PjeComunicacaoItem | undefined;
      if (!item || (item.id === undefined && !item.numero_processo)) {
        res.status(400).json({ message: 'Dados da publicação inválidos.' });
        return;
      }

      const caseMap = await loadCaseProcessMap(supabaseUrl, serviceKey, auth.officeId);
      const saved = await upsertPublicationsBatch(supabaseUrl, serviceKey, auth.officeId, [item], caseMap);
      res.status(200).json({ ok: true, inserted: saved.inserted });
      return;
    }

    res.status(400).json({ message: 'Ação DJE/PJe inválida.' });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Erro interno ao processar operação PJe.';
    res.status(400).json({ message });
  }
}
