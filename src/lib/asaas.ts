import { requireSupabase } from '@/lib/supabaseDb';

export type AsaasStatus = {
  id?: string;
  label?: string;
  configured: boolean;
  connected: boolean;
  environment: 'production' | 'sandbox';
  apiUrl: string;
  maskedKey: string | null;
  accountName: string | null;
  walletBalance: number | null;
  message: string;
};

export type AsaasAccountSummary = AsaasStatus & {
  id: string;
  label: string;
  isDefault: boolean;
  defaultUserId: string | null;
  webhookUrl: string;
};

export type AsaasSyncResult = {
  ok: boolean;
  syncedAt: string;
  customersProcessed: number;
  clientsCreated: number;
  clientsMatched: number;
  paymentsProcessed: number;
  paymentsCreated: number;
  paymentsUpdated: number;
  statementImported?: number;
  perAccount?: Array<{
    ok: boolean;
    accountId: string;
    accountLabel: string;
    customersProcessed: number;
    clientsCreated: number;
    clientsMatched: number;
    paymentsProcessed: number;
    paymentsCreated: number;
    paymentsUpdated: number;
    statementImported: number;
    error?: string;
  }>;
};

export type AsaasHistory = {
  accountId?: string;
  accountLabel?: string;
  account: {
    name: string | null;
    cpfCnpj: string | null;
    email: string | null;
    status: string | null;
    city: string | null;
    state: string | null;
    walletBalance: number | null;
  };
  payments: Array<{
    id: string;
    dateCreated: string;
    customer: string;
    customerName?: string;
    value: number;
    netValue: number;
    billingType: string;
    status: string;
    dueDate: string;
    paymentDate: string | null;
    description: string | null;
    invoiceUrl: string | null;
    bankSlipUrl: string | null;
  }>;
  financialTransactions: Array<{
    id: string;
    value: number;
    balance: number;
    type: string;
    date: string;
    description: string;
  }>;
  transfers: Array<{
    id: string;
    dateCreated: string;
    value: number;
    status: string;
    type: string;
    description: string | null;
  }>;
};

export type CreateAsaasChargePayload = {
  accountId?: string | null;
  clientId?: string | null;
  caseId?: string | null;
  customerName?: string;
  customerCpfCnpj?: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  description: string;
  amountCents: number;
  dueDate: string;
  billingType?: 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'UNDEFINED';
};

export type CreatedAsaasCharge = {
  ok: boolean;
  accountId?: string;
  accountLabel?: string;
  asaasPaymentId: string;
  asaasCustomerId: string;
  status: string;
  billingType: string;
  value: number;
  dueDate: string;
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  pixCopiaECola: string | null;
  pixEncodedImage: string | null;
  notesTag: string;
};

async function callAsaasApi<T>(
  action: string,
  init: RequestInit = {},
  fallbackError?: string,
  extraQuery: Record<string, string | undefined> = {},
): Promise<T> {
  const sb = requireSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Sessão expirada. Faça login novamente no sistema.');
  }

  const sp = new URLSearchParams({ action });
  for (const [k, v] of Object.entries(extraQuery)) {
    if (v) sp.set(k, v);
  }

  const res = await fetch(`/api/asaas?${sp.toString()}`, {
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
      'Endpoint /api/asaas indisponível neste ambiente. Utilize o painel publicado na Vercel ou rode com vercel dev.',
    );
  }

  if (!res.ok) {
    throw new Error(parsed?.message || parsed?.error || fallbackError || 'Falha ao comunicar com a API do Asaas.');
  }

  return parsed as T;
}

export async function listAsaasAccounts(): Promise<AsaasAccountSummary[]> {
  const res = await callAsaasApi<{ accounts: AsaasAccountSummary[] }>(
    'accounts',
    { method: 'GET' },
    'Não foi possível listar as contas do Asaas.',
  );
  return res.accounts || [];
}

export async function saveAsaasAccount(input: {
  id?: string;
  label: string;
  apiKey?: string;
  environment?: 'production' | 'sandbox';
  isDefault?: boolean;
  defaultUserId?: string | null;
}): Promise<{ ok: boolean; accountId: string; accounts: AsaasAccountSummary[] }> {
  return callAsaasApi<{ ok: boolean; accountId: string; accounts: AsaasAccountSummary[] }>(
    'save_account',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Falha ao salvar conta do Asaas.',
  );
}

