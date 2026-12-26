import { ArrowDownRight, ArrowUpRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { changeText } from './format';

export function StatCard(props: {
  label: string;
  value: ReactNode;
  unit?: string;
  icon?: LucideIcon;
  /** Change from last month in percent; hidden when null. */
  changePct?: number | null;
  /** For costs a rise is bad news; the arrow shows direction only, never colour. */
  note?: ReactNode;
  dim?: boolean;
}) {
  const change = changeText(props.changePct ?? null);
  const Icon = props.icon;
  const up = (props.changePct ?? 0) > 0;
  return (
    <section className={`print-card card ${props.dim ? 'opacity-60' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-muted">{props.label}</h2>
        {Icon && <Icon size={18} className="text-muted" aria-hidden />}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-bold">{props.value}</span>
        {props.unit && <span className="text-sm text-muted">{props.unit}</span>}
      </div>
      {(change || props.note) && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          {change && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-page px-1.5 py-0.5 text-ink" title="Change from the same days last month">
              {up ? <ArrowUpRight size={14} aria-hidden /> : <ArrowDownRight size={14} aria-hidden />}
              {change}
              <span className="sr-only"> from last month</span>
            </span>
          )}
          {change && <span>vs last month</span>}
          {props.note}
        </div>
      )}
    </section>
  );
}
