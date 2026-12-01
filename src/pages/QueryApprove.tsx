import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ErrorNote, PageHeader, Pill, Spinner } from '../components/ui';
import type { ShipmentStatus, SiStatus, SrcStatus } from '../../shared/domain';

type Ship = { id: string; invoice_no: string; status: ShipmentStatus; chas: { name: string; email: string; cc_emails: string[] } | null };
type Item = {
  id: number;
  field_key: string;
  bl_value: string | null;
  source_value: string | null;
  si_value: string | null;
  src_status: SrcStatus;
  si_status: SiStatus;
  accepted: boolean;
  field_map: { field_label: string; sl_no: number } | null;
  containers: { container_no: string } | null;
};

export default function QueryApprove() {
  const { id } = useParams();
  const nav = useNavigate();
  const { profile, canEdit } = useAuth();
  const [ship, setShip] = useState<Ship | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [remark, setRemark] = useState('');
  const [confirmOk, setConfirmOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bookingNo, setBookingNo] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data: s } = await supabase.from('shipments').select('id, invoice_no, status, chas(name, email, cc_emails)').eq('id', id!).single();
      setShip(s as unknown as Ship);
      const { data: r } = await supabase.from('check_runs').select('id').eq('shipment_id', id!).order('run_no', { ascending: false }).limit(1).maybeSingle();
      if (!r) return;
      setRunId(r.id);
      const { data: fc } = await supabase
        .from('field_checks')
        .select('id, field_key, bl_value, source_value, si_value, src_status, si_status, accepted, field_map(field_label, sl_no), containers(container_no)')
        .eq('check_run_id', r.id);
      const all = (fc as unknown as Item[]) ?? [];
      const issues = all.filter((c) => (c.src_status === 'mismatch' && !c.accepted) || c.si_status === 'differs');
      issues.sort((a, b) => (a.field_map?.sl_no ?? 0) - (b.field_map?.sl_no ?? 0));
      setItems(issues);
      setSel(new Set(issues.filter((c) => c.src_status === 'mismatch').map((c) => c.id)));
      setBookingNo(all.find((c) => c.field_key === 'booking_no')?.source_value ?? null);
    })();
  }, [id]);

  const chosen = items.filter((i) => sel.has(i.id));
  const openMismatch = items.filter((i) => i.src_status === 'mismatch' && !i.accepted).length;

  const email = useMemo(() => {
    if (!ship) return null;
    const subject = `Draft BL corrections – Inv. ${ship.invoice_no}${bookingNo ? ` – Bkg ${bookingNo}` : ''}`;
    const lines = chosen.map(
      (c, n) => `${n + 1}. ${c.containers?.container_no ?? 'All containers'} – ${c.field_map?.field_label}\n   In draft: ${c.bl_value ?? '(blank)'}\n   Correct value: ${c.source_value ?? '(see source document)'}`,
    );
    const body = `Dear Sir/Madam,\n\nPlease correct the following in the Draft BL for invoice ${ship.invoice_no} and resend for approval:\n\n${lines.join('\n\n')}\n\nRegards,\n${profile?.full_name || profile?.email}\nLogistics, Crescent Foundry`;
    return { to: ship.chas?.email ?? '', cc: ship.chas?.cc_emails ?? [], subject, body };
  }, [ship, chosen, bookingNo, profile]);

  if (!ship) return <Spinner />;
  if (!canEdit) return <ErrorNote error="You have view-only access." />;
  if (ship.status === 'approved') return <ErrorNote error="This Draft BL is already approved." />;

  const mailto = email
    ? `mailto:${encodeURIComponent(email.to)}?${new URLSearchParams({ cc: email.cc.join(','), subject: email.subject, body: email.body }).toString().replace(/\+/g, '%20')}`
    : '#';

  async function markQueried() {
    if (!email || !runId) return;
    if (!chosen.length) return setError('Select at least one correction');
    setBusy(true);
    const { error } = await supabase.from('cha_queries').insert({
      shipment_id: id!,
      check_run_id: runId,
      to_email: email.to || '(no CHA email)',
      cc_emails: email.cc,
      subject: email.subject,
      body: email.body,
      items: chosen.map((c) => ({ field: c.field_key, container: c.containers?.container_no ?? null, bl: c.bl_value, correct: c.source_value })),
      marked_sent_at: new Date().toISOString(),
    });
    if (!error) {
      await supabase.from('shipments').update({ status: 'queried' }).eq('id', id!);
      await supabase.from('audit_log').insert({ shipment_id: id, actor: profile!.id, action: 'cha_queried', detail: { items: chosen.length } });
    }
    setBusy(false);
    if (error) return setError(error.message);
    setInfo('Marked as queried. Upload the corrected Draft BL when the CHA replies, then run the check again.');
  }

  async function approve() {
    setBusy(true);
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('shipments')
      .update({ status: 'approved', approved_at: now, approved_by: profile!.id, approval_remark: remark.trim() || null })
      .eq('id', id!);
    if (!error) await supabase.from('audit_log').insert({ shipment_id: id, actor: profile!.id, action: 'approved', detail: { remark: remark.trim() } });
    setBusy(false);
    if (error) return setError(error.message);
    nav(`/shipments/${id}`);
  }

  return (
    <>
      <PageHeader back={<Link to={`/shipments/${id}`} className="text-sm text-brand">← Back to report</Link>} title={<><span className="font-mono">{ship.invoice_no}</span> · Query CHA or approve</>} />
      <ErrorNote error={error} />
      {info && <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand-ink">{info}</div>}
      {!runId && <ErrorNote error="Run the check before querying or approving." />}

      <div className="flex flex-wrap items-start gap-5">
        <section className="card flex flex-[1_1_380px] flex-col gap-3 p-5">
          <h2 className="text-lg font-bold">Corrections to request</h2>
          <p className="text-sm text-muted">Mismatches are ticked. “Differs from SI” items are internal and unticked by default.</p>
          {items.length === 0 && <p className="text-sm">No open issues. Ready to approve.</p>}
          {items.map((c) => (
            <label key={c.id} className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${c.src_status === 'mismatch' ? 'border-orange-200 bg-orange-50/60' : 'border-line'}`}>
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={sel.has(c.id)}
                onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })}
              />
              <span className="flex flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <b>{c.field_map?.field_label}</b>
                  <span className="text-muted">· {c.containers?.container_no ?? 'all containers'}</span>
                  {c.src_status === 'mismatch' ? <Pill tone="orange">Mismatch</Pill> : <Pill tone="violet">Differs from SI</Pill>}
                </span>
                <span>BL: {c.bl_value ?? '(blank)'} → should read: {c.src_status === 'mismatch' ? c.source_value : `${c.source_value} (SI: ${c.si_value})`}</span>
              </span>
            </label>
          ))}
        </section>

        <section className="card flex flex-[1.4_1_520px] flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Email to CHA · preview</h2>
            <Pill tone="slate">Not sent automatically</Pill>
          </div>
          {email && (
            <>
              <div className="grid grid-cols-[72px_1fr] gap-x-3 gap-y-1.5 border-b border-slate-100 pb-3 text-sm">
                <span className="text-muted">To</span><span>{email.to || <span className="text-orange-700">Set the CHA email in Masters</span>}</span>
                <span className="text-muted">Cc</span><span>{email.cc.join(', ') || '—'}</span>
                <span className="text-muted">Subject</span><span className="font-semibold">{email.subject}</span>
              </div>
              <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{email.body}</pre>
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                <a href={mailto} className="btn bg-orange-700 text-white hover:bg-orange-800">Open in mail app</a>
                <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(`Subject: ${email.subject}\n\n${email.body}`).then(() => setInfo('Email copied.'))}>Copy email</button>
                <button type="button" className="btn-secondary" onClick={markQueried} disabled={busy || !runId}>Mark as queried</button>
              </div>
            </>
          )}
        </section>
      </div>

      <section id="approve" className="card flex flex-wrap items-center justify-between gap-4 border-emerald-200 p-5">
        <div className="flex flex-[1_1_420px] flex-col gap-2">
          <h2 className="text-lg font-bold">Approve Draft BL</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={confirmOk} onChange={(e) => setConfirmOk(e.target.checked)} />
            All mismatches are corrected by the CHA or accepted with a remark
          </label>
          <input className="input" placeholder="Approval remark (optional)" value={remark} onChange={(e) => setRemark(e.target.value)} />
          <span className="text-xs text-muted">
            {openMismatch > 0
              ? `${openMismatch} mismatch(es) still open. Accept them with a remark on the report, or re-run the check on the corrected draft.`
              : 'Approval locks this check and records who approved and when. Files are deleted 15 days after approval; results stay.'}
          </span>
        </div>
        <button type="button" className="btn-success" disabled={busy || !runId || !confirmOk || openMismatch > 0} onClick={approve}>Approve</button>
      </section>
    </>
  );
}