export async function deleteAsaasAccount(id: string): Promise<{ ok: boolean; removedId: string }> {
  return callAsaasApi<{ ok: boolean; removedId: string }>(
    'delete_account',
    {
      method: 'POST',
      body: JSON.stringify({ id }),
    },
    'Falha ao remover conta do Asaas.',
  );
}

export async function getAsaasStatus(accountId?: string): Promise<AsaasStatus> {
  return callAsaasApi<AsaasStatus>(
    'status',
    { method: 'GET' },
    'Não foi possível verificar o status do Asaas no servidor.',
    { accountId },
  );
}

export async function saveAsaasConfig(
  apiKey: string,
  environment: 'production' | 'sandbox' = 'production',
): Promise<AsaasStatus> {
  return callAsaasApi<AsaasStatus>(
    'config',
    {
      method: 'POST',
      body: JSON.stringify({ apiKey, environment }),
    },
    'Falha ao salvar a chave do Asaas no servidor.',
  );
}

export async function syncAsaasToCrm(accountId?: string): Promise<AsaasSyncResult> {
  return callAsaasApi<AsaasSyncResult>(
    'sync',
    {
      method: 'POST',
      body: JSON.stringify(accountId ? { accountId } : {}),
    },
    'Falha ao sincronizar dados com o Asaas. Verifique se a chave ASAAS_API_KEY está configurada.',
  );
}

export async function getAsaasHistory(accountId?: string): Promise<AsaasHistory> {
  return callAsaasApi<AsaasHistory>(
    'history',
    { method: 'GET' },
    'Falha ao carregar o histórico financeiro do Asaas.',
    { accountId },
  );
}

export async function createAsaasCharge(payload: CreateAsaasChargePayload): Promise<CreatedAsaasCharge> {
  return callAsaasApi<CreatedAsaasCharge>(
    'charges',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Falha ao emitir cobrança no Asaas.',
  );
}

export async function updateAsaasCharge(payload: {
  txId: string;
  accountId?: string | null;
  asaasPaymentId?: string | null;
  dueDate: string;
  amountCents: number;
  description?: string;
}): Promise<{ ok: boolean; txId: string; dueDate: string; amountCents: number; asaasUpdated: boolean }> {
  return callAsaasApi(
    'update_charge',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Falha ao atualizar parcela no Asaas.',
  );
}

export async function cancelAsaasCharge(payload: {
  txId: string;
  accountId?: string | null;
  asaasPaymentId?: string | null;
}): Promise<{ ok: boolean; txId: string; asaasCancelled: boolean }> {
  return callAsaasApi(
    'cancel_charge',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Falha ao cancelar cobrança no Asaas.',
  );
}

export async function markAsaasChargePaid(payload: {
  txId: string;
  accountId?: string | null;
  asaasPaymentId?: string | null;
  paymentDate?: string;
  amountCents?: number;
  notifyCustomer?: boolean;
}): Promise<{ ok: boolean; txId: string; asaasNotified: boolean; asaasWarning?: string | null }> {
  return callAsaasApi(
    'mark_paid',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Falha ao registrar baixa da parcela.',
  );
}

export function extractAsaasInfo(notes: string | null | undefined): {
  isAsaas: boolean;
  asaasId: string | null;
  asaasStatus: string | null;
  accountId: string | null;
  accountLabel: string | null;
  invoiceUrl: string | null;
  boletoUrl: string | null;
} {
  if (!notes) {
    return {
      isAsaas: false,
      asaasId: null,
      asaasStatus: null,
      accountId: null,
      accountLabel: null,
      invoiceUrl: null,
      boletoUrl: null,
    };
  }

  const idMatch = notes.match(/\[asaas_id:([^\]]+)\]/i);
  const statusMatch = notes.match(/\[asaas_status:([^\]]+)\]/i);
  const accountIdMatch = notes.match(/\[asaas_account:([^\]]+)\]/i);
  const accountLabelMatch = notes.match(/\[asaas_account_label:([^\]]+)\]/i);
  const invoiceMatch = notes.match(/Fatura:\s*(https?:\/\/[^\s|]+)/i);
  const boletoMatch = notes.match(/Boleto:\s*(https?:\/\/[^\s|]+)/i);

  return {
    isAsaas: Boolean(idMatch),
    asaasId: idMatch?.[1]?.trim() || null,
    asaasStatus: statusMatch?.[1]?.trim() || null,
    accountId: accountIdMatch?.[1]?.trim() || null,
    accountLabel: accountLabelMatch?.[1]?.trim() || null,
    invoiceUrl: invoiceMatch?.[1] || null,
    boletoUrl: boletoMatch?.[1] || null,
  };
}
