import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { fmtDateTime } from '../lib/format';
import { Empty, ErrorNote, PageHeader, Spinner, Stat, StatusPill } from '../components/ui';
import { STATUS_LABEL, type ShipmentStatus } from '../../shared/domain';

type Row = {
  id: string;
  invoice_no: string;
  consignee_name: string | null;
  mail_format: string;
  expected_containers: number | null;
  status: ShipmentStatus;
  created_at: string;
  approved_at: string | null;
  chas: { name: string } | null;
  check_runs: { run_no: number; total_fields: number; mismatched: number }[];
  cha_queries: { id: string }[];
  containers: { id: string }[];
};

const DAY = 86400_000;

export default function Dashboard() {
  const { canEdit } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [topFields, setTopFields] = useState<{ label: string; n: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | ShipmentStatus>('');
  const [cha, setCha] = useState('');

  useEffect(() => {
    supabase
      .from('shipments')
      .select('id, invoice_no, consignee_name, mail_format, expected_containers, status, created_at, approved_at, chas(name), check_runs(run_no, total_fields, mismatched), cha_queries(id), containers(id)')
      .order('created_at', { ascending: false })
      .limit(500)
      .then(({ data, error }) => {
        if (error) setError(error.message);
        setRows((data as unknown as Row[]) ?? []);
      });
    const since = new Date(Date.now() - 30 * DAY).toISOString();
    supabase
      .from('field_checks')
      .select('field_key, field_map(field_label), check_runs!inner(run_at)')
      .eq('src_status', 'mismatch')
      .gte('check_runs.run_at', since)
      .limit(5000)
      .then(({ data }) => {
        const counts = new Map<string, number>();
        (data as unknown as { field_map: { field_label: string } | null }[] | null)?.forEach((r) => {
          const k = r.field_map?.field_label ?? '?';
          counts.set(k, (counts.get(k) ?? 0) + 1);
        });
        setTopFields([...counts].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n).slice(0, 5));
      });
  }, []);

  const chaNames = useMemo(() => [...new Set((rows ?? []).map((r) => r.chas?.name).filter(Boolean))] as string[], [rows]);

  const filtered = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (!q || r.invoice_no.toLowerCase().includes(q.toLowerCase()) || (r.consignee_name ?? '').toLowerCase().includes(q.toLowerCase())) &&
          (!status || r.status === status) &&
          (!cha || r.chas?.name === cha),
      ),
    [rows, q, status, cha],
  );

  const byCha = useMemo(() => {
    const since = Date.now() - 30 * DAY;
    const m = new Map<string, { drafts: number; approved: number; ftr: number }>();
    (rows ?? [])
      .filter((r) => new Date(r.created_at).getTime() >= since)
      .forEach((r) => {
        const k = r.chas?.name ?? 'No CHA set';
        const v = m.get(k) ?? { drafts: 0, approved: 0, ftr: 0 };
        v.drafts++;
        if (r.status === 'approved') {
          v.approved++;
          if (r.cha_queries.length === 0) v.ftr++;
        }
        m.set(k, v);
      });
    return [...m];
  }, [rows]);

  if (!rows) return <Spinner />;
  const count = (s: ShipmentStatus) => rows.filter((r) => r.status === s).length;
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const approvedMonth = rows.filter((r) => r.approved_at && new Date(r.approved_at).getTime() >= monthStart).length;
  const maxTop = Math.max(1, ...topFields.map((t) => t.n));

  return (
    <>
      <PageHeader
        title="Draft BL checks"
        subtitle="Every Draft BL from the CHA, checked field by field against the source documents and the SI."
        actions={canEdit && <Link to="/new" className="btn-primary">+ New BL check</Link>}
      />
      <ErrorNote error={error} />

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Ready for review" value={count('ready_for_review')} note="Checked, awaiting Logistics" />
        <Stat label="Queried to CHA" value={count('queried')} tone="text-orange-700" note="Waiting for corrected draft" />
        <Stat label="Awaiting documents" value={count('awaiting_docs')} note="Draft BL or sources missing" />
        <Stat label="Approved this month" value={approvedMonth} tone="text-emerald-700" note="Released to CHA for final BL" />
      </section>

      <section className="card">
        <div className="flex flex-wrap items-end gap-3 border-b border-line px-5 py-4">
          <label className="label flex-[1_1_260px]">
            Search
            <input className="input" placeholder="Invoice no. or consignee" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="label">
            Status
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as ShipmentStatus | '')}>
              <option value="">All</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="label">
            CHA
            <select className="input" value={cha} onChange={(e) => setCha(e.target.value)}>
              <option value="">All CHAs</option>
              {chaNames.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="bg-page">
              <tr>
                <th className="th pl-5">Custom invoice no.</th><th className="th">Consignee</th><th className="th">CHA</th><th className="th">Mail format</th>
                <th className="th">Containers</th><th className="th">Created</th><th className="th">Mismatches</th><th className="th">Status</th><th className="th pr-5" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const run = [...r.check_runs].sort((a, b) => b.run_no - a.run_no)[0];
                return (
                  <tr key={r.id} className="border-t border-slate-100 hover:bg-page">
                    <td className="td pl-5 font-mono text-[13px] font-medium">{r.invoice_no}</td>
                    <td className="td">{r.consignee_name || '—'}</td>
                    <td className="td">{r.chas?.name || '—'}</td>
                    <td className="td">{r.mail_format === 'single' ? 'Single mail' : 'Per container'}</td>
                    <td className="td">{r.containers.length || r.expected_containers || '—'}</td>
                    <td className="td">{fmtDateTime(r.created_at)}</td>
                    <td className={`td font-semibold ${run?.mismatched ? 'text-orange-700' : ''}`}>{run ? `${run.mismatched} of ${run.total_fields}` : '—'}</td>
                    <td className="td"><StatusPill status={r.status} /></td>
                    <td className="td pr-5 text-right">
                      <Link className="font-semibold text-brand hover:text-brand-dark" to={r.status === 'awaiting_docs' && !run ? `/shipments/${r.id}/setup` : `/shipments/${r.id}`}>
                        {r.status === 'awaiting_docs' && !run ? 'Add docs' : 'Open'}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && <Empty>{rows.length ? 'No checks match these filters.' : 'No BL checks yet. Start with “New BL check”.'}</Empty>}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card flex flex-col gap-3 p-5">
          <h2 className="font-bold">Most-mismatched fields · last 30 days</h2>
          {topFields.length === 0 ? (
            <p className="text-sm text-muted">No mismatches recorded yet.</p>
          ) : (
            <div className="grid grid-cols-[160px_1fr_32px] items-center gap-x-3 gap-y-2.5 text-sm">
              {topFields.map((t) => (
                <div key={t.label} className="contents">
                  <span>{t.label}</span>
                  <div className="h-2.5 rounded-full bg-slate-100"><div className="h-2.5 rounded-full bg-brand" style={{ width: `${(t.n / maxTop) * 100}%` }} /></div>
                  <span className="text-right">{t.n}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card flex flex-col gap-3 p-5">
          <h2 className="font-bold">By CHA · last 30 days</h2>
          {byCha.length === 0 ? (
            <p className="text-sm text-muted">No data yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted"><th className="py-1.5 font-semibold">CHA</th><th className="font-semibold">Checks</th><th className="font-semibold">Approved</th><th className="font-semibold">First-time right</th></tr></thead>
              <tbody>
                {byCha.map(([k, v]) => (
                  <tr key={k} className="border-t border-slate-100"><td className="py-2.5">{k}</td><td>{v.drafts}</td><td>{v.approved}</td><td>{v.approved ? `${Math.round((v.ftr / v.approved) * 100)}%` : '—'}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-xs text-muted">First-time right = approved with no CHA query.</p>
        </div>
      </section>
    </>
  );
}
