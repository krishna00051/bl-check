import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ACCEPTED_EXT, DOC_TYPES, type AppRole, type DocType } from '../shared/domain';
import { fileToBlocks } from './files';
import { extractWithClaude, type Extraction, type FieldDef } from './extract';
import { runCheck } from './check';

export interface Env {
  DOCS: R2Bucket;
  ASSETS: Fetcher;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ANTHROPIC_API_KEY?: string;
  RETENTION_BACKSTOP_DAYS?: string;
  MAX_UPLOAD_MB?: string;
  CLAUDE_MODEL?: string;
}

type User = { id: string; email: string; role: AppRole };

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

function admin(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Verify the Supabase session token and load the user's role. */
async function authenticate(req: Request, db: SupabaseClient): Promise<User> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Not signed in');
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Session expired. Please sign in again.');
  const { data: p } = await db.from('profiles').select('role, active, email').eq('id', data.user.id).single();
  if (!p || !p.active) throw new HttpError(403, 'Your account is not active');
  return { id: data.user.id, email: p.email, role: p.role as AppRole };
}

const canEdit = (u: User) => u.role === 'admin' || u.role === 'logistics';
function requireEdit(u: User) {
  if (!canEdit(u)) throw new HttpError(403, 'You have view-only access');
}
function requireAdmin(u: User) {
  if (u.role !== 'admin') throw new HttpError(403, 'Admin only');
}

async function sha256Hex(buf: ArrayBuffer) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const safeName = (n: string) => n.replace(/[^\w.\- ]+/g, '_').slice(-120);

async function audit(db: SupabaseClient, actor: string | null, shipmentId: string | null, action: string, detail: object = {}) {
  await db.from('audit_log').insert({ actor, shipment_id: shipmentId, action, detail });
}

async function loadShipment(db: SupabaseClient, id: string) {
  const { data } = await db.from('shipments').select('id, status, invoice_no').eq('id', id).single();
  if (!data) throw new HttpError(404, 'Shipment not found');
  return data as { id: string; status: string; invoice_no: string };
}

// ---------- handlers ----------

async function uploadDocument(req: Request, env: Env, db: SupabaseClient, user: User, shipmentId: string) {
  requireEdit(user);
  const ship = await loadShipment(db, shipmentId);
  if (ship.status === 'approved') throw new HttpError(409, 'Shipment is approved and locked');

  const form = await req.formData();
  const file = form.get('file');
  const docType = String(form.get('doc_type') ?? '') as DocType;
  const containerNo = (form.get('container_no') as string | null)?.trim() || null;
  if (!(file instanceof File)) throw new HttpError(400, 'No file attached');
  if (!DOC_TYPES.includes(docType)) throw new HttpError(400, 'Unknown document type');
  const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.'));
  if (!ACCEPTED_EXT.includes(ext)) throw new HttpError(415, `File type ${ext} is not supported`);
  const maxBytes = Number(env.MAX_UPLOAD_MB ?? '25') * 1024 * 1024;
  if (file.size > maxBytes) throw new HttpError(413, `File is larger than ${env.MAX_UPLOAD_MB ?? 25} MB`);

  const buf = await file.arrayBuffer();
  const sha = await sha256Hex(buf);
  const key = `docs/${shipmentId}/${crypto.randomUUID()}/${safeName(file.name)}`;
  await env.DOCS.put(key, buf, {
    httpMetadata: { contentType: file.type || 'application/octet-stream' },
    customMetadata: { sha256: sha, shipment: shipmentId, uploadedBy: user.id, docType },
  });

  const { data, error } = await db
    .from('documents')
    .insert({
      shipment_id: shipmentId,
      doc_type: docType,
      container_no: containerNo,
      file_name: file.name,
      mime_type: file.type || 'application/octet-stream',
      size_bytes: file.size,
      sha256: sha,
      r2_key: key,
      uploaded_by: user.id,
    })
    .select('*')
    .single();
  if (error) {
    await env.DOCS.delete(key);
    throw new HttpError(500, error.message);
  }
  await audit(db, user.id, shipmentId, 'document_uploaded', { doc_type: docType, file: file.name, sha256: sha });
  return json(data, 201);
}

