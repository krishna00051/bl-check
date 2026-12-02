import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { api, openDocument } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime, fmtSize } from '../lib/format';
import { ErrorNote, PageHeader, Pill, Spinner, StatusPill } from '../components/ui';
import { ACCEPTED_EXT, DOC_LABEL, SOURCE_DOCS, type DocType, type ShipmentStatus } from '../../shared/domain';

type Doc = { id: string; doc_type: DocType; container_no: string | null; file_name: string; size_bytes: number; uploaded_at: string; purged_at: string | null; extraction_status: string; extraction_error: string | null };
type Shipment = { id: string; invoice_no: string; consignee_code: string | null; consignee_name: string | null; mail_format: string; expected_containers: number | null; status: ShipmentStatus; chas: { name: string } | null };

const HINT: Partial<Record<DocType, string>> = {
  addresses_for_bl: 'Consignee, Notify, 2nd Notify, Delivery address',
  booking_mail: 'Booking no.',
  custom_invoice: 'Ports, description, HS code, invoice no./date, marks… · SAP link later',
  packing_list: 'Container-wise packages and weights · SAP link later',
  dock_challan: 'Container size & no., seal no., vessel & voyage',
  cart_in: 'Container & seal details (mapping to confirm)',
  leo_copy: 'Shipping bill no. & date',
  shipping_instruction: 'Second check on all fields it carries',
  other: 'Any supporting document',
};

