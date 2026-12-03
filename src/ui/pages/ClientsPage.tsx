import { Search, UserPlus, UsersRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Card } from '@/ui/widgets/Card';
import { PageHeader } from '@/ui/widgets/PageHeader';
import { ClientAvatar } from '@/ui/widgets/ClientAvatar';
import { formatCpf, isValidCpf, onlyDigits } from '@/lib/cpf';
import { formatCnpj, isValidCnpj } from '@/lib/cnpj';
import { formatBrPhone } from '@/lib/phone';
import { getAuthedUser, requireSupabase } from '@/lib/supabaseDb';
import { hashPortalPin } from '@/lib/crypto';

type ClientRow = {
  id: string;
  name: string;
  person_type: 'pf' | 'pj' | null;
  cpf: string | null;
  cnpj: string | null;
  whatsapp: string | null;
  phone: string | null;
  email: string | null;
  avatar_path: string | null;
  user_id: string | null;
  created_at: string;
};

export function ClientsPage() {
  const [rows, setRows] = useState<ClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);

  // form
  const [personType, setPersonType] = useState<'pf' | 'pj'>('pf');
  const [newName, setNewName] = useState('');
  const [newCpf, setNewCpf] = useState('');
  const [newCnpj, setNewCnpj] = useState('');
  const [newWhatsapp, setNewWhatsapp] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newSourceChannel, setNewSourceChannel] = useState<'advogado' | 'recepcao' | 'web' | 'indicacao' | 'outro'>('recepcao');
  const [newPortalPin, setNewPortalPin] = useState('');

  // novos campos pessoais
  const [newRg, setNewRg] = useState('');
  const [newBirthDate, setNewBirthDate] = useState('');
  const [newMaritalStatus, setNewMaritalStatus] = useState('');
  const [newProfession, setNewProfession] = useState('');
  const [newNationality, setNewNationality] = useState('Brasileiro(a)');

  // representante legal
  const [hasLegalRep, setHasLegalRep] = useState(false);
  const [legalRepName, setLegalRepName] = useState('');
  const [legalRepCpf, setLegalRepCpf] = useState('');
  const [legalRepRg, setLegalRepRg] = useState('');

  const [govLoginHint, setGovLoginHint] = useState('');
  const [govNotes, setGovNotes] = useState('');

  // address
  const [cep, setCep] = useState('');
  const [street, setStreet] = useState('');
  const [number, setNumber] = useState('');
  const [complement, setComplement] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [city, setCity] = useState('');
  const [stateUf, setStateUf] = useState('');

  // avatar
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);

  const [q, setQ] = useState('');
  const [dataFilter, setDataFilter] = useState<'all' | 'incomplete' | 'missing_doc' | 'missing_phone'>('all');
  const [page, setPage] = useState(1);
  const itemsPerPage = 25;

  const filterCounts = useMemo(() => {
    let missingDoc = 0;
    let missingPhone = 0;
    let incomplete = 0;
    for (const c of rows) {
      const noDoc = !c.cpf && !c.cnpj;
      const noPhone = !c.whatsapp && !c.phone;
      if (noDoc) missingDoc += 1;
      if (noPhone) missingPhone += 1;
      if (noDoc || noPhone) incomplete += 1;
    }
    return { missingDoc, missingPhone, incomplete };
  }, [rows]);

  const filtered = useMemo(() => {
    let out = rows;
    if (dataFilter === 'incomplete') {
      out = out.filter((c) => (!c.cpf && !c.cnpj) || (!c.whatsapp && !c.phone));
    } else if (dataFilter === 'missing_doc') {
      out = out.filter((c) => !c.cpf && !c.cnpj);
    } else if (dataFilter === 'missing_phone') {
      out = out.filter((c) => !c.whatsapp && !c.phone);
    }
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      out = out.filter(c => 
        c.name.toLowerCase().includes(needle) || 
        (c.cpf && c.cpf.includes(needle)) ||
        (c.cnpj && c.cnpj.includes(needle)) ||
        (c.whatsapp && c.whatsapp.includes(needle))
      );
    }
    return out;
  }, [rows, q, dataFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / itemsPerPage));

  const ordered = useMemo(() => {
    const start = (page - 1) * itemsPerPage;
    return filtered.slice(start, start + itemsPerPage);
  }, [filtered, page]);

  useEffect(() => {
    setPage(1);
  }, [q, dataFilter]);

  async function load() {
    setLoading(true);
    setError(null);

    try {
      const sb = requireSupabase();
      await getAuthedUser();

      const { data, error: qErr } = await sb
        .from('clients')
        .select('id,name,person_type,cpf,cnpj,whatsapp,phone,email,avatar_path,user_id,created_at')
        .order('created_at', { ascending: false });

      if (qErr) throw new Error(qErr.message);
      setRows((data || []) as ClientRow[]);
      setLoading(false);
    } catch (err: any) {
      setError(err?.message || 'Falha ao carregar clientes.');
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetForm() {
    setPersonType('pf');
    setNewName('');
    setNewCpf('');
    setNewCnpj('');
    setNewWhatsapp('');
    setNewEmail('');
    setNewPhone('');
    setNewNotes('');
    setNewSourceChannel('recepcao');
    setNewRg('');
    setNewBirthDate('');
    setNewMaritalStatus('');
    setNewProfession('');
    setNewNationality('Brasileiro(a)');
    setHasLegalRep(false);
    setLegalRepName('');
    setLegalRepCpf('');
    setLegalRepRg('');
    setGovLoginHint('');
    setGovNotes('');

    setCep('');
    setStreet('');
    setNumber('');
    setComplement('');
    setNeighborhood('');
    setCity('');
    setStateUf('');

    setAvatarFile(null);
    setAvatarPreview(null);
    setNewPortalPin('');
  }

  async function onCreate() {
    if (!newName.trim()) return;

    if (!newWhatsapp.trim()) {
      setError('WhatsApp é obrigatório.');
      return;
    }

    if (personType === 'pf') {
      if (!newCpf.trim()) {
        setError('CPF é obrigatório.');
        return;
      }
      if (!isValidCpf(newCpf)) {
        setError('CPF inválido.');
        return;
      }
    } else {
      if (!newCnpj.trim()) {
        setError('CNPJ é obrigatório.');
        return;
      }
      if (!isValidCnpj(newCnpj)) {
        setError('CNPJ inválido.');
        return;
      }
    }

    setSaving(true);
    setError(null);

    try {
      const sb = requireSupabase();
      const user = await getAuthedUser();

      const sourceTag = `[#origem:${newSourceChannel}]`;

      // Monta dados extras pessoais no campo notes
      const extraPersonalParts: string[] = [];
      if (newRg.trim()) extraPersonalParts.push(`RG: ${newRg.trim()}`);
      if (newBirthDate) extraPersonalParts.push(`Nasc.: ${newBirthDate}`);
      if (newMaritalStatus) extraPersonalParts.push(`Est. Civil: ${newMaritalStatus}`);
      if (newProfession.trim()) extraPersonalParts.push(`Profissão: ${newProfession.trim()}`);
      if (newNationality.trim()) extraPersonalParts.push(`Nac.: ${newNationality.trim()}`);
      const extraPersonalTag = extraPersonalParts.length ? `[${extraPersonalParts.join(' | ')}]` : '';

      // Monta representante legal no gov_notes
      let legalRepTag = '';
      if (hasLegalRep && legalRepName.trim()) {
        const repParts = [`Nome: ${legalRepName.trim()}`];
        if (legalRepCpf.trim()) repParts.push(`CPF: ${legalRepCpf.trim()}`);
        if (legalRepRg.trim()) repParts.push(`RG: ${legalRepRg.trim()}`);
        legalRepTag = `[Representante Legal — ${repParts.join(', ')}]`;
      }

      const payload: any = {
        user_id: user.id,
        person_type: personType,
        name: newName.trim(),
        whatsapp: onlyDigits(newWhatsapp),
        email: newEmail.trim() || null,
        phone: onlyDigits(newPhone) || null,
        notes: [sourceTag, extraPersonalTag, newNotes.trim()].filter(Boolean).join(' ').trim(),
        gov_login_hint: govLoginHint.trim() || null,
        gov_notes: [legalRepTag, govNotes.trim()].filter(Boolean).join('\n').trim() || null,
        address_cep: onlyDigits(cep) || null,
        address_street: street.trim() || null,
        address_number: number.trim() || null,
        address_complement: complement.trim() || null,
        address_neighborhood: neighborhood.trim() || null,
        address_city: city.trim() || null,
        address_state: stateUf.trim() || null,
        portal_pin: newPortalPin.trim() ? await hashPortalPin(newPortalPin.trim()) : null,
      };

      if (personType === 'pf') {
        payload.cpf = onlyDigits(newCpf);
        payload.cnpj = null;
      } else {
        payload.cnpj = onlyDigits(newCnpj);
        payload.cpf = null;
      }

      const { data: created, error: iErr } = await sb.from('clients').insert(payload).select('id,office_id').single();
      if (iErr) throw new Error(iErr.message);

      // Optional avatar upload
      if (avatarFile && created?.id && created?.office_id) {
        const ext = avatarFile.name.split('.').pop()?.toLowerCase() || 'jpg';
        const path = `office/${created.office_id}/client/${created.id}/avatar.${ext}`;

        const up = await sb.storage
          .from('client_avatars')
          .upload(path, avatarFile, { upsert: true, contentType: avatarFile.type || undefined } as any);
        if (up.error) throw new Error(up.error.message);

        const { error: uErr } = await sb
          .from('clients')
          .update({ avatar_path: path, avatar_updated_at: new Date().toISOString() } as any)
          .eq('id', created.id);
        if (uErr) throw new Error(uErr.message);
      }

      setCreateOpen(false);
      resetForm();
      setSaving(false);
      await load();
    } catch (err: any) {
      const msg = err?.message || 'Falha ao criar cliente.';
      // Friendly duplicate doc message
      if (String(msg).includes('clients_office_cpf_uniq')) setError('Este CPF já está cadastrado.');
      else if (String(msg).includes('clients_office_cnpj_uniq')) setError('Este CNPJ já está cadastrado.');
      else setError(msg);
      setSaving(false);
    }
  }

  function docLabel(c: ClientRow) {
    if (c.person_type === 'pj') return `CNPJ: ${c.cnpj || '—'}`;
    if (c.person_type === 'pf') return `CPF: ${c.cpf || '—'}`;
    return `Doc: ${c.cpf || c.cnpj || '—'}`;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UsersRound}
        eyebrow="Jurídico"
        title="Clientes"
        subtitle="Cadastro centralizado, contatos e documentos dos clientes."
        actions={
          <button onClick={() => setCreateOpen(true)} className="btn-primary">
            <UserPlus className="h-4 w-4" strokeWidth={1.75} />
            Novo cliente
          </button>
        }
      />

      {createOpen ? (
        <Card>
          <div className="grid gap-4">
            <div className="text-sm font-semibold text-white">Novo cliente</div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm text-white/80">
                Tipo
                <select className="input" value={personType} onChange={(e) => setPersonType(e.target.value as any)}>
                  <option value="pf">Pessoa Física (CPF)</option>
                  <option value="pj">Pessoa Jurídica (CNPJ)</option>
                </select>
              </label>

              <label className="text-sm text-white/80">
                Nome / Razão Social
                <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>

              {personType === 'pf' ? (
                <label className="text-sm text-white/80">
                  CPF <span className="text-red-200">*</span>
                  <input
                    className="input"
                    value={newCpf}
                    onChange={(e) => setNewCpf(formatCpf(e.target.value))}
                    placeholder="000.000.000-00"
                    inputMode="numeric"
                  />
                </label>
              ) : (
                <label className="text-sm text-white/80">
                  CNPJ <span className="text-red-200">*</span>
                  <input
                    className="input"
                    value={newCnpj}
                    onChange={(e) => setNewCnpj(formatCnpj(e.target.value))}
                    placeholder="00.000.000/0000-00"
                    inputMode="numeric"
                  />
                </label>
              )}

              <label className="text-sm text-white/80">
                WhatsApp <span className="text-red-200">*</span>
                <input
                  className="input"
                  value={newWhatsapp}
                  onChange={(e) => setNewWhatsapp(formatBrPhone(e.target.value))}
                  placeholder="(00) 90000-0000"
                  inputMode="tel"
                />
              </label>

              <label className="text-sm text-white/80">
                E-mail
                <input className="input" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Telefone (opcional)
                <input
                  className="input"
                  value={newPhone}
                  onChange={(e) => setNewPhone(formatBrPhone(e.target.value))}
                  placeholder="(00) 0000-0000"
                  inputMode="tel"
                />
              </label>

              <label className="text-sm text-white/80">
                RG
                <input className="input" value={newRg} onChange={(e) => setNewRg(e.target.value)} placeholder="00.000.000-0" />
              </label>

              <label className="text-sm text-white/80">
                Data de Nascimento
                <input className="input" type="date" value={newBirthDate} onChange={(e) => setNewBirthDate(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Estado Civil
                <select className="input" value={newMaritalStatus} onChange={(e) => setNewMaritalStatus(e.target.value)}>
                  <option value="">— Selecione —</option>
                  <option value="Solteiro(a)">Solteiro(a)</option>
                  <option value="Casado(a)">Casado(a)</option>
                  <option value="Divorciado(a)">Divorciado(a)</option>
                  <option value="Viúvo(a)">Viúvo(a)</option>
                  <option value="União Estável">União Estável</option>
                  <option value="Outro">Outro</option>
                </select>
              </label>

              <label className="text-sm text-white/80">
                Profissão
                <input className="input" value={newProfession} onChange={(e) => setNewProfession(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Nacionalidade
                <input className="input" value={newNationality} onChange={(e) => setNewNationality(e.target.value)} />
              </label>

              <div className="text-sm text-white/80">
                Foto (opcional)
                <div className="mt-2 flex items-center gap-3">
                  <div className="h-11 w-11 overflow-hidden rounded-full border border-white/10 bg-white/5">
                    {avatarPreview ? <img src={avatarPreview} className="h-full w-full object-cover" /> : null}
                  </div>
                  <label className="btn-ghost !rounded-lg !px-3 !py-2 !text-xs">
                    {avatarFile ? 'Trocar foto' : 'Adicionar foto'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setAvatarFile(f);
                        setAvatarPreview(f ? URL.createObjectURL(f) : null);
                      }}
                    />
                  </label>
                  {avatarFile ? (
                    <button
                      type="button"
                      className="btn-ghost !rounded-lg !px-3 !py-2 !text-xs"
                      onClick={() => {
                        setAvatarFile(null);
                        setAvatarPreview(null);
                      }}
                    >
                      Remover
                    </button>
                  ) : null}
                </div>
              </div>

              <label className="text-sm text-white/80">
                Origem do cadastro
                <select className="input" value={newSourceChannel} onChange={(e) => setNewSourceChannel(e.target.value as any)}>
                  <option value="advogado">Advogado</option>
                  <option value="recepcao">Recepção</option>
                  <option value="web">Web</option>
                  <option value="indicacao">Indicação</option>
                  <option value="outro">Outro</option>
                </select>
              </label>

              <label className="text-sm text-white/80 md:col-span-2">
                Observações
                <textarea className="input min-h-[84px]" value={newNotes} onChange={(e) => setNewNotes(e.target.value)} />
              </label>

              <label className="text-sm text-white/80">
                Senha do Portal (PIN)
                <input
                  className="input"
                  value={newPortalPin}
                  onChange={(e) => setNewPortalPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="PIN numérico (até 6 dígitos)"
                  inputMode="numeric"
                  maxLength={6}
                />
              </label>

              <div className="md:col-span-2">
                <div className="text-sm font-semibold text-white">Endereço (opcional)</div>
                <div className="mt-2 grid gap-3 md:grid-cols-2">
                  <label className="text-sm text-white/80">
                    CEP
                    <input className="input" value={cep} onChange={(e) => setCep(e.target.value)} inputMode="numeric" />
                  </label>
                  <label className="text-sm text-white/80">
                    Logradouro
                    <input className="input" value={street} onChange={(e) => setStreet(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80">
                    Número
                    <input className="input" value={number} onChange={(e) => setNumber(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80">
                    Complemento
                    <input className="input" value={complement} onChange={(e) => setComplement(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80">
                    Bairro
                    <input className="input" value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80">
                    Cidade
                    <input className="input" value={city} onChange={(e) => setCity(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80">
                    UF
                    <input className="input" value={stateUf} onChange={(e) => setStateUf(e.target.value.toUpperCase().slice(0, 2))} />
                  </label>
                </div>
            </div>

            {/* Representante Legal */}
            <div className="md:col-span-2">
              <label className="flex items-center gap-2 cursor-pointer select-none text-sm text-white/80">
                <input
                  type="checkbox"
                  checked={hasLegalRep}
                  onChange={(e) => setHasLegalRep(e.target.checked)}
                  className="h-4 w-4 rounded border-white/30 bg-white/10 accent-amber-400"
                />
                Possui Representante Legal
              </label>

              {hasLegalRep && (
                <div className="mt-3 grid gap-3 rounded-xl border border-white/10 bg-white/5 p-4 md:grid-cols-2">
                  <div className="text-sm font-semibold text-white md:col-span-2">Dados do Representante Legal</div>
                  <label className="text-sm text-white/80 md:col-span-2">
                    Nome do Representante
                    <input className="input" value={legalRepName} onChange={(e) => setLegalRepName(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80">
                    CPF do Representante
                    <input
                      className="input"
                      value={legalRepCpf}
                      onChange={(e) => setLegalRepCpf(formatCpf(e.target.value))}
                      placeholder="000.000.000-00"
                      inputMode="numeric"
                    />
                  </label>
                  <label className="text-sm text-white/80">
                    RG do Representante
                    <input className="input" value={legalRepRg} onChange={(e) => setLegalRepRg(e.target.value)} />
                  </label>
                </div>
              )}
            </div>

            <div className="md:col-span-2">
              <div className="text-sm font-semibold text-white">Gov.br (sem senha)</div>
                <div className="mt-2 grid gap-3 md:grid-cols-2">
                  <label className="text-sm text-white/80">
                    Dica de login (ex.: e-mail/telefone)
                    <input className="input" value={govLoginHint} onChange={(e) => setGovLoginHint(e.target.value)} />
                  </label>
                  <label className="text-sm text-white/80 md:col-span-2">
                    Observações de acesso/recuperação
                    <textarea className="input min-h-[84px]" value={govNotes} onChange={(e) => setGovNotes(e.target.value)} />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <button disabled={saving} onClick={onCreate} className="btn-primary">
                {saving ? 'Salvando…' : 'Salvar'}
              </button>
              <button
                disabled={saving}
                onClick={() => {
                  setCreateOpen(false);
                  resetForm();
                }}
                className="btn-ghost"
              >
                Cancelar
              </button>
            </div>

            {error ? <div className="text-sm text-red-200">{error}</div> : null}
          </div>
        </Card>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" strokeWidth={1.75} />
            <input
              className="input !mt-0 !py-2 !pl-9 !text-sm"
              placeholder="Buscar por nome, CPF/CNPJ ou WhatsApp..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="font-mono text-xs text-white/50 tabular-nums">
            {filtered.length} cliente{filtered.length !== 1 ? 's' : ''} encontrado{filtered.length !== 1 ? 's' : ''}
          </div>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {(
            [
              { id: 'all', label: `Todos (${rows.length})` },
              { id: 'incomplete', label: `Cadastro incompleto (${filterCounts.incomplete})` },
              { id: 'missing_doc', label: `Sem CPF/CNPJ (${filterCounts.missingDoc})` },
              { id: 'missing_phone', label: `Sem WhatsApp/Fone (${filterCounts.missingPhone})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDataFilter(tab.id)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                dataFilter === tab.id
                  ? 'border-sky-400/50 bg-sky-400/15 text-sky-200'
                  : 'border-white/10 bg-white/5 text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? <div className="text-sm text-white/70">Carregando…</div> : null}
        {error && !createOpen ? <div className="text-sm text-red-200">{error}</div> : null}

        {!loading && !error ? (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-white/50">
                  <tr>
                    <th className="px-4 py-3">Nome</th>
                    <th className="px-4 py-3">Contato</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {ordered.map((c) => (
                    <tr key={c.id} className="border-t border-white/10">
                      <td className="px-4 py-3 font-medium text-white">
                        <div className="flex items-center gap-3">
                          <ClientAvatar name={c.name} avatarPath={c.avatar_path} size={36} />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{c.name}</span>
                              {!c.cpf && !c.cnpj ? (
                                <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                                  Sem CPF/CNPJ
                                </span>
                              ) : null}
                              {!c.whatsapp && !c.phone ? (
                                <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                                  Sem WhatsApp
                                </span>
                              ) : null}
                            </div>
                            <div className="text-xs text-white/50">{docLabel(c)}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-white/70">
                        <div className="grid gap-0.5">
                          <div>WhatsApp: {c.whatsapp || '—'}</div>
                          <div className="text-xs text-white/50">{c.email || '—'}</div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link className="btn-ghost !rounded-lg !px-3 !py-1.5 !text-xs" to={`/app/clientes/${c.id}`}>
                          Abrir
                        </Link>
                      </td>
                    </tr>
                  ))}

                  {ordered.length === 0 ? (
                    <tr>
                      <td className="px-4 py-6 text-sm text-white/60" colSpan={3}>
                        Nenhum cliente cadastrado.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 md:hidden">
              {ordered.map((c) => (
                <Link
                  key={c.id}
                  to={`/app/clientes/${c.id}`}
                  className="rounded-2xl border border-white/10 bg-white/5 p-4 hover:bg-white/10"
                >
                  <div className="flex items-start gap-3">
                    <ClientAvatar name={c.name} avatarPath={c.avatar_path} size={44} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white">{c.name}</div>
                      <div className="mt-1 text-xs text-white/50">{docLabel(c)}</div>
                      <div className="mt-2 text-xs text-white/60">
                        <div>WhatsApp: {c.whatsapp || '—'}</div>
                        <div className="mt-0.5 text-white/50">{c.email || '—'}</div>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-amber-200">Abrir →</div>
                </Link>
              ))}

              {ordered.length === 0 ? <div className="text-sm text-white/60">Nenhum cliente encontrado.</div> : null}
            </div>

            {totalPages > 1 && (
              <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4">
                <button
                  disabled={page === 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-30"
                >
                  Anterior
                </button>
                <div className="text-xs text-white/50">
                  Página {page} de {totalPages}
                </div>
                <button
                  disabled={page === totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-30"
                >
                  Próxima
                </button>
              </div>
            )}
          </>
        ) : null}
      </Card>
    </div>
  );
}
