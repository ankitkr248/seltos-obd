import type { ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard } from '../components/ChartCard';
import { fmt } from '../components/format';
import { colors, series as palette } from '../theme/colors';
import { axisProps, gridProps, tickFormat, tooltipProps, useReducedMotion } from './chartTheme';

type Row = Record<string, number | string | null>;

/** One filled line, optionally with its top value marked (the "wave chart with callout"). */
export function AreaCard(props: {
  title: string;
  subtitle?: ReactNode;
  data: Row[];
  x: string;
  xLabel: string;
  y: string;
  yLabel: string;
  unit: string;
  decimals?: number;
  markMax?: boolean;
  colorIndex?: number;
  xFormat?: (v: number) => string;
  height?: number;
  className?: string;
  /** Rows in the table view; long series are thinned. */
  tableEvery?: number;
}) {
  const reduced = useReducedMotion();
  const color = palette[props.colorIndex ?? 0];
  const d = props.decimals ?? 0;
  let peak: Row | null = null;
  let peakIndex = 0;
  if (props.markMax) {
    for (let i = 0; i < props.data.length; i++) {
      const r = props.data[i];
      if (typeof r[props.y] === 'number' && (!peak || (r[props.y] as number) > (peak[props.y] as number))) {
        peak = r;
        peakIndex = i;
      }
    }
  }
  // Near either edge the label moves inwards, so it is not cut off.
  const peakPos = peakIndex >= props.data.length * 0.8 ? 'left' : peakIndex <= props.data.length * 0.1 ? 'right' : 'top';
  const xf = (v: unknown) => (props.xFormat && typeof v === 'number' ? props.xFormat(v) : String(v));
  const every = props.tableEvery ?? Math.max(1, Math.ceil(props.data.length / 60));
  const table = {
    columns: [props.xLabel, `${props.yLabel} (${props.unit})`],
    rows: props.data.filter((_, i) => i % every === 0).map((r) => [xf(r[props.x]), typeof r[props.y] === 'number' ? fmt(r[props.y] as number, d) : '–']),
  };
  const gid = `area-${props.y}-${props.colorIndex ?? 0}`;
  return (
    <ChartCard title={props.title} subtitle={props.subtitle} table={table} className={props.className}>
      <div style={{ height: props.height ?? 240 }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={props.data} margin={{ top: 24, right: 12, bottom: 0, left: -8 }}>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.35} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey={props.x} {...axisProps} type="number" domain={['dataMin', 'dataMax']} tickFormatter={xf} minTickGap={24} />
            <YAxis {...axisProps} width={44} tickFormatter={tickFormat} />
            <Tooltip {...tooltipProps} labelFormatter={xf} formatter={(v: number) => [`${fmt(v, d)} ${props.unit}`, props.yLabel]} />
            <Area type="monotone" dataKey={props.y} stroke={color} strokeWidth={2} fill={`url(#${gid})`} connectNulls isAnimationActive={!reduced} />
            {peak && (
              <ReferenceDot
                x={peak[props.x] as number}
                y={peak[props.y] as number}
                r={5}
                fill={color}
                stroke={colors.ink}
                label={{ value: `Top ${fmt(peak[props.y] as number, d)} ${props.unit}`, position: peakPos, fill: colors.ink, fontSize: 12, offset: 10 }}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}
