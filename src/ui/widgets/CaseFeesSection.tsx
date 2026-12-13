import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  DollarSign,
  ExternalLink,
  FileText,
  Landmark,
  MessageCircle,
  Pencil,
  Scale,
} from 'lucide-react';

import {
  cancelAsaasCharge,
  createAsaasCharge,
  extractAsaasInfo,
  listAsaasAccounts,
  markAsaasChargePaid,
  updateAsaasCharge,
  type AsaasAccountSummary,
} from '@/lib/asaas';
import {
  brlToCents,
  centsToBRL,
  loadCaseTransactions,
  loadClientTransactions,
  type FinanceTx,
} from '@/lib/finance';
import { generatePaymentReceiptPdf } from '@/lib/receiptGenerator';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';
import { Card } from '@/ui/widgets/Card';

export type FeesClientLite = {
  id: string;
  name: string;
  cpf?: string | null;
  cnpj?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  phone?: string | null;
};

export type FeesCaseLite = {
  id: string;
  title: string;
  process_number?: string | null;
  responsible_user_id?: string | null;
};

type CaseFeesSectionProps = {
  mode: 'case' | 'client';
  officeId?: string | null;
  caseId?: string | null;
  caseTitle?: string | null;
  responsibleUserId?: string | null;
  client?: FeesClientLite | null;
  cases?: FeesCaseLite[];
  openModalSignal?: number;
  onClientUpdated?: () => void;
};

function formatDatePt(value: string | null) {
  if (!value) return '—';
  return new Date(`${value}T00:00:00`).toLocaleDateString('pt-BR');
}

function addMonths(dateIso: string, months: number) {
  const dt = new Date(`${dateIso}T00:00:00`);
  dt.setMonth(dt.getMonth() + months);
  return dt.toISOString().slice(0, 10);
}

function onlyDigits(value: string | null | undefined) {
  return String(value || '').replace(/\D/g, '');
}

function formatCentsForInput(cents: number) {
  return ((cents || 0) / 100).toFixed(2).replace('.', ',');
}

function buildWhatsAppBillingMessage(
  clientName: string | null | undefined,
  description: string,
  amountCents: number,
  dueDate: string | null,
  invoiceUrl: string | null,
) {
  const greetingName = (clientName || '').trim().split(' ')[0] || 'Cliente';
  const lines = [
    `Olá, ${greetingName}! Segue a cobrança do escritório Castro & Oliveira Advocacia:`,
    `• Referência: ${description}`,
    `• Valor: ${centsToBRL(amountCents)}`,
    `• Vencimento: ${formatDatePt(dueDate)}`,
  ];
  if (invoiceUrl) {
    lines.push(`• Link para pagamento (PIX/Boleto): ${invoiceUrl}`);
  }
  lines.push('Qualquer dúvida, estamos à disposição.');
  return lines.join('\n');
}

