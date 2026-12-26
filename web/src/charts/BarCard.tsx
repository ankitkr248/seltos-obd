import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard } from '../components/ChartCard';
import { fmt } from '../components/format';
import { colors, series as palette } from '../theme/colors';
import { axisProps, gridProps, tickFormat, tooltipProps, useReducedMotion } from './chartTheme';
import type { SeriesDef } from './LineCard';

type Row = Record<string, string | number | null>;

export function BarCard(props: {
  title: string;
  subtitle?: ReactNode;
  data: Row[];
  x: string;
  xLabel?: string;
  series: SeriesDef[];
  unit: string;
  decimals?: number;
  height?: number;
  className?: string;
  valueFormat?: (v: number) => string;
}) {
  const reduced = useReducedMotion();
  const d = props.decimals ?? 0;
  const vf = props.valueFormat ?? ((v: number) => `${fmt(v, d)} ${props.unit}`);
  const table = {
    columns: [props.xLabel ?? props.x, ...props.series.map((s) => s.label)],
    rows: props.data.map((r) => [String(r[props.x]), ...props.series.map((s) => (typeof r[s.key] === 'number' ? vf(r[s.key] as number) : '–'))]),
  };
  return (
    <ChartCard title={props.title} subtitle={props.subtitle} table={table} className={props.className}>
      <div style={{ height: props.height ?? 220 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={props.data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey={props.x} {...axisProps} />
            <YAxis {...axisProps} width={48} tickFormatter={tickFormat} />
            <Tooltip {...tooltipProps} cursor={{ fill: colors.line, opacity: 0.4 }} formatter={(v: number, name: string) => [vf(v), name]} />
            {props.series.length > 1 && <Legend wrapperStyle={{ color: colors.muted, fontSize: 13 }} />}
            {props.series.map((s, i) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={palette[i % palette.length]} radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={!reduced} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
