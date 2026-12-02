// Build a check run: Draft BL values vs source documents and SI, per field and container.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DocType, MatchRule, SiStatus, SrcStatus } from '../shared/domain';
import { DOC_LABEL } from '../shared/domain';
import { DEFAULT_RULE, alnum, blank, parseNumber, valuesMatch } from './compare';
import type { Extraction } from './extract';

type Field = { field_key: string; field_label: string; source_doc: DocType; level: string; check_vs_si: boolean; match_rule: MatchRule; tolerance: number | null; active: boolean };
type Doc = { id: string; doc_type: DocType; file_name: string; extraction: Extraction | null };
type Index = { present: boolean; docId: string | null; label: string; shipment: Record<string, string | null>; containers: Map<string, Record<string, string | null>> };

/** Merge every document of one type: first non-blank value wins. */
function indexDocs(docs: Doc[], label: string): Index {
  const idx: Index = { present: docs.length > 0, docId: docs[0]?.id ?? null, label, shipment: {}, containers: new Map() };
  for (const d of docs) {
    const x = d.extraction;
    if (!x) continue;
    for (const [k, v] of Object.entries(x.shipment ?? {})) if (blank(idx.shipment[k]) && !blank(v)) idx.shipment[k] = v;
    for (const c of x.containers ?? []) {
      const key = alnum(c.container_no ?? '');
      if (!key) continue;
      const cur = idx.containers.get(key) ?? {};
      for (const [k, v] of Object.entries(c.values ?? {})) if (blank(cur[k]) && !blank(v)) cur[k] = v;
      idx.containers.set(key, cur);
    }
  }
  return idx;
}

