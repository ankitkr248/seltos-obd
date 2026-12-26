import { useEffect, useState } from 'react';
import { colors } from '../theme/colors';

export const axisProps = {
  stroke: colors.line,
  tick: { fill: colors.muted, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: colors.line },
} as const;

export const gridProps = { stroke: colors.line, strokeDasharray: '0', vertical: false } as const;

export const tooltipProps = {
  contentStyle: { background: colors.surface, border: `1px solid ${colors.line}`, borderRadius: 10, color: colors.ink, fontSize: 13 },
  labelStyle: { color: colors.muted },
  itemStyle: { color: colors.ink },
  cursor: { stroke: colors.muted, strokeWidth: 1 },
} as const;

/** Respect the system's reduced-motion setting. */
/** Axis ticks keep their decimals: a tick at 12.65 must not read "13". */
export function tickFormat(v: number): string {
  if (!Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  const decimals = Number.isInteger(v) ? 0 : abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return Number(v.toFixed(decimals)).toLocaleString('en-IN');
}

const REDUCED ='(prefers-reduced-motion: reduce)';

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED).matches);
  useEffect(() => {
    const query = window.matchMedia?.(REDUCED);
    if (!query) return;
    const on = () => setReduced(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, []);
  return reduced;
}
