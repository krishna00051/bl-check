import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { ErrorNote } from '../components/ui';

/** Landing page for the password-reset email link (Supabase signs the user in via the link). */
export default function ResetPassword() {
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 10) return setError('Use at least 10 characters');
    if (pw !== pw2) return setError('Passwords do not match');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(error.message);
    nav('/', { replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={save} className="card flex w-full max-w-sm flex-col gap-4 p-8">
        <h1 className="text-2xl font-bold">Set a new password</h1>
        <label className="label">New password<input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <label className="label">Repeat password<input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
        <ErrorNote error={error} />
        <button className="btn-primary" disabled={busy}>Save password</button>
      </form>
    </div>
  );
}
