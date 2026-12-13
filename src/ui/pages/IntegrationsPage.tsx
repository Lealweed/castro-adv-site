import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Key,
  Landmark,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Terminal,
  Trash2,
  Webhook,
} from 'lucide-react';
import { apiFetch } from '@/lib/apiClient';
import { env } from '@/env';
import { Card } from '@/ui/widgets/Card';
import { PageHeader } from '@/ui/widgets/PageHeader';
import {
  deleteAsaasAccount,
  listAsaasAccounts,
  saveAsaasAccount,
  syncAsaasToCrm,
  type AsaasAccountSummary,
  type AsaasSyncResult,
} from '@/lib/asaas';
import { requireSupabase } from '@/lib/supabaseDb';

type OfficeLawyerOption = {
  user_id: string;
  label: string;
};

export function IntegrationsPage() {
  // States para a API Key
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [loadingKey, setLoadingKey] = useState<boolean>(false);
  const [apiKeyInfo, setApiKeyInfo] = useState<string | null>(null);

  // Status gerais
  const [copiedKey, setCopiedKey] = useState<boolean>(false);
  const [errMessage, setErrMessage] = useState<string | null>(null);

  // Integração Asaas (Multi-conta)
  const [asaasAccounts, setAsaasAccounts] = useState<AsaasAccountSummary[]>([]);
  const [asaasLoading, setAsaasLoading] = useState<boolean>(true);
  const [asaasSyncingId, setAsaasSyncingId] = useState<string | null>(null);
  const [asaasSyncResult, setAsaasSyncResult] = useState<AsaasSyncResult | null>(null);
  const [asaasError, setAsaasError] = useState<string | null>(null);
  const [lawyerOptions, setLawyerOptions] = useState<OfficeLawyerOption[]>([]);
  const [copiedWebhookId, setCopiedWebhookId] = useState<string | null>(null);

  // Formulário de criação/edição de conta Asaas
  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [accountLabelInput, setAccountLabelInput] = useState<string>('');
  const [asaasKeyInput, setAsaasKeyInput] = useState<string>('');
  const [showAsaasKey, setShowAsaasKey] = useState<boolean>(false);
  const [defaultUserIdInput, setDefaultUserIdInput] = useState<string>('');
  const [isDefaultInput, setIsDefaultInput] = useState<boolean>(false);
  const [savingAsaasKey, setSavingAsaasKey] = useState<boolean>(false);

  async function loadLawyers() {
    try {
      const sb = requireSupabase();
      const { data: ms } = await sb.from('office_members').select('user_id').limit(100);
      const ids = Array.from(new Set((ms || []).map((m: any) => m.user_id).filter(Boolean)));
      if (!ids.length) return;
      const { data: profs } = await sb
        .from('user_profiles')
        .select('user_id, display_name, email')
        .in('user_id', ids);
      const opts = ((profs || []) as any[])
        .map((p) => ({
          user_id: p.user_id as string,
          label: String(p.display_name || p.email || p.user_id),
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
      setLawyerOptions(opts);
    } catch {
      // ignore
    }
  }

  async function loadAsaasAccounts() {
    setAsaasLoading(true);
    setAsaasError(null);
    try {
      const list = await listAsaasAccounts();
      setAsaasAccounts(list);
      if (list.length === 0) {
        setFormOpen(true);
        setIsDefaultInput(true);
      }
    } catch (err: any) {
      setAsaasError(err?.message || 'Não foi possível consultar as contas do Asaas no servidor.');
    } finally {
      setAsaasLoading(false);
    }
  }

  function startNewAccount() {
    setEditingAccountId(null);
    setAccountLabelInput('');
    setAsaasKeyInput('');
    setDefaultUserIdInput('');
    setIsDefaultInput(asaasAccounts.length === 0);
    setAsaasError(null);
    setFormOpen(true);
  }

  function startEditAccount(acc: AsaasAccountSummary) {
    setEditingAccountId(acc.id);
    setAccountLabelInput(acc.label);
    setAsaasKeyInput('');
    setDefaultUserIdInput(acc.defaultUserId || '');
    setIsDefaultInput(Boolean(acc.isDefault));
    setAsaasError(null);
    setFormOpen(true);
  }

  async function handleSaveAsaasAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!accountLabelInput.trim()) {
      setAsaasError('Informe o nome/apelido da conta (ex: Escritório ou Dra. Zuleide).');
      return;
    }
    if (!editingAccountId && !asaasKeyInput.trim()) {
      setAsaasError('Informe a chave de API do Asaas ($aact_...).');
      return;
    }
    setSavingAsaasKey(true);
    setAsaasError(null);
    try {
      const res = await saveAsaasAccount({
        id: editingAccountId || undefined,
        label: accountLabelInput.trim(),
        apiKey: asaasKeyInput.trim() || undefined,
        environment: 'production',
        defaultUserId: defaultUserIdInput || null,
        isDefault: isDefaultInput,
      });
      setAsaasAccounts(res.accounts || []);
      setFormOpen(false);
      setEditingAccountId(null);
      setAccountLabelInput('');
      setAsaasKeyInput('');
      setDefaultUserIdInput('');
      const target = (res.accounts || []).find((a) => a.id === res.accountId);
      if (target && !target.connected) {
        setAsaasError(`${target.label}: ${target.message}`);
      }
    } catch (err: any) {
      setAsaasError(err?.message || 'Falha ao salvar a conta do Asaas.');
    } finally {
      setSavingAsaasKey(false);
    }
  }

  async function handleDeleteAccount(acc: AsaasAccountSummary) {
    if (!confirm(`Remover a conta Asaas "${acc.label}"? Parcelas já emitidas continuam registradas no financeiro.`)) {
      return;
    }
    setAsaasError(null);
    try {
      await deleteAsaasAccount(acc.id);
      await loadAsaasAccounts();
    } catch (err: any) {
      setAsaasError(err?.message || 'Falha ao remover conta Asaas.');
    }
  }

  async function handleSyncAsaas(accountId?: string) {
    setAsaasSyncingId(accountId || 'all');
    setAsaasError(null);
    setAsaasSyncResult(null);
    try {
      const res = await syncAsaasToCrm(accountId);
      setAsaasSyncResult(res);
      await loadAsaasAccounts();
    } catch (err: any) {
      setAsaasError(err?.message || 'Falha ao sincronizar clientes e cobranças do Asaas.');
    } finally {
      setAsaasSyncingId(null);
    }
  }

  async function copyWebhookUrl(acc: AsaasAccountSummary) {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://www.castrodeoliveiraadv.org';
    const url = `${origin}${acc.webhookUrl}`;
    await navigator.clipboard.writeText(url);
    setCopiedWebhookId(acc.id);
    setTimeout(() => setCopiedWebhookId(null), 2000);
  }

  useEffect(() => {
    void loadAsaasAccounts();
    void loadLawyers();
  }, []);

  async function handleGerarApiKey() {
    setLoadingKey(true);
    setErrMessage(null);
    setApiKey(null);
    try {
      const res = await apiFetch('/integrations/api-key/gerar', { method: 'POST' });
      if (!res.ok) {
        throw new Error('Falha ao comunicar com o servidor do backend.');
      }
      const data = await res.json();
      setApiKey(data.apiKey);
      setApiKeyInfo(data.organizationId);
    } catch (err: any) {
      setErrMessage(err.message || 'Erro ao gerar chave.');
    } finally {
      setLoadingKey(false);
    }
  }

  function copiarApiKey() {
    if (!apiKey) return;
    navigator.clipboard.writeText(apiKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  }

  const swaggerUrl = `${env.apiBaseUrl}/api/docs`;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Webhook}
        eyebrow="Inteligência"
        accent="indigo"
        title="Integrações & API Pública"
        subtitle="Conecte o CRM Jurídico ao Asaas, n8n, Evolution API e agentes de automação via API Keys e Webhooks."
      />

      <div className="grid gap-6 md:grid-cols-2 items-start">
        {/* Coluna 1: Gestão de Acesso & Asaas */}
        <div className="space-y-6">
          {/* Card 0: Integração Asaas Multi-Conta (Financeiro) */}
          <Card className="border border-amber-400/20 bg-neutral-950/70 p-6 backdrop-blur-xl flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h2 className="text-lg font-semibold text-amber-200 flex items-center gap-2">
                  <Landmark className="h-5 w-5 text-amber-400" />
                  Contas Asaas Vinculadas
                </h2>
                <div className="flex items-center gap-2">
                  {asaasLoading ? (
                    <span className="badge">Verificando…</span>
                  ) : (
                    <span className="badge border-emerald-400/30 bg-emerald-400/10 text-emerald-300">
                      {asaasAccounts.filter((a) => a.connected).length} conectada(s)
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => (formOpen ? setFormOpen(false) : startNewAccount())}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/25"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {formOpen ? 'Fechar' : 'Nova Conta'}
                  </button>
                </div>
              </div>

              <p className="text-xs text-neutral-400 mb-4 leading-relaxed">
                Conecte uma ou mais contas Asaas (ex.: <b>Escritório / Dra. Letícia</b> e <b>Dra. Zuleide</b>) e vincule cada uma ao advogado padrão. Ao gerar parcelas em um processo, o sistema seleciona automaticamente a conta certa.
              </p>

              {formOpen ? (
                <form onSubmit={handleSaveAsaasAccount} className="mb-4 rounded-xl border border-amber-400/25 bg-neutral-900/75 p-4 space-y-3">
                  <div className="text-xs font-semibold text-amber-200">
                    {editingAccountId ? 'Editar Conta Asaas' : 'Adicionar Conta Asaas (Produção)'}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs text-neutral-300">
                      Nome / Identificação da Conta
                      <input
                        className="mt-1 w-full rounded-lg border border-white/10 bg-neutral-950 px-3 py-2 text-xs text-white focus:border-amber-400/50 focus:outline-none"
                        value={accountLabelInput}
                        onChange={(e) => setAccountLabelInput(e.target.value)}
                        placeholder="Ex: Dra. Zuleide ou Escritório"
                        required
                      />
                    </label>

                    <label className="text-xs text-neutral-300">
                      Advogado(a) Padrão Vinculado
                      <select
                        className="mt-1 w-full rounded-lg border border-white/10 bg-neutral-950 px-3 py-2 text-xs text-white focus:border-amber-400/50 focus:outline-none"
                        value={defaultUserIdInput}
                        onChange={(e) => setDefaultUserIdInput(e.target.value)}
                      >
                        <option value="">Nenhum (uso manual)</option>
                        {lawyerOptions.map((lw) => (
                          <option key={lw.user_id} value={lw.user_id}>
                            {lw.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="block text-xs text-neutral-300">
                    {editingAccountId ? 'Nova Chave de API (deixe em branco para manter a atual)' : 'Chave de API do Asaas ($aact_prod_...)'}
                    <div className="relative mt-1">
                      <input
                        type={showAsaasKey ? 'text' : 'password'}
                        value={asaasKeyInput}
                        onChange={(e) => setAsaasKeyInput(e.target.value)}
                        placeholder={editingAccountId ? 'Opcional — manter chave salva' : 'Cole aqui sua chave $aact_prod_...'}
                        className="w-full rounded-lg border border-white/10 bg-neutral-950 pl-3 pr-9 py-2 text-xs font-mono text-white placeholder:text-neutral-500 focus:border-amber-400/50 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAsaasKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
                        tabIndex={-1}
                      >
                        {showAsaasKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isDefaultInput}
                      onChange={(e) => setIsDefaultInput(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-neutral-950 text-amber-400"
                    />
                    <span>Definir como conta padrão do escritório</span>
                  </label>

                  <div className="flex justify-end gap-2 pt-1">
                    {asaasAccounts.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setFormOpen(false)}
                        className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-neutral-300 hover:bg-white/5"
                      >
                        Cancelar
                      </button>
                    ) : null}
                    <button
                      type="submit"
                      disabled={savingAsaasKey}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-amber-300 disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingAsaasKey ? 'Salvando…' : editingAccountId ? 'Atualizar Conta' : 'Salvar Conta'}</span>
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="space-y-3 mb-4">
                {asaasAccounts.map((acc) => {
                  const linkedLawyer = lawyerOptions.find((l) => l.user_id === acc.defaultUserId);
                  const origin =
                    typeof window !== 'undefined' && window.location.origin
                      ? window.location.origin
                      : 'https://www.castrodeoliveiraadv.org';
                  const fullWebhook = `${origin}${acc.webhookUrl}`;

                  return (
                    <div
                      key={acc.id}
                      className="rounded-xl border border-white/10 bg-neutral-900/80 p-3.5 text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-white text-sm">{acc.label}</span>
                          {acc.isDefault ? (
                            <span className="badge badge-gold text-[10px]">Padrão</span>
                          ) : null}
                          {acc.connected ? (
                            <span className="badge border-emerald-400/30 bg-emerald-400/10 text-emerald-300 text-[10px]">
                              Conectada
                            </span>
                          ) : (
                            <span className="badge border-red-400/30 bg-red-400/10 text-red-300 text-[10px]">
                              Erro Auth
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleSyncAsaas(acc.id)}
                            disabled={asaasSyncingId !== null}
                            className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-amber-200 hover:bg-white/10 disabled:opacity-40"
                            title="Sincronizar apenas esta conta"
                          >
                            <RefreshCw className={`h-3 w-3 inline mr-1 ${asaasSyncingId === acc.id ? 'animate-spin' : ''}`} />
                            Sincronizar
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditAccount(acc)}
                            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-neutral-300 hover:bg-white/10"
                            title="Editar conta"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAccount(acc)}
                            className="rounded-lg border border-rose-500/20 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                            title="Remover conta"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      <div className="grid gap-1 text-[11px] text-neutral-400">
                        <div className="flex items-center justify-between">
                          <span>Titular Asaas:</span>
                          <span className="font-medium text-neutral-200">{acc.accountName || acc.message}</span>
                        </div>
                        {linkedLawyer ? (
                          <div className="flex items-center justify-between">
                            <span>Advogado(a) padrão:</span>
                            <span className="font-medium text-sky-300">{linkedLawyer.label}</span>
                          </div>
                        ) : null}
                        {acc.maskedKey ? (
                          <div className="flex items-center justify-between">
                            <span>Chave ativa:</span>
                            <span className="font-mono text-amber-200">{acc.maskedKey}</span>
                          </div>
                        ) : null}
                        {typeof acc.walletBalance === 'number' ? (
                          <div className="flex items-center justify-between">
                            <span>Saldo disponível:</span>
                            <span className="font-semibold text-emerald-300">
                              {acc.walletBalance.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
                          <span>Webhook:</span>
                          <button
                            type="button"
                            onClick={() => void copyWebhookUrl(acc)}
                            className="inline-flex items-center gap-1 font-mono text-[10px] text-sky-300 hover:underline truncate max-w-[260px]"
                            title={fullWebhook}
                          >
                            <span className="truncate">{fullWebhook}</span>
                            {copiedWebhookId === acc.id ? <Check className="h-3 w-3 text-emerald-400 shrink-0" /> : <Copy className="h-3 w-3 shrink-0" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {asaasError ? (
                <div className="mb-4 flex gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3.5 text-xs text-red-300">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{asaasError}</span>
                </div>
              ) : null}

              {asaasSyncResult ? (
                <div className="mb-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5 text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Sincronização concluída com sucesso!
                  </div>
                  <div>
                    • Clientes no Asaas: <b>{asaasSyncResult.customersProcessed}</b> ({asaasSyncResult.clientsCreated} novos criados, {asaasSyncResult.clientsMatched} vinculados)
                  </div>
                  <div>
                    • Cobranças processadas: <b>{asaasSyncResult.paymentsProcessed}</b> ({asaasSyncResult.paymentsCreated} novas importadas, {asaasSyncResult.paymentsUpdated} atualizadas)
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  onClick={() => void handleSyncAsaas('all')}
                  disabled={asaasSyncingId !== null || asaasAccounts.length === 0}
                  className="flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-semibold text-neutral-950 transition-all hover:bg-amber-300 disabled:bg-neutral-800 disabled:text-neutral-500"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${asaasSyncingId === 'all' ? 'animate-spin' : ''}`} />
                  <span>
                    {asaasSyncingId === 'all'
                      ? 'Sincronizando contas…'
                      : asaasAccounts.length > 1
                        ? 'Sincronizar Todas as Contas'
                        : 'Sincronizar Clientes e Cobranças Agora'}
                  </span>
                </button>
                <button
                  onClick={() => void loadAsaasAccounts()}
                  disabled={asaasLoading || asaasSyncingId !== null}
                  className="rounded-xl border border-white/10 bg-neutral-900 px-3 py-2.5 text-xs font-semibold text-neutral-300 hover:bg-neutral-800"
                >
                  Testar Conexões
                </button>
              </div>
            </div>
          </Card>

          {/* Card 1: Chaves de API */}
          <Card className="border border-white/10 bg-neutral-950/70 p-6 backdrop-blur-xl flex flex-col justify-between">
            <div>
              <h2 className="text-lg font-semibold text-amber-200 mb-2 flex items-center gap-2">
                <Key className="h-5 w-5 text-amber-400" />
                Chaves de Acesso à API
              </h2>
              <p className="text-xs text-neutral-400 mb-6 leading-relaxed">
                Para integrar com o n8n ou criar um custom agent (GPTs/Gemini), você precisará de um token de autorização Bearer. Esta chave concede acesso seguro aos endpoints da sua organização.
              </p>

              {errMessage && (
                <div className="mb-4 flex gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-xs text-red-400">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errMessage}</span>
                </div>
              )}

              {!apiKey ? (
                <div className="py-4">
                  <button
                    onClick={handleGerarApiKey}
                    disabled={loadingKey}
                    className="rounded-xl bg-amber-400 px-5 py-2.5 text-xs font-semibold text-neutral-950 transition-all hover:bg-amber-300 disabled:bg-neutral-800 disabled:text-neutral-500"
                  >
                    {loadingKey ? 'Gerando chave...' : 'Gerar Chave de Integração (API Key)'}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-xs font-bold text-amber-300">Chave Gerada com Sucesso:</span>
                      <button
                        onClick={copiarApiKey}
                        className="flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-neutral-800"
                      >
                        <ClipboardCopy className="h-3.5 w-3.5" />
                        <span>{copiedKey ? 'Copiado!' : 'Copiar'}</span>
                      </button>
                    </div>
                    <div className="mt-2.5 break-all rounded-lg bg-neutral-950 p-3 font-mono text-[10px] text-neutral-300 border border-white/5 max-h-24 overflow-y-auto select-all">
                      {apiKey}
                    </div>
                    <div className="mt-3 flex flex-col gap-1 text-[10px] text-neutral-400 leading-relaxed">
                      <p className="flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                        <span>ID da Organização ativo (enviar como header <b>X-Org-Id</b>): <span className="font-mono text-amber-200 select-all">{apiKeyInfo}</span></span>
                      </p>
                      <p className="mt-1 text-red-400">
                        * ATENÇÃO: Esta chave expira em 10 anos. Guarde-a em local seguro pois não poderá ser exibida novamente.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setApiKey(null)}
                    className="text-xs text-neutral-400 hover:text-white underline"
                  >
                    Gerar uma nova chave
                  </button>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Coluna 2: Documentação & Integração */}
        <div className="space-y-6">
          {/* Card 2: Documentação Swagger */}
          <Card className="border border-white/10 bg-neutral-950/70 p-6 backdrop-blur-xl">
            <h2 className="text-lg font-semibold text-amber-200 mb-2 flex items-center gap-2">
              <Cpu className="h-5 w-5 text-amber-400" />
              Especificação OpenAPI & Swagger UI
            </h2>
            <p className="text-xs text-neutral-400 mb-6 leading-relaxed">
              Nosso backend possui uma especificação OpenAPI interativa com o Swagger, documentando detalhadamente todos os serviços como Casos, Contatos e a Calculadora de Prazos do CPC/2015.
            </p>

            <div className="flex flex-wrap gap-4">
              <a
                href={swaggerUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-xs font-semibold text-white transition-all hover:bg-white/15"
              >
                <ExternalLink className="h-4 w-4 text-amber-400" />
                <span>Abrir Documentação (Swagger UI)</span>
              </a>
              <a
                href={`${env.apiBaseUrl}/api/docs-json`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-neutral-900 px-4 py-2.5 text-xs font-semibold text-neutral-300 transition-all hover:bg-neutral-800"
              >
                <Download className="h-4 w-4" />
                <span>Baixar OpenAPI Spec (JSON)</span>
              </a>
            </div>
          </Card>

          {/* Card 3: Documentação Completa & Fluxos Prontos para n8n */}
          <Card className="border border-white/10 bg-neutral-950/70 p-6 backdrop-blur-xl">
            <h2 className="text-lg font-semibold text-neutral-200 mb-2 flex items-center gap-2">
              <Terminal className="h-5 w-5 text-amber-400" />
              Catálogo de Endpoints & Fluxos para n8n
            </h2>
            <p className="text-xs text-neutral-400 mb-4 leading-relaxed">
              Use um nó <b>HTTP Request</b> no n8n com o cabeçalho <code className="font-mono text-amber-200">Authorization: Bearer &lt;SUA_API_KEY&gt;</code> para automatizar qualquer um dos 4 fluxos abaixo:
            </p>

            <div className="space-y-4 text-xs">
              {/* Fluxo 1: Captura de Lead WhatsApp -> Triagem */}
              <div className="rounded-xl bg-neutral-900 p-4 border border-white/5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300">1. Entrada de Lead (WhatsApp / Evolution → Triagem CRM)</span>
                  <span className="badge border-emerald-400/30 bg-emerald-400/10 text-emerald-300">POST</span>
                </div>
                <p className="text-[11px] text-neutral-400">
                  Cadastra ou atualiza o cliente na fila de <b>Triagem (/app/triagem)</b> e cria opcionalmente o processo inicial:
                </p>
                <pre className="overflow-x-auto rounded-lg bg-neutral-950 p-3 font-mono text-[10px] text-neutral-300 border border-white/5 select-all">
{`POST ${env.apiBaseUrl}/integrations/n8n/lead
Authorization: Bearer <SUA_API_KEY>
Content-Type: application/json

{
  "name": "Maria da Silva",
  "whatsapp": "5594991234567",
  "cpf": "12345678909",
  "email": "maria@email.com",
  "legal_area": "Trabalhista",
  "case_description": "Rescisão indireta e horas extras.",
  "create_case": true
}`}
                </pre>
              </div>

              {/* Fluxo 2: Cobrança Automática de Tarefas Atrasadas / SLA */}
              <div className="rounded-xl bg-neutral-900 p-4 border border-white/5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300">2. Radar de Tarefas Atrasadas / SLA 48h (Cobrança WhatsApp)</span>
                  <span className="badge border-sky-400/30 bg-sky-400/10 text-sky-300">GET</span>
                </div>
                <p className="text-[11px] text-neutral-400">
                  Retorna todas as tarefas vencidas ou que vencem em 48h, já com o <b>nome e WhatsApp do advogado responsável</b> (<code className="font-mono">assignee.whatsapp</code>) configurado em Configurações/Equipe:
                </p>
                <pre className="overflow-x-auto rounded-lg bg-neutral-950 p-3 font-mono text-[10px] text-neutral-300 border border-white/5 select-all">
{`GET ${env.apiBaseUrl}/integrations/n8n/overdue-tasks
Authorization: Bearer <SUA_API_KEY>`}
                </pre>
              </div>

              {/* Fluxo 3: Disparo de Alertas do n8n para o Sino do CRM */}
              <div className="rounded-xl bg-neutral-900 p-4 border border-white/5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300">3. Enviar Notificação / Evento do n8n para a Equipe</span>
                  <span className="badge border-emerald-400/30 bg-emerald-400/10 text-emerald-300">POST</span>
                </div>
                <p className="text-[11px] text-neutral-400">
                  Cria um alerta imediato no <b>Sino de Notificações</b> do CRM para toda a equipe:
                </p>
                <pre className="overflow-x-auto rounded-lg bg-neutral-950 p-3 font-mono text-[10px] text-neutral-300 border border-white/5 select-all">
{`POST ${env.apiBaseUrl}/integrations/n8n/event
Authorization: Bearer <SUA_API_KEY>
Content-Type: application/json

{
  "event_type": "whatsapp_lead_qualified",
  "title": "Novo Lead Qualificado no WhatsApp",
  "message": "Cliente Maria da Silva enviou documentação inicial pelo WhatsApp.",
  "notify_team": true
}`}
                </pre>
              </div>

              {/* Fluxo 4: Calculadora de Prazos CPC/2015 */}
              <div className="rounded-xl bg-neutral-900 p-4 border border-white/5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-300">4. Calculadora de Prazos CPC/2015 (Dias Úteis & Recesso)</span>
                  <span className="badge border-sky-400/30 bg-sky-400/10 text-sky-300">GET</span>
                </div>
                <pre className="overflow-x-auto rounded-lg bg-neutral-950 p-3 font-mono text-[10px] text-neutral-300 border border-white/5 select-all">
{`GET ${env.apiBaseUrl}/prazos/calcular?dataPublicacao=2026-05-22&dias=15&incluirRecesso=true`}
                </pre>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default IntegrationsPage;
