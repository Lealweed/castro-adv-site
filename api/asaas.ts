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
type AsaasEnvironment = 'production' | 'sandbox';
type BillingType = 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'UNDEFINED';

interface AsaasConfig {
  apiKey: string;
  apiUrl: string;
  environment: AsaasEnvironment;
}

interface AsaasStatusResponse {
  configured: boolean;
  connected: boolean;
  environment: AsaasEnvironment;
  apiUrl: string;
  maskedKey: string | null;
  accountName: string | null;
  walletBalance: number | null;
  message: string;
}

interface AsaasPaymentPayload {
  id?: string | number;
  customer?: string | number;
  status?: string;
  billingType?: string;
  value?: number | string;
  netValue?: number | string;
  dueDate?: string;
  dateCreated?: string;
  clientPaymentDate?: string;
  paymentDate?: string;
  confirmedDate?: string;
  description?: string;
  invoiceNumber?: string | number;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  deleted?: boolean;
}

interface AsaasCustomerPayload {
  id?: string | number;
  name?: string;
  cpfCnpj?: string;
  email?: string;
  phone?: string;
  mobilePhone?: string;
  postalCode?: string;
  address?: string;
  addressNumber?: string;
  complement?: string;
  province?: string;
  state?: string;
  observations?: string;
  deleted?: boolean;
}

function setCorsHeaders(res: ApiRes) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, asaas-access-token');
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
      // ignore malformed URL
    }
  }
  if (typeof body.action === 'string' && body.action.trim()) {
    return body.action.trim().toLowerCase();
  }
  return 'status';
}

function cleanApiKey(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/^\\\$/, '$');
  if (!cleaned || cleaned === 'cole_sua_chave_asaas_aqui') return '';
  return cleaned;
}

function getMaskedKey(key: string): string | null {
  if (!key) return null;
  if (key.length <= 12) return '****';
  return `${key.slice(0, 10)}...${key.slice(-4)}`;
}

function onlyDigits(value: string | null | undefined): string {
  if (!value) return '';
  return String(value).replace(/\D/g, '');
}

function extractAsaasIdFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const match = String(notes).match(/\[asaas_id:([^\]]+)\]/i);
  return match?.[1]?.trim() || null;
}

function replaceOrAppendAsaasStatus(notes: string | null | undefined, nextStatus: string): string {
  const base = String(notes || '').trim();
  const statusTag = `[asaas_status:${nextStatus}]`;
  if (!base) return statusTag;
  if (/\[asaas_status:[^\]]+\]/i.test(base)) {
    return base.replace(/\[asaas_status:[^\]]+\]/i, statusTag);
  }
  return `${base} | ${statusTag}`;
}

interface OfficeTxRecord {
  id: string;
  office_id?: string | null;
  amount_cents?: number | null;
  due_date?: string | null;
  status?: string | null;
  description?: string | null;
  notes?: string | null;
}

async function loadOfficeTransaction(
  supabaseUrl: string,
  serviceKey: string,
  txId: string,
  officeId: string,
): Promise<OfficeTxRecord | null> {
  const r = await supabaseRest<OfficeTxRecord[]>(
    supabaseUrl,
    serviceKey,
    `finance_transactions?select=id,office_id,amount_cents,due_date,status,description,notes&id=eq.${encodeURIComponent(txId)}&limit=1`,
  );
  const tx = Array.isArray(r.data) ? r.data[0] || null : null;
  if (!tx) return null;
  if (tx.office_id && tx.office_id !== officeId) return null;
  return tx;
}

function mapAsaasStatus(asaasStatus: string | undefined): 'planned' | 'paid' | 'cancelled' {
  const s = String(asaasStatus || '').toUpperCase();
  if (s === 'RECEIVED' || s === 'CONFIRMED' || s === 'RECEIVED_IN_CASH') {
    return 'paid';
  }
  if (
    s === 'REFUNDED' ||
    s === 'DELETED' ||
    s === 'REFUND_REQUESTED' ||
    s === 'REFUND_IN_PROGRESS' ||
    s === 'CHARGEBACK_REQUESTED' ||
    s === 'CHARGEBACK_DISPUTE'
  ) {
    return 'cancelled';
  }
  return 'planned';
}

function mapBillingType(billingType: string | undefined): string {
  const b = String(billingType || '').toUpperCase();
  if (b === 'PIX') return 'pix';
  if (b === 'BOLETO') return 'boleto';
  if (b === 'CREDIT_CARD' || b === 'DEBIT_CARD') return 'card';
  if (b === 'TRANSFER' || b === 'DEPOSIT') return 'transfer';
  return 'asaas';
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.errors) && obj.errors[0] && typeof obj.errors[0] === 'object') {
    const first = obj.errors[0] as Record<string, unknown>;
    if (typeof first.description === 'string' && first.description.trim()) {
      return first.description.trim();
    }
  }
  const raw = obj.msg || obj.message || obj.error_description || obj.error;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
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

