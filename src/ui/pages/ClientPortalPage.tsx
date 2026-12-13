import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Folder,
  Home,
  LogOut,
  MessageCircle,
  Phone,
  Upload,
  User,
  AlertCircle,
  Bell,
  Calendar,
  Layers,
  ChevronRight,
  Download,
  Briefcase,
  X,
  Loader2
} from 'lucide-react';
import {
  getPortalClientContext,
  getPortalRpcError,
  listPortalClientDocuments,
  listPortalClientMessages,
  listPortalClientTransactions,
  loginClientPortal,
  sendPortalClientMessage,
  listPortalClientCases,
  listPortalCaseChecklists,
  portalUploadChecklistDocument,
  portalUpdateClientAvatar,
  type PortalClient,
  type PortalMeeting,
  type PortalMessage,
  type PortalCase,
  type PortalChecklistItem,
} from '@/lib/clientPortal';
import { ClientAvatar } from '@/ui/widgets/ClientAvatar';
import type { DocumentRow } from '@/lib/documents';
import { centsToBRL, type FinanceTx } from '@/lib/finance';
import { extractAsaasInfo } from '@/lib/asaas';
import { generatePaymentReceiptPdf } from '@/lib/receiptGenerator';
import { hasSupabaseEnv, supabase } from '@/lib/supabaseClient';
 
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function formatDateOnlyBR(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const clean = String(dateStr).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return new Date(dateStr).toLocaleDateString('pt-BR');
}

function readPortalStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(key) || window.sessionStorage.getItem(key);
}

function writePortalStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
    window.sessionStorage.setItem(key, value);
  } catch {
    // ignore storage quota
  }
}

