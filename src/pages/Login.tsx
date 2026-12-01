import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { ErrorNote } from '../components/ui';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function signIn(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setError(error.message === 'Invalid login credentials' ? 'Email or password is incorrect' : error.message);
    setBusy(false);
  }

  async function forgot() {
    setError(null);
    if (!email.trim()) return setError('Enter your work email first');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/reset` });
    if (error) setError(error.message);
    else setInfo('If the account exists, a reset link has been sent to your email.');
  }

  return (
    <div className="flex min-h-screen flex-wrap">
      <section className="flex flex-[1_1_420px] flex-col justify-between gap-8 bg-nav p-10 text-indigo-100 lg:p-14">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-white font-bold text-brand">BL</div>
          <span className="text-lg font-bold text-white">BL Check · Crescent Foundry</span>
        </div>
        <div className="flex max-w-md flex-col gap-4">
          <h1 className="text-4xl leading-tight font-bold text-white">Every Draft BL checked field by field, before anyone approves it.</h1>
          <p className="text-indigo-200">23 fields · 5 source documents + SI · single-mail and container-wise drafts.</p>
        </div>
        <span className="text-xs text-nav-muted">Logistics · Export · IT, Automation &amp; Digitalization</span>
      </section>
      <section className="flex flex-[1_1_420px] items-center justify-center p-10">
        <form onSubmit={signIn} className="card flex w-full max-w-sm flex-col gap-4 p-8">
          <h2 className="text-2xl font-bold">Sign in</h2>
          <label className="label">
            Work email
            <input className="input h-11" type="email" autoComplete="username" required placeholder="name@crescentfoundry.in" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="label">
            Password
            <input className="input h-11" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <ErrorNote error={error} />
          {info && <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand-ink">{info}</div>}
          <button className="btn-primary h-11" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <button type="button" onClick={forgot} className="text-sm text-brand hover:text-brand-dark">Forgot password?</button>
          <p className="text-center text-xs text-muted">Accounts are created by IT. Only @crescentfoundry.in addresses.</p>
        </form>
      </section>
    </div>
  );
}
