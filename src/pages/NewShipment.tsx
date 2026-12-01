import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ErrorNote, PageHeader } from '../components/ui';

type Cha = { id: string; name: string };
type Consignee = { consignee_code: string; consignee_name: string };

export default function NewShipment() {
  const nav = useNavigate();
  const { canEdit, profile } = useAuth();
  const [chas, setChas] = useState<Cha[]>([]);
  const [consignees, setConsignees] = useState<Consignee[]>([]);
  const [invoice, setInvoice] = useState('');
  const [consCode, setConsCode] = useState('');
  const [consName, setConsName] = useState('');
  const [chaId, setChaId] = useState('');
  const [format, setFormat] = useState<'single' | 'per_container'>('single');
  const [containers, setContainers] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('chas').select('id, name').eq('active', true).order('name').then(({ data }) => setChas(data ?? []));
    supabase.from('address_master').select('consignee_code, consignee_name').eq('active', true).order('consignee_name').then(({ data }) => setConsignees(data ?? []));
  }, []);

  if (!canEdit) return <ErrorNote error="You have view-only access." />;

  async function create(e: FormEvent) {
    e.preventDefault();
    const inv = invoice.trim().toUpperCase();
    if (!inv) return setError('Enter the custom invoice number');
    setBusy(true);
    setError(null);
    const { data: existing } = await supabase.from('shipments').select('id').eq('invoice_no', inv).maybeSingle();
    if (existing) return nav(`/shipments/${existing.id}/setup`);
    const picked = consignees.find((c) => c.consignee_code === consCode);
    const { data, error } = await supabase
      .from('shipments')
      .insert({
        invoice_no: inv,
        consignee_code: picked?.consignee_code ?? null,
        consignee_name: picked?.consignee_name ?? (consName.trim() || null),
        cha_id: chaId || null,
        mail_format: format,
        expected_containers: containers ? Number(containers) : null,
      })
      .select('id')
      .single();
    if (error) {
      setBusy(false);
      return setError(error.message);
    }
    await supabase.from('audit_log').insert({ shipment_id: data.id, actor: profile!.id, action: 'shipment_created', detail: { invoice_no: inv } });
    nav(`/shipments/${data.id}/setup`);
  }

  return (
    <>
      <PageHeader back={<Link to="/" className="text-sm text-brand">← Dashboard</Link>} title="New BL check" subtitle="Start from the custom invoice. If a check already exists for this invoice, it opens instead." />
      <form onSubmit={create} className="card flex max-w-3xl flex-col gap-5 p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="label sm:col-span-2">
            Custom invoice no. (link key)
            <input className="input h-11 font-mono text-[15px]" required placeholder="e.g. CF/EXP/26-27/0142" value={invoice} onChange={(e) => setInvoice(e.target.value)} />
          </label>
          <label className="label">
            Consignee (address master)
            <select className="input" value={consCode} onChange={(e) => setConsCode(e.target.value)}>
              <option value="">— Not in master —</option>
              {consignees.map((c) => <option key={c.consignee_code} value={c.consignee_code}>{c.consignee_name} ({c.consignee_code})</option>)}
            </select>
          </label>
          {!consCode && (
            <label className="label">
              Consignee name
              <input className="input" value={consName} onChange={(e) => setConsName(e.target.value)} />
            </label>
          )}
          <label className="label">
            CHA
            <select className="input" value={chaId} onChange={(e) => setChaId(e.target.value)}>
              <option value="">— Select —</option>
              {chas.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="label">
            Containers expected
            <input className="input" type="number" min={1} value={containers} onChange={(e) => setContainers(e.target.value)} />
          </label>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="pb-1 text-xs font-medium text-muted">How the CHA sends the Draft BL</legend>
          <div className="inline-flex self-start overflow-hidden rounded-lg border border-slate-300">
            {(['single', 'per_container'] as const).map((f) => (
              <button key={f} type="button" onClick={() => setFormat(f)} className={`h-10 px-4 text-sm font-semibold ${format === f ? 'bg-brand text-white' : 'bg-white text-slate-600'}`}>
                {f === 'single' ? 'Single mail · all containers' : 'One mail per container'}
              </button>
            ))}
          </div>
        </fieldset>
        <ErrorNote error={error} />
        <div className="flex justify-end gap-2">
          <Link to="/" className="btn-secondary">Cancel</Link>
          <button className="btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create and add documents →'}</button>
        </div>
      </form>
    </>
  );
}
