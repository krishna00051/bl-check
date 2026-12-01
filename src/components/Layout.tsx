import { NavLink, Outlet } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';

const icon = (d: ReactNode) => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);
const I = {
  dash: icon(<><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></>),
  plus: icon(<><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M12 8v8M8 12h8" /></>),
  map: icon(<><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></>),
  book: icon(<><path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z" /><circle cx="12" cy="10" r="2.5" /><path d="M8.5 16c.8-1.6 2-2.4 3.5-2.4s2.7.8 3.5 2.4" /></>),
};

function Item({ to, children, end }: { to: string; children: ReactNode; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm ${isActive ? 'bg-brand font-semibold text-white' : 'text-nav-text hover:bg-white/5'}`
      }
    >
      {children}
    </NavLink>
  );
}

export default function Layout() {
  const { profile, canEdit } = useAuth();
  return (
    <div className="flex min-h-screen flex-wrap">
      <nav aria-label="Main" className="flex shrink-0 grow basis-56 flex-col gap-1 bg-nav px-4 py-6 md:max-w-60 md:grow-0">
        <div className="flex items-center gap-2.5 px-2 pb-6">
          <div className="flex size-9 items-center justify-center rounded-lg bg-white font-bold text-brand">BL</div>
          <div className="flex flex-col">
            <span className="font-bold text-white">BL Check</span>
            <span className="text-xs text-nav-muted">Crescent Foundry · Logistics</span>
          </div>
        </div>
        <Item to="/" end>{I.dash}Dashboard</Item>
        {canEdit && <Item to="/new">{I.plus}New BL check</Item>}
        <div className="px-3 pt-5 pb-1.5 text-[11px] tracking-widest text-nav-muted">SETUP</div>
        <Item to="/admin/field-map">{I.map}Field map &amp; rules</Item>
        <Item to="/admin/masters">{I.book}Masters &amp; users</Item>
        <div className="grow" />
        <div className="flex flex-col gap-0.5 border-t border-indigo-900 px-3 pt-4">
          <span className="text-sm font-semibold text-white">{profile?.full_name || profile?.email}</span>
          <span className="text-xs capitalize text-nav-muted">{profile?.role}</span>
          <button type="button" onClick={() => supabase.auth.signOut()} className="mt-2 self-start text-xs text-nav-muted hover:text-white">
            Sign out
          </button>
        </div>
      </nav>
      <main className="min-w-0 flex-[999_1_560px] px-6 py-8 lg:px-10">
        <div className="mx-auto flex max-w-7xl flex-col gap-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