export async function runCheck(db: SupabaseClient, shipmentId: string, userId: string) {
  const { data: ship } = await db.from('shipments').select('id, status, consignee_code').eq('id', shipmentId).single();
  if (!ship) throw new Error('Shipment not found');
  const { data: fieldsRaw } = await db.from('field_map').select('*').eq('active', true).order('sl_no');
  const fields = (fieldsRaw ?? []) as Field[];
  const { data: docsRaw } = await db.from('documents').select('id, doc_type, file_name, extraction, extraction_status').eq('shipment_id', shipmentId).is('purged_at', null);
  const docs = (docsRaw ?? []) as (Doc & { extraction_status: string })[];
  const unread = docs.filter((d) => d.extraction_status !== 'done');
  if (unread.length) throw new Error(`Not read yet: ${unread.map((d) => d.file_name).join(', ')}`);

  const of = (t: DocType) => docs.filter((d) => d.doc_type === t);
  const drafts = of('draft_bl');
  if (!drafts.length) throw new Error('Add the Draft BL first');

  // ----- Draft BL: containers and values -----
  const bl = indexDocs(drafts, 'Draft BL');
  const containerOrder: string[] = [];
  for (const d of drafts) for (const c of d.extraction?.containers ?? []) {
    const k = alnum(c.container_no ?? '');
    if (k && !containerOrder.includes(k)) containerOrder.push(k);
  }
  const displayNo = new Map<string, string>();
  for (const d of drafts) for (const c of d.extraction?.containers ?? []) if (c.container_no) displayNo.set(alnum(c.container_no), c.container_no.trim().toUpperCase());

  // containers table (never deleted: older runs keep their references)
  if (containerOrder.length) {
    await db.from('containers').upsert(
      containerOrder.map((k, i) => ({ shipment_id: shipmentId, container_no: displayNo.get(k)!, seq: i + 1 })),
      { onConflict: 'shipment_id,container_no', ignoreDuplicates: true },
    );
  }
  const { data: contRows } = await db.from('containers').select('id, container_no').eq('shipment_id', shipmentId);
  const contId = new Map((contRows ?? []).map((c) => [alnum(c.container_no), c.id as string]));

  // ----- sources -----
  const sources = new Map<DocType, Index>();
  const srcFor = (t: DocType): Index => {
    if (!sources.has(t)) {
      const idx = indexDocs(of(t), DOC_LABEL[t]);
      sources.set(t, idx);
    }
    return sources.get(t)!;
  };
  // Address master stands in when no "Addresses for BL" document is uploaded.
  if (!of('addresses_for_bl').length && ship.consignee_code) {
    const { data: am } = await db.from('address_master').select('*').eq('consignee_code', ship.consignee_code).maybeSingle();
    if (am) {
      sources.set('addresses_for_bl', {
        present: true,
        docId: null,
        label: 'Address master',
        shipment: { consignee_details: am.consignee_details || am.consignee_name, notify_details: am.notify_details, notify2_details: am.notify2_details, delivery_address: am.delivery_address },
        containers: new Map(),
      });
    }
  }
  const si = indexDocs(of('shipping_instruction'), 'SI');

  const rows: Record<string, unknown>[] = [];
  const rule = (f: Field): MatchRule => (f.match_rule === 'tbd' ? DEFAULT_RULE[f.field_key] ?? 'normalised' : f.match_rule);

  const judge = (f: Field, blVal: string | null, src: Index, srcVal: string | null | undefined, siVal: string | null | undefined, containerKey: string | null) => {
    let srcStatus: SrcStatus;
    let sourceValue: string | null;
    if (!src.present) {
      srcStatus = 'no_source';
      sourceValue = null;
    } else if (blank(srcVal)) {
      srcStatus = 'no_source';
      sourceValue = `Not found in ${src.label}`;
    } else {
      srcStatus = valuesMatch(rule(f), f.field_key, blVal, String(srcVal), f.tolerance) ? 'match' : 'mismatch';
      sourceValue = String(srcVal);
    }
    let siStatus: SiStatus = 'na';
    if (f.check_vs_si) {
      if (!si.present || blank(siVal)) siStatus = 'no_source';
      else siStatus = valuesMatch(rule(f), f.field_key, blVal, String(siVal), f.tolerance) ? 'match' : 'differs';
    }
    rows.push({
      container_id: containerKey ? contId.get(containerKey) ?? null : null,
      field_key: f.field_key,
      bl_value: blank(blVal) ? null : blVal,
      source_value: sourceValue,
      source_document_id: src.docId,
      src_status: srcStatus,
      si_value: blank(siVal) ? null : String(siVal),
      si_status: siStatus,
    });
  };

  for (const f of fields) {
    const k = f.field_key;
    const src = srcFor(f.source_doc);
    const perContainerSrc = src.containers.size > 0;

    if (f.level === 'container' && containerOrder.length) {
      const numeric = rule(f) === 'number_tolerance';
      if (!perContainerSrc && containerOrder.length > 1 && numeric) {
        // Source only has a total: compare the sum of the BL's container values with it.
        const nums = containerOrder.map((c) => parseNumber(String(bl.containers.get(c)?.[k] ?? '')));
        const sum = nums.every((n) => n !== null) ? nums.reduce((a, b) => a! + b!, 0)! : null;
        judge(f, sum === null ? null : `${Math.round(sum * 1000) / 1000} (sum of ${containerOrder.length} containers)`, src, src.shipment[k], si.shipment[k], null);
        continue;
      }
      for (const c of containerOrder) {
        const blVal = bl.containers.get(c)?.[k] ?? (containerOrder.length === 1 ? bl.shipment[k] : null) ?? (k === 'container_no' ? displayNo.get(c) ?? null : null);
        const srcVal = perContainerSrc ? src.containers.get(c)?.[k] : containerOrder.length === 1 ? src.shipment[k] : null;
        const siVal = si.containers.size ? si.containers.get(c)?.[k] : containerOrder.length === 1 ? si.shipment[k] : null;
        judge(f, blVal ?? null, src.present && perContainerSrc && !src.containers.has(c) ? { ...src, label: `${src.label} (container not listed)` } : src, srcVal, siVal, c);
      }
      continue;
    }

    // Shipment level: one row, or one per Draft BL mail if the mails disagree.
    const perDoc = drafts.map((d) => ({
      value: d.extraction?.shipment?.[k] ?? null,
      container: alnum(d.extraction?.containers?.[0]?.container_no ?? '') || null,
    }));
    const distinct = new Set(perDoc.filter((p) => !blank(p.value)).map((p) => alnum(String(p.value))));
    if (distinct.size <= 1) judge(f, bl.shipment[k] ?? null, src, src.shipment[k], si.shipment[k], null);
    else for (const p of perDoc) judge(f, p.value, src, src.shipment[k], si.shipment[k], p.container);
  }

  // ----- save run -----
  const { data: last } = await db.from('check_runs').select('run_no').eq('shipment_id', shipmentId).order('run_no', { ascending: false }).limit(1).maybeSingle();
  const count = (fn: (r: Record<string, unknown>) => boolean) => rows.filter(fn).length;
  const { data: run, error } = await db
    .from('check_runs')
    .insert({
      shipment_id: shipmentId,
      run_no: (last?.run_no ?? 0) + 1,
      run_by: userId,
      total_fields: rows.length,
      matched: count((r) => r.src_status === 'match'),
      mismatched: count((r) => r.src_status === 'mismatch'),
      si_differs: count((r) => r.si_status === 'differs'),
      no_source: count((r) => r.src_status === 'no_source'),
    })
    .select('id, run_no, total_fields, mismatched')
    .single();
  if (error) throw new Error(error.message);
  const { error: e2 } = await db.from('field_checks').insert(rows.map((r) => ({ ...r, check_run_id: run.id })));
  if (e2) throw new Error(e2.message);
  if (ship.status !== 'approved') await db.from('shipments').update({ status: 'ready_for_review' }).eq('id', shipmentId);
  await db.from('audit_log').insert({ actor: userId, shipment_id: shipmentId, action: 'check_run', detail: { run_no: run.run_no, fields: run.total_fields, mismatched: run.mismatched } });
  return run;
}