async function asaasFetch<T = unknown>(
  apiUrl: string,
  apiKey: string,
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const headers = new Headers(init.headers || {});
    headers.set('access_token', apiKey);
    headers.set('Accept', 'application/json');
    headers.set('User-Agent', 'CastroOliveiraCRM/1.0');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const resp = await fetch(`${apiUrl}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
    const data = (await readJsonSafe(resp)) as T | null;
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    clearTimeout(timeoutId);
  }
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
      error: 'Você não possui permissão para executar esta ação no Asaas.',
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

async function resolveAsaasConfig(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string | null,
): Promise<AsaasConfig> {
  if (officeId) {
    const cfgRes = await supabaseRest<Array<{ payload?: Record<string, unknown> }>>(
      supabaseUrl,
      serviceKey,
      `integration_events?office_id=eq.${encodeURIComponent(officeId)}&event_type=eq.asaas_config&order=created_at.desc&limit=1&select=payload`,
    );
    const payload = Array.isArray(cfgRes.data) ? cfgRes.data[0]?.payload : undefined;
    if (payload && typeof payload === 'object') {
      const storedKey = cleanApiKey(typeof payload.apiKey === 'string' ? payload.apiKey : '');
      const storedUrl = String(typeof payload.apiUrl === 'string' ? payload.apiUrl : 'https://api.asaas.com/v3')
        .trim()
        .replace(/\/+$/, '');
      if (storedKey) {
        return {
          apiKey: storedKey,
          apiUrl: storedUrl,
          environment: storedUrl.includes('sandbox') ? 'sandbox' : 'production',
        };
      }
    }
  }

  const envKey = cleanApiKey(process.env.ASAAS_API_KEY);
  const envUrl = String(process.env.ASAAS_API_URL || 'https://api.asaas.com/v3')
    .trim()
    .replace(/\/+$/, '');

  return {
    apiKey: envKey,
    apiUrl: envUrl,
    environment: envUrl.includes('sandbox') ? 'sandbox' : 'production',
  };
}

async function resolveDefaultOfficeContext(
  supabaseUrl: string,
  serviceKey: string,
): Promise<{ officeId: string | null; userId: string | null }> {
  let officeId: string | null = null;
  let userId: string | null = null;

  const offRes = await supabaseRest<Array<{ id?: string }>>(
    supabaseUrl,
    serviceKey,
    'offices?select=id&order=created_at.asc&limit=1',
  );
  if (Array.isArray(offRes.data) && offRes.data[0]?.id) {
    officeId = offRes.data[0].id;
  }

  if (officeId) {
    const memRes = await supabaseRest<Array<{ user_id?: string; role?: string }>>(
      supabaseUrl,
      serviceKey,
      `office_members?office_id=eq.${encodeURIComponent(officeId)}&select=user_id,role&order=created_at.asc&limit=20`,
    );
    const members = Array.isArray(memRes.data) ? memRes.data : [];
    const adminMember = members.find((m) => m.role === 'admin') || members[0];
    if (adminMember?.user_id) {
      userId = adminMember.user_id;
    }
  }

  if (!userId) {
    const profRes = await supabaseRest<Array<{ user_id?: string }>>(
      supabaseUrl,
      serviceKey,
      'user_profiles?select=user_id&user_id=not.is.null&limit=1',
    );
    if (Array.isArray(profRes.data) && profRes.data[0]?.user_id) {
      userId = profRes.data[0].user_id;
    }
  }

  return { officeId, userId };
}

async function resolveOfficeActorUserId(
  supabaseUrl: string,
  serviceKey: string,
  officeId: string,
): Promise<string | null> {
  const memRes = await supabaseRest<Array<{ user_id?: string; role?: string }>>(
    supabaseUrl,
    serviceKey,
    `office_members?office_id=eq.${encodeURIComponent(officeId)}&select=user_id,role&order=created_at.asc&limit=20`,
  );
  const members = Array.isArray(memRes.data) ? memRes.data : [];
  const adminMember = members.find((m) => m.role === 'admin') || members[0];
  return adminMember?.user_id || null;
}

async function computeStatus(cfg: AsaasConfig): Promise<AsaasStatusResponse> {
  if (!cfg.apiKey) {
    return {
      configured: false,
      connected: false,
      environment: cfg.environment,
      apiUrl: cfg.apiUrl,
      maskedKey: null,
      accountName: null,
      walletBalance: null,
      message: 'Configure sua chave de API do Asaas abaixo para ativar a integração.',
    };
  }

  try {
    const [balanceRes, accountRes] = await Promise.all([
      asaasFetch<{ balance?: number }>(cfg.apiUrl, cfg.apiKey, '/finance/balance').catch(() => ({
        ok: false,
        status: 500,
        data: null,
      })),
      asaasFetch<{ commercialName?: string; name?: string; companyName?: string }>(
        cfg.apiUrl,
        cfg.apiKey,
        '/myAccount/commercialInfo',
      ).catch(() => ({ ok: false, status: 500, data: null })),
    ]);

    if (!balanceRes.ok && !accountRes.ok) {
      const fallback = await asaasFetch(cfg.apiUrl, cfg.apiKey, '/customers?limit=1');
      if (!fallback.ok) {
        return {
          configured: true,
          connected: false,
          environment: cfg.environment,
          apiUrl: cfg.apiUrl,
          maskedKey: getMaskedKey(cfg.apiKey),
          accountName: null,
          walletBalance: null,
          message:
            fallback.status === 401
              ? 'Chave de API do Asaas inválida ou revogada (401).'
              : extractErrorMessage(fallback.data, 'Erro ao validar chave no Asaas.'),
        };
      }
    }

    const walletBalance = typeof balanceRes.data?.balance === 'number' ? balanceRes.data.balance : null;
    const accountName =
      accountRes.data?.commercialName ||
      accountRes.data?.name ||
      accountRes.data?.companyName ||
      'Conta Asaas Conectada';

    return {
      configured: true,
      connected: true,
      environment: cfg.environment,
      apiUrl: cfg.apiUrl,
      maskedKey: getMaskedKey(cfg.apiKey),
      accountName,
      walletBalance,
      message: 'Conectado com sucesso à API do Asaas.',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error && err.message ? err.message : 'Erro ao validar chave no Asaas.';
    return {
      configured: true,
      connected: false,
      environment: cfg.environment,
      apiUrl: cfg.apiUrl,
      maskedKey: getMaskedKey(cfg.apiKey),
      accountName: null,
      walletBalance: null,
      message: msg,
    };
  }
}

async function upsertAsaasCustomer(
  supabaseUrl: string,
  serviceKey: string,
  customer: AsaasCustomerPayload,
  officeId: string | null,
  userId: string | null,
): Promise<{ clientId: string | null; created: boolean }> {
  if (!customer?.id || !customer?.name) {
    return { clientId: null, created: false };
  }

  const asaasCustomerId = String(customer.id);
  const docDigits = onlyDigits(customer.cpfCnpj);
  const isCpf = docDigits.length === 11;
  const isCnpj = docDigits.length === 14;
  const email = customer.email ? String(customer.email).trim().toLowerCase() : null;
  const phone = onlyDigits(customer.phone || customer.mobilePhone) || null;
  const whatsapp = onlyDigits(customer.mobilePhone || customer.phone) || null;
  const asaasTag = `[asaas_customer_id:${asaasCustomerId}]`;

  type ExistingClient = {
    id: string;
    email?: string | null;
    phone?: string | null;
    whatsapp?: string | null;
    notes?: string | null;
  };
  let existingRow: ExistingClient | null = null;

  if (isCpf) {
    const r = await supabaseRest<ExistingClient[]>(
      supabaseUrl,
      serviceKey,
      `clients?select=id,email,phone,whatsapp,notes&cpf=eq.${encodeURIComponent(docDigits)}&limit=1`,
    );
    existingRow = Array.isArray(r.data) ? r.data[0] || null : null;
  } else if (isCnpj) {
    const r = await supabaseRest<ExistingClient[]>(
      supabaseUrl,
      serviceKey,
      `clients?select=id,email,phone,whatsapp,notes&cnpj=eq.${encodeURIComponent(docDigits)}&limit=1`,
    );
    existingRow = Array.isArray(r.data) ? r.data[0] || null : null;
  }

  if (!existingRow) {
    const r = await supabaseRest<ExistingClient[]>(
      supabaseUrl,
      serviceKey,
      `clients?select=id,email,phone,whatsapp,notes&notes=ilike.${encodeURIComponent(`*${asaasTag}*`)}&limit=1`,
    );
    existingRow = Array.isArray(r.data) ? r.data[0] || null : null;
  }

  if (!existingRow && email) {
    const r = await supabaseRest<ExistingClient[]>(
      supabaseUrl,
      serviceKey,
      `clients?select=id,email,phone,whatsapp,notes&email=ilike.${encodeURIComponent(email)}&limit=1`,
    );
    existingRow = Array.isArray(r.data) ? r.data[0] || null : null;
  }

  if (existingRow?.id) {
    const currentNotes = String(existingRow.notes || '');
    const nextNotes = currentNotes.includes(asaasTag)
      ? currentNotes
      : [currentNotes, asaasTag].filter(Boolean).join('\n');
    await supabaseRest(
      supabaseUrl,
      serviceKey,
      `clients?id=eq.${encodeURIComponent(existingRow.id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          email: existingRow.email || email,
          phone: existingRow.phone || phone,
          whatsapp: existingRow.whatsapp || whatsapp,
          notes: nextNotes,
        }),
      },
    );
    return { clientId: existingRow.id, created: false };
  }

  const notes = `[#origem:asaas] ${asaasTag}${customer.observations ? ` ${String(customer.observations).trim()}` : ''}`;
  const fullPayload = {
    office_id: officeId,
    user_id: userId,
    person_type: isCpf ? 'pf' : null,
    name: String(customer.name).trim(),
    cpf: isCpf ? docDigits : null,
    cnpj: isCnpj ? docDigits : null,
    email,
    phone,
    whatsapp,
    address_cep: onlyDigits(customer.postalCode) || null,
    address_street: customer.address ? String(customer.address).trim() : null,
    address_number: customer.addressNumber ? String(customer.addressNumber).trim() : null,
    address_complement: customer.complement ? String(customer.complement).trim() : null,
    address_neighborhood: customer.province ? String(customer.province).trim() : null,
    address_state: customer.state ? String(customer.state).trim() : null,
    notes,
  };

  const createdRes = await supabaseRest<Array<{ id?: string }>>(supabaseUrl, serviceKey, 'clients?select=id', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(fullPayload),
  });
  if (createdRes.ok && Array.isArray(createdRes.data) && createdRes.data[0]?.id) {
    return { clientId: createdRes.data[0].id, created: true };
  }

  const fallbackRes = await supabaseRest<Array<{ id?: string }>>(supabaseUrl, serviceKey, 'clients?select=id', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      office_id: officeId,
      user_id: userId,
      person_type: null,
      name: String(customer.name).trim(),
      email,
      phone,
      whatsapp,
      notes,
    }),
  });
  const fallbackId = Array.isArray(fallbackRes.data) ? fallbackRes.data[0]?.id ?? null : null;
  return { clientId: fallbackId, created: Boolean(fallbackId) };
}

