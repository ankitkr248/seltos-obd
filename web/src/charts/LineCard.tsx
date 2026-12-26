import type { ReactNode } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard } from '../components/ChartCard';
import { fmt } from '../components/format';
import { colors, dashFor, series as palette } from '../theme/colors';
import { axisProps, gridProps, tickFormat, tooltipProps, useReducedMotion } from './chartTheme';

export interface SeriesDef {
  key: string;
  label: string;
}

type Row = Record<string, string | number | null>;

/** Lines that share one vertical scale (one unit per chart). The second line is dashed. */
export function LineCard(props: {
  title: string;
  subtitle?: ReactNode;
  data: Row[];
  x: string;
  series: SeriesDef[];
  unit: string;
  decimals?: number;
  /** Mark the highest point of this series. */
  highlightMax?: string;
  height?: number;
  className?: string;
  actions?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const d = props.decimals ?? 1;
  let peak: { x: string | number; y: number; label: string; index: number } | null = null;
  if (props.highlightMax) {
    for (let index = 0; index < props.data.length; index++) {
      const r = props.data[index];
      const v = r[props.highlightMax];
      if (typeof v === 'number' && (!peak || v > peak.y)) peak = { x: r[props.x] as string, y: v, label: `${fmt(v, d)} ${props.unit}`, index };
    }
  }
  // Near the right edge the label goes to the left of the dot, so it is not cut off.
  const peakPos = peak && peak.index >= props.data.length * 0.75 && props.data.length > 1 ? 'left' : 'top';
  const table = {
    columns: [props.x === 'label' ? 'Period' : props.x, ...props.series.map((s) => `${s.label} (${props.unit})`)],
    rows: props.data.map((r) => [String(r[props.x]), ...props.series.map((s) => (typeof r[s.key] === 'number' ? fmt(r[s.key] as number, d) : '–'))]),
  };
  return (
    <ChartCard title={props.title} subtitle={props.subtitle} table={table} className={props.className} actions={props.actions}>
      <div style={{ height: props.height ?? 240 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={props.data} margin={{ top: 16, right: 12, bottom: 0, left: -8 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey={props.x} {...axisProps} minTickGap={16} />
            <YAxis {...axisProps} width={44} domain={['auto', 'auto']} tickFormatter={tickFormat} />
            <Tooltip {...tooltipProps} formatter={(v: number, name: string) => [`${fmt(v, d)} ${props.unit}`, name]} />
            {props.series.length > 1 && <Legend wrapperStyle={{ color: colors.muted, fontSize: 13 }} />}
            {props.series.map((s, i) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={palette[i % palette.length]}
                strokeWidth={2}
                strokeDasharray={dashFor(i)}
                dot={false}
                activeDot={{ r: 4 }}
                connectNulls
                isAnimationActive={!reduced}
              />
            ))}
            {peak && (
              <ReferenceDot
                x={peak.x}
                y={peak.y}
                r={5}
                fill={palette[Math.max(0, props.series.findIndex((s) => s.key === props.highlightMax))]}
                stroke={colors.ink}
                label={{ value: peak.label, position: peakPos, fill: colors.ink, fontSize: 12, offset: 10 }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