function removePortalStorage(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function getPortalCaseStatusLabel(status: string | null | undefined): string {
  const s = String(status || '').toLowerCase();
  if (s === 'peticao_inicial') return 'Petição Inicial';
  if (s === 'citacao_defesa') return 'Citação e Defesa';
  if (s === 'instrucao_provas') return 'Instrução e Provas';
  if (s === 'julgamento_sentenca') return 'Sentença';
  if (s === 'recurso') return 'Recurso';
  if (s === 'execucao_recebimento' || s === 'closed' || s === 'concluido') return 'Execução / Recebimento';
  if (s === 'arquivado') return 'Arquivado';
  if (s === 'on_hold' || s === 'suspenso') return 'Suspenso / Aguardando';
  return status || 'Em andamento';
}

function downloadMeetingIcs(meeting: PortalMeeting) {
  const start = new Date(meeting.starts_at);
  if (Number.isNaN(start.getTime())) return;
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const toUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Castro & Oliveira Advocacia//Portal do Cliente//PT-BR',
    'BEGIN:VEVENT',
    `UID:${meeting.id}@castrodeoliveiraadv.org`,
    `DTSTAMP:${toUtc(new Date())}`,
    `DTSTART:${toUtc(start)}`,
    `DTEND:${toUtc(end)}`,
    `SUMMARY:${(meeting.title || 'Atendimento Castro & Oliveira').replace(/\r?\n/g, ' ')}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `consulta_castro_oliveira.ics`;
  a.click();
  URL.revokeObjectURL(url);
}
 
type PortalState = 'login' | 'authenticated';
type TabKey = 'home' | 'cases' | 'drive' | 'finance' | 'messages';

export function ClientPortalPage() {
  // Utilitários
  function onlyDigits(value: string) {
    return value.replace(/\D/g, '');
  }

  function cleanPortalNotice(value: string | null | undefined) {
    if (!value) return null;
    return value
      .replace(/\[#origem:[^\]]+\]\s*/gi, '')
      .replace(/Nacionalidade:\s*[^\n]+\n?/gi, '')
      .trim() || null;
  }

  function formatCpfMask(value: string) {
    const digits = onlyDigits(value).slice(0, 11);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }

  // Estados principais (persiste no localStorage para funcionar como app/PWA no celular)
  const [state, setState] = useState<PortalState>(() => {
    if (readPortalStorage('clientPortalSessionToken')) {
      return 'authenticated';
    }
    return 'login';
  });
  const [portalSessionToken, setPortalSessionToken] = useState<string | null>(() => {
    return readPortalStorage('clientPortalSessionToken');
  });
  const [client, setClient] = useState<PortalClient | null>(() => {
    const storedClient = readPortalStorage('clientPortalClient');
    if (!storedClient) return null;
    try {
      return JSON.parse(storedClient) as PortalClient;
    } catch {
      return null;
    }
  });
  const [cpfInput, setCpfInput] = useState(() => {
    if (typeof window === 'undefined') return '';
    const sp = new URLSearchParams(window.location.search);
    const paramCpf = (sp.get('cpf') || '').replace(/\D/g, '').slice(0, 11);
    if (!paramCpf) return '';
    if (paramCpf.length <= 3) return paramCpf;
    if (paramCpf.length <= 6) return `${paramCpf.slice(0, 3)}.${paramCpf.slice(3)}`;
    if (paramCpf.length <= 9) return `${paramCpf.slice(0, 3)}.${paramCpf.slice(3, 6)}.${paramCpf.slice(6)}`;
    return `${paramCpf.slice(0, 3)}.${paramCpf.slice(3, 6)}.${paramCpf.slice(6, 9)}-${paramCpf.slice(9)}`;
  });
  const [pinInput, setPinInput] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string; isPdf: boolean; isImage: boolean } | null>(null);

  const [tab, setTab] = useState<TabKey>('home');

  // Home
  const [clientNotes, setClientNotes] = useState<string | null>(null);
  const [nextMeeting, setNextMeeting] = useState<PortalMeeting | null>(null);
  
  // Cases & Checklists (Drive tab)
  const [cases, setCases] = useState<PortalCase[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [checklists, setChecklists] = useState<PortalChecklistItem[]>([]);
  const [checklistsLoading, setChecklistsLoading] = useState(false);
  
  // General documents
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  
  // Uploading states
  const [uploading, setUploading] = useState(false);
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  
  // Financeiro
  const [transactions, setTransactions] = useState<FinanceTx[]>([]);
  const [financeLoading, setFinanceLoading] = useState(false);
  // Mensagens
  const [messages, setMessages] = useState<PortalMessage[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  // Polling e notificações
  const [msgCount, setMsgCount] = useState<number | null>(null);
  const [checklistStatuses, setChecklistStatuses] = useState<string>('');
  const [activeNotification, setActiveNotification] = useState<{ title: string; body: string; type: TabKey } | null>(null);

  // Web Audio API Synthesized Chime (C5 and E5 double note)
  function playNotificationSound() {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(523.25, ctx.currentTime);
      gain1.gain.setValueAtTime(0.15, ctx.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(659.25, ctx.currentTime + 0.08);
      gain2.gain.setValueAtTime(0.15, ctx.currentTime + 0.08);
      gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.68);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      
      osc1.start(ctx.currentTime);
      osc1.stop(ctx.currentTime + 0.6);
      
      osc2.start(ctx.currentTime + 0.08);
      osc2.stop(ctx.currentTime + 0.68);
    } catch (e) {
      console.warn('Audio feedback failed:', e);
    }
  }

  // Avatar upload handler
  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !portalSessionToken || !client?.id) return;
    setUploading(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('A foto de perfil deve ter no máximo 5 MB.');
      }
      
      const newPath = await portalUpdateClientAvatar(portalSessionToken, client.id, file);
      
      const updatedClient = {
        ...client,
        avatar_path: newPath
      };
      
      setClient(updatedClient);
      writePortalStorage('clientPortalClient', JSON.stringify(updatedClient));
      setSuccessMsg('Foto de perfil atualizada com sucesso!');
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, 'Falha ao atualizar foto de perfil.'));
    } finally {
      setUploading(false);
    }
  }

  // Polling hook para atualizar mensagens e checklists em background
  useEffect(() => {
    if (state !== 'authenticated' || !portalSessionToken) return;

    // Run first check to set baseline count
    listPortalClientMessages(portalSessionToken)
      .then(msgs => setMsgCount(msgs.length))
      .catch(() => null);

    if (selectedCaseId) {
      listPortalCaseChecklists(portalSessionToken, selectedCaseId)
        .then(items => {
          const statusStr = items.map(it => `${it.id}:${it.status}`).join(';');
          setChecklistStatuses(statusStr);
        })
        .catch(() => null);
    }

    const interval = setInterval(async () => {
      try {
        // 1. Check for new messages
        const msgs = await listPortalClientMessages(portalSessionToken);
        if (msgCount !== null && msgs.length > msgCount) {
          playNotificationSound();
          const lastMsg = msgs[msgs.length - 1];
          setActiveNotification({
            title: 'Nova mensagem recebida',
            body: lastMsg.content.length > 50 ? `${lastMsg.content.slice(0, 50)}...` : lastMsg.content,
            type: 'messages'
          });
          setMsgCount(msgs.length);
          // If active tab is messages, keep messages sync
          if (tab === 'messages') {
            setMessages(msgs);
          }
        } else if (msgCount === null || msgs.length !== msgCount) {
          setMsgCount(msgs.length);
        }

        // 2. Check for checklist modifications
        if (selectedCaseId) {
          const items = await listPortalCaseChecklists(portalSessionToken, selectedCaseId);
          const currentStatusStr = items.map(it => `${it.id}:${it.status}`).join(';');
          
          if (checklistStatuses && currentStatusStr !== checklistStatuses) {
            // Find which item changed
            const prevMap = new Map(checklistStatuses.split(';').map(s => s.split(':') as [string, string]));
            let changedItem = '';
            let newStatus = '';
            for (const item of items) {
              if (prevMap.get(item.id) !== item.status) {
                changedItem = item.title;
                newStatus = item.status;
                break;
              }
            }

            if (changedItem) {
              playNotificationSound();
              let statusLabel = newStatus;
              if (newStatus === 'approved') statusLabel = 'Aprovado';
              if (newStatus === 'rejected') statusLabel = 'Correção Solicitada';
              if (newStatus === 'under_analysis') statusLabel = 'Em Análise';
              
              setActiveNotification({
                title: 'Atualização no Checklist',
                body: `O item "${changedItem}" foi atualizado para: ${statusLabel}`,
                type: 'drive'
              });
            }
            setChecklistStatuses(currentStatusStr);
            setChecklists(items); // Keep lists synchronized
          } else if (!checklistStatuses) {
            setChecklistStatuses(currentStatusStr);
          }
        }
      } catch (e) {
        console.error('Polling error:', e);
      }
    }, 30000);

    return () => clearInterval(interval);
  }, [state, portalSessionToken, selectedCaseId, msgCount, checklistStatuses, tab]);

  // Fetch dados do cliente ao autenticar
  useEffect(() => {
    if (state !== 'authenticated' || !portalSessionToken) return;

    getPortalClientContext(portalSessionToken)
      .then(({ client: portalClient, nextMeeting }) => {
        setAuthError(null);
        setClient(portalClient);
        setClientNotes(cleanPortalNotice(portalClient.notes));
        setNextMeeting(nextMeeting);
      })
      .catch((err) => {
        setAuthError(getPortalRpcError(err, 'Sessão do portal inválida. Faça login novamente.'));
        setPortalSessionToken(null);
        setClient(null);
        setClientNotes(null);
        setNextMeeting(null);
        setMessages([]);
        setState('login');
      });
  }, [state, portalSessionToken]);

  useEffect(() => {
    if ((tab !== 'drive' && tab !== 'cases') || !portalSessionToken) return;

    setDocsLoading(true);
    
    // Load cases
    listPortalClientCases(portalSessionToken)
      .then((data) => {
        setCases(data);
        if (data.length > 0 && !selectedCaseId) {
          setSelectedCaseId(data[0].id); // Auto-select first case
        }
      })
      .catch(() => setCases([]));

    if (tab === 'drive') {
      // Load general documents
      listPortalClientDocuments(portalSessionToken)
        .then(setDocuments)
        .catch(() => setDocuments([]))
        .finally(() => setDocsLoading(false));
    } else {
      setDocsLoading(false);
    }
  }, [tab, portalSessionToken, selectedCaseId]);

  // Fetch checklists when case changes
  useEffect(() => {
    if (tab !== 'drive' || !portalSessionToken || !selectedCaseId) return;

    setChecklistsLoading(true);
    listPortalCaseChecklists(portalSessionToken, selectedCaseId)
      .then(setChecklists)
      .catch(() => setChecklists([]))
      .finally(() => setChecklistsLoading(false));
  }, [tab, portalSessionToken, selectedCaseId]);

  // Fetch transações financeiras
  useEffect(() => {
    if (tab !== 'finance' || !portalSessionToken) return;

    setFinanceLoading(true);
    listPortalClientTransactions(portalSessionToken)
      .then(setTransactions)
      .catch(() => setTransactions([]))
      .finally(() => setFinanceLoading(false));
  }, [tab, portalSessionToken]);

  // Fetch mensagens
  useEffect(() => {
    if (tab !== 'messages' || !portalSessionToken) return;

    setMessagesError(null);
    listPortalClientMessages(portalSessionToken)
      .then(setMessages)
      .catch((err) => {
        setMessages([]);
        setMessagesError(getPortalRpcError(err, 'Não foi possível carregar as mensagens.'));
      });
  }, [tab, portalSessionToken]);

  // Checklist Item Document Upload
  async function handleChecklistUpload(itemId: string, itemTitle: string, file: File) {
    if (!portalSessionToken || !client?.id || !selectedCaseId) return;
    setUploading(true);
    setUploadingItemId(itemId);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new Error(`O arquivo "${file.name}" excede o limite de 25 MB.`);
      }

      await portalUploadChecklistDocument({
        sessionToken: portalSessionToken,
        clientId: client.id,
        caseId: selectedCaseId,
        checklistItemId: itemId,
        title: itemTitle,
        file,
      });

      setSuccessMsg(`Documento para "${itemTitle}" enviado com sucesso!`);
      
      // Reload checklist items
      const updatedChecklist = await listPortalCaseChecklists(portalSessionToken, selectedCaseId);
      setChecklists(updatedChecklist);
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, 'Falha ao enviar documento.'));
    } finally {
      setUploading(false);
      setUploadingItemId(null);
    }
  }

  // General documents upload (Fall back)
  async function handleGeneralFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files?.length || !client?.id || !supabase) return;
    setUploading(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.size > MAX_UPLOAD_BYTES) {
          throw new Error(`"${file.name}" excede 25 MB.`);
        }
        const docId = crypto.randomUUID();
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `clients/${client.id}/portal/${docId}_${safeName}`;
        
        const { error: upErr } = await supabase.storage
          .from('documents')
          .upload(path, file, { upsert: false, contentType: file.type || undefined });
        if (upErr) throw new Error(upErr.message);

        const { error: insErr } = await supabase.from('documents').insert({
          id: docId,
          user_id: null,
          client_id: client.id,
          case_id: selectedCaseId || null,
          kind: 'personal',
          title: `Portal: ${file.name}`,
          file_path: path,
          mime_type: file.type || null,
          size_bytes: file.size || null,
          is_public: true,
          status: 'under_analysis',
        });

        if (insErr) {
          await supabase.storage.from('documents').remove([path]).catch(() => null);
          throw new Error(insErr.message);
        }
      }
      setSuccessMsg(
        files.length === 1
          ? 'Documento recebido com sucesso!'
          : `${files.length} documentos recebidos com sucesso!`,
      );
      
      // Reload general documents
      const docs = await listPortalClientDocuments(portalSessionToken!);
      setDocuments(docs);
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, 'Falha ao enviar documento.'));
    } finally {
      setUploading(false);
    }
  }

  // Estados para Assinatura Eletrônica
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [signingChecklistItem, setSigningChecklistItem] = useState<PortalChecklistItem | null>(null);
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [sigCanvas, setSigCanvas] = useState<HTMLCanvasElement | null>(null);

  // Canvas Handlers
  function getEventCoords(e: React.MouseEvent | React.TouchEvent, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    if ('touches' in e.nativeEvent) {
      const touch = e.nativeEvent.touches[0];
      if (!touch) return { x: 0, y: 0 };
      return {
        x: touch.clientX - rect.left,
        y: touch.clientY - rect.top
      };
    } else {
      const mouseEvent = e as React.MouseEvent;
      return {
        x: mouseEvent.clientX - rect.left,
        y: mouseEvent.clientY - rect.top
      };
    }
  }

  function startDrawing(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    if (e.cancelable) e.preventDefault();
    
    const coords = getEventCoords(e, canvas);
    ctx.beginPath();
    ctx.moveTo(coords.x, coords.y);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0ea5e9'; // Electric Sky-500
    setIsDrawing(true);
    setSigCanvas(canvas);
  }

  function draw(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    if (!isDrawing || !sigCanvas) return;
    const ctx = sigCanvas.getContext('2d');
    if (!ctx) return;

    if (e.cancelable) e.preventDefault();
    
    const coords = getEventCoords(e, sigCanvas);
    ctx.lineTo(coords.x, coords.y);
    ctx.stroke();
  }

  function stopDrawing() {
    setIsDrawing(false);
  }

  function clearCanvas() {
    if (!sigCanvas) return;
    const ctx = sigCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
  }

  function handleAbrirAssinatura(item: PortalChecklistItem) {
    setSigningChecklistItem(item);
    setSignatureModalOpen(true);
    setPinConfirm('');
    setPinError(null);
    setIsDrawing(false);
    setTimeout(() => {
      if (sigCanvas) {
        const ctx = sigCanvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      }
    }, 50);
  }

  async function handleConfirmarAssinatura() {
    if (!signingChecklistItem || !portalSessionToken || !client?.id || !selectedCaseId) return;
    
    if (pinConfirm.length !== 6) {
      setPinError('O PIN deve conter exatamente 6 dígitos.');
      return;
    }

    setUploading(true);
    setUploadingItemId(signingChecklistItem.id);
    setPinError(null);
    setSuccessMsg(null);
    setErrorMsg(null);

    try {
      if (!sigCanvas) throw new Error('Por favor, desenhe sua assinatura no espaço indicado.');

      // 1) Validação real do PIN do cliente contra o banco/sessão
      const storedCpf =
        onlyDigits(cpfInput) ||
        (typeof window !== 'undefined' ? sessionStorage.getItem('clientPortalCpf') || '' : '');
      if (pinInput && pinConfirm !== pinInput.trim()) {
        throw new Error('PIN incorreto. Digite a mesma senha numérica de 6 dígitos usada para acessar o portal.');
      } else if (storedCpf.length === 11) {
        const verified = await loginClientPortal(storedCpf, pinConfirm).catch(() => null);
        if (!verified?.sessionToken) {
          throw new Error('PIN incorreto. Digite a mesma senha numérica de 6 dígitos usada para acessar o portal.');
        }
      }

      // 2) Captura de IP público real e geração de Hash Criptográfico SHA-256 da assinatura
      let clientIp = 'Sessão Segura TLS (Portal Autenticado)';
      try {
        const ipRes = await fetch('https://api.ipify.org?format=json');
        if (ipRes.ok) {
          const ipJson = (await ipRes.json()) as { ip?: string };
          if (ipJson?.ip) clientIp = ipJson.ip;
        }
      } catch {
        // fallback mantém Sessão Segura TLS
      }

      const signedAtIso = new Date().toISOString();
      const rawSignaturePayload = `${client.id}|${signingChecklistItem.id}|${signedAtIso}|${sigCanvas.toDataURL()}`;
      let signatureHashHex = '';
      if (globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(rawSignaturePayload),
        );
        signatureHashHex = Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      }

      const docCanvas = document.createElement('canvas');
      docCanvas.width = 600;
      docCanvas.height = 420;
      const ctx = docCanvas.getContext('2d');
      if (!ctx) throw new Error('Falha ao gerar documento de assinatura.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, docCanvas.width, docCanvas.height);

      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText('TERMO DE ASSINATURA ELETRÔNICA SIMPLES', 30, 40);
      ctx.font = '11px sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText(`Conforme a Lei nº 14.063/2020 e Art. 10 da MP 2.200-2/2001`, 30, 58);

      ctx.fillStyle = '#334155';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText('SIGNATÁRIO:', 30, 92);
      ctx.font = '12px sans-serif';
      ctx.fillText(`Nome: ${client.name}`, 30, 110);
      ctx.fillText(`CPF: ${storedCpf ? formatCpfMask(storedCpf) : 'Validado via Sessão do Portal'}`, 30, 126);
      ctx.fillText(`E-mail: ${client.email || 'Não informado'}`, 30, 142);

      ctx.font = 'bold 12px sans-serif';
      ctx.fillText('METADADOS DE AUDITORIA:', 30, 174);
      ctx.font = '11px sans-serif';
      ctx.fillText(`Data/Hora: ${new Date(signedAtIso).toLocaleString('pt-BR')}`, 30, 192);
      ctx.fillText(`Endereço IP: ${clientIp}`, 30, 208);
      ctx.fillText(`Autenticação: PIN numérico de 6 dígitos validado`, 30, 224);
      ctx.fillText(`Navegador: ${navigator.userAgent.slice(0, 58)}...`, 30, 240);
      if (signatureHashHex) {
        ctx.font = '10px monospace';
        ctx.fillText(`SHA-256: ${signatureHashHex.slice(0, 48)}...`, 30, 256);
      }

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(30, 270);
      ctx.lineTo(570, 270);
      ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText('ASSINATURA DESENHADA:', 30, 294);
      
      ctx.drawImage(sigCanvas, 30, 304, 250, 80);

      const blob = await new Promise<Blob | null>((resolve) => docCanvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Falha ao processar assinatura.');

      const file = new File([blob], `assinatura_${signingChecklistItem.id}.png`, { type: 'image/png' });

      await portalUploadChecklistDocument({
        sessionToken: portalSessionToken,
        clientId: client.id,
        caseId: selectedCaseId,
        checklistItemId: signingChecklistItem.id,
        title: `Assinatura: ${signingChecklistItem.title}`,
        file,
      });

      setSuccessMsg(`Documento "${signingChecklistItem.title}" assinado com sucesso!`);
      setSignatureModalOpen(false);
      setSigningChecklistItem(null);
      setPinConfirm('');
      
      const updatedChecklist = await listPortalCaseChecklists(portalSessionToken, selectedCaseId);
      setChecklists(updatedChecklist);
    } catch (err: unknown) {
      setPinError(getErrorMessage(err, 'Falha ao assinar documento.'));
    } finally {
      setUploading(false);
      setUploadingItemId(null);
    }
  }

  // Mantém sessão autenticada
  useEffect(() => {
    if (state === 'authenticated' && portalSessionToken) {
      writePortalStorage('clientPortalSessionToken', portalSessionToken);
      if (client) {
        writePortalStorage('clientPortalClient', JSON.stringify(client));
      }
    }
    if (state === 'login') {
      removePortalStorage('clientPortalId');
      removePortalStorage('clientPortalSessionToken');
      removePortalStorage('clientPortalClient');
    }
  }, [state, portalSessionToken, client]);

  function getErrorMessage(err: unknown, fallback: string) {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === 'object' && err && 'message' in err && typeof err.message === 'string') {
      return err.message;
    }
    return fallback;
  }

  /* ── Layout ── */

  function handlePortalExit() {
    removePortalStorage('clientPortalId');
    removePortalStorage('clientPortalSessionToken');
    removePortalStorage('clientPortalClient');
    removePortalStorage('clientPortalCpf');
    setPortalSessionToken(null);
    setClient(null);
    setClientNotes(null);
    setNextMeeting(null);
    setMessages([]);
    setDocuments([]);
    setTransactions([]);
    setCases([]);
    setChecklists([]);
    setSelectedCaseId(null);
    setTab('home');
    setState('login');
    if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
  }

  async function handleDownloadFile(filePath: string) {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.storage.from('documents').createSignedUrl(filePath, 60 * 10);
      if (error) throw new Error(error.message);
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handlePreviewFile(title: string, filePath: string, mimeType?: string | null) {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.storage.from('documents').createSignedUrl(filePath, 60 * 10);
      if (error) throw new Error(error.message);
      const lowerPath = filePath.toLowerCase();
      const lowerMime = String(mimeType || '').toLowerCase();
      const isPdf = lowerMime.includes('pdf') || lowerPath.endsWith('.pdf');
      const isImage = lowerMime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lowerPath);
      if (!isPdf && !isImage) {
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      setPreviewDoc({ title, url: data.signedUrl, isPdf, isImage });
    } catch (err: any) {
      alert(err.message);
    }
  }

  if (!hasSupabaseEnv || !supabase) {
    return (
      <div className="min-h-screen app-bg-dark flex flex-col items-center justify-center gap-4 px-4">
        <AlertTriangle className="size-12 text-rose-400" strokeWidth={1.75} />
        <h1 className="text-xl font-semibold text-white">Portal Indisponível</h1>
        <p className="text-sm text-white/50 text-center max-w-sm">
          Configuração de ambiente não encontrada para acessar o portal do cliente.
        </p>
      </div>
    );
  }

  if (state === 'login') {
    return (
      <div className="min-h-screen app-bg-dark relative flex flex-col items-center justify-center px-4 py-8">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.10),transparent_55%)] pointer-events-none" />
        
        <img
          src="/brand/logo.jpg"
          alt="Castro & Oliveira Advocacia"
          className="relative h-20 w-auto rounded-2xl border border-sky-400/25 shadow-[0_12px_40px_rgba(14,165,233,0.16)]"
        />
        
        <div className="relative mt-8 w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.1] bg-slate-950/75 backdrop-blur-xl p-8 shadow-[0_24px_64px_rgba(0,0,0,0.55)]">
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/50 to-transparent" />
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-sky-300/80">
            Castro & Oliveira · Ambiente Seguro
          </div>
          <h1 className="mt-1.5 text-2xl font-bold text-white tracking-tight">Acessar Meu Portal</h1>
          <p className="mt-2 text-xs text-white/55 leading-relaxed">Informe seu CPF e sua Senha Numérica (PIN) para acessar seu painel VIP exclusivo.</p>

          <form className="mt-6 grid gap-4" onSubmit={async (e) => {
            e.preventDefault();
            setAuthLoading(true);
            setAuthError(null);
            try {
              const cpfLimpo = onlyDigits(cpfInput);
              if (cpfLimpo.length !== 11) throw new Error('CPF inválido.');
              if (!pinInput.trim()) throw new Error('Informe sua senha numérica (PIN).');
              
              const portalLogin = await loginClientPortal(cpfLimpo, pinInput.trim());
              writePortalStorage('clientPortalCpf', cpfLimpo);
              setPortalSessionToken(portalLogin.sessionToken);
              setClient(portalLogin.client);
              setClientNotes(cleanPortalNotice(portalLogin.client.notes));
              setState('authenticated');
            } catch (err) {
              setAuthError(getErrorMessage(err, 'CPF ou Senha incorretos.'));
            } finally {
              setAuthLoading(false);
            }
          }}>
            <label className="text-xs font-bold text-white/70 uppercase tracking-wider block">
              CPF
              <input
                className="input mt-1.5 font-mono"
                value={cpfInput}
                onChange={(e) => setCpfInput(formatCpfMask(e.target.value))}
                inputMode="numeric"
                maxLength={14}
                placeholder="000.000.000-00"
                autoFocus
              />
            </label>
            <label className="text-xs font-bold text-white/70 uppercase tracking-wider block">
              Senha (PIN)
              <div className="relative mt-1.5">
                <input
                  className="input w-full pr-10 font-mono"
                  value={pinInput}
                  onChange={(e) => setPinInput(onlyDigits(e.target.value).slice(0, 6))}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="PIN numérico"
                  type={showPin ? "text" : "password"}
                />
                <button
                  type="button"
                  onClick={() => setShowPin(!showPin)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-white/40 hover:text-white/80"
                  tabIndex={-1}
                >
                  {showPin ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </label>
            {authError ? (
              <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">{authError}</div>
            ) : null}
            <button className="btn-primary mt-2 !py-3 tracking-wide" type="submit" disabled={authLoading}>
              {authLoading ? 'Acessando...' : 'Acessar meu Portal'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen app-bg-dark flex flex-col items-center px-0 py-0 pb-20 md:pb-6">
      <div className="mt-10 mb-4 flex w-full max-w-xl items-center justify-between gap-4 px-4">
        <img src="/brand/logo.jpg" alt="Castro & Oliveira Advocacia" className="h-16 w-auto rounded-2xl border border-sky-400/25 shadow-[0_10px_30px_rgba(14,165,233,0.16)]" />
        <button
          type="button"
          onClick={handlePortalExit}
          className="btn-ghost !py-2"
        >
          <LogOut className="size-4" strokeWidth={1.75} />
          Sair
        </button>
      </div>

      {/* Profile Header */}
      {state === 'authenticated' && client && (
        <div className="flex flex-col items-center gap-3 mt-2 mb-6">
          <div className="flex items-center gap-4 bg-slate-950/70 backdrop-blur-xl border border-white/[0.08] p-4 rounded-2xl shadow-xl">
            <div className="relative group cursor-pointer">
              <ClientAvatar name={client.name} avatarPath={client.avatar_path} size={72} />
              <label 
                className="absolute inset-0 bg-black/60 rounded-full flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 cursor-pointer text-center"
                title="Alterar foto de perfil"
              >
                <input 
                  type="file" 
                  className="hidden" 
                  accept="image/*"
                  onChange={handleAvatarUpload}
                />
                <Upload className="w-4 h-4 text-white mb-0.5" />
                <span className="text-[9px] font-bold text-white uppercase tracking-wider">Alterar</span>
              </label>
            </div>
            <div>
              <div className="text-xl font-bold text-white tracking-tight">{client.name}</div>
              <div className="text-xs text-white/55 mt-0.5">{client.email || '—'}</div>
            </div>
          </div>
          <div className="flex gap-6 text-sm text-white/80 mt-1">
            <span className="flex items-center gap-1.5">
              <Phone className="h-4 w-4 text-sky-400" strokeWidth={1.75} />
              {client.phone || '—'}
            </span>
            <span className="flex items-center gap-1.5">
              <MessageCircle className="h-4 w-4 text-sky-400" strokeWidth={1.75} />
              {client.whatsapp || '—'}
            </span>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 w-full max-w-xl mx-auto flex flex-col mt-2">
        {/* Tab Navigation */}
        <nav className="fixed bottom-0 left-0 right-0 z-10 flex justify-around bg-slate-950/90 backdrop-blur-xl border-t border-white/[0.08] py-3 md:static md:rounded-2xl md:border md:bg-slate-950/60 md:mb-6">
          <button className={`flex flex-col items-center gap-1 px-2 transition-colors ${tab === 'home' ? 'text-amber-300' : 'text-white/60 hover:text-white'}`} onClick={() => setTab('home')}><Home className="size-5" /><span className="text-[10px] font-semibold">Início</span></button>
          <button className={`flex flex-col items-center gap-1 px-2 transition-colors ${tab === 'cases' ? 'text-amber-300' : 'text-white/60 hover:text-white'}`} onClick={() => setTab('cases')}><Briefcase className="size-5" /><span className="text-[10px] font-semibold">Processos</span></button>
          <button className={`flex flex-col items-center gap-1 px-2 transition-colors ${tab === 'drive' ? 'text-amber-300' : 'text-white/60 hover:text-white'}`} onClick={() => setTab('drive')}><Folder className="size-5" /><span className="text-[10px] font-semibold">Pendências</span></button>
          <button className={`flex flex-col items-center gap-1 px-2 transition-colors ${tab === 'finance' ? 'text-amber-300' : 'text-white/60 hover:text-white'}`} onClick={() => setTab('finance')}><CreditCard className="size-5" /><span className="text-[10px] font-semibold">Financeiro</span></button>
          <button className={`flex flex-col items-center gap-1 px-2 transition-colors ${tab === 'messages' ? 'text-amber-300' : 'text-white/60 hover:text-white'}`} onClick={() => setTab('messages')}><MessageCircle className="size-5" /><span className="text-[10px] font-semibold">Mensagens</span></button>
        </nav>

        <div className="flex-1 w-full px-4 py-6 md:rounded-2xl md:border md:border-white/10 md:bg-white/5 md:mt-2 md:mb-4 min-h-[60vh]">
          {/* Notifications / Alerts banner */}
          {successMsg && (
            <div className="flex items-center gap-3 rounded-xl border border-green-400/30 bg-green-400/10 p-4 mb-4">
              <CheckCircle2 className="size-5 shrink-0 text-green-300" />
              <span className="text-sm text-green-200">{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-3 rounded-xl border border-red-400/30 bg-red-400/10 p-4 mb-4">
              <AlertTriangle className="size-5 shrink-0 text-red-300" />
              <span className="text-sm text-red-200">{errorMsg}</span>
            </div>
          )}

          {/* HOME TAB */}
          {tab === 'home' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-amber-300/30 bg-amber-400/5 p-4 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-1 h-full bg-amber-400" />
                <div className="font-semibold text-white mb-1.5 flex items-center gap-1.5"><AlertCircle className="w-4 h-4 text-amber-300" /> Informativo da Advocacia</div>
                <div className="text-sm text-white/80 min-h-[32px] leading-relaxed whitespace-pre-line">{clientNotes || 'Nenhum informativo importante no momento.'}</div>
              </div>
              
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <div className="font-semibold text-white mb-2 flex items-center gap-1.5"><Calendar className="w-4 h-4 text-sky-400" /> Próxima Consulta / Reunião</div>
                {nextMeeting ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-white/80 bg-black/25 border border-white/5 rounded-xl p-3">
                    <div>
                      <span className="font-semibold text-white block text-sm">{nextMeeting.title}</span>
                      <span className="text-xs text-white/50 block mt-1">{new Date(nextMeeting.starts_at).toLocaleString('pt-BR')}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadMeetingIcs(nextMeeting)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-400/10 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-400/20"
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      Adicionar à Agenda (.ics)
                    </button>
                  </div>
                ) : (
                  <div className="text-sm text-white/40 text-center py-4">Nenhuma consulta ou reunião agendada.</div>
                )}
              </div>
            </div>
          )}

          {/* CASES / PROCESSOS TAB */}
          {tab === 'cases' && (() => {
            const selectedPortalCase = cases.find(c => c.id === selectedCaseId) || cases[0] || null;

            return (
              <div className="space-y-6 animate-fadeIn">
                {/* Seletor de Processos */}
                {cases.length > 1 && (
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-white/60 uppercase tracking-wider block">Escolha o Processo:</label>
                    <div className="grid gap-2">
                      {cases.map((c) => (
                        <button 
                          key={c.id} 
                          onClick={() => setSelectedCaseId(c.id)}
                          className={`text-left p-3 rounded-xl border flex items-center justify-between transition-all ${selectedCaseId === c.id ? 'border-amber-400/50 bg-amber-400/5 text-white' : 'border-white/10 bg-white/5 text-white/60 hover:text-white'}`}
                        >
                          <div>
                            <div className="text-sm font-semibold">{c.title}</div>
                            {c.process_number && <div className="text-xs text-white/40 mt-0.5">Proc: {c.process_number}</div>}
                          </div>
                          <ChevronRight className={`w-4 h-4 ${selectedCaseId === c.id ? 'text-amber-400' : 'text-white/20'}`} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Detalhes do Processo Selecionado */}
                {selectedPortalCase ? (
                  <div className="space-y-6">
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-5 relative overflow-hidden">
                      <div className="absolute top-0 right-0 h-32 w-32 bg-amber-400/5 rounded-full blur-3xl pointer-events-none" />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-amber-300 bg-amber-400/10 px-2.5 py-1 rounded">
                          {selectedPortalCase.area || 'Geral'}
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-200 bg-sky-500/15 border border-sky-400/25 px-2.5 py-1 rounded">
                          {getPortalCaseStatusLabel(selectedPortalCase.status)}
                        </span>
                      </div>
                      <h2 className="text-xl font-bold text-white mt-3 font-[Space_Grotesk]">
                        {selectedPortalCase.title}
                      </h2>
                      
                      <div className="mt-4 grid grid-cols-2 gap-4 text-xs">
                        <div>
                          <span className="text-white/40 block">Número Único (CNJ)</span>
                          <span className="text-white/90 font-mono mt-0.5 block select-all">
                            {selectedPortalCase.process_number || 'Não informado'}
                          </span>
                        </div>
                        <div>
                          <span className="text-white/40 block">Data de Entrada</span>
                          <span className="text-white/90 mt-0.5 block">
                            {new Date(selectedPortalCase.created_at).toLocaleDateString('pt-BR')}
                          </span>
                        </div>
                      </div>
                      {selectedPortalCase.description && (
                        <p className="mt-4 text-xs text-white/60 leading-relaxed border-t border-white/5 pt-3">
                          {selectedPortalCase.description}
                        </p>
                      )}
                    </div>

                    {/* Timeline do Processo */}
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                      <h3 className="text-sm font-bold text-white uppercase tracking-wider mb-6 flex items-center gap-2">
                        <Briefcase className="w-4 h-4 text-amber-400 animate-pulse" />
                        Linha do Tempo do Processo
                      </h3>

                      {/* Timeline Steps (Vertical) */}
                      <div className="relative pl-6 border-l border-white/10 space-y-8 ml-2">
                        {[
                          {
                            step: 1,
                            title: '1. Petição Inicial (Protocolo)',
                            desc: 'O processo foi distribuído e protocolado no tribunal. Aguarda a primeira análise do juiz.'
                          },
                          {
                            step: 2,
                            title: '2. Citação do Réu e Defesa',
                            desc: 'A outra parte é notificada oficialmente sobre o processo e apresenta a sua resposta/defesa.'
                          },
                          {
                            step: 3,
                            title: '3. Instrução e Provas',
                            desc: 'Fase para apresentação de provas, perícias ou depoimentos em audiências.'
                          },
                          {
                            step: 4,
                            title: '4. Julgamento (Sentença)',
                            desc: 'O juiz de primeira instância analisa os autos e profere a decisão (sentença) do caso.'
                          },
                          {
                            step: 5,
                            title: '5. Recurso ao Tribunal',
                            desc: 'Caso haja recurso, o processo é revisado por um grupo de Desembargadores no Tribunal.'
                          },
                          {
                            step: 6,
                            title: '6. Execução e Recebimento',
                            desc: 'Fase final do processo para cobrança dos valores devidos e liberação do pagamento.'
                          },
                          {
                            step: 7,
                            title: '7. Arquivado',
                            desc: 'O processo foi encerrado definitivamente e arquivado pela justiça.'
                          }
                        ].map((item) => {
                          const status = String(selectedPortalCase.status).toUpperCase();
                          const activeStep = (() => {
                            if (status === 'PETICAO_INICIAL') return 1;
                            if (status === 'CITACAO_DEFESA') return 2;
                            if (status === 'INSTRUCAO_PROVAS') return 3;
                            if (status === 'JULGAMENTO_SENTENCA') return 4;
                            if (status === 'RECURSO') return 5;
                            if (status === 'EXECUCAO_RECEBIMENTO') return 6;
                            if (status === 'ARQUIVADO') return 7;

                            // Fallback para status legados ou livres sem adivinhar por data
                            if (status === 'CLOSED' || status === 'CONCLUIDO') return 6;
                            if (status === 'ON_HOLD' || status === 'SUSPENSO') return 4;
                            return 1;
                          })();

                          const isCompleted = item.step < activeStep;
                          const isActive = item.step === activeStep;

                          let bulletColor = 'bg-neutral-800 border-neutral-700 text-neutral-500';
                          let textColor = 'text-white/40';
                          let descColor = 'text-white/30';
                          let shadow = '';

                          if (isCompleted) {
                            bulletColor = 'bg-emerald-500/20 border-emerald-400 text-emerald-400';
                            textColor = 'text-white/80';
                            descColor = 'text-white/60';
                          } else if (isActive) {
                            bulletColor = 'bg-amber-400/20 border-amber-400 text-amber-300';
                            textColor = 'text-white font-bold';
                            descColor = 'text-white/80';
                            shadow = 'shadow-[0_0_12px_rgba(56,189,248,0.32)]';
                          }

                          return (
                            <div key={item.step} className="relative group">
                              {/* Marcador da Timeline */}
                              <div className={`absolute -left-[35px] top-1 flex h-6 w-6 items-center justify-center rounded-full border bg-slate-950 text-[10px] font-bold transition-all ${bulletColor} ${shadow}`}>
                                {isCompleted ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : item.step}
                              </div>

                              {/* Conteúdo do Estágio */}
                              <div className="space-y-1">
                                <h4 className={`text-sm ${textColor}`}>
                                  {item.title}
                                  {isActive && (
                                    <span className="ml-2 text-[9px] font-black uppercase tracking-wider text-amber-300 bg-amber-400/10 px-1.5 py-0.5 rounded animate-pulse">
                                      Fase Atual
                                    </span>
                                  )}
                                </h4>
                                <p className={`text-xs leading-relaxed ${descColor}`}>
                                  {item.desc}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-12 text-sm text-white/40 border border-white/10 rounded-2xl bg-white/5">
                    Nenhum processo em andamento localizado para este portal.
                  </div>
                )}
              </div>
            );
          })()}

          {/* DRIVE / CHECKLISTS TAB */}
          {tab === 'drive' && (
            <div className="space-y-6">
              {/* Case selector if multiple cases exist */}
              {cases.length > 1 && (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-white/60 uppercase tracking-wider block">Escolha o Processo:</label>
                  <div className="grid gap-2">
                    {cases.map((c) => (
                      <button 
                        key={c.id} 
                        onClick={() => setSelectedCaseId(c.id)}
                        className={`text-left p-3 rounded-xl border flex items-center justify-between transition-all ${selectedCaseId === c.id ? 'border-amber-400/50 bg-amber-400/5 text-white' : 'border-white/10 bg-white/5 text-white/60 hover:text-white'}`}
                      >
                        <div>
                          <div className="text-sm font-semibold">{c.title}</div>
                          {c.process_number && <div className="text-xs text-white/40 mt-0.5">Proc: {c.process_number}</div>}
                        </div>
                        <ChevronRight className={`w-4 h-4 ${selectedCaseId === c.id ? 'text-amber-400' : 'text-white/20'}`} />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Checklist Items section */}
              {selectedCaseId && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-white/5 pb-2">
                    <h3 className="text-xs font-bold text-white/60 uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-amber-400" />
                      Documentos Requeridos
                    </h3>
                    <span className="text-[10px] font-semibold text-white/40">
                      {checklists.filter(c => c.status === 'approved').length} de {checklists.length} Aprovados
                    </span>
                  </div>

                  {checklistsLoading ? (
                    <div className="p-8 text-center text-sm text-white/50">Carregando pendências...</div>
                  ) : checklists.length === 0 ? (
                    <div className="text-center py-6 text-sm text-white/40 border border-white/10 rounded-2xl bg-white/5">
                      Nenhuma pendência de documento configurada para este processo.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {checklists.map((item) => {
                        const isPending = item.status === 'pending';
                        const isUnderAnalysis = item.status === 'under_analysis';
                        const isApproved = item.status === 'approved';
                        const isRejected = item.status === 'rejected';

                        return (
                          <div 
                            key={item.id} 
                            className={`rounded-2xl border p-4 transition-all relative ${
                              isApproved ? 'border-emerald-500/20 bg-emerald-500/5' :
                              isUnderAnalysis ? 'border-blue-500/20 bg-blue-500/5' :
                              isRejected ? 'border-red-500/25 bg-red-500/5' :
                              'border-white/10 bg-white/5'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                                  {item.title}
                                </h4>
                                {item.description && <p className="text-xs text-white/60 leading-relaxed">{item.description}</p>}
                                
                                {item.due_date && (
                                  <div className="text-[10px] text-white/40 flex items-center gap-1 mt-1">
                                    <Calendar className="w-3.5 h-3.5" /> Prazo de envio: {formatDateOnlyBR(item.due_date)}
                                  </div>
                                )}
                              </div>

                              {/* Status badges */}
                              <div>
                                {isApproved && <span className="inline-block px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/10">Aprovado</span>}
                                {isUnderAnalysis && <span className="inline-block px-2 py-0.5 text-[10px] font-bold rounded bg-blue-500/20 text-blue-300 border border-blue-500/10">Em Análise</span>}
                                {isRejected && <span className="inline-block px-2 py-0.5 text-[10px] font-bold rounded bg-red-500/25 text-red-300 border border-red-500/10">Corrigir</span>}
                                {isPending && <span className="inline-block px-2 py-0.5 text-[10px] font-bold rounded bg-white/5 text-white/50 border border-white/10">Pendente</span>}
                              </div>
                            </div>

                            {/* Rejection comment display */}
                            {isRejected && item.rejection_reason && (
                              <div className="mt-3 text-xs bg-red-500/5 border border-red-500/10 rounded-xl p-3 text-red-200">
                                <strong>Ajuste solicitado pelo advogado:</strong> {item.rejection_reason}
                              </div>
                            )}

                            {/* Active linked document download */}
                            {item.document_file_path && (
                              <div className="mt-3 flex items-center justify-between bg-black/20 rounded-xl p-2.5 border border-white/5 text-xs text-white/70">
                                <span className="truncate max-w-[250px]">{item.document_title || 'Documento enviado'}</span>
                                <button 
                                  onClick={() => handleDownloadFile(item.document_file_path!)}
                                  className="text-amber-400 hover:underline flex items-center gap-1 font-semibold hover:text-amber-300"
                                >
                                  <Download className="w-3.5 h-3.5" /> Baixar
                                </button>
                              </div>
                            )}

                            {/* Action to upload / replace */}
                            {(isPending || isRejected || isUnderAnalysis) && (() => {
                              const precisaAssinar = ['assinar', 'assinatura', 'procuracao', 'procuração', 'contrato', 'declaracao', 'declaração'].some(word => 
                                item.title.toLowerCase().includes(word)
                              );
                              
                              return (
                                <div className="mt-4 flex flex-col gap-2">
                                  {precisaAssinar && (isPending || isRejected) && (
                                    <button
                                      onClick={() => handleAbrirAssinatura(item)}
                                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-2.5 text-xs font-bold text-neutral-950 transition-all hover:bg-amber-300"
                                    >
                                      <FileText className="w-4 h-4" />
                                      Assinar Eletronicamente
                                    </button>
                                  )}
                                  
                                  <label className={`relative flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed py-2.5 text-center transition-all ${
                                    uploading && uploadingItemId === item.id 
                                      ? 'border-amber-400/40 bg-amber-400/5' 
                                      : 'border-white/15 bg-black/10 hover:border-amber-400/30 hover:bg-white/5'
                                  }`}>
                                    <Upload className={`w-4 h-4 ${uploading && uploadingItemId === item.id ? 'animate-bounce text-amber-400' : 'text-white/40'}`} />
                                    <span className="text-xs font-semibold text-white">
                                      {uploading && uploadingItemId === item.id 
                                        ? 'Enviando...' 
                                        : item.document_file_path ? 'Substituir / Nova Versão' : 'Anexar Documento'}
                                    </span>
                                    <input 
                                      type="file" 
                                      accept="image/*,.pdf" 
                                      className="absolute inset-0 cursor-pointer opacity-0" 
                                      disabled={uploading}
                                      onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (file) handleChecklistUpload(item.id, item.title, file);
                                      }}
                                    />
                                  </label>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* General / Office Documents + Uploaded Files */}
              <div className="space-y-5 pt-4 border-t border-white/5">
                {(() => {
                  const officePublicDocs = documents.filter((d) => d.is_public);
                  const clientOwnDocs = documents.filter((d) => !d.is_public);
                  return (
                    <>
                      <div className="space-y-2">
                        <div className="font-semibold text-white text-xs uppercase tracking-wider text-sky-300">
                          Documentos do Escritório ({officePublicDocs.length})
                        </div>
                        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                          {docsLoading ? (
                            <div className="text-white/40 text-xs text-center py-2">Carregando...</div>
                          ) : officePublicDocs.length > 0 ? (
                            <ul className="space-y-2">
                              {officePublicDocs.map((doc) => (
                                <li key={doc.id} className="flex items-center justify-between gap-2 text-xs text-white/80 border-b border-white/5 pb-2 last:border-b-0 last:pb-0">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <FileText className="size-4 shrink-0 text-sky-300" />
                                    <span className="truncate font-medium">{doc.title}</span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => void handlePreviewFile(doc.title, doc.file_path, doc.mime_type)}
                                      className="text-sky-300 hover:underline font-semibold"
                                    >
                                      Visualizar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadFile(doc.file_path)}
                                      className="text-amber-400 hover:underline"
                                    >
                                      Baixar
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="text-white/40 text-xs text-center py-2">Nenhum documento compartilhado pelo escritório ainda.</div>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3">
                        <div className="font-semibold text-white text-xs uppercase tracking-wider text-white/60">
                          Outros Arquivos Enviados por Você ({clientOwnDocs.length})
                        </div>

                        <label className={`relative flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed p-6 text-center transition-all ${uploading && !uploadingItemId ? 'border-amber-400/40 bg-amber-400/5' : 'border-white/15 bg-white/5 hover:border-amber-300/40 hover:bg-white/10'}`}>
                          <Upload className={`size-6 ${uploading && !uploadingItemId ? 'animate-bounce text-amber-400' : 'text-white/40'}`} />
                          <span className="text-xs font-semibold text-white">{uploading && !uploadingItemId ? 'Enviando...' : 'Enviar outro documento avulso'}</span>
                          <input type="file" accept="image/*,.pdf" multiple className="absolute inset-0 cursor-pointer opacity-0" onChange={handleGeneralFiles} disabled={uploading} />
                        </label>

                        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                          {docsLoading ? (
                            <div className="text-white/40 text-xs text-center py-2">Carregando...</div>
                          ) : clientOwnDocs.length > 0 ? (
                            <ul className="space-y-2">
                              {clientOwnDocs.map((doc) => (
                                <li key={doc.id} className="flex items-center justify-between gap-2 text-xs text-white/80 border-b border-white/5 pb-2 last:border-b-0 last:pb-0">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <FileText className="size-4 shrink-0 text-amber-300" />
                                    <span className="truncate font-medium">{doc.title}</span>
                                    {doc.status === 'under_analysis' && <span className="text-[9px] text-blue-400 bg-blue-500/10 border border-blue-500/20 rounded px-1">Análise</span>}
                                    {doc.status === 'approved' && <span className="text-[9px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded px-1">Ok</span>}
                                    {doc.status === 'rejected' && <span className="text-[9px] text-red-400 bg-red-500/10 border border-red-500/20 rounded px-1">Corrigir</span>}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => void handlePreviewFile(doc.title, doc.file_path, doc.mime_type)}
                                      className="text-sky-300 hover:underline font-semibold"
                                    >
                                      Visualizar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadFile(doc.file_path)}
                                      className="text-amber-400 hover:underline"
                                    >
                                      Baixar
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="text-white/40 text-xs text-center py-2">Nenhum outro arquivo avulso enviado.</div>
                          )}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          )}

          {/* FINANCE TAB */}
          {tab === 'finance' && (() => {
            const activeTxs = transactions.filter((t) => t.status !== 'cancelled');
            const paidTotalCents = activeTxs
              .filter((t) => t.status === 'paid')
              .reduce((sum, t) => sum + (t.amount_cents || 0), 0);
            const openTotalCents = activeTxs
              .filter((t) => t.status !== 'paid')
              .reduce((sum, t) => sum + (t.amount_cents || 0), 0);
            const nextDueTx = activeTxs
              .filter((t) => t.status !== 'paid' && t.due_date)
              .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))[0];
            const storedPortalCpf = readPortalStorage('clientPortalCpf');

            return (
            <div className="space-y-4">
              {!financeLoading && activeTxs.length > 0 ? (
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 p-3">
                    <div className="text-[10px] uppercase tracking-wider text-emerald-200/75">Total Pago</div>
                    <div className="mt-1 text-sm font-bold text-emerald-200">{centsToBRL(paidTotalCents)}</div>
                  </div>
                  <div className="rounded-xl border border-amber-400/20 bg-amber-400/10 p-3">
                    <div className="text-[10px] uppercase tracking-wider text-amber-200/75">Em Aberto</div>
                    <div className="mt-1 text-sm font-bold text-amber-200">{centsToBRL(openTotalCents)}</div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                    <div className="text-[10px] uppercase tracking-wider text-white/55">Próx. Vencimento</div>
                    <div className="mt-1 text-sm font-bold text-white">
                      {nextDueTx?.due_date ? formatDateOnlyBR(nextDueTx.due_date) : 'Em dia'}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <div className="font-semibold text-white mb-3 flex items-center gap-1.5"><CreditCard className="w-4 h-4 text-amber-400" /> Extrato Financeiro</div>
                {financeLoading ? <div className="text-white/40 text-sm">Carregando...</div> : transactions.length > 0 ? (
                  <ul className="space-y-3">
                    {transactions.map((tx) => {
                      const asaas = extractAsaasInfo(tx.notes);
                      const isPaid = tx.status === 'paid';
                      return (
                        <li key={tx.id} className="flex flex-wrap justify-between items-center gap-3 text-sm border-b border-white/5 pb-3">
                          <div>
                            <div className="text-white/90 font-medium flex items-center gap-2">
                              <span>{tx.description || 'Parcela'}</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isPaid ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                                {isPaid ? 'Pago' : 'Em aberto'}
                              </span>
                            </div>
                            <div className="text-xs text-white/40 mt-0.5">
                              Vencimento: {tx.due_date ? formatDateOnlyBR(tx.due_date) : 'Sem vencimento'}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {isPaid ? (
                              <button
                                type="button"
                                onClick={() =>
                                  generatePaymentReceiptPdf({
                                    txId: tx.id,
                                    payerName: client?.name || 'Cliente',
                                    payerDoc: storedPortalCpf ? formatCpfMask(storedPortalCpf) : null,
                                    description: tx.description || 'Honorários advocatícios',
                                    caseTitle: tx.case_title || null,
                                    amountCents: tx.amount_cents,
                                    paidDate: tx.occurred_on,
                                    dueDate: tx.due_date,
                                    paymentMethod: tx.payment_method,
                                    accountLabel: asaas.accountLabel,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-400/15 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-400/25"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                Recibo PDF
                              </button>
                            ) : null}
                            {asaas.invoiceUrl ? (
                              <a
                                href={asaas.invoiceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                                  isPaid
                                    ? 'border border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
                                    : 'bg-amber-400 text-neutral-950 hover:bg-amber-300 shadow-md shadow-amber-400/10'
                                }`}
                              >
                                {isPaid ? 'Comprovante' : 'Pagar PIX / Boleto'}
                              </a>
                            ) : null}
                            <div className={`font-semibold ${isPaid ? 'text-green-400' : 'text-amber-400'}`}>
                              {centsToBRL(tx.amount_cents)}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : <div className="text-white/40 text-sm text-center py-6">Nenhuma movimentação financeira encontrada.</div>}
              </div>
            </div>
            );
          })()}

          {/* MESSAGES TAB */}
          {tab === 'messages' && (
            <div className="flex flex-col h-full min-h-[50vh]">
              <div className="flex-1 overflow-y-auto space-y-3 mb-4 pr-1 max-h-[50vh]">
                {messagesError && (
                  <div className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">
                    {messagesError}
                  </div>
                )}
                {messages.length === 0 && (
                  <div className="text-white/40 text-sm text-center py-6">Nenhuma mensagem no histórico.</div>
                )}
                {messages.map((msg) => (
                  <div key={msg.id} className={`flex items-start gap-2 ${msg.sender === 'client' ? 'flex-row-reverse' : ''}`}>
                    {msg.sender === 'client' ? (
                      <ClientAvatar name={client?.name || 'Cliente'} avatarPath={client?.avatar_path} size={32} />
                    ) : (
                      <div className="rounded-full bg-amber-300/80 flex items-center justify-center w-8 h-8 shrink-0">
                        <User className="text-neutral-900 w-4 h-4" />
                      </div>
                    )}
                    <div className={`rounded-2xl px-4 py-2.5 max-w-[75%] text-sm shadow ${msg.sender === 'client' ? 'bg-amber-400/15 text-white border border-amber-400/10' : 'bg-white/10 text-white/80 border border-white/5'}`}>
                      <div>{msg.content}</div>
                      <div className="text-[9px] text-white/40 mt-1 text-right">{new Date(msg.created_at).toLocaleString('pt-BR')}</div>
                    </div>
                  </div>
                ))}
              </div>
              <form className="flex gap-2 mt-auto" onSubmit={async (e) => {
                e.preventDefault();
                if (!messageInput.trim() || !portalSessionToken) return;
                setSendingMsg(true);
                setMessagesError(null);
                try {
                  await sendPortalClientMessage(portalSessionToken, messageInput.trim());
                  setMessageInput('');
                  setMessages(await listPortalClientMessages(portalSessionToken));
                } catch (err) {
                  setMessagesError(getPortalRpcError(err, 'Não foi possível enviar sua mensagem.'));
                } finally {
                  setSendingMsg(false);
                }
              }}>
                <input
                  className="flex-1 rounded-xl bg-black/30 border border-white/10 px-4 py-2.5 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-amber-400/50"
                  placeholder="Digite sua mensagem..."
                  value={messageInput}
                  onChange={e => setMessageInput(e.target.value)}
                  disabled={sendingMsg}
                />
                <button type="submit" className="btn-primary !text-xs !py-2.5" disabled={sendingMsg || !messageInput.trim()}>Enviar</button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Modal de Preview de Documento (PDF / Imagem) */}
      {previewDoc ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-slate-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5">
              <div className="min-w-0 truncate text-sm font-semibold text-white">{previewDoc.title}</div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewDoc.url}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-ghost !py-1.5 !px-3 !text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  Abrir / Baixar
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-neutral-900 p-2 flex items-center justify-center">
              {previewDoc.isImage ? (
                <img src={previewDoc.url} alt={previewDoc.title} className="max-h-full max-w-full rounded-lg object-contain" />
              ) : (
                <iframe src={previewDoc.url} title={previewDoc.title} className="h-full w-full rounded-lg bg-white" />
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal de Assinatura Eletrônica */}
      {signatureModalOpen && signingChecklistItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-950 border border-white/[0.1] rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col animate-slideIn">
            {/* Cabeçalho */}
            <div className="p-5 border-b border-white/5 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-white text-base">Assinatura Eletrônica Simples</h3>
                <p className="text-xs text-white/50">{signingChecklistItem.title}</p>
              </div>
              <button 
                onClick={() => {
                  setSignatureModalOpen(false);
                  setSigningChecklistItem(null);
                }} 
                className="text-white/40 hover:text-white/80 p-1 hover:bg-white/5 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Corpo */}
            <div className="p-5 space-y-4">
              <div className="text-xs text-white/70 leading-relaxed bg-white/5 border border-white/5 rounded-xl p-3.5">
                <p className="font-semibold text-white mb-1">Declaração de Conformidade:</p>
                Ao assinar, declaro sob as penas da lei que concordo com o teor deste documento ({signingChecklistItem.title}) e que os dados informados são autênticos.
              </div>

              {/* Área do Canvas de Assinatura */}
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="text-xs font-bold text-white/60 uppercase tracking-wider">Desenhe sua Assinatura:</label>
                  <button 
                    type="button" 
                    onClick={clearCanvas} 
                    className="text-[10px] text-amber-400 hover:underline font-bold"
                  >
                    Limpar Espaço
                  </button>
                </div>
                <div className="border border-white/10 rounded-xl overflow-hidden bg-white">
                  <canvas 
                    width={350} 
                    height={120} 
                    className="w-full h-[120px] cursor-crosshair touch-none"
                    onMouseDown={startDrawing}
                    onMouseMove={draw}
                    onMouseUp={stopDrawing}
                    onMouseLeave={stopDrawing}
                    onTouchStart={startDrawing}
                    onTouchMove={draw}
                    onTouchEnd={stopDrawing}
                  />
                </div>
                <p className="text-[9px] text-white/40 text-center">Use o dedo na tela ou o mouse para assinar.</p>
              </div>

              {/* Input do PIN de Login */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-white/60 uppercase tracking-wider block">Digite seu PIN de 6 dígitos para confirmar:</label>
                <input 
                  type="password" 
                  pattern="[0-9]*"
                  inputMode="numeric"
                  maxLength={6}
                  value={pinConfirm}
                  onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="PIN numérico de acesso" 
                  className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-center font-mono tracking-widest text-white outline-none focus:border-amber-400"
                />
              </div>

              {pinError && (
                <div className="text-xs text-red-400 bg-red-500/10 p-2.5 rounded-xl border border-red-500/10">
                  {pinError}
                </div>
              )}
            </div>

            {/* Rodapé */}
            <div className="p-4 border-t border-white/5 bg-black/20 flex justify-end gap-2">
              <button
                onClick={() => {
                  setSignatureModalOpen(false);
                  setSigningChecklistItem(null);
                }}
                disabled={uploading}
                className="btn-ghost !text-white/60 hover:!text-white"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmarAssinatura}
                disabled={uploading || pinConfirm.length !== 6}
                className="btn-primary !py-2 !px-4 flex items-center gap-1.5"
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Assinando...
                  </>
                ) : (
                  'Confirmar Assinatura'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Notification Toast */}
      {activeNotification && (
        <div className="fixed bottom-24 right-4 left-4 md:left-auto md:w-96 z-50 rounded-2xl border border-amber-500/30 bg-neutral-950/95 backdrop-blur-xl p-4 shadow-2xl animate-fade-in flex gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-400/10 flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5 text-amber-400" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-bold text-white font-outfit">{activeNotification.title}</div>
            <div className="text-[11px] text-white/60 mt-0.5 leading-relaxed truncate">{activeNotification.body}</div>
            <button 
              onClick={() => {
                setTab(activeNotification.type);
                setActiveNotification(null);
              }}
              className="text-[10px] font-bold text-amber-300 hover:underline mt-2 block"
            >
              Visualizar atualização
            </button>
          </div>
          <button 
            onClick={() => setActiveNotification(null)}
            className="text-white/40 hover:text-white shrink-0 self-start"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <p className="mt-12 text-[11px] text-white/30 mb-24 md:mb-0">
        Castro & Oliveira Advocacia &bull; Portal do Cliente
      </p>
    </div>
  );
}