export function CaseFeesSection({
  mode,
  officeId = null,
  caseId = null,
  caseTitle = null,
  responsibleUserId = null,
  client = null,
  cases = [],
  openModalSignal = 0,
  onClientUpdated,
}: CaseFeesSectionProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rows, setRows] = useState<FinanceTx[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Create modal
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedCaseId, setSelectedCaseId] = useState<string>(caseId || '');
  const [description, setDescription] = useState('');
  const [totalInput, setTotalInput] = useState('');
  const [installments, setInstallments] = useState(1);
  const [firstDueDate, setFirstDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [emitAsaas, setEmitAsaas] = useState(true);
  const [asaasAccounts, setAsaasAccounts] = useState<AsaasAccountSummary[]>([]);
  const [selectedAsaasAccountId, setSelectedAsaasAccountId] = useState<string>('');
  const [billingType, setBillingType] = useState<'UNDEFINED' | 'PIX' | 'BOLETO' | 'CREDIT_CARD'>('UNDEFINED');
  const [manualCpfCnpj, setManualCpfCnpj] = useState('');
  const [saving, setSaving] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Edit modal
  const [editingTx, setEditingTx] = useState<FinanceTx | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [editValue, setEditValue] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  async function refresh() {
    if (mode === 'case' && !caseId) return;
    if (mode === 'client' && !client?.id) return;

    setLoading(true);
    setLoadError(null);
    try {
      const data =
        mode === 'case' && caseId
          ? await loadCaseTransactions(caseId)
          : await loadClientTransactions(client!.id);
      setRows(data);
    } catch (err: any) {
      setLoadError(err?.message || 'Falha ao carregar lançamentos.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, caseId, client?.id]);

  useEffect(() => {
    let alive = true;
    listAsaasAccounts()
      .then((accs) => {
        if (!alive) return;
        setAsaasAccounts(accs);
      })
      .catch(() => {
        // ignore if Asaas is not configured yet
      });
    return () => {
      alive = false;
    };
  }, []);

  function pickDefaultAccountForCase(nextCaseId: string): string {
    if (!asaasAccounts.length) return '';
    const activeCase = cases.find((c) => c.id === nextCaseId);
    const respId = mode === 'case' ? responsibleUserId : activeCase?.responsible_user_id || responsibleUserId;
    if (respId) {
      const byLawyer = asaasAccounts.find((a) => a.defaultUserId === respId);
      if (byLawyer) return byLawyer.id;
    }
    const def = asaasAccounts.find((a) => a.isDefault) || asaasAccounts[0];
    return def?.id || '';
  }

  useEffect(() => {
    if (openModalSignal > 0) {
      openModal();
      containerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openModalSignal]);

  const existingDocDigits = useMemo(
    () => onlyDigits(client?.cpf || client?.cnpj),
    [client?.cpf, client?.cnpj],
  );
  const needsCpfCnpj = emitAsaas && !existingDocDigits;

  const cancelledCount = useMemo(
    () => rows.filter((r) => r.status === 'cancelled').length,
    [rows],
  );

  const visibleRows = useMemo(
    () => (showCancelled ? rows : rows.filter((r) => r.status !== 'cancelled')),
    [rows, showCancelled],
  );

  const summary = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    let totalCents = 0;
    let paidCents = 0;
    let plannedCents = 0;
    let overdueCount = 0;

    for (const r of rows) {
      if (r.status === 'cancelled') continue;
      if (r.type === 'expense') continue;
      totalCents += r.amount_cents || 0;
      if (r.status === 'paid') {
        paidCents += r.amount_cents || 0;
      } else {
        plannedCents += r.amount_cents || 0;
        if (r.due_date && r.due_date < today) {
          overdueCount += 1;
        }
      }
    }

    return { totalCents, paidCents, plannedCents, overdueCount };
  }, [rows]);

  const preview = useMemo(() => {
    const cents = brlToCents(totalInput);
    if (!cents || cents <= 0 || installments < 1) return null;
    const baseAmount = Math.floor(cents / installments);
    const lastDue = addMonths(firstDueDate || new Date().toISOString().slice(0, 10), installments - 1);
    return {
      totalCents: cents,
      installmentCents: baseAmount,
      firstDueFormatted: formatDatePt(firstDueDate),
      lastDueFormatted: formatDatePt(lastDue),
    };
  }, [totalInput, installments, firstDueDate]);

  function openModal() {
    setFormError(null);
    setProgressText(null);
    setManualCpfCnpj('');
    let nextCase = '';
    if (mode === 'case') {
      nextCase = caseId || '';
      setSelectedCaseId(nextCase);
      if (!description && caseTitle) {
        setDescription(`Honorários - ${caseTitle}`);
      }
    } else if (cases.length === 1) {
      nextCase = cases[0].id;
      setSelectedCaseId(nextCase);
      if (!description) {
        setDescription(`Honorários - ${cases[0].title}`);
      }
    } else {
      setSelectedCaseId('');
    }
    setSelectedAsaasAccountId(pickDefaultAccountForCase(nextCase));
    setModalOpen(true);
  }

  function openEditModal(tx: FinanceTx) {
    setEditError(null);
    setEditingTx(tx);
    setEditDesc(tx.description || '');
    setEditValue(formatCentsForInput(tx.amount_cents));
    setEditDueDate(tx.due_date || tx.occurred_on || new Date().toISOString().slice(0, 10));
  }

  async function copyUrl(id: string, url: string) {
    await navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  async function openWhatsAppBilling(tx: FinanceTx) {
    const asaas = extractAsaasInfo(tx.notes);
    const msg = buildWhatsAppBillingMessage(
      client?.name || tx.client_name,
      tx.description || 'Honorários',
      tx.amount_cents,
      tx.due_date,
      asaas.invoiceUrl,
    );

    let digits = onlyDigits(client?.whatsapp || client?.phone);
    if (digits.length === 10 || digits.length === 11) {
      digits = `55${digits}`;
    }

    if (digits.length >= 12) {
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
      setActionFeedback({ type: 'ok', text: 'WhatsApp aberto com a mensagem de cobrança pronta.' });
    } else {
      await navigator.clipboard.writeText(msg);
      setActionFeedback({
        type: 'ok',
        text: 'Mensagem de cobrança copiada (cliente ainda sem WhatsApp cadastrado).',
      });
    }
  }

  async function handleSaveEdit() {
    if (!editingTx) return;
    const cents = brlToCents(editValue);
    if (cents === null || cents <= 0) {
      setEditError('Informe um valor válido. Ex: 500,00');
      return;
    }
    if (!editDueDate) {
      setEditError('Informe a data de vencimento.');
      return;
    }
    if (!editDesc.trim()) {
      setEditError('Informe a descrição da parcela.');
      return;
    }

    setEditSaving(true);
    setEditError(null);
    setActionFeedback(null);
    try {
      const asaas = extractAsaasInfo(editingTx.notes);
      const res = await updateAsaasCharge({
        txId: editingTx.id,
        accountId: asaas.accountId,
        asaasPaymentId: asaas.asaasId,
        dueDate: editDueDate,
        amountCents: cents,
        description: editDesc.trim(),
      });
      setEditingTx(null);
      setActionFeedback({
        type: 'ok',
        text: res.asaasUpdated
          ? 'Parcela atualizada no CRM e no Asaas com sucesso.'
          : 'Parcela atualizada no CRM com sucesso.',
      });
      await refresh();
    } catch (err: any) {
      setEditError(err?.message || 'Falha ao atualizar parcela.');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleMarkPaid(tx: FinanceTx) {
    if (!confirm(`Confirmar o pagamento de "${tx.description}" (${centsToBRL(tx.amount_cents)})?`)) return;
    setActionBusyId(tx.id);
    setActionFeedback(null);
    try {
      const asaas = extractAsaasInfo(tx.notes);
      const res = await markAsaasChargePaid({
        txId: tx.id,
        accountId: asaas.accountId,
        asaasPaymentId: asaas.asaasId,
        amountCents: tx.amount_cents,
      });
      setActionFeedback({
        type: 'ok',
        text: res.asaasWarning
          ? `Parcela baixada como paga! Aviso Asaas: ${res.asaasWarning}`
          : res.asaasNotified
            ? 'Baixa registrada no CRM e confirmada no Asaas!'
            : 'Parcela marcada como paga no CRM!',
      });
      await refresh();
    } catch (err: any) {
      setActionFeedback({ type: 'err', text: err?.message || 'Falha ao dar baixa na parcela.' });
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleCancelTx(tx: FinanceTx) {
    const asaas = extractAsaasInfo(tx.notes);
    const promptMsg = asaas.asaasId
      ? `Cancelar "${tx.description}" no CRM e excluir a cobrança no Asaas? Esta ação não pode ser desfeita.`
      : `Cancelar a parcela "${tx.description}" no financeiro?`;
    if (!confirm(promptMsg)) return;

    setActionBusyId(tx.id);
    setActionFeedback(null);
    try {
      const res = await cancelAsaasCharge({
        txId: tx.id,
        accountId: asaas.accountId,
        asaasPaymentId: asaas.asaasId,
      });
      setActionFeedback({
        type: 'ok',
        text: res.asaasCancelled
          ? 'Parcela cancelada no CRM e cobrança removida do Asaas.'
          : 'Parcela cancelada no CRM.',
      });
      await refresh();
    } catch (err: any) {
      setActionFeedback({ type: 'err', text: err?.message || 'Falha ao cancelar parcela.' });
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleSubmit() {
    const effectiveClientId = client?.id || null;
    const effectiveCaseId = mode === 'case' ? caseId : selectedCaseId || null;

    if (!effectiveClientId) {
      setFormError('Vincule um cliente antes de lançar honorários/cobrança.');
      return;
    }

    const cleanDesc = description.trim();
    if (!cleanDesc) {
      setFormError('Informe a descrição dos honorários.');
      return;
    }

    const totalCents = brlToCents(totalInput);
    if (totalCents === null || totalCents <= 0) {
      setFormError('Informe um valor total válido. Ex: 3000,00');
      return;
    }

    if (!firstDueDate) {
      setFormError('Informe a data da primeira parcela.');
      return;
    }

    if (installments < 1 || installments > 36) {
      setFormError('Número de parcelas deve ser entre 1 e 36.');
      return;
    }

    const docDigits = existingDocDigits || onlyDigits(manualCpfCnpj);
    if (emitAsaas && docDigits.length !== 11 && docDigits.length !== 14) {
      setFormError('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para emitir no Asaas.');
      return;
    }

    setSaving(true);
    setFormError(null);
    setProgressText(null);
    setActionFeedback(null);

    try {
      const sb = requireSupabase();
      const user = await getAuthedUser();
      const occurredOn = new Date().toISOString().slice(0, 10);
      const baseAmount = Math.floor(totalCents / installments);
      const remainder = totalCents - baseAmount * installments;

      for (let idx = 0; idx < installments; idx += 1) {
        const installmentCents = baseAmount + (idx < remainder ? 1 : 0);
        const dueDate = addMonths(firstDueDate, idx);
        const installmentLabel = installments > 1 ? ` (${idx + 1}/${installments})` : '';
        const fullDesc = `${cleanDesc}${installmentLabel}`;

        let txNotes = 'Honorários lançados no CRM.';
        let txMethod: string | null = null;

        if (emitAsaas) {
          setProgressText(
            installments > 1
              ? `Emitindo parcela ${idx + 1} de ${installments} no Asaas…`
              : 'Emitindo cobrança oficial no Asaas…',
          );
          const asaasCharge = await createAsaasCharge({
            accountId: selectedAsaasAccountId || undefined,
            clientId: effectiveClientId,
            caseId: effectiveCaseId,
            customerName: client?.name,
            customerCpfCnpj: docDigits || undefined,
            customerEmail: client?.email,
            customerPhone: client?.whatsapp || client?.phone,
            description: fullDesc,
            amountCents: installmentCents,
            dueDate,
            billingType,
          });
          txNotes = asaasCharge.notesTag;
          txMethod =
            billingType === 'PIX'
              ? 'pix'
              : billingType === 'BOLETO'
                ? 'boleto'
                : billingType === 'CREDIT_CARD'
                  ? 'card'
                  : 'asaas';
        } else {
          setProgressText(`Salvando parcela ${idx + 1} de ${installments}…`);
        }

        const { error: insertErr } = await sb.from('finance_transactions').insert({
          office_id: officeId || null,
          user_id: user.id,
          client_id: effectiveClientId,
          case_id: effectiveCaseId,
          type: 'income',
          status: 'planned',
          occurred_on: occurredOn,
          due_date: dueDate,
          description: fullDesc,
          amount_cents: installmentCents,
          payment_method: txMethod,
          notes: txNotes,
        });

        if (insertErr) throw new Error(insertErr.message);
      }

      setModalOpen(false);
      setDescription('');
      setTotalInput('');
      setInstallments(1);
      setFirstDueDate(new Date().toISOString().slice(0, 10));
      setManualCpfCnpj('');
      setProgressText(null);
      setActionFeedback({
        type: 'ok',
        text:
          installments > 1
            ? `${installments} parcelas lançadas com sucesso!`
            : 'Cobrança lançada com sucesso!',
      });
      await refresh();
      if (!existingDocDigits && docDigits) {
        onClientUpdated?.();
      }
    } catch (err: any) {
      setFormError(err?.message || 'Falha ao lançar honorários.');
    } finally {
      setSaving(false);
      setProgressText(null);
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div ref={containerRef}>
      <Card className="border-emerald-400/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Landmark className="h-4 w-4 text-emerald-400" />
              <span>{mode === 'case' ? 'Financeiro & Parcelas do Caso (Asaas)' : 'Honorários e Parcelas (Asaas)'}</span>
            </div>
            <div className="mt-0.5 text-xs text-white/60">
              {mode === 'case'
                ? 'Parcelas e cobranças PIX/Boleto vinculadas diretamente a este processo.'
                : 'Lançamentos financeiros e carnês Asaas vinculados ao cliente e aos seus casos.'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cancelledCount > 0 ? (
              <button
                type="button"
                onClick={() => setShowCancelled((v) => !v)}
                className="btn-ghost !rounded-lg !px-2.5 !py-1.5 !text-[11px]"
              >
                {showCancelled ? 'Ocultar canceladas' : `Mostrar canceladas (${cancelledCount})`}
              </button>
            ) : null}

            <button
              type="button"
              onClick={openModal}
              disabled={mode === 'case' && !client?.id}
              title={
                mode === 'case' && !client?.id
                  ? 'Vincule um cliente a este caso acima antes de emitir cobranças.'
                  : 'Lançar honorários e gerar cobranças no Asaas'
              }
              className="btn-primary !rounded-lg !px-3 !py-1.5 !text-xs"
            >
              <DollarSign className="h-3.5 w-3.5" />
              Lançar Honorários / Asaas
            </button>
          </div>
        </div>

        {mode === 'case' && !client?.id ? (
          <div className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            Vincule um cliente no bloco <b>Clientes Vinculados</b> acima para liberar a emissão de parcelas no Asaas para este caso.
          </div>
        ) : null}

        {actionFeedback ? (
          <div
            className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
              actionFeedback.type === 'ok'
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {actionFeedback.text}
          </div>
        ) : null}

        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div className="text-[11px] uppercase tracking-wider text-white/50">Total Contratado</div>
            <div className="mt-1 text-base font-semibold text-white">{centsToBRL(summary.totalCents)}</div>
          </div>
          <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3">
            <div className="text-[11px] uppercase tracking-wider text-emerald-200/80">Recebido</div>
            <div className="mt-1 text-base font-semibold text-emerald-200">{centsToBRL(summary.paidCents)}</div>
          </div>
          <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3">
            <div className="text-[11px] uppercase tracking-wider text-amber-200/80">
              A Receber {summary.overdueCount > 0 ? `(${summary.overdueCount} venc.)` : ''}
            </div>
            <div className="mt-1 text-base font-semibold text-amber-200">{centsToBRL(summary.plannedCents)}</div>
          </div>
        </div>

        {loadError ? <div className="mt-3 text-xs text-rose-300">{loadError}</div> : null}

        <div className="mt-4 space-y-2">
          {loading ? <div className="text-sm text-white/60">Carregando parcelas...</div> : null}
          {!loading && visibleRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-white/55">
              {mode === 'case'
                ? 'Nenhuma parcela vinculada a este caso ainda. Clique em "Lançar Honorários / Asaas" para dividir em parcelas.'
                : 'Nenhum lançamento financeiro para este cliente.'}
            </div>
          ) : null}

          {!loading &&
            visibleRows.map((tx) => {
              const paid = tx.status === 'paid';
              const cancelled = tx.status === 'cancelled';
              const overdue = !paid && !cancelled && Boolean(tx.due_date && tx.due_date < today);
              const asaas = extractAsaasInfo(tx.notes);
              const isBusy = actionBusyId === tx.id;

              return (
                <div
                  key={tx.id}
                  className={`rounded-xl border border-white/10 bg-white/5 p-3 ${cancelled ? 'opacity-55' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white flex flex-wrap items-center gap-1.5">
                        <span className={cancelled ? 'line-through' : ''}>{tx.description || 'Honorários'}</span>
                        {asaas.isAsaas ? (
                          <span className="badge border-sky-400/30 bg-sky-400/10 text-sky-200 text-[10px]">
                            {asaas.accountLabel ? `Asaas · ${asaas.accountLabel}` : 'Asaas'}
                          </span>
                        ) : null}
                        {mode === 'client' && tx.case_id ? (
                          <Link
                            to={`/app/casos/${tx.case_id}`}
                            className="inline-flex items-center gap-1 rounded-full border border-indigo-400/30 bg-indigo-400/10 px-2 py-0.5 text-[10px] font-medium text-indigo-200 hover:bg-indigo-400/20"
                          >
                            <Scale className="h-2.5 w-2.5" />
                            {tx.case_title || 'Ver Caso'}
                          </Link>
                        ) : null}
                      </div>
                      <div className="text-xs text-white/55 mt-0.5">
                        Vencimento: {formatDatePt(tx.due_date)}
                        {tx.payment_method ? ` · ${tx.payment_method.toUpperCase()}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!cancelled && !paid ? (
                        <button
                          type="button"
                          onClick={() => void openWhatsAppBilling(tx)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-400/20"
                          title="Enviar cobrança via WhatsApp"
                        >
                          <MessageCircle className="h-3 w-3" />
                          WhatsApp
                        </button>
                      ) : null}

                      {asaas.invoiceUrl && !cancelled ? (
                        <>
                          <a
                            href={asaas.invoiceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-400/20"
                          >
                            Fatura <ExternalLink className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void copyUrl(tx.id, asaas.invoiceUrl!)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white/80 hover:bg-white/10"
                            title="Copiar link de pagamento"
                          >
                            {copiedId === tx.id ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedId === tx.id ? 'Copiado' : 'Copiar'}
                          </button>
                        </>
                      ) : null}

                      {paid ? (
                        <button
                          type="button"
                          onClick={() =>
                            generatePaymentReceiptPdf({
                              txId: tx.id,
                              payerName: client?.name || tx.client_name || 'Cliente',
                              payerDoc: client?.cpf || client?.cnpj || null,
                              description: tx.description || 'Honorários advocatícios',
                              caseTitle: tx.case_title || caseTitle || null,
                              amountCents: tx.amount_cents,
                              paidDate: tx.occurred_on,
                              dueDate: tx.due_date,
                              paymentMethod: tx.payment_method,
                              accountLabel: asaas.accountLabel,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-400/20"
                          title="Baixar Recibo Timbrado em PDF"
                        >
                          <FileText className="h-3 w-3" />
                          Recibo PDF
                        </button>
                      ) : null}

                      {!paid && !cancelled ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleMarkPaid(tx)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-400/10 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-400/20 disabled:opacity-40"
                            title="Dar baixa manual como Pago"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            Baixar
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(tx)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-white/80 hover:bg-white/10 disabled:opacity-40"
                            title="Alterar vencimento ou valor"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancelTx(tx)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                            title="Cancelar parcela (e cobrança Asaas)"
                          >
                            <Ban className="h-3 w-3" />
                          </button>
                        </>
                      ) : null}

                      <div className="text-right ml-1">
                        <div className="text-[10px] uppercase text-white/50">Valor</div>
                        <div className="text-sm font-semibold text-white">{centsToBRL(tx.amount_cents)}</div>
                      </div>

                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          paid
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : cancelled
                              ? 'bg-slate-500/25 text-slate-300'
                              : overdue
                                ? 'bg-rose-500/20 text-rose-200'
                                : 'bg-amber-500/20 text-amber-200'
                        }`}
                      >
                        {paid ? 'Pago' : cancelled ? 'Cancelada' : overdue ? 'Atrasado' : 'Pendente'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </Card>

      {/* Modal Criar Parcelas */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Lançar Honorários & Parcelas</h2>
              <button
                type="button"
                onClick={() => !saving && setModalOpen(false)}
                className="rounded-md px-2 py-1 text-sm text-white/70 hover:bg-white/10"
              >
                Fechar
              </button>
            </div>

            {formError ? (
              <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {formError}
              </div>
            ) : null}

            <div className="grid gap-3">
              {mode === 'case' ? (
                <div className="rounded-xl border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs text-sky-100 space-y-0.5">
                  <div>
                    <b>Caso:</b> {caseTitle || 'Processo selecionado'}
                  </div>
                  <div>
                    <b>Cliente:</b> {client?.name || '—'}
                  </div>
                </div>
              ) : cases.length > 0 ? (
                <label className="text-sm text-white/80">
                  Vincular ao Caso (recomendado)
                  <select
                    className="select"
                    value={selectedCaseId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedCaseId(id);
                      setSelectedAsaasAccountId(pickDefaultAccountForCase(id));
                      const picked = cases.find((c) => c.id === id);
                      if (picked && (!description.trim() || description.startsWith('Honorários - '))) {
                        setDescription(`Honorários - ${picked.title}`);
                      }
                    }}
                  >
                    <option value="">Sem caso específico (geral do cliente)</option>
                    {cases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                        {c.process_number ? ` (${c.process_number})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              <label className="text-sm text-white/80">
                Descrição
                <input
                  className="input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex.: Honorários contratuais"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-sm text-white/80">
                  Valor Total (R$)
                  <input
                    className="input"
                    value={totalInput}
                    onChange={(e) => setTotalInput(e.target.value)}
                    placeholder="Ex.: 3000,00"
                  />
                </label>

                <label className="text-sm text-white/80">
                  Parcelas
                  <select
                    className="select"
                    value={installments}
                    onChange={(e) => setInstallments(Number(e.target.value))}
                  >
                    {Array.from({ length: 36 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}x
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-sm text-white/80">
                  1º Vencimento
                  <input
                    type="date"
                    className="input"
                    value={firstDueDate}
                    onChange={(e) => setFirstDueDate(e.target.value)}
                  />
                </label>
              </div>

              {preview ? (
                <div className="rounded-xl border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs text-sky-100">
                  <b>Prévia:</b> {installments}x de {centsToBRL(preview.installmentCents)} · Total{' '}
                  {centsToBRL(preview.totalCents)} · Vencimentos: {preview.firstDueFormatted} até{' '}
                  {preview.lastDueFormatted}
                </div>
              ) : null}

              <div className="mt-1 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={emitAsaas}
                    onChange={(e) => setEmitAsaas(e.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-slate-950 text-amber-400"
                  />
                  <span>Emitir cobranças oficiais no Asaas (gerar links PIX / Boleto)</span>
                </label>

                {emitAsaas ? (
                  <>
                    {asaasAccounts.length > 0 ? (
                      <label className="block text-xs text-white/80">
                        Conta Asaas para Recebimento
                        <select
                          className="input !mt-1 !py-1.5 !text-xs"
                          value={selectedAsaasAccountId}
                          onChange={(e) => setSelectedAsaasAccountId(e.target.value)}
                        >
                          {asaasAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.label}
                              {acc.isDefault ? ' (Padrão)' : ''}
                            </option>
                          ))}
                        </select>
                        {(() => {
                          const activeAcc = asaasAccounts.find((a) => a.id === selectedAsaasAccountId);
                          const caseRespId =
                            mode === 'case'
                              ? responsibleUserId
                              : cases.find((c) => c.id === selectedCaseId)?.responsible_user_id || responsibleUserId;
                          if (activeAcc && caseRespId && activeAcc.defaultUserId === caseRespId) {
                            return (
                              <span className="mt-1 block text-[10px] text-emerald-300">
                                Selecionada automaticamente conforme o advogado responsável do processo.
                              </span>
                            );
                          }
                          return null;
                        })()}
                      </label>
                    ) : null}

                    <label className="block text-xs text-white/70">
                      Forma de Pagamento no Asaas
                      <select
                        className="input !mt-1 !py-1.5 !text-xs"
                        value={billingType}
                        onChange={(e) => setBillingType(e.target.value as any)}
                      >
                        <option value="UNDEFINED">PIX ou Boleto (Cliente escolhe na Fatura)</option>
                        <option value="PIX">Somente PIX (QR Code imediato)</option>
                        <option value="BOLETO">Somente Boleto Bancário</option>
                        <option value="CREDIT_CARD">Cartão de Crédito</option>
                      </select>
                    </label>

                    {needsCpfCnpj ? (
                      <label className="block text-xs text-amber-200">
                        CPF ou CNPJ do cliente (obrigatório para o Asaas)
                        <input
                          className="input !mt-1 !py-1.5 !text-xs"
                          value={manualCpfCnpj}
                          onChange={(e) => setManualCpfCnpj(e.target.value)}
                          placeholder="Digite 11 dígitos (CPF) ou 14 (CNPJ) — será salvo na ficha"
                          required
                        />
                      </label>
                    ) : null}
                  </>
                ) : null}
              </div>

              {progressText ? (
                <div className="rounded-xl border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-xs text-sky-200">
                  {progressText}
                </div>
              ) : null}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                className="btn-ghost !px-3 !py-1.5 text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={saving}
                className="btn-primary !px-3 !py-1.5 text-xs"
              >
                {saving ? 'Emitindo…' : 'Confirmar e Salvar Parcelas'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal Editar Parcela */}
      {editingTx ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Editar Parcela</h2>
              <button
                type="button"
                onClick={() => !editSaving && setEditingTx(null)}
                className="rounded-md px-2 py-1 text-sm text-white/70 hover:bg-white/10"
              >
                Fechar
              </button>
            </div>

            {editError ? (
              <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {editError}
              </div>
            ) : null}

            <div className="grid gap-3">
              <label className="text-sm text-white/80">
                Descrição
                <input
                  className="input"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm text-white/80">
                  Valor (R$)
                  <input
                    className="input"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                  />
                </label>

                <label className="text-sm text-white/80">
                  Vencimento
                  <input
                    type="date"
                    className="input"
                    value={editDueDate}
                    onChange={(e) => setEditDueDate(e.target.value)}
                  />
                </label>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                disabled={editSaving}
                className="btn-ghost !px-3 !py-1.5 text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEdit()}
                disabled={editSaving}
                className="btn-primary !px-3 !py-1.5 text-xs"
              >
                {editSaving ? 'Salvando…' : 'Salvar Alterações'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
