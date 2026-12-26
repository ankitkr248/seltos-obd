import { AlertTriangle, CheckCircle2, OctagonAlert } from 'lucide-react';

export type Status = 'good' | 'warn' | 'bad';

const META: Record<Status, { word: string; Icon: typeof CheckCircle2; cls: string }> = {
  good: { word: 'OK', Icon: CheckCircle2, cls: 'text-good border-good/50 bg-good/10' },
  warn: { word: 'Warning', Icon: AlertTriangle, cls: 'text-warn border-warn/50 bg-warn/10' },
  bad: { word: 'Critical', Icon: OctagonAlert, cls: 'text-bad border-bad/50 bg-bad/10' },
};

/** Status colours are only used here, always with an icon and a word (DASHBOARD_PLAN section 5). */
export function StatusBadge(props: { status: Status; word?: string; className?: string }) {
  const m = META[props.status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${m.cls} ${props.className ?? ''}`}>
      <m.Icon size={14} aria-hidden />
      {props.word ?? m.word}
    </span>
  );
}

export function statusFor(value: number | null | undefined, warnAt: number, badAt: number): Status | null {
  if (value === null || value === undefined) return null;
  return value >= badAt ? 'bad' : value >= warnAt ? 'warn' : 'good';
}
