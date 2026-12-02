import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorNote, PageHeader, Pill } from '../components/ui';
import type { AppRole } from '../../shared/domain';

type Cha = { id: string; name: string; email: string; cc_emails: string[]; active: boolean };
type Addr = { id: string; consignee_code: string; consignee_name: string; consignee_details: string; notify_details: string; notify2_details: string; delivery_address: string; active: boolean };
type User = { id: string; email: string; full_name: string; role: AppRole; active: boolean };

const TABS = ['CHAs', 'Address master', 'Users', 'System'] as const;

export default function Masters() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('CHAs');
  return (
    <>
      <PageHeader title="Masters & users" subtitle="Reference data used by every check. Admins edit; everyone can view." />
      <div role="tablist" className="flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-11 border-b-[3px] px-4 text-sm ${tab === t ? 'border-brand font-bold' : 'border-transparent text-muted'}`}>{t}</button>
        ))}
      </div>
      {tab === 'CHAs' && <Chas />}
      {tab === 'Address master' && <Addresses />}
      {tab === 'Users' && <Users />}
      {tab === 'System' && <System />}
    </>
  );
}

function Chas() {
  const { isAdmin } = useAuth();
  const [rows, setRows] = useState<Cha[]>([]);
  const [f, setF] = useState({ name: '', email: '', cc: '' });
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => supabase.from('chas').select('*').order('name').then(({ data }) => setRows((data as Cha[]) ?? [])), []);
  useEffect(() => { load(); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from('chas').insert({ name: f.name.trim(), email: f.email.trim(), cc_emails: f.cc.split(/[,;\s]+/).filter(Boolean) });
    if (error) return setError(error.message);
    setF({ name: '', email: '', cc: '' });
    load();
  }
  const toggle = async (c: Cha) => { await supabase.from('chas').update({ active: !c.active }).eq('id', c.id); load(); };

  return (
    <section className="card">
      {isAdmin && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-3 border-b border-line p-5">
          <label className="label flex-[1_1_180px]">CHA name<input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="label flex-[1_1_220px]">Email (To)<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="label flex-[2_1_260px]">Cc (comma-separated)<input className="input" value={f.cc} onChange={(e) => setF({ ...f, cc: e.target.value })} /></label>
          <button className="btn-primary">Add CHA</button>
          <div className="basis-full"><ErrorNote error={error} /></div>
        </form>
      )}
      <table className="w-full">
        <thead className="bg-page"><tr><th className="th pl-5">Name</th><th className="th">Email</th><th className="th">Cc</th><th className="th">Status</th><th className="th pr-5" /></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-t border-slate-100">
              <td className="td pl-5 font-semibold">{c.name}</td><td className="td">{c.email}</td><td className="td text-muted">{c.cc_emails.join(', ') || '—'}</td>
              <td className="td">{c.active ? <Pill tone="green">Active</Pill> : <Pill tone="slate">Inactive</Pill>}</td>
              <td className="td pr-5 text-right">{isAdmin && <button className="text-sm text-brand" onClick={() => toggle(c)}>{c.active ? 'Deactivate' : 'Activate'}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const EMPTY_ADDR = { consignee_code: '', consignee_name: '', consignee_details: '', notify_details: '', notify2_details: '', delivery_address: '' };

function Addresses() {
  const { isAdmin, profile } = useAuth();
  const [rows, setRows] = useState<Addr[]>([]);
  const [f, setF] = useState(EMPTY_ADDR);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => supabase.from('address_master').select('*').order('consignee_name').then(({ data }) => setRows((data as Addr[]) ?? [])), []);
  useEffect(() => { load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const payload = { ...f, consignee_code: f.consignee_code.trim().toUpperCase(), updated_by: profile!.id, updated_at: new Date().toISOString() };
    const { error } = editing ? await supabase.from('address_master').update(payload).eq('id', editing) : await supabase.from('address_master').insert(payload);
    if (error) return setError(error.message);
    setF(EMPTY_ADDR);
    setEditing(null);
    load();
  }

  const area = (k: keyof typeof EMPTY_ADDR, label: string) => (
    <label className="label">{label}<textarea rows={3} className="input h-auto py-2" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );

  return (
    <div className="flex flex-col gap-4">
      {isAdmin && (
        <form onSubmit={save} className="card grid gap-3 p-5 md:grid-cols-2">
          <h2 className="font-bold md:col-span-2">{editing ? 'Edit consignee' : 'Add consignee'}</h2>
          <label className="label">Consignee code<input className="input font-mono" required value={f.consignee_code} onChange={(e) => setF({ ...f, consignee_code: e.target.value })} /></label>
          <label className="label">Consignee name<input className="input" required value={f.consignee_name} onChange={(e) => setF({ ...f, consignee_name: e.target.value })} /></label>
          {area('consignee_details', 'Consignee details (as on BL)')}
          {area('notify_details', 'Notify details')}
          {area('notify2_details', '2nd notify details')}
          {area('delivery_address', 'Delivery address')}
          <div className="md:col-span-2"><ErrorNote error={error} /></div>
          <div className="flex justify-end gap-2 md:col-span-2">
            {editing && <button type="button" className="btn-secondary" onClick={() => { setEditing(null); setF(EMPTY_ADDR); }}>Cancel</button>}
            <button className="btn-primary">{editing ? 'Save' : 'Add consignee'}</button>
          </div>
        </form>
      )}
      <section className="card overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead className="bg-page"><tr><th className="th pl-5">Code</th><th className="th">Consignee</th><th className="th">Notify</th><th className="th">Delivery address</th><th className="th pr-5" /></tr></thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-t border-slate-100">
                <td className="td pl-5 font-mono">{a.consignee_code}</td>
                <td className="td whitespace-pre-line"><b>{a.consignee_name}</b>{a.consignee_details && `\n${a.consignee_details}`}</td>
                <td className="td whitespace-pre-line">{a.notify_details || '—'}</td>
                <td className="td whitespace-pre-line">{a.delivery_address || '—'}</td>
                <td className="td pr-5 text-right">{isAdmin && <button className="text-sm text-brand" onClick={() => { setEditing(a.id); setF({ consignee_code: a.consignee_code, consignee_name: a.consignee_name, consignee_details: a.consignee_details, notify_details: a.notify_details, notify2_details: a.notify2_details, delivery_address: a.delivery_address }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="p-5 text-sm text-muted">No consignees yet.</p>}
      </section>
    </div>
  );
}

function Users() {
  const { isAdmin, profile } = useAuth();
  const [rows, setRows] = useState<User[]>([]);
  const [f, setF] = useState({ email: '', full_name: '', role: 'logistics' as AppRole, password: '' });
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const load = useCallback(() => supabase.from('profiles').select('id, email, full_name, role, active').order('full_name').then(({ data }) => setRows((data as User[]) ?? [])), []);
  useEffect(() => { load(); }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api('/api/admin/users', { method: 'POST', body: JSON.stringify(f) });
      setInfo(`Account created for ${f.email}. Share the temporary password privately; they can change it with “Forgot password”.`);
      setF({ email: '', full_name: '', role: 'logistics', password: '' });
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function update(u: User, patch: Partial<User>) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', u.id);
    if (error) setError(error.message);
    load();
  }

  return (
    <section className="card">
      {isAdmin && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-3 border-b border-line p-5">
          <label className="label flex-[1_1_220px]">Work email<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="label flex-[1_1_180px]">Full name<input className="input" required value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></label>
          <label className="label">Role<select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as AppRole })}><option value="logistics">Logistics</option><option value="viewer">Viewer</option><option value="admin">Admin</option></select></label>
          <label className="label flex-[1_1_180px]">Temporary password<input className="input" type="text" autoComplete="off" minLength={10} required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          <button className="btn-primary">Create user</button>
          <div className="flex basis-full flex-col gap-2"><ErrorNote error={error} />{info && <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand-ink">{info}</div>}</div>
        </form>
      )}
      <table className="w-full">
        <thead className="bg-page"><tr><th className="th pl-5">Name</th><th className="th">Email</th><th className="th">Role</th><th className="th">Status</th><th className="th pr-5" /></tr></thead>
        <tbody>
          {rows.map((u) => (
            <tr key={u.id} className="border-t border-slate-100">
              <td className="td pl-5 font-semibold">{u.full_name || '—'}</td><td className="td">{u.email}</td>
              <td className="td">
                {isAdmin && u.id !== profile?.id ? (
                  <select className="input h-9 w-auto" value={u.role} onChange={(e) => update(u, { role: e.target.value as AppRole })}><option value="logistics">Logistics</option><option value="viewer">Viewer</option><option value="admin">Admin</option></select>
                ) : <span className="capitalize">{u.role}</span>}
              </td>
              <td className="td">{u.active ? <Pill tone="green">Active</Pill> : <Pill tone="slate">Disabled</Pill>}</td>
              <td className="td pr-5 text-right">{isAdmin && u.id !== profile?.id && <button className="text-sm text-brand" onClick={() => update(u, { active: !u.active })}>{u.active ? 'Disable' : 'Enable'}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

type SysCheck = { name: string; ok: boolean; detail: string };

function System() {
  const { isAdmin } = useAuth();
  const [checks, setChecks] = useState<SysCheck[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ checks: SysCheck[] }>('/api/admin/selftest');
      setChecks(r.checks);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!isAdmin) return <ErrorNote error="Admin only." />;
  return (
    <section className="card flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold">System check</h2>
          <p className="text-sm text-muted">Tests the database, file storage and Claude API key. Uses no AI tokens.</p>
        </div>
        <button type="button" className="btn-primary" onClick={run} disabled={busy}>{busy ? 'Checking…' : 'Run system check'}</button>
      </div>
      <ErrorNote error={error} />
      {checks && (
        <div className="flex flex-col divide-y divide-slate-100 rounded-lg border border-line">
          {checks.map((c) => (
            <div key={c.name} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              {c.ok ? <Pill tone="green">OK</Pill> : <Pill tone="orange">Failed</Pill>}
              <span className="w-48 font-semibold">{c.name}</span>
              <span className="text-muted">{c.detail}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
