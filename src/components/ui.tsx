import type { ReactNode } from 'react';
import { STATUS_LABEL, type ShipmentStatus, type SiStatus, type SrcStatus } from '../../shared/domain';

const PILL = {
  indigo: 'bg-brand-soft text-brand-ink',
  green: 'bg-emerald-50 text-emerald-700',
  orange: 'bg-orange-50 text-orange-700',
  violet: 'bg-violet-50 text-violet-700',
  slate: 'bg-slate-100 text-slate-600',
} as const;

export function Pill({ tone, children }: { tone: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL[tone]}`}>{children}</span>;
}

const STATUS_TONE: Record<ShipmentStatus, keyof typeof PILL> = {
  awaiting_docs: 'slate',
  ready_for_review: 'indigo',
  queried: 'orange',
  approved: 'green',
};
export const StatusPill = ({ status }: { status: ShipmentStatus }) => <Pill tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Pill>;

export function SrcPill({ s, accepted }: { s: SrcStatus; accepted?: boolean }) {
  if (accepted) return <Pill tone="violet">Accepted</Pill>;
  if (s === 'match') return <Pill tone="green">Match</Pill>;
  if (s === 'mismatch') return <Pill tone="orange">Mismatch</Pill>;
  return <Pill tone="slate">No source</Pill>;
}
export function SiPill({ s }: { s: SiStatus }) {
  if (s === 'match') return <Pill tone="green">Match</Pill>;
  if (s === 'differs') return <Pill tone="violet">Differs</Pill>;
  if (s === 'no_source') return <Pill tone="slate">No SI</Pill>;
  return <span className="text-xs text-slate-400">—</span>;
}

export function PageHeader({ title, subtitle, back, actions }: { title: ReactNode; subtitle?: ReactNode; back?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        {back}
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function ErrorNote({ error }: { error?: string | null }) {
  if (!error) return null;
  return <div className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-800">{error}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-5 py-10 text-center text-sm text-muted">{children}</div>;
}

export function Stat({ label, value, tone, note }: { label: string; value: ReactNode; tone?: string; note?: string }) {
  return (
    <div className="card flex flex-col gap-1 px-5 py-4">
      <span className="text-sm text-muted">{label}</span>
      <span className={`text-3xl font-bold ${tone ?? ''}`}>{value}</span>
      {note && <span className="text-xs text-muted">{note}</span>}
    </div>
  );
}

export function Spinner() {
  return <div className="p-10 text-center text-sm text-muted">Loading…</div>;
}
