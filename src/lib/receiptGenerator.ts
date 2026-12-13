import { jsPDF } from 'jspdf';

export type ReceiptPdfInput = {
  txId: string;
  payerName: string;
  payerDoc?: string | null;
  description: string;
  caseTitle?: string | null;
  amountCents: number;
  paidDate?: string | null;
  dueDate?: string | null;
  paymentMethod?: string | null;
  accountLabel?: string | null;
};

const UNITS = [
  '',
  'um',
  'dois',
  'três',
  'quatro',
  'cinco',
  'seis',
  'sete',
  'oito',
  'nove',
  'dez',
  'onze',
  'doze',
  'treze',
  'quatorze',
  'quinze',
  'dezesseis',
  'dezessete',
  'dezoito',
  'dezenove',
];

const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];

const HUNDREDS = [
  '',
  'cento',
  'duzentos',
  'trezentos',
  'quatrocentos',
  'quinhentos',
  'seiscentos',
  'setecentos',
  'oitocentos',
  'novecentos',
];

function groupToWords(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (c > 0) parts.push(HUNDREDS[c]!);
  if (rest > 0) {
    if (rest < 20) {
      parts.push(UNITS[rest]!);
    } else {
      const d = Math.floor(rest / 10);
      const u = rest % 10;
      if (u > 0) parts.push(`${TENS[d]} e ${UNITS[u]}`);
      else parts.push(TENS[d]!);
    }
  }
  return parts.join(' e ');
}

function intToPortuguese(n: number): string {
  if (n <= 0) return 'zero';
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const remainder = n % 1_000;
  const parts: string[] = [];

  if (millions > 0) {
    parts.push(millions === 1 ? 'um milhão' : `${groupToWords(millions)} milhões`);
  }
  if (thousands > 0) {
    parts.push(thousands === 1 ? 'um mil' : `${groupToWords(thousands)} mil`);
  }
  if (remainder > 0) {
    parts.push(groupToWords(remainder));
  }

  if (parts.length === 1) return parts[0]!;
  if (parts.length === 2) {
    const needE = remainder > 0 && (remainder < 100 || remainder % 100 === 0);
    return needE || millions === 0 ? `${parts[0]} e ${parts[1]}` : `${parts[0]}, ${parts[1]}`;
  }
  return `${parts[0]}, ${parts[1]} e ${parts[2]}`;
}

