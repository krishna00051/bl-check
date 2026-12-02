import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { openDocument } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Empty, ErrorNote, PageHeader, Pill, SiPill, Spinner, SrcPill, StatusPill } from '../components/ui';
import { DOC_LABEL, type DocType, type ShipmentStatus, type SiStatus, type SrcStatus } from '../../shared/domain';

type Shipment = { id: string; invoice_no: string; consignee_name: string | null; mail_format: string; status: ShipmentStatus; approved_at: string | null; chas: { name: string } | null };
type Run = { id: string; run_no: number; run_at: string; total_fields: number; matched: number; mismatched: number; si_differs: number; no_source: number };
type Container = { id: string; container_no: string; seq: number };
type Check = {
  id: number;
  container_id: string | null;
  field_key: string;
  bl_value: string | null;
  source_value: string | null;
  src_status: SrcStatus;
  si_value: string | null;
  si_status: SiStatus;
  accepted: boolean;
  accept_remark: string | null;
  field_map: { field_label: string; source_doc: DocType; sl_no: number } | null;
};
type Doc = { id: string; doc_type: DocType; file_name: string; uploaded_at: string; purge_after: string | null; purged_at: string | null; sha256: string };
type Log = { id: number; action: string; at: string; detail: Record<string, unknown>; profiles: { full_name: string; email: string } | null };

const ACTION: Record<string, string> = {
  shipment_created: 'Check created',
  document_uploaded: 'Document uploaded',
  document_removed: 'Document removed',
  document_read: 'Document read by AI',
  check_run: 'Check run',
  field_accepted: 'Mismatch accepted with remark',
  cha_queried: 'CHA queried',
  approved: 'Draft BL approved',
  documents_purged: 'Files deleted (retention)',
};

