import { Ban, Inbox, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** "No data yet": say what to do next (DASHBOARD_PLAN section 4). */
export function EmptyState(props: { title: string; text?: ReactNode; icon?: LucideIcon; action?: { label: string; to: string } }) {
  const Icon = props.icon ?? Inbox;
  return (
    <div className="flex flex-col items-center gap-2 rounded-card border border-dashed border-line px-6 py-10 text-center">
      <Icon size={28} className="text-muted" aria-hidden />
      <p className="font-semibold">{props.title}</p>
      {props.text && <p className="max-w-md text-sm text-muted">{props.text}</p>}
      {props.action && (
        <Link to={props.action.to} className="btn mt-2">
          {props.action.label}
        </Link>
      )}
    </div>
  );
}

/** "Not supported by the car": say so and link to Compatibility. Never show 0. */
export function NotSupported(props: { what: string }) {
  return (
    <EmptyState
      icon={Ban}
      title={`Your car does not report ${props.what}`}
      text="The compatibility check found no reading for this."
      action={{ label: 'See compatibility', to: '/system/compatibility' }}
    />
  );
}

export function Loading() {
  return <p className="px-1 py-6 text-sm text-muted">Loading…</p>;
}