export default function ShipmentSetup() {
  const { id } = useParams();
  const nav = useNavigate();
  const { canEdit } = useAuth();
  const [ship, setShip] = useState<Shipment | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [inMaster, setInMaster] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [containerNo, setContainerNo] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<DocType>('draft_bl');

  const load = useCallback(async () => {
    const { data: s } = await supabase.from('shipments').select('id, invoice_no, consignee_code, consignee_name, mail_format, expected_containers, status, chas(name)').eq('id', id!).single();
    setShip(s as unknown as Shipment);
    const { data: d } = await supabase.from('documents').select('id, doc_type, container_no, file_name, size_bytes, uploaded_at, purged_at, extraction_status, extraction_error').eq('shipment_id', id!).order('uploaded_at');
    setDocs((d as Doc[]) ?? []);
    if (s?.consignee_code) {
      const { count } = await supabase.from('address_master').select('id', { count: 'exact', head: true }).eq('consignee_code', s.consignee_code);
      setInMaster(!!count);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  function pick(t: DocType) {
    target.current = t;
    fileRef.current?.click();
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    for (const f of Array.from(files)) {
      setBusy(`Uploading ${f.name}…`);
      const fd = new FormData();
      fd.set('file', f);
      fd.set('doc_type', target.current);
      if (target.current === 'draft_bl' && ship?.mail_format === 'per_container' && containerNo.trim()) fd.set('container_no', containerNo.trim().toUpperCase());
      try {
        await api(`/api/shipments/${id}/documents`, { method: 'POST', body: fd });
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(null);
    setContainerNo('');
    if (fileRef.current) fileRef.current.value = '';
    load();
  }

  async function remove(d: Doc) {
    if (!confirm(`Remove ${d.file_name}? The file is deleted from storage.`)) return;
    try {
      await api(`/api/documents/${d.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function runCheck() {
    setError(null);
    // Read the invoice first (gives the consignee), then the Draft BL (gives containers), then the rest.
    const order: DocType[] = ['custom_invoice', 'packing_list', 'draft_bl'];
    const todo = docs
      .filter((d) => !d.purged_at && d.extraction_status !== 'done')
      .sort((a, b) => (order.indexOf(a.doc_type) + 1 || 9) - (order.indexOf(b.doc_type) + 1 || 9));
    const failures: string[] = [];
    for (const [i, d] of todo.entries()) {
      setBusy(`Reading ${i + 1} of ${todo.length}: ${d.file_name} (about 10–40 seconds each)…`);
      try {
        await api(`/api/documents/${d.id}/extract`, { method: 'POST' });
      } catch (e) {
        failures.push((e as Error).message);
      }
    }
    await load();
    if (failures.length) {
      setBusy(null);
      setError(`Could not read ${failures.length} file(s): ${failures.join(' · ')}. Remove or replace them, then run the check again.`);
      return;
    }
    setBusy('Comparing fields…');
    try {
      await api(`/api/shipments/${id}/check`, { method: 'POST' });
      nav(`/shipments/${id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!ship) return <Spinner />;
  const locked = ship.status === 'approved' || !canEdit;
  const drafts = docs.filter((d) => d.doc_type === 'draft_bl');
  const ofType = (t: DocType) => docs.filter((d) => d.doc_type === t);
  const received = SOURCE_DOCS.filter((t) => t !== 'other').filter((t) => ofType(t).length || (t === 'addresses_for_bl' && inMaster)).length;

  const DocRow = ({ d }: { d: Doc }) => (
    <div className="flex items-center gap-2 text-xs">
      <button type="button" onClick={() => openDocument(d.id).catch((e) => setError(e.message))} className="truncate text-left text-brand hover:underline" disabled={!!d.purged_at}>
        {d.file_name}
      </button>
      <span className="shrink-0 text-muted">{fmtSize(d.size_bytes)}</span>
      {d.extraction_status === 'done' && <span className="shrink-0 font-semibold text-emerald-700" title="Read by AI">✓ Read</span>}
      {d.extraction_status === 'failed' && <span className="shrink-0 font-semibold text-orange-700" title={d.extraction_error ?? ''}>Couldn’t read</span>}
      {!locked && <button type="button" onClick={() => remove(d)} className="shrink-0 text-muted hover:text-orange-700" aria-label={`Remove ${d.file_name}`}>✕</button>}
    </div>
  );

  return (
    <>
      <PageHeader
        back={<Link to="/" className="text-sm text-brand">← Dashboard</Link>}
        title={<span className="font-mono">{ship.invoice_no}</span>}
        subtitle={`${ship.consignee_name ?? 'Consignee not set'} · ${ship.chas?.name ?? 'CHA not set'} · ${ship.mail_format === 'single' ? 'Single mail' : 'One mail per container'}`}
        actions={<StatusPill status={ship.status} />}
      />
      <input ref={fileRef} type="file" multiple hidden accept={ACCEPTED_EXT.join(',')} onChange={(e) => upload(e.target.files)} />
      <ErrorNote error={error} />
      {busy && <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand-ink">{busy}</div>}

      <section className="card flex flex-col gap-4 p-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">1</span>
          <h2 className="text-lg font-bold">Draft BL from the CHA</h2>
        </div>
        {!locked && (
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-page p-6 text-center">
            <span className="text-sm font-semibold">Add the CHA email (.msg / .eml) or Draft BL PDF</span>
            <span className="text-xs text-muted">
              {ship.mail_format === 'single' ? 'One mail covering all containers. Containers are read from it.' : 'Add each container mail as it arrives. Optionally tag the container number.'}
            </span>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              {ship.mail_format === 'per_container' && (
                <input className="input h-10 w-48 font-mono" placeholder="Container no. (optional)" value={containerNo} onChange={(e) => setContainerNo(e.target.value)} />
              )}
              <button type="button" className="btn-secondary" onClick={() => pick('draft_bl')} disabled={!!busy}>Browse files</button>
            </div>
          </div>
        )}
        {drafts.length === 0 ? (
          <p className="text-sm text-muted">No Draft BL added yet.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {drafts.map((d, i) => (
              <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-4 py-2.5 text-sm">
                <span className="min-w-32 font-semibold">{d.container_no ? <span className="font-mono">{d.container_no}</span> : ship.mail_format === 'single' ? 'All containers' : `Mail ${i + 1}`}</span>
                <span className="min-w-0 flex-1"><DocRow d={d} /></span>
                <span className="text-xs text-muted">{fmtDateTime(d.uploaded_at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card flex flex-col gap-4 p-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex size-6 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">2</span>
          <h2 className="text-lg font-bold">Source documents</h2>
          <span className="text-xs text-muted">{received} of 8 received</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {SOURCE_DOCS.map((t) => {
            const list = ofType(t);
            const fromMaster = t === 'addresses_for_bl' && inMaster && list.length === 0;
            const ok = list.length > 0 || fromMaster;
            return (
              <div key={t} className="flex flex-col gap-2 rounded-xl border border-line p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{DOC_LABEL[t]}</span>
                  {t !== 'other' && (ok ? <Pill tone="green">Received</Pill> : <Pill tone="orange">Missing</Pill>)}
                </div>
                <span className="text-xs text-muted">{HINT[t]}</span>
                {fromMaster && <span className="text-xs text-slate-600">From address master · {ship.consignee_code}</span>}
                {list.map((d) => <DocRow key={d.id} d={d} />)}
                {!locked && (
                  <button type="button" className="self-start text-xs font-semibold text-brand hover:text-brand-dark" onClick={() => pick(t)} disabled={!!busy}>
                    {list.length ? '+ Add another' : 'Upload'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <div className="flex flex-col gap-2">
        <ErrorNote error={error} />
        {busy && <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand-ink">{busy}</div>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="flex-[1_1_300px] text-sm text-muted">Fields with a missing source are shown as “No source” in the report, not as a match. Files are deleted 15 days after approval; results stay.</span>
        <Link to={`/shipments/${id}`} className="btn-secondary">View report</Link>
        {!locked && <button type="button" className="btn-primary" onClick={runCheck} disabled={!!busy || drafts.length === 0}>Run check →</button>}
      </div>
    </>
  );
}