export default function Report() {
  const { id } = useParams();
  const { canEdit, profile } = useAuth();
  const [ship, setShip] = useState<Shipment | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [containers, setContainers] = useState<Container[]>([]);
  const [checks, setChecks] = useState<Check[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [tab, setTab] = useState(0);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: s }, { data: r }, { data: c }, { data: d }, { data: l }] = await Promise.all([
      supabase.from('shipments').select('id, invoice_no, consignee_name, mail_format, status, approved_at, chas(name)').eq('id', id!).single(),
      supabase.from('check_runs').select('*').eq('shipment_id', id!).order('run_no', { ascending: false }),
      supabase.from('containers').select('id, container_no, seq').eq('shipment_id', id!).order('seq'),
      supabase.from('documents').select('id, doc_type, file_name, uploaded_at, purge_after, purged_at, sha256').eq('shipment_id', id!).order('uploaded_at'),
      supabase.from('audit_log').select('id, action, at, detail, profiles(full_name, email)').eq('shipment_id', id!).order('at', { ascending: false }).limit(30),
    ]);
    setShip(s as unknown as Shipment);
    setRuns((r as Run[]) ?? []);
    setRunId((cur) => cur ?? (r as Run[] | null)?.[0]?.id ?? null);
    setContainers((c as Container[]) ?? []);
    setDocs((d as Doc[]) ?? []);
    setLogs((l as unknown as Log[]) ?? []);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!runId) return;
    supabase
      .from('field_checks')
      .select('id, container_id, field_key, bl_value, source_value, src_status, si_value, si_status, accepted, accept_remark, field_map(field_label, source_doc, sl_no)')
      .eq('check_run_id', runId)
      .then(({ data }) => setChecks((data as unknown as Check[]) ?? []));
  }, [runId]);

  const run = runs.find((r) => r.id === runId);
  const tabs = containers.length ? containers : [null];
  const current = tabs[Math.min(tab, tabs.length - 1)];
  const rows = useMemo(
    () =>
      checks
        .filter((c) => c.container_id === null || c.container_id === current?.id)
        .filter((c) => !onlyIssues || (c.src_status !== 'match' && !c.accepted) || c.si_status === 'differs')
        .sort((a, b) => (a.field_map?.sl_no ?? 0) - (b.field_map?.sl_no ?? 0)),
    [checks, current, onlyIssues],
  );
  const openIssues = checks.filter((c) => c.src_status === 'mismatch' && !c.accepted).length;
  const containerHasIssue = (cid: string) => checks.some((c) => c.container_id === cid && c.src_status === 'mismatch' && !c.accepted);

  async function accept(c: Check) {
    const remark = prompt(`Accept "${c.field_map?.field_label}" as is? Enter the reason (required):`);
    if (!remark?.trim()) return;
    const { error } = await supabase
      .from('field_checks')
      .update({ accepted: true, accept_remark: remark.trim(), accepted_by: profile!.id, accepted_at: new Date().toISOString() })
      .eq('id', c.id);
    if (error) return setError(error.message);
    await supabase.from('audit_log').insert({ shipment_id: id, actor: profile!.id, action: 'field_accepted', detail: { field: c.field_key, remark: remark.trim() } });
    setChecks((cs) => cs.map((x) => (x.id === c.id ? { ...x, accepted: true, accept_remark: remark.trim() } : x)));
    load();
  }

  if (!ship) return <Spinner />;
  const locked = ship.status === 'approved' || !canEdit;

  return (
    <>
      <PageHeader
        back={<Link to="/" className="text-sm text-brand">← Dashboard</Link>}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono">{ship.invoice_no}</span>
            <StatusPill status={ship.status} />
          </span>
        }
        subtitle={`${ship.consignee_name ?? '—'} · ${ship.chas?.name ?? 'CHA not set'} · ${ship.mail_format === 'single' ? 'Single mail' : 'Per container'}${containers.length ? `, ${containers.length} container(s)` : ''}${run ? ` · Checked ${fmtDateTime(run.run_at)}` : ''}`}
        actions={
          <>
            {!locked && <Link to={`/shipments/${id}/setup`} className="btn-secondary">Documents</Link>}
            {!locked && run && <Link to={`/shipments/${id}/approve`} className="btn-warn">Query CHA ({openIssues})</Link>}
            {!locked && run && <Link to={`/shipments/${id}/approve#approve`} className="btn-success">Approve…</Link>}
          </>
        }
      />
      <ErrorNote error={error} />

      {!run ? (
        <section className="card">
          <Empty>
            No check has been run yet.{' '}
            {!locked && <Link className="font-semibold text-brand" to={`/shipments/${id}/setup`}>Add documents and run the check →</Link>}
          </Empty>
        </section>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ['Fields checked', run.total_fields, ''],
              ['Match', run.matched, 'text-emerald-700'],
              ['Mismatch vs source', run.mismatched, 'text-orange-700'],
              ['Differs from SI only', run.si_differs, 'text-violet-700'],
              ['No source document', run.no_source, 'text-slate-600'],
            ].map(([l, v, t]) => (
              <div key={l as string} className="card px-4 py-3">
                <div className="text-xs text-muted">{l}</div>
                <div className={`text-2xl font-bold ${t}`}>{v}</div>
              </div>
            ))}
          </section>

          <section className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 pt-2">
              <div role="tablist" aria-label="Containers" className="flex flex-wrap gap-1">
                {tabs.map((c, i) => (
                  <button
                    key={c?.id ?? 'all'}
                    role="tab"
                    aria-selected={i === tab}
                    onClick={() => setTab(i)}
                    className={`h-11 border-b-[3px] px-4 text-sm ${i === tab ? 'border-brand font-bold text-ink' : 'border-transparent text-muted'}`}
                  >
                    {c ? <><span className="font-mono">{i + 1} · {c.container_no}</span>{containerHasIssue(c.id) && <span className="ml-1.5 text-orange-600">●</span>}</> : 'All fields'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-4 pb-2">
                {runs.length > 1 && (
                  <select className="input h-9 w-auto" value={runId ?? ''} onChange={(e) => setRunId(e.target.value)} aria-label="Check run">
                    {runs.map((r) => <option key={r.id} value={r.id}>Run {r.run_no} · {fmtDateTime(r.run_at)}</option>)}
                  </select>
                )}
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Show issues only
                </label>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px]">
                <thead className="bg-page">
                  <tr><th className="th pl-5">#</th><th className="th">Field</th><th className="th">Draft BL</th><th className="th">Source document</th><th className="th">vs source</th><th className="th">SI</th><th className="th">vs SI</th><th className="th pr-5">Action</th></tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className={`border-t border-slate-100 ${c.src_status === 'mismatch' && !c.accepted ? 'bg-orange-50/50' : ''}`}>
                      <td className="td pl-5 text-muted">{c.field_map?.sl_no}</td>
                      <td className="td"><div className="font-semibold">{c.field_map?.field_label}</div><div className="text-xs text-muted">{c.field_map && DOC_LABEL[c.field_map.source_doc]}</div></td>
                      <td className="td whitespace-pre-line">{c.bl_value ?? '—'}</td>
                      <td className="td whitespace-pre-line">{c.source_value ?? '—'}</td>
                      <td className="td"><SrcPill s={c.src_status} accepted={c.accepted} />{c.accept_remark && <div className="mt-1 max-w-48 text-xs text-muted">{c.accept_remark}</div>}</td>
                      <td className="td whitespace-pre-line text-slate-600">{c.si_value ?? '—'}</td>
                      <td className="td"><SiPill s={c.si_status} /></td>
                      <td className="td pr-5">
                        {!locked && c.src_status !== 'match' && !c.accepted && (
                          <button type="button" onClick={() => accept(c)} className="btn-secondary h-8 px-2.5 text-xs">Accept with remark</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && <Empty>{onlyIssues ? 'No open issues on this container.' : 'No field results.'}</Empty>}
            </div>
          </section>
        </>
      )}

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card flex flex-col gap-3 p-5">
          <h2 className="font-bold">Documents</h2>
          {docs.length === 0 && <p className="text-sm text-muted">None uploaded.</p>}
          {docs.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-44 shrink-0 text-muted">{DOC_LABEL[d.doc_type]}</span>
              {d.purged_at ? (
                <span className="text-slate-500">{d.file_name} <Pill tone="slate">Deleted {fmtDate(d.purged_at)}</Pill></span>
              ) : (
                <button type="button" className="truncate text-brand hover:underline" onClick={() => openDocument(d.id).catch((e) => setError(e.message))}>{d.file_name}</button>
              )}
              {d.purge_after && !d.purged_at && <span className="text-xs text-muted">· deletes {fmtDate(d.purge_after)}</span>}
            </div>
          ))}
        </div>
        <div className="card flex flex-col gap-2 p-5 text-sm">
          <h2 className="font-bold">Activity</h2>
          {logs.length === 0 && <p className="text-muted">No activity yet.</p>}
          {logs.map((l) => (
            <div key={l.id} className="flex gap-2">
              <span className="w-28 shrink-0 text-muted">{fmtDateTime(l.at)}</span>
              <span>
                {ACTION[l.action] ?? l.action}
                {typeof l.detail?.file === 'string' && <span className="text-muted"> · {l.detail.file}</span>}
                <span className="text-muted"> · {l.profiles?.full_name || l.profiles?.email || 'System'}</span>
              </span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
