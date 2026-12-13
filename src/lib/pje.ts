import { requireSupabase } from '@/lib/supabaseDb';

export type MonitoredOab = {
  id: string;
  oabNumber: string;
  oabUf: string;
  label: string;
  source: 'team' | 'custom';
  userId?: string;
};

export type PjeSyncOabResult = {
  oabNumber: string;
  oabUf: string;
  label: string;
  fetched: number;
  inserted: number;
  error?: string;
};

export type PjeSyncResult = {
  ok: boolean;
  syncedAt: string;
  oabsCount: number;
  totalFetched: number;
  totalInserted: number;
  results: PjeSyncOabResult[];
};

export type PjeSearchItem = {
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
  destinatarioadvogados?: Array<{
    advogado?: {
      nome?: string;
      numero_oab?: string;
      uf_oab?: string;
    };
  }>;
};

async function callPjeApi<T>(action: string, init: RequestInit = {}, fallbackError?: string): Promise<T> {
  const sb = requireSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Sessão expirada. Faça login novamente no sistema.');
  }

  const res = await fetch(`/api/pje?action=${encodeURIComponent(action)}`, {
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
      'Endpoint /api/pje indisponível neste ambiente. Utilize o painel publicado na Vercel ou rode com vercel dev.',
    );
  }

  if (!res.ok) {
    throw new Error(parsed?.message || parsed?.error || fallbackError || 'Falha ao comunicar com a API do DJE.');
  }

  return parsed as T;
}

export async function listMonitoredOabs(): Promise<{ oabs: MonitoredOab[]; lastSyncedAt: string | null }> {
  return callPjeApi<{ oabs: MonitoredOab[]; lastSyncedAt: string | null }>(
    'oabs',
    { method: 'GET' },
    'Não foi possível carregar as OABs monitoradas.',
  );
}

export async function addMonitoredOab(input: {
  oabNumber: string;
  oabUf: string;
  label?: string;
}): Promise<{ ok: boolean; oabs: MonitoredOab[] }> {
  return callPjeApi<{ ok: boolean; oabs: MonitoredOab[] }>(
    'add_oab',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    'Falha ao adicionar OAB ao monitoramento.',
  );
}

export async function removeMonitoredOab(id: string): Promise<{ ok: boolean; oabs: MonitoredOab[] }> {
  return callPjeApi<{ ok: boolean; oabs: MonitoredOab[] }>(
    'remove_oab',
    {
      method: 'POST',
      body: JSON.stringify({ id }),
    },
    'Falha ao remover OAB do monitoramento.',
  );
}

export async function syncPjePublications(specific?: {
  oabNumber: string;
  oabUf: string;
}): Promise<PjeSyncResult> {
  return callPjeApi<PjeSyncResult>(
    'sync',
    {
      method: 'POST',
      body: JSON.stringify(specific || {}),
    },
    'Falha ao sincronizar publicações do DJE.',
  );
}

export async function searchPjeLive(params: {
  oabNumber?: string;
  oabUf?: string;
  numeroProcesso?: string;
}): Promise<{ ok: boolean; count: number; items: PjeSearchItem[] }> {
  return callPjeApi<{ ok: boolean; count: number; items: PjeSearchItem[] }>(
    'search',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    'Falha ao consultar o Comunica PJe.',
  );
}

export async function importPjePublication(item: PjeSearchItem): Promise<{ ok: boolean; inserted: number }> {
  return callPjeApi<{ ok: boolean; inserted: number }>(
    'import_item',
    {
      method: 'POST',
      body: JSON.stringify({ item }),
    },
    'Falha ao salvar publicação na caixa do DJE.',
  );
}
