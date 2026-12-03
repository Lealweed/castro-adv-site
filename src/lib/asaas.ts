import { requireSupabase } from '@/lib/supabaseDb';

export type AsaasStatus = {
  configured: boolean;
  connected: boolean;
  environment: 'production' | 'sandbox';
  apiUrl: string;
  maskedKey: string | null;
  accountName: string | null;
  walletBalance: number | null;
  message: string;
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
};

export type AsaasHistory = {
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

async function callAsaasApi<T>(action: string, init: RequestInit = {}, fallbackError?: string): Promise<T> {
  const sb = requireSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Sessão expirada. Faça login novamente no sistema.');
  }

  const res = await fetch(`/api/asaas?action=${encodeURIComponent(action)}`, {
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

export async function getAsaasStatus(): Promise<AsaasStatus> {
  return callAsaasApi<AsaasStatus>(
    'status',
    { method: 'GET' },
    'Não foi possível verificar o status do Asaas no servidor.',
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

export async function syncAsaasToCrm(): Promise<AsaasSyncResult> {
  return callAsaasApi<AsaasSyncResult>(
    'sync',
    { method: 'POST' },
    'Falha ao sincronizar dados com o Asaas. Verifique se a chave ASAAS_API_KEY está configurada.',
  );
}

export async function getAsaasHistory(): Promise<AsaasHistory> {
  return callAsaasApi<AsaasHistory>(
    'history',
    { method: 'GET' },
    'Falha ao carregar o histórico financeiro do Asaas.',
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
  invoiceUrl: string | null;
  boletoUrl: string | null;
} {
  if (!notes) {
    return { isAsaas: false, asaasId: null, asaasStatus: null, invoiceUrl: null, boletoUrl: null };
  }

  const idMatch = notes.match(/\[asaas_id:([^\]]+)\]/i);
  const statusMatch = notes.match(/\[asaas_status:([^\]]+)\]/i);
  const invoiceMatch = notes.match(/Fatura:\s*(https?:\/\/[^\s|]+)/i);
  const boletoMatch = notes.match(/Boleto:\s*(https?:\/\/[^\s|]+)/i);

  return {
    isAsaas: Boolean(idMatch),
    asaasId: idMatch?.[1] || null,
    asaasStatus: statusMatch?.[1] || null,
    invoiceUrl: invoiceMatch?.[1] || null,
    boletoUrl: boletoMatch?.[1] || null,
  };
}