export function numberToPortugueseCurrency(cents: number): string {
  const safeCents = Math.max(0, Math.round(Number(cents || 0)));
  const reais = Math.floor(safeCents / 100);
  const centavos = safeCents % 100;

  const parts: string[] = [];
  if (reais > 0) {
    parts.push(`${intToPortuguese(reais)} ${reais === 1 ? 'real' : 'reais'}`);
  }
  if (centavos > 0) {
    parts.push(`${intToPortuguese(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
  }
  if (!parts.length) return 'zero reais';
  return parts.join(' e ');
}

function formatBRLValue(cents: number): string {
  return (Math.max(0, cents) / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function formatDatePt(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  const dt = new Date(dateStr);
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('pt-BR');
}

function formatPaymentMethodLabel(method: string | null | undefined): string {
  const m = String(method || '').trim().toLowerCase();
  if (m === 'pix') return 'PIX';
  if (m === 'boleto') return 'Boleto Bancário';
  if (m === 'card' || m === 'credit_card') return 'Cartão de Crédito';
  if (m === 'transfer') return 'Transferência Bancária';
  if (m === 'cash') return 'Dinheiro / Espécie';
  if (m === 'asaas') return 'Asaas (PIX / Boleto)';
  return m ? m.toUpperCase() : 'Conforme acordado';
}

export function generatePaymentReceiptPdf(input: ReceiptPdfInput): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const now = new Date();
  const year = now.getFullYear();
  const receiptCode = `REC-${year}-${(input.txId || '000000').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()}`;

  // Fundo sutil de borda institucional
  doc.setDrawColor(14, 165, 233);
  doc.setLineWidth(0.7);
  doc.rect(12, 12, 186, 273);

  // Cabeçalho institucional escuro
  doc.setFillColor(15, 23, 42);
  doc.rect(12, 12, 186, 36, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('CASTRO & OLIVEIRA ADVOCACIA', 20, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(125, 211, 252);
  doc.text('OAB/PA 28811  ·  OAB/PA 15388-A', 20, 32);

  doc.setTextColor(203, 213, 225);
  doc.setFontSize(8.2);
  doc.text('Av. Tupinambá, 19 — Galeria Parque 610, Sala 01 · Parque dos Carajás, Parauapebas/PA', 20, 38.5);
  doc.text('WhatsApp: (91) 98348-5747  ·  castrodeoliveiraadv.org', 20, 43.5);

  // Código do recibo no canto direito do cabeçalho
  doc.setTextColor(251, 191, 36);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(receiptCode, 190, 26, { align: 'right' });
  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Emitido em ${now.toLocaleDateString('pt-BR')}`, 190, 32, { align: 'right' });

  // Título principal
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('RECIBO DE HONORÁRIOS / PAGAMENTO', 105, 62, { align: 'center' });

  // Caixa de valor destacado
  doc.setFillColor(240, 249, 255);
  doc.setDrawColor(56, 189, 248);
  doc.setLineWidth(0.5);
  doc.roundedRect(20, 70, 170, 26, 3, 3, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('VALOR RECEBIDO', 26, 78);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(formatBRLValue(input.amountCents), 26, 89);

  const valorExtenso = `(${numberToPortugueseCurrency(input.amountCents)})`;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  const extensoLines = doc.splitTextToSize(valorExtenso, 100);
  doc.text(extensoLines, 184, 83, { align: 'right' });

  // Declaração formal
  const payerName = (input.payerName || 'Cliente').trim();
  const payerDocText = input.payerDoc ? `, inscrito(a) no CPF/CNPJ sob o nº ${input.payerDoc}` : '';
  const bodyParagraph =
    `Recebemos de ${payerName}${payerDocText}, a importância líquida acima descrita de ` +
    `${formatBRLValue(input.amountCents)} ${valorExtenso}, referente a "${input.description.trim()}"` +
    `${input.caseTitle ? `, vinculada ao processo/caso "${input.caseTitle}"` : ''}, ` +
    `dando plena e irrevogável quitação específica sobre esta parcela.`;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(30, 41, 59);
  const bodyLines = doc.splitTextToSize(bodyParagraph, 170);
  doc.text(bodyLines, 20, 112, { lineHeightFactor: 1.45 });

  // Quadro de detalhes da quitação
  const detailsY = 112 + bodyLines.length * 7 + 8;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.roundedRect(20, detailsY, 170, 56, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('DETALHAMENTO DO RECEBIMENTO', 26, detailsY + 9);

  const rows: Array<[string, string]> = [
    ['Pagador / Cliente:', payerName],
    ['CPF / CNPJ:', input.payerDoc || 'Não informado'],
    ['Processo / Referência:', input.caseTitle || 'Geral / Consultoria'],
    ['Forma de Pagamento:', formatPaymentMethodLabel(input.paymentMethod)],
    ['Conta Recebedora:', input.accountLabel || 'Castro & Oliveira Advocacia'],
    ['Data do Pagamento:', formatDatePt(input.paidDate)],
    ['Vencimento Original:', formatDatePt(input.dueDate)],
  ];

  let ry = detailsY + 17;
  rows.forEach(([k, v]) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(k, 26, ry);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(String(v).slice(0, 62), 75, ry);
    ry += 5.4;
  });

  // Assinatura
  const sigY = 236;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(51, 65, 85);
  doc.text(`Parauapebas/PA, ${formatDatePt(input.paidDate || now.toISOString().slice(0, 10))}.`, 105, sigY - 18, {
    align: 'center',
  });

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.4);
  doc.line(55, sigY, 155, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('CASTRO & OLIVEIRA ADVOCACIA', 105, sigY + 6, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Dra. Letícia Oliveira (OAB/PA 28811)  ·  Dra. Zuleide Castro (OAB/PA 15388-A)', 105, sigY + 11, {
    align: 'center',
  });

  // Rodapé com código de rastreio
  doc.setDrawColor(226, 232, 240);
  doc.line(20, 269, 190, 269);
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Documento emitido eletronicamente pelo CRM Jurídico · Código: ${receiptCode} · ID: ${(input.txId || '').slice(0, 12)}`,
    105,
    276,
    { align: 'center' },
  );

  const safeName = payerName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .slice(0, 24);
  doc.save(`Recibo_${safeName}_${receiptCode}.pdf`);
}