async function upsertAsaasPayment(
  supabaseUrl: string,
  serviceKey: string,
  payment: AsaasPaymentPayload,
  clientId: string | null,
  officeId: string | null,
  userId: string | null,
): Promise<'created' | 'updated' | 'skipped'> {
  if (!payment?.id) return 'skipped';

  const asaasPaymentId = String(payment.id);
  const asaasTag = `[asaas_id:${asaasPaymentId}]`;
  const status = mapAsaasStatus(payment.status);
  const paymentMethod = mapBillingType(payment.billingType);
  const amountCents = Math.round(Number(payment.value || 0) * 100);
  const today = new Date().toISOString().slice(0, 10);

  const dueDate: string | null = payment.dueDate ? String(payment.dueDate).slice(0, 10) : null;
  const paidDate: string | null = payment.clientPaymentDate || payment.paymentDate || payment.confirmedDate || null;
  const occurredOn: string =
    (status === 'paid' && paidDate ? String(paidDate).slice(0, 10) : null) ||
    (payment.dateCreated ? String(payment.dateCreated).slice(0, 10) : null) ||
    dueDate ||
    today;

  const baseDescription = payment.description
    ? String(payment.description).trim()
    : `Cobrança Asaas (${payment.billingType || 'PIX/Boleto'})`;
  const description = baseDescription.slice(0, 240);

  const noteParts = [
    asaasTag,
    `[asaas_status:${payment.status || 'PENDING'}]`,
    payment.invoiceNumber ? `Nº Fatura: ${payment.invoiceNumber}` : null,
    payment.invoiceUrl ? `Fatura: ${payment.invoiceUrl}` : null,
    payment.bankSlipUrl ? `Boleto: ${payment.bankSlipUrl}` : null,
  ].filter(Boolean);
  const notes = noteParts.join(' | ');

  const existingRes = await supabaseRest<Array<{ id: string; client_id?: string | null }>>(
    supabaseUrl,
    serviceKey,
    `finance_transactions?select=id,client_id&notes=ilike.${encodeURIComponent(`*${asaasTag}*`)}&limit=1`,
  );
  const existingRow = Array.isArray(existingRes.data) ? existingRes.data[0] : undefined;

  if (existingRow?.id) {
    await supabaseRest(
      supabaseUrl,
      serviceKey,
      `finance_transactions?id=eq.${encodeURIComponent(existingRow.id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          status,
          amount_cents: amountCents,
          due_date: dueDate,
          occurred_on: occurredOn,
          payment_method: paymentMethod,
          client_id: clientId || existingRow.client_id || null,
          description,
          notes,
        }),
      },
    );
    return 'updated';
  }

  if (payment.deleted || status === 'cancelled') {
    return 'skipped';
  }

  await supabaseRest(supabaseUrl, serviceKey, 'finance_transactions', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      office_id: officeId,
      user_id: userId,
      client_id: clientId,
      type: 'income',
      status,
      occurred_on: occurredOn,
      due_date: dueDate,
      description,
      amount_cents: amountCents,
      payment_method: paymentMethod,
      notes,
    }),
  });

  return 'created';
}

async function ensureAsaasCustomer(
  supabaseUrl: string,
  serviceKey: string,
  cfg: AsaasConfig,
  input: {
    clientId?: string | null;
    name?: string;
    cpfCnpj?: string;
    email?: string | null;
    phone?: string | null;
  },
): Promise<string> {
  let name = String(input.name || '').trim();
  let cpfCnpj = onlyDigits(input.cpfCnpj);
  let email = input.email ? String(input.email).trim() : null;
  let phone = onlyDigits(input.phone) || null;
  let existingAsaasId: string | null = null;

  if (input.clientId) {
    const cRes = await supabaseRest<
      Array<{
        id: string;
        name?: string | null;
        cpf?: string | null;
        cnpj?: string | null;
        email?: string | null;
        whatsapp?: string | null;
        phone?: string | null;
        notes?: string | null;
      }>
    >(
      supabaseUrl,
      serviceKey,
      `clients?select=id,name,cpf,cnpj,email,whatsapp,phone,notes&id=eq.${encodeURIComponent(input.clientId)}&limit=1`,
    );
    const c = Array.isArray(cRes.data) ? cRes.data[0] : undefined;
    if (c) {
      name = name || c.name || '';
      cpfCnpj = cpfCnpj || onlyDigits(c.cpf || c.cnpj);
      email = email || c.email || null;
      phone = phone || onlyDigits(c.whatsapp || c.phone) || null;
      const match = String(c.notes || '').match(/\[asaas_customer_id:([^\]]+)\]/i);
      if (match?.[1]) {
        existingAsaasId = match[1].trim();
      }
    }
  }

  if (existingAsaasId) {
    const check = await asaasFetch<AsaasCustomerPayload>(
      cfg.apiUrl,
      cfg.apiKey,
      `/customers/${encodeURIComponent(existingAsaasId)}`,
    ).catch(() => ({ ok: false, status: 404, data: null }));
    if (check.ok && check.data?.id && !check.data?.deleted) {
      return String(check.data.id);
    }
  }

  if (!name) {
    throw new Error('Nome do cliente é obrigatório para gerar cobrança no Asaas.');
  }
  if (!cpfCnpj || (cpfCnpj.length !== 11 && cpfCnpj.length !== 14)) {
    throw new Error(
      `O cliente "${name}" precisa ter um CPF ou CNPJ válido cadastrado para emitir cobrança no Asaas.`,
    );
  }

  const searchRes = await asaasFetch<{ data?: AsaasCustomerPayload[] }>(
    cfg.apiUrl,
    cfg.apiKey,
    `/customers?cpfCnpj=${encodeURIComponent(cpfCnpj)}&limit=1`,
  ).catch(() => ({ ok: false, status: 500, data: null }));

  const found = searchRes.data?.data?.[0];
  let asaasCustomerId: string;

  if (found?.id) {
    asaasCustomerId = String(found.id);
  } else {
    const createdRes = await asaasFetch<AsaasCustomerPayload>(cfg.apiUrl, cfg.apiKey, '/customers', {
      method: 'POST',
      body: JSON.stringify({
        name,
        cpfCnpj,
        email: email || undefined,
        mobilePhone: phone || undefined,
        externalReference: input.clientId || undefined,
      }),
    });
    if (!createdRes.ok || !createdRes.data?.id) {
      throw new Error(extractErrorMessage(createdRes.data, 'Erro ao cadastrar cliente no Asaas.'));
    }
    asaasCustomerId = String(createdRes.data.id);
  }

  if (input.clientId && asaasCustomerId) {
    const tag = `[asaas_customer_id:${asaasCustomerId}]`;
    const cRes = await supabaseRest<Array<{ notes?: string | null; cpf?: string | null; cnpj?: string | null }>>(
      supabaseUrl,
      serviceKey,
      `clients?select=notes,cpf,cnpj&id=eq.${encodeURIComponent(input.clientId)}&limit=1`,
    );
    const existingClient = Array.isArray(cRes.data) ? cRes.data[0] : undefined;
    const curNotes = String(existingClient?.notes || '');
    const patchBody: Record<string, unknown> = {};
    if (!curNotes.includes(tag)) {
      patchBody.notes = [curNotes, tag].filter(Boolean).join('\n');
    }
    if (!existingClient?.cpf && !existingClient?.cnpj) {
      if (cpfCnpj.length === 11) patchBody.cpf = cpfCnpj;
      else if (cpfCnpj.length === 14) patchBody.cnpj = cpfCnpj;
    }
    if (Object.keys(patchBody).length > 0) {
      await supabaseRest(
        supabaseUrl,
        serviceKey,
        `clients?id=eq.${encodeURIComponent(input.clientId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(patchBody),
        },
      );
    }
  }

  return asaasCustomerId;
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
      message: 'Configure SUPABASE_SERVICE_ROLE_KEY nas variáveis de ambiente da Vercel para operar o Asaas.',
    });
    return;
  }

  const body = req.method === 'POST' ? parseBody(req.body) : {};
  const action = resolveAction(req, body);

  try {
    // Webhook oficial do Asaas (chamado pelos servidores do Asaas, sem JWT de usuário)
    if (action === 'webhook') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para eventos de webhook.' });
        return;
      }
      const expectedToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();
      const receivedToken = getHeaderValue(req.headers, 'asaas-access-token').trim();
      if (expectedToken && receivedToken !== expectedToken) {
        res.status(401).json({ message: 'Token de webhook Asaas inválido.' });
        return;
      }

      const payment = body.payment as AsaasPaymentPayload | undefined;
      if (!payment?.id) {
        res.status(200).json({ ok: true, action: 'ignored_no_payment' });
        return;
      }

      const { officeId, userId } = await resolveDefaultOfficeContext(supabaseUrl, serviceKey);
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, officeId);
      let clientId: string | null = null;

      if (payment.customer) {
        const asaasTag = `[asaas_customer_id:${payment.customer}]`;
        const cRes = await supabaseRest<Array<{ id?: string }>>(
          supabaseUrl,
          serviceKey,
          `clients?select=id&notes=ilike.${encodeURIComponent(`*${asaasTag}*`)}&limit=1`,
        );
        if (Array.isArray(cRes.data) && cRes.data[0]?.id) {
          clientId = cRes.data[0].id;
        } else if (cfg.apiKey) {
          const custRes = await asaasFetch<AsaasCustomerPayload>(
            cfg.apiUrl,
            cfg.apiKey,
            `/customers/${encodeURIComponent(String(payment.customer))}`,
          ).catch(() => ({ ok: false, status: 500, data: null }));
          if (custRes.ok && custRes.data?.id) {
            const upserted = await upsertAsaasCustomer(supabaseUrl, serviceKey, custRes.data, officeId, userId);
            clientId = upserted.clientId;
          }
        }
      }

      const resultAction = await upsertAsaasPayment(supabaseUrl, serviceKey, payment, clientId, officeId, userId);
      res.status(200).json({ ok: true, action: resultAction });
      return;
    }

    if (action === 'status') {
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);
      const status = await computeStatus(cfg);
      res.status(200).json(status);
      return;
    }

    if (action === 'config') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para salvar configuração.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const apiKey = cleanApiKey(typeof body.apiKey === 'string' ? body.apiKey : '');
      if (!apiKey) {
        res.status(400).json({ message: 'Informe uma chave de API do Asaas válida.' });
        return;
      }
      const environment: AsaasEnvironment = body.environment === 'sandbox' ? 'sandbox' : 'production';
      const apiUrl =
        environment === 'sandbox' ? 'https://sandbox.asaas.com/api/v3' : 'https://api.asaas.com/v3';

      const saveRes = await supabaseRest(supabaseUrl, serviceKey, 'integration_events', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          office_id: auth.officeId,
          event_type: 'asaas_config',
          entity_type: 'office',
          entity_id: auth.officeId,
          processed: true,
          payload: {
            apiKey,
            apiUrl,
            environment,
            updatedBy: auth.callerEmail,
            updatedAt: new Date().toISOString(),
          },
        }),
      });

      if (!saveRes.ok) {
        res.status(500).json({ message: 'Falha ao persistir a chave do Asaas no servidor.' });
        return;
      }

      const status = await computeStatus({ apiKey, apiUrl, environment });
      res.status(200).json(status);
      return;
    }

    if (action === 'history') {
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'finance']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);
      if (!cfg.apiKey) {
        res.status(400).json({ message: 'Configure a chave de API do Asaas antes de consultar o extrato.' });
        return;
      }

      const [balanceRes, accountRes, customersRes, paymentsRes, ftRes, transfersRes] = await Promise.all([
        asaasFetch<{ balance?: number }>(cfg.apiUrl, cfg.apiKey, '/finance/balance').catch(() => ({
          ok: false,
          status: 500,
          data: null,
        })),
        asaasFetch<{
          commercialName?: string;
          companyName?: string;
          name?: string;
          cpfCnpj?: string;
          email?: string;
          status?: string;
          city?: { name?: string; state?: string };
          state?: string;
        }>(cfg.apiUrl, cfg.apiKey, '/myAccount/commercialInfo').catch(() => ({
          ok: false,
          status: 500,
          data: null,
        })),
        asaasFetch<{ data?: AsaasCustomerPayload[] }>(cfg.apiUrl, cfg.apiKey, '/customers?limit=100&offset=0').catch(
          () => ({ ok: false, status: 500, data: null }),
        ),
        asaasFetch<{ data?: AsaasPaymentPayload[] }>(cfg.apiUrl, cfg.apiKey, '/payments?limit=100&offset=0').catch(
          () => ({ ok: false, status: 500, data: null }),
        ),
        asaasFetch<{
          data?: Array<{
            id?: string | number;
            value?: number;
            balance?: number;
            type?: string;
            date?: string;
            description?: string;
          }>;
        }>(cfg.apiUrl, cfg.apiKey, '/financialTransactions?limit=100&offset=0').catch(() => ({
          ok: false,
          status: 500,
          data: null,
        })),
        asaasFetch<{
          data?: Array<{
            id?: string | number;
            dateCreated?: string;
            value?: number;
            status?: string;
            type?: string;
            description?: string;
          }>;
        }>(cfg.apiUrl, cfg.apiKey, '/transfers?limit=100&offset=0').catch(() => ({
          ok: false,
          status: 500,
          data: null,
        })),
      ]);

      const customerNameMap = new Map<string, string>();
      for (const c of customersRes.data?.data || []) {
        if (c?.id && c?.name) {
          customerNameMap.set(String(c.id), String(c.name));
        }
      }

      const info = accountRes.data || {};
      res.status(200).json({
        account: {
          name: info.commercialName || info.companyName || info.name || null,
          cpfCnpj: info.cpfCnpj || null,
          email: info.email || null,
          status: info.status || null,
          city: info.city?.name || null,
          state: info.city?.state || info.state || null,
          walletBalance: typeof balanceRes.data?.balance === 'number' ? balanceRes.data.balance : null,
        },
        payments: (paymentsRes.data?.data || []).map((p) => ({
          id: String(p.id || ''),
          dateCreated: p.dateCreated || '',
          customer: String(p.customer || ''),
          customerName: customerNameMap.get(String(p.customer || '')) || undefined,
          value: Number(p.value || 0),
          netValue: Number(p.netValue ?? p.value ?? 0),
          billingType: p.billingType || 'UNDEFINED',
          status: p.status || 'PENDING',
          dueDate: p.dueDate || '',
          paymentDate: p.clientPaymentDate || p.paymentDate || null,
          description: p.description || null,
          invoiceUrl: p.invoiceUrl || null,
          bankSlipUrl: p.bankSlipUrl || null,
        })),
        financialTransactions: (ftRes.data?.data || []).map((ft) => ({
          id: String(ft.id || ''),
          value: Number(ft.value || 0),
          balance: Number(ft.balance || 0),
          type: ft.type || '',
          date: ft.date || '',
          description: ft.description || '',
        })),
        transfers: (transfersRes.data?.data || []).map((tr) => ({
          id: String(tr.id || ''),
          dateCreated: tr.dateCreated || '',
          value: Number(tr.value || 0),
          status: tr.status || '',
          type: tr.type || '',
          description: tr.description || null,
        })),
      });
      return;
    }

    if (action === 'sync') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para sincronizar com o Asaas.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'finance']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);
      if (!cfg.apiKey) {
        res.status(400).json({ message: 'Configure a chave de API do Asaas antes de sincronizar.' });
        return;
      }

      const actorUserId = (await resolveOfficeActorUserId(supabaseUrl, serviceKey, auth.officeId)) || auth.callerId;
      const customerMap = new Map<string, string>();
      let customersProcessed = 0;
      let clientsCreated = 0;
      let clientsMatched = 0;

      const limit = 100;
      for (let page = 0; page < 5; page += 1) {
        const offset = page * limit;
        const resCust = await asaasFetch<{ data?: AsaasCustomerPayload[]; hasMore?: boolean }>(
          cfg.apiUrl,
          cfg.apiKey,
          `/customers?limit=${limit}&offset=${offset}`,
        );
        if (!resCust.ok) {
          res.status(400).json({ message: extractErrorMessage(resCust.data, 'Falha ao buscar clientes do Asaas.') });
          return;
        }
        const items = resCust.data?.data || [];
        if (items.length === 0) break;

        for (const customer of items) {
          customersProcessed += 1;
          const up = await upsertAsaasCustomer(supabaseUrl, serviceKey, customer, auth.officeId, actorUserId);
          if (up.clientId && customer.id) {
            customerMap.set(String(customer.id), up.clientId);
            if (up.created) clientsCreated += 1;
            else clientsMatched += 1;
          }
        }

        if (!resCust.data?.hasMore || items.length < limit) break;
      }

      let paymentsProcessed = 0;
      let paymentsCreated = 0;
      let paymentsUpdated = 0;

      for (let page = 0; page < 5; page += 1) {
        const offset = page * limit;
        const resPay = await asaasFetch<{ data?: AsaasPaymentPayload[]; hasMore?: boolean }>(
          cfg.apiUrl,
          cfg.apiKey,
          `/payments?limit=${limit}&offset=${offset}`,
        );
        if (!resPay.ok) {
          res.status(400).json({ message: extractErrorMessage(resPay.data, 'Falha ao buscar cobranças do Asaas.') });
          return;
        }
        const payments = resPay.data?.data || [];
        if (payments.length === 0) break;

        for (const payment of payments) {
          paymentsProcessed += 1;
          let clientId = payment.customer ? customerMap.get(String(payment.customer)) ?? null : null;

          if (!clientId && payment.customer) {
            const custRes = await asaasFetch<AsaasCustomerPayload>(
              cfg.apiUrl,
              cfg.apiKey,
              `/customers/${encodeURIComponent(String(payment.customer))}`,
            ).catch(() => ({ ok: false, status: 500, data: null }));
            if (custRes.ok && custRes.data?.id) {
              const up = await upsertAsaasCustomer(
                supabaseUrl,
                serviceKey,
                custRes.data,
                auth.officeId,
                actorUserId,
              );
              if (up.clientId) {
                clientId = up.clientId;
                customerMap.set(String(payment.customer), clientId);
                customersProcessed += 1;
                if (up.created) clientsCreated += 1;
                else clientsMatched += 1;
              }
            }
          }

          const result = await upsertAsaasPayment(
            supabaseUrl,
            serviceKey,
            payment,
            clientId,
            auth.officeId,
            actorUserId,
          );
          if (result === 'created') paymentsCreated += 1;
          else if (result === 'updated') paymentsUpdated += 1;
        }

        if (!resPay.data?.hasMore || payments.length < limit) break;
      }

      let statementImported = 0;
      const ftRes = await asaasFetch<{
        data?: Array<{
          id?: string | number;
          paymentId?: string | null;
          value?: number;
          balance?: number;
          type?: string;
          date?: string;
          description?: string;
        }>;
      }>(cfg.apiUrl, cfg.apiKey, '/financialTransactions?limit=100&offset=0').catch(() => ({
        ok: false,
        status: 500,
        data: null,
      }));

      for (const ft of ftRes.data?.data || []) {
        if (!ft?.id || ft.paymentId) continue;
        const ftTag = `[asaas_ft_id:${ft.id}]`;
        const existingFt = await supabaseRest<Array<{ id: string }>>(
          supabaseUrl,
          serviceKey,
          `finance_transactions?select=id&notes=ilike.${encodeURIComponent(`*${ftTag}*`)}&limit=1`,
        );
        if (Array.isArray(existingFt.data) && existingFt.data.length > 0) continue;

        const rawVal = Number(ft.value || 0);
        if (rawVal === 0) continue;

        const txType = rawVal >= 0 ? 'income' : 'expense';
        const amountCents = Math.round(Math.abs(rawVal) * 100);
        const occurredOn = ft.date ? String(ft.date).slice(0, 10) : new Date().toISOString().slice(0, 10);
        const description = (
          ft.description ? String(ft.description).trim() : `Movimentação Asaas (${ft.type || 'EXTRATO'})`
        ).slice(0, 240);
        const notes = `${ftTag} | [asaas_type:${ft.type || 'EXTRATO'}] | Saldo após: R$ ${Number(ft.balance || 0).toFixed(2)}`;

        await supabaseRest(supabaseUrl, serviceKey, 'finance_transactions', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            office_id: auth.officeId,
            user_id: actorUserId,
            client_id: null,
            type: txType,
            status: 'paid',
            occurred_on: occurredOn,
            due_date: occurredOn,
            description,
            amount_cents: amountCents,
            payment_method: 'asaas',
            notes,
          }),
        });
        statementImported += 1;
      }

      res.status(200).json({
        ok: true,
        syncedAt: new Date().toISOString(),
        customersProcessed,
        clientsCreated,
        clientsMatched,
        paymentsProcessed,
        paymentsCreated,
        paymentsUpdated,
        statementImported,
      });
      return;
    }

    if (action === 'charges') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para emitir cobrança.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'finance', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);
      if (!cfg.apiKey) {
        res.status(400).json({ message: 'Configure a chave de API do Asaas em Integrações antes de cobrar.' });
        return;
      }

      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const amountCents = Number(body.amountCents || 0);
      const dueDate = typeof body.dueDate === 'string' ? body.dueDate.trim() : '';
      const caseId = typeof body.caseId === 'string' && body.caseId.trim() ? body.caseId.trim() : null;
      const billingTypeRaw = String(body.billingType || 'UNDEFINED').toUpperCase() as BillingType;
      const billingType: BillingType = ['PIX', 'BOLETO', 'CREDIT_CARD', 'UNDEFINED'].includes(billingTypeRaw)
        ? billingTypeRaw
        : 'UNDEFINED';

      if (!description) {
        res.status(400).json({ message: 'Informe a descrição da cobrança.' });
        return;
      }
      if (!Number.isFinite(amountCents) || amountCents <= 0) {
        res.status(400).json({ message: 'O valor da cobrança deve ser maior que zero.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        res.status(400).json({ message: 'A data de vencimento deve estar no formato YYYY-MM-DD.' });
        return;
      }

      const asaasCustomerId = await ensureAsaasCustomer(supabaseUrl, serviceKey, cfg, {
        clientId: typeof body.clientId === 'string' ? body.clientId : null,
        name: typeof body.customerName === 'string' ? body.customerName : undefined,
        cpfCnpj: typeof body.customerCpfCnpj === 'string' ? body.customerCpfCnpj : undefined,
        email: typeof body.customerEmail === 'string' ? body.customerEmail : null,
        phone: typeof body.customerPhone === 'string' ? body.customerPhone : null,
      });

      const valueBRL = Number((amountCents / 100).toFixed(2));
      const payRes = await asaasFetch<AsaasPaymentPayload>(cfg.apiUrl, cfg.apiKey, '/payments', {
        method: 'POST',
        body: JSON.stringify({
          customer: asaasCustomerId,
          billingType,
          value: valueBRL,
          dueDate,
          description,
          externalReference: caseId || (typeof body.clientId === 'string' ? body.clientId : undefined),
        }),
      });

      if (!payRes.ok || !payRes.data?.id) {
        res.status(400).json({ message: extractErrorMessage(payRes.data, 'Falha ao criar cobrança no Asaas.') });
        return;
      }

      const paymentData = payRes.data;
      let pixCopiaECola: string | null = null;
      let pixEncodedImage: string | null = null;

      if (billingType === 'PIX' || billingType === 'UNDEFINED') {
        const pixRes = await asaasFetch<{ payload?: string; encodedImage?: string }>(
          cfg.apiUrl,
          cfg.apiKey,
          `/payments/${encodeURIComponent(String(paymentData.id))}/pixQrCode`,
        ).catch(() => ({ ok: false, status: 500, data: null }));
        if (pixRes.ok && pixRes.data) {
          pixCopiaECola = pixRes.data.payload || null;
          pixEncodedImage = pixRes.data.encodedImage || null;
        }
      }

      const noteParts = [
        `[asaas_id:${paymentData.id}]`,
        `[asaas_status:${paymentData.status || 'PENDING'}]`,
        paymentData.invoiceUrl ? `Fatura: ${paymentData.invoiceUrl}` : null,
        paymentData.bankSlipUrl ? `Boleto: ${paymentData.bankSlipUrl}` : null,
      ].filter(Boolean);

      res.status(201).json({
        ok: true,
        asaasPaymentId: String(paymentData.id),
        asaasCustomerId,
        status: String(paymentData.status || 'PENDING'),
        billingType: String(paymentData.billingType || billingType),
        value: Number(paymentData.value || valueBRL),
        dueDate: String(paymentData.dueDate || dueDate),
        invoiceUrl: paymentData.invoiceUrl || null,
        bankSlipUrl: paymentData.bankSlipUrl || null,
        pixCopiaECola,
        pixEncodedImage,
        notesTag: noteParts.join(' | '),
      });
      return;
    }

    if (action === 'update_charge') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para atualizar parcela.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'finance', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const txId = typeof body.txId === 'string' ? body.txId.trim() : '';
      const dueDate = typeof body.dueDate === 'string' ? body.dueDate.trim() : '';
      const amountCents = Number(body.amountCents || 0);
      const description = typeof body.description === 'string' ? body.description.trim() : '';

      if (!txId) {
        res.status(400).json({ message: 'Identificador da parcela (txId) é obrigatório.' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        res.status(400).json({ message: 'Informe um vencimento válido (YYYY-MM-DD).' });
        return;
      }
      if (!Number.isFinite(amountCents) || amountCents <= 0) {
        res.status(400).json({ message: 'Informe um valor maior que zero.' });
        return;
      }

      const tx = await loadOfficeTransaction(supabaseUrl, serviceKey, txId, auth.officeId);
      if (!tx) {
        res.status(404).json({ message: 'Parcela não encontrada para este escritório.' });
        return;
      }

      const asaasId =
        (typeof body.asaasPaymentId === 'string' && body.asaasPaymentId.trim()) ||
        extractAsaasIdFromNotes(tx.notes);
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);

      let asaasUpdated = false;
      let nextNotes = tx.notes || null;

      if (asaasId && cfg.apiKey) {
        const valueBRL = Number((amountCents / 100).toFixed(2));
        const putRes = await asaasFetch<AsaasPaymentPayload>(
          cfg.apiUrl,
          cfg.apiKey,
          `/payments/${encodeURIComponent(asaasId)}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              dueDate,
              value: valueBRL,
              ...(description ? { description } : {}),
            }),
          },
        );
        if (!putRes.ok) {
          res.status(400).json({
            message: extractErrorMessage(putRes.data, 'Falha ao atualizar cobrança no Asaas.'),
          });
          return;
        }
        asaasUpdated = true;
        if (putRes.data) {
          const updatedParts = [
            `[asaas_id:${asaasId}]`,
            `[asaas_status:${putRes.data.status || 'PENDING'}]`,
            putRes.data.invoiceNumber ? `Nº Fatura: ${putRes.data.invoiceNumber}` : null,
            putRes.data.invoiceUrl ? `Fatura: ${putRes.data.invoiceUrl}` : null,
            putRes.data.bankSlipUrl ? `Boleto: ${putRes.data.bankSlipUrl}` : null,
          ].filter(Boolean);
          if (updatedParts.length >= 2) {
            nextNotes = updatedParts.join(' | ');
          }
        }
      }

      const patchPayload: Record<string, unknown> = {
        due_date: dueDate,
        amount_cents: Math.round(amountCents),
        notes: nextNotes,
      };
      if (description) patchPayload.description = description;

      const patchRes = await supabaseRest(
        supabaseUrl,
        serviceKey,
        `finance_transactions?id=eq.${encodeURIComponent(txId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(patchPayload),
        },
      );
      if (!patchRes.ok) {
        res.status(500).json({ message: 'Falha ao atualizar parcela no financeiro.' });
        return;
      }

      res.status(200).json({
        ok: true,
        txId,
        dueDate,
        amountCents: Math.round(amountCents),
        asaasUpdated,
      });
      return;
    }

    if (action === 'cancel_charge') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para cancelar cobrança.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'finance', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const txId = typeof body.txId === 'string' ? body.txId.trim() : '';
      if (!txId) {
        res.status(400).json({ message: 'Identificador da parcela (txId) é obrigatório.' });
        return;
      }

      const tx = await loadOfficeTransaction(supabaseUrl, serviceKey, txId, auth.officeId);
      if (!tx) {
        res.status(404).json({ message: 'Parcela não encontrada para este escritório.' });
        return;
      }

      const asaasId =
        (typeof body.asaasPaymentId === 'string' && body.asaasPaymentId.trim()) ||
        extractAsaasIdFromNotes(tx.notes);
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);

      let asaasCancelled = false;
      if (asaasId && cfg.apiKey) {
        const delRes = await asaasFetch(cfg.apiUrl, cfg.apiKey, `/payments/${encodeURIComponent(asaasId)}`, {
          method: 'DELETE',
        });
        if (!delRes.ok && delRes.status !== 404) {
          res.status(400).json({
            message: extractErrorMessage(delRes.data, 'Falha ao cancelar cobrança no Asaas.'),
          });
          return;
        }
        asaasCancelled = true;
      }

      const patchRes = await supabaseRest(
        supabaseUrl,
        serviceKey,
        `finance_transactions?id=eq.${encodeURIComponent(txId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            status: 'cancelled',
            notes: asaasId ? replaceOrAppendAsaasStatus(tx.notes, 'DELETED') : tx.notes,
          }),
        },
      );
      if (!patchRes.ok) {
        res.status(500).json({ message: 'Falha ao cancelar parcela no financeiro.' });
        return;
      }

      res.status(200).json({
        ok: true,
        txId,
        asaasCancelled,
      });
      return;
    }

    if (action === 'mark_paid') {
      if (req.method !== 'POST') {
        res.status(405).json({ message: 'Use POST para dar baixa na parcela.' });
        return;
      }
      const auth = await requireOfficeMember(req, supabaseUrl, serviceKey, ['admin', 'finance', 'member', 'staff']);
      if (!auth.ok) {
        res.status(auth.status).json({ message: auth.error });
        return;
      }

      const txId = typeof body.txId === 'string' ? body.txId.trim() : '';
      if (!txId) {
        res.status(400).json({ message: 'Identificador da parcela (txId) é obrigatório.' });
        return;
      }

      const tx = await loadOfficeTransaction(supabaseUrl, serviceKey, txId, auth.officeId);
      if (!tx) {
        res.status(404).json({ message: 'Parcela não encontrada para este escritório.' });
        return;
      }

      const paymentDate =
        typeof body.paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paymentDate.trim())
          ? body.paymentDate.trim()
          : new Date().toISOString().slice(0, 10);
      const effectiveCents = Number(body.amountCents || tx.amount_cents || 0);
      const asaasId =
        (typeof body.asaasPaymentId === 'string' && body.asaasPaymentId.trim()) ||
        extractAsaasIdFromNotes(tx.notes);
      const cfg = await resolveAsaasConfig(supabaseUrl, serviceKey, auth.officeId);

      let asaasNotified = false;
      let asaasWarning: string | null = null;
      if (asaasId && cfg.apiKey && effectiveCents > 0) {
        const payCashRes = await asaasFetch(
          cfg.apiUrl,
          cfg.apiKey,
          `/payments/${encodeURIComponent(asaasId)}/receiveInCash`,
          {
            method: 'POST',
            body: JSON.stringify({
              paymentDate,
              value: Number((effectiveCents / 100).toFixed(2)),
              notifyCustomer: Boolean(body.notifyCustomer),
            }),
          },
        ).catch(() => ({ ok: false, status: 500, data: null }));
        if (payCashRes.ok) {
          asaasNotified = true;
        } else {
          asaasWarning = extractErrorMessage(
            payCashRes.data,
            'Baixa registrada no CRM, mas o Asaas não permitiu confirmar recebimento em dinheiro.',
          );
        }
      }

      const patchRes = await supabaseRest(
        supabaseUrl,
        serviceKey,
        `finance_transactions?id=eq.${encodeURIComponent(txId)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            status: 'paid',
            paid_at: new Date().toISOString(),
            occurred_on: paymentDate,
            notes: asaasId ? replaceOrAppendAsaasStatus(tx.notes, 'RECEIVED_IN_CASH') : tx.notes,
          }),
        },
      );
      if (!patchRes.ok) {
        res.status(500).json({ message: 'Falha ao registrar baixa da parcela no financeiro.' });
        return;
      }

      res.status(200).json({
        ok: true,
        txId,
        asaasNotified,
        asaasWarning,
      });
      return;
    }

    res.status(400).json({ message: 'Ação Asaas inválida.' });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Erro interno ao processar operação Asaas.';
    res.status(400).json({ message });
  }
}