async function downloadDocument(env: Env, db: SupabaseClient, docId: string) {
  const { data: doc } = await db.from('documents').select('*').eq('id', docId).single();
  if (!doc) throw new HttpError(404, 'Document not found');
  if (doc.purged_at) throw new HttpError(410, `File was deleted on ${doc.purged_at.slice(0, 10)} under the 15-day retention rule`);
  const obj = await env.DOCS.get(doc.r2_key);
  if (!obj) throw new HttpError(410, 'File is no longer in storage');
  return new Response(obj.body, {
    headers: {
      'content-type': doc.mime_type,
      'content-disposition': `inline; filename="${safeName(doc.file_name)}"`,
      'cache-control': 'private, no-store',
    },
  });
}

async function deleteDocument(env: Env, db: SupabaseClient, user: User, docId: string) {
  requireEdit(user);
  const { data: doc } = await db.from('documents').select('*').eq('id', docId).single();
  if (!doc) throw new HttpError(404, 'Document not found');
  const ship = await loadShipment(db, doc.shipment_id);
  if (ship.status === 'approved') throw new HttpError(409, 'Shipment is approved and locked');
  await env.DOCS.delete(doc.r2_key);
  const { error } = await db.from('documents').delete().eq('id', docId);
  if (error) throw new HttpError(500, error.message);
  await audit(db, user.id, doc.shipment_id, 'document_removed', { doc_type: doc.doc_type, file: doc.file_name });
  return json({ ok: true });
}

async function createUser(req: Request, db: SupabaseClient, user: User) {
  requireAdmin(user);
  const body = (await req.json()) as { email?: string; full_name?: string; role?: AppRole; password?: string };
  const email = body.email?.trim().toLowerCase() ?? '';
  if (!email.endsWith('@crescentfoundry.in')) throw new HttpError(400, 'Only @crescentfoundry.in addresses');
  if (!body.password || body.password.length < 10) throw new HttpError(400, 'Temporary password must be at least 10 characters');
  const role: AppRole = body.role && ['admin', 'logistics', 'viewer'].includes(body.role) ? body.role : 'viewer';
  const { data, error } = await db.auth.admin.createUser({
    email,
    password: body.password,
    email_confirm: true,
    user_metadata: { full_name: body.full_name ?? '' },
    app_metadata: { role },
  });
  if (error) throw new HttpError(400, error.message);
  await audit(db, user.id, null, 'user_created', { email, role });
  return json({ id: data.user?.id }, 201);
}

// ---------- AI reading ----------

