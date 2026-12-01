import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ErrorNote, PageHeader, Spinner } from '../components/ui';
import { DOC_LABEL, DOC_TYPES, RULE_LABEL, type DocType, type MatchRule } from '../../shared/domain';

type F = { field_key: string; sl_no: number; field_label: string; source_doc: DocType; level: string; check_vs_si: boolean; match_rule: MatchRule; tolerance: number | null };

export default function FieldMap() {
  const { isAdmin, profile } = useAuth();
  const [rows, setRows] = useState<F[] | null>(null);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    supabase.from('field_map').select('field_key, sl_no, field_label, source_doc, level, check_vs_si, match_rule, tolerance').order('sl_no').then(({ data }) => setRows((data as F[]) ?? []));
  }, []);

  function edit(k: string, patch: Partial<F>) {
    setRows((rs) => rs!.map((r) => (r.field_key === k ? { ...r, ...patch } : r)));
    setDirty((d) => new Set(d).add(k));
    setSaved(false);
  }

  async function save() {
    setError(null);
    for (const r of rows!.filter((r) => dirty.has(r.field_key))) {
      const { error } = await supabase
        .from('field_map')
        .update({ source_doc: r.source_doc, level: r.level, check_vs_si: r.check_vs_si, match_rule: r.match_rule, tolerance: r.tolerance, updated_by: profile!.id, updated_at: new Date().toISOString() })
        .eq('field_key', r.field_key);
      if (error) return setError(`${r.field_label}: ${error.message}`);
    }
    await supabase.from('audit_log').insert({ actor: profile!.id, action: 'field_map_changed', detail: { fields: [...dirty] } });
    setDirty(new Set());
    setSaved(true);
  }

  if (!rows) return <Spinner />;
  const counts = DOC_TYPES.map((t) => [t, rows.filter((r) => r.source_doc === t).length] as const).filter(([, n]) => n);

  return (
    <>
      <PageHeader
        title="Field map & matching rules"
        subtitle="Seeded from the BL APPROVAL AUTOMATION checklist, Logistics (22 Sep 2026). Only admins can change it; every change is logged."
        actions={isAdmin && <button type="button" className="btn-primary" disabled={!dirty.size} onClick={save}>{saved ? 'Saved' : `Save changes${dirty.size ? ` (${dirty.size})` : ''}`}</button>}
      />
      <ErrorNote error={error} />
      <div className="flex flex-wrap gap-2 text-xs">
        {counts.map(([t, n]) => <span key={t} className="rounded-full border border-line bg-white px-2.5 py-1">{DOC_LABEL[t]} · {n}</span>)}
        <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-violet-800">SI · second check where ticked</span>
      </div>
      <section className="card overflow-x-auto">
        <table className="w-full min-w-[960px]">
          <thead className="bg-page">
            <tr><th className="th pl-5">#</th><th className="th">Draft BL field</th><th className="th">Source of truth</th><th className="th">Level</th><th className="th">Also check vs SI</th><th className="th">Match rule</th><th className="th pr-5">Tolerance</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.field_key} className="border-t border-slate-100">
                <td className="td pl-5 text-muted">{r.sl_no}</td>
                <td className="td font-semibold">{r.field_label}</td>
                <td className="td">
                  <select className="input h-9" disabled={!isAdmin} value={r.source_doc} onChange={(e) => edit(r.field_key, { source_doc: e.target.value as DocType })}>
                    {DOC_TYPES.filter((t) => t !== 'draft_bl').map((t) => <option key={t} value={t}>{DOC_LABEL[t]}</option>)}
                  </select>
                </td>
                <td className="td">
                  <select className="input h-9" disabled={!isAdmin} value={r.level} onChange={(e) => edit(r.field_key, { level: e.target.value })}>
                    <option value="shipment">Shipment</option><option value="container">Container</option>
                  </select>
                </td>
                <td className="td"><input type="checkbox" className="size-4" disabled={!isAdmin} checked={r.check_vs_si} onChange={(e) => edit(r.field_key, { check_vs_si: e.target.checked })} aria-label="Also check vs SI" /></td>
                <td className="td">
                  <select className="input h-9" disabled={!isAdmin} value={r.match_rule} onChange={(e) => edit(r.field_key, { match_rule: e.target.value as MatchRule })}>
                    {Object.entries(RULE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td className="td pr-5">
                  <input className="input h-9 w-24" type="number" step="any" disabled={!isAdmin || r.match_rule !== 'number_tolerance'} value={r.tolerance ?? ''} onChange={(e) => edit(r.field_key, { tolerance: e.target.value === '' ? null : Number(e.target.value) })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-muted">Shipment = same value on every container's BL · Container = checked per container. Package quantity and weights are mapped to the Packing list (proposed; the checklist lists Custom invoice).</p>
    </>
  );
}
