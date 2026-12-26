import type { ReactNode } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { ChartCard } from '../components/ChartCard';
import { fmt } from '../components/format';
import { colors, series as palette } from '../theme/colors';
import { tooltipProps, useReducedMotion } from './chartTheme';

export function DonutCard(props: {
  title: string;
  subtitle?: ReactNode;
  data: { name: string; value: number }[];
  format: (v: number) => string;
  center?: { value: string; label: string };
  className?: string;
}) {
  const reduced = useReducedMotion();
  const total = props.data.reduce((a, d) => a + d.value, 0);
  const pct = (v: number) => (total > 0 ? `${fmt((v / total) * 100, 0)}%` : '–');
  const table = { columns: ['Part', 'Time', 'Share'], rows: props.data.map((d) => [d.name, props.format(d.value), pct(d.value)]) };
  return (
    <ChartCard title={props.title} subtitle={props.subtitle} table={table} className={props.className}>
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <div className="relative h-48 w-48 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={props.data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={2} stroke={colors.surface} isAnimationActive={!reduced}>
                {props.data.map((d, i) => (
                  <Cell key={d.name} fill={palette[i % palette.length]} />
                ))}
              </Pie>
              <Tooltip {...tooltipProps} formatter={(v: number, name: string) => [`${props.format(v)} (${pct(v)})`, name]} />
            </PieChart>
          </ResponsiveContainer>
          {props.center && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xl font-bold">{props.center.value}</span>
              <span className="text-xs text-muted">{props.center.label}</span>
            </div>
          )}
        </div>
        <ul className="m-0 w-full list-none space-y-2 p-0">
          {props.data.map((d, i) => (
            <li key={d.name} className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2">
                <span className="inline-block h-3 w-3 rounded-sm" style={{ background: palette[i % palette.length] }} aria-hidden />
                {d.name}
              </span>
              <span className="text-muted">
                {props.format(d.value)} · {pct(d.value)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ChartCard>
  );
}