async function extractDocument(env: Env, db: SupabaseClient, user: User, docId: string) {
  requireEdit(user);
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(500, 'ANTHROPIC_API_KEY secret is not set on the Worker');
  const { data: doc } = await db.from('documents').select('*').eq('id', docId).single();
  if (!doc) throw new HttpError(404, 'Document not found');
  if (doc.purged_at) throw new HttpError(410, 'File was deleted under the retention rule');
  const { data: ship } = await db.from('shipments').select('id, invoice_no, consignee_name, status').eq('id', doc.shipment_id).single();
  if (!ship || ship.status === 'approved') throw new HttpError(409, 'Shipment is approved and locked');

  const obj = await env.DOCS.get(doc.r2_key);
  if (!obj) throw new HttpError(410, 'File is no longer in storage');
  await db.from('documents').update({ extraction_status: 'running', extraction_error: null }).eq('id', docId);

  try {
    const { data: fields } = await db.from('field_map').select('field_key, field_label, source_doc, level, active').order('sl_no');
    // Context from documents already read: consignee from the invoice, containers from the Draft BL.
    const { data: others } = await db.from('documents').select('doc_type, extraction').eq('shipment_id', doc.shipment_id).eq('extraction_status', 'done');
    const inv = others?.find((o) => o.doc_type === 'custom_invoice')?.extraction as Extraction | undefined;
    const containers = [...new Set((others ?? []).filter((o) => o.doc_type === 'draft_bl').flatMap((o) => ((o.extraction as Extraction)?.containers ?? []).map((c) => c.container_no)))];
    const blDoc = others?.find((o) => o.doc_type === 'draft_bl')?.extraction as Extraction | undefined;
    const firstLine = (v?: string | null) => v?.split('\n')[0]?.trim() || null;
    const consignee = ship.consignee_name || firstLine(inv?.shipment?.consignee_details) || null;
    // Hints to locate the right customer in multi-customer sheets (used to find the row, never as values).
    const hints = [
      blDoc?.shipment?.consignee_details ? `Consignee named on the Draft BL: ${firstLine(blDoc.shipment.consignee_details)}.` : '',
      blDoc?.shipment?.notify_details ? `Notify party named on the Draft BL: ${firstLine(blDoc.shipment.notify_details)}.` : '',
      blDoc?.shipment?.consignee_code || inv?.shipment?.consignee_code ? `Customer code: ${inv?.shipment?.consignee_code || blDoc?.shipment?.consignee_code}.` : '',
      blDoc?.shipment?.port_of_discharge ? `Port of discharge: ${blDoc.shipment.port_of_discharge}.` : '',
    ].filter(Boolean);

    // Keywords to narrow long multi-customer sheets: consignee/notify company names and the customer code.
    const keywords = [firstLine(blDoc?.shipment?.consignee_details), firstLine(blDoc?.shipment?.notify_details), consignee, blDoc?.shipment?.consignee_code?.split(',')[0], inv?.shipment?.consignee_code]
      .filter((k): k is string => !!k)
      .flatMap((k) => [k, k.split(/[\s(]/)[0]]);
    const { blocks, parts } = await fileToBlocks(doc.file_name, doc.mime_type, await obj.arrayBuffer(), 0, doc.doc_type === 'addresses_for_bl' ? keywords : []);
    if (!parts.length) throw new Error('Nothing readable in this file (unsupported format)');
    const extraction = await extractWithClaude({
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.CLAUDE_MODEL || 'claude-sonnet-5-5',
      docType: doc.doc_type as DocType,
      fileName: doc.file_name,
      blocks,
      parts,
      fields: (fields ?? []) as FieldDef[],
      context: { invoice_no: ship.invoice_no, consignee_name: consignee, containers, hints: doc.doc_type === 'addresses_for_bl' ? hints : [] },
    });
    await db.from('documents').update({ extraction_status: 'done', extraction, extraction_error: null }).eq('id', docId);
    await audit(db, user.id, doc.shipment_id, 'document_read', { file: doc.file_name, model: extraction.model, usage: extraction.usage });
    return json({ id: docId, status: 'done', containers: extraction.containers.length, notes: extraction.notes ?? '' });
  } catch (e) {
    const msg = (e as Error).message;
    await db.from('documents').update({ extraction_status: 'failed', extraction_error: msg }).eq('id', docId);
    throw new HttpError(502, `${doc.file_name}: ${msg}`);
  }
}

// ---------- retention ----------

/** Nightly: delete files 15 days after approval; backstop marks files the R2 lifecycle rule removed. */
export async function purgeExpired(env: Env) {
  const db = admin(env);
  const now = new Date();
  const backstopDays = Number(env.RETENTION_BACKSTOP_DAYS ?? '45');
  const backstop = new Date(now.getTime() - backstopDays * 86400_000).toISOString();
  let purged = 0;

  for (const filter of ['due', 'backstop'] as const) {
    for (;;) {
      let q = db.from('documents').select('id, r2_key, shipment_id').is('purged_at', null).limit(200);
      q = filter === 'due' ? q.lte('purge_after', now.toISOString()) : q.lte('uploaded_at', backstop);
      const { data, error } = await q;
      if (error) throw error;
      if (!data?.length) break;
      await env.DOCS.delete(data.map((d) => d.r2_key));
      const ids = data.map((d) => d.id);
      await db.from('documents').update({ purged_at: now.toISOString() }).in('id', ids);
      const byShipment = new Map<string, number>();
      data.forEach((d) => byShipment.set(d.shipment_id, (byShipment.get(d.shipment_id) ?? 0) + 1));
      for (const [sid, n] of byShipment) await audit(db, null, sid, 'documents_purged', { count: n, rule: filter });
      purged += data.length;
      if (data.length < 200) break;
    }
  }
  return purged;
}

// ---------- system check ----------

type Check = { name: string; ok: boolean; detail: string };

/** Admin-only health check of each dependency. The Claude check lists models only: no tokens are used. */
async function selfTest(env: Env, db: SupabaseClient): Promise<{ checks: Check[] }> {
  const checks: Check[] = [];
  const run = async (name: string, fn: () => Promise<string>) => {
    try {
      checks.push({ name, ok: true, detail: await fn() });
    } catch (e) {
      checks.push({ name, ok: false, detail: (e as Error).message });
    }
  };

  await run('Database (Supabase)', async () => {
    const { count, error } = await db.from('field_map').select('field_key', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    return `Connected · ${count} fields in field map`;
  });

  await run('File storage (R2)', async () => {
    const key = `selftest/${crypto.randomUUID()}`;
    await env.DOCS.put(key, 'ok');
    const got = await env.DOCS.get(key);
    await env.DOCS.delete(key);
    if ((await got?.text()) !== 'ok') throw new Error('Write/read mismatch');
    return 'Write, read and delete OK';
  });

  await run('Claude API key', async () => {
    if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY secret is not set on the Worker');
    const res = await fetch('https://api.anthropic.com/v1/models?limit=5', {
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    });
    if (res.status === 401) throw new Error('Key rejected by Anthropic (invalid or revoked)');
    if (!res.ok) throw new Error(`Anthropic API returned ${res.status}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    return `Key valid · ${body.data?.length ?? 0} models visible (no tokens used)`;
  });

  return { checks };
}

// ---------- router ----------

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;
  if (p === '/api/health') return json({ ok: true });
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    // Names only (never values), to diagnose secrets saved under a slightly different name or in Build settings.
    const seen = Object.keys(env).filter((k) => /SUPA|ANTHROP|KEY|SECRET/i.test(k));
    throw new HttpError(500, `Server is missing SUPABASE_SERVICE_ROLE_KEY. Secrets the Worker can see at runtime: ${seen.length ? seen.map((k) => `"${k}"`).join(', ') : 'none'}`);
  }

  const db = admin(env);
  const user = await authenticate(req, db);
  let r: RegExpMatchArray | null;

  if ((r = p.match(/^\/api\/shipments\/([\w-]+)\/documents$/)) && m === 'POST') return uploadDocument(req, env, db, user, r[1]);
  if ((r = p.match(/^\/api\/documents\/([\w-]+)\/file$/)) && m === 'GET') return downloadDocument(env, db, r[1]);
  if ((r = p.match(/^\/api\/documents\/([\w-]+)$/)) && m === 'DELETE') return deleteDocument(env, db, user, r[1]);
  if ((r = p.match(/^\/api\/documents\/([\w-]+)\/extract$/)) && m === 'POST') return extractDocument(env, db, user, r[1]);
  if ((r = p.match(/^\/api\/shipments\/([\w-]+)\/check$/)) && m === 'POST') {
    requireEdit(user);
    const ship = await loadShipment(db, r[1]);
    if (ship.status === 'approved') throw new HttpError(409, 'Shipment is approved and locked');
    try {
      return json(await runCheck(db, r[1], user.id));
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
  }
  if (p === '/api/admin/users' && m === 'POST') return createUser(req, db, user);
  if (p === '/api/admin/selftest' && m === 'GET') {
    requireAdmin(user);
    return json(await selfTest(env, db));
  }
  if (p === '/api/admin/purge' && m === 'POST') {
    requireAdmin(user);
    return json({ purged: await purgeExpired(env) });
  }
  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(req, env): Promise<Response> {
    try {
      return await route(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on the server' }, 500);
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(purgeExpired(env).then((n) => console.log(`retention: purged ${n} file(s)`)));
  },
} satisfies ExportedHandler<Env>;
