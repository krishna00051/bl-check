import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { AppRole } from '../../shared/domain';

export type Profile = { id: string; email: string; full_name: string; role: AppRole; active: boolean };
type AuthState = { session: Session | null; profile: Profile | null; loading: boolean; canEdit: boolean; isAdmin: boolean };

const Ctx = createContext<AuthState>({ session: null, profile: null, loading: true, canEdit: false, isAdmin: false });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let live = true;
    if (!session) {
      setProfile(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    supabase
      .from('profiles')
      .select('id, email, full_name, role, active')
      .eq('id', session.user.id)
      .single()
      .then(({ data }) => {
        if (!live) return;
        setProfile((data as Profile) ?? null);
        setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [session?.user.id]);

  const role = profile?.active ? profile.role : null;
  return (
    <Ctx.Provider value={{ session, profile, loading, canEdit: role === 'admin' || role === 'logistics', isAdmin: role === 'admin' }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);
