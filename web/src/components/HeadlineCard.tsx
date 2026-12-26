import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** The two bright cards on Home. Gradients appear only here, on Connect and on the menu marker. */
export function HeadlineCard(props: { tone: 1 | 2; label: string; icon: LucideIcon; value: ReactNode; sub?: ReactNode }) {
  const Icon = props.icon;
  return (
    <section className={`print-card rounded-card p-card text-white ${props.tone === 1 ? 'bg-headline1' : 'bg-headline2'}`}>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-white/85">{props.label}</h2>
        <span className="rounded-full bg-white/15 p-2">
          <Icon size={18} aria-hidden />
        </span>
      </div>
      <div className="mt-3 text-4xl font-bold leading-tight">{props.value}</div>
      {props.sub && <div className="mt-1 text-sm text-white/85">{props.sub}</div>}
    </section>
  );
}
