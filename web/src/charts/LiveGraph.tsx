// Fast live graph (uPlot). One chart per unit; all charts share one time cursor (DASHBOARD_PLAN section 4).
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Point } from '../app/liveHistory';
import { fmt } from '../components/format';
import { colors, series as palette } from '../theme/colors';

export interface LiveSeries {
  key: string;
  label: string;
  /** Position in the chart colour order. */
  colorIndex: number;
  points: Point[];
  decimals: number;
}

/** Joins series sampled at different moments onto one time axis, with gaps as null. */
export function alignSeries(list: Point[][]): [number[], ...(number | null)[][]] {
  const times = [...new Set(list.flatMap((pts) => pts.map((p) => p.t)))].sort((a, b) => a - b);
  const index = new Map(times.map((t, i) => [t, i]));
  const ys = list.map((pts) => {
    const y: (number | null)[] = new Array(times.length).fill(null);
    for (const p of pts) y[index.get(p.t)!] = p.v;
    return y;
  });
  return [times.map((t) => t / 1000), ...ys];
}

export function LiveGraph(props: {
  unit: string;
  series: LiveSeries[];
  /** Time window shown, ms since epoch. Every chart uses the same one, so the shared cursor lines up. */
  from: number;
  to: number;
  height?: number;
  syncKey?: string;
  frozen?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const windowRef = useRef<[number, number]>([props.from / 1000, props.to / 1000]);
  windowRef.current = [props.from / 1000, props.to / 1000];
  const signature = props.series.map((s) => `${s.key}:${s.colorIndex}`).join('|') + props.unit;

  // Build the chart when the chosen series change.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const axis = { stroke: colors.muted, grid: { stroke: colors.line, width: 1 }, ticks: { stroke: colors.line, width: 1 }, font: '12px Inter Variable, sans-serif' };
    const opts: uPlot.Options = {
      width: el.clientWidth || 600,
      height: props.height ?? 200,
      legend: { show: true, live: true },
      cursor: { sync: { key: props.syncKey ?? 'live', setSeries: false, scales: ['x', null] }, drag: { x: false, y: false } },
      scales: { x: { time: true, range: () => windowRef.current } },
      axes: [
        { ...axis },
        { ...axis, label: props.unit, labelFont: '12px Inter Variable, sans-serif', size: 56, values: (_u, v) => v.map((x) => fmt(x, 0)) },
      ],
      series: [
        { label: 'Time' },
        ...props.series.map((s) => ({
          label: s.label,
          stroke: palette[s.colorIndex % palette.length],
          width: 2,
          dash: s.colorIndex % 2 === 1 ? [6, 4] : undefined,
          spanGaps: true,
          // Slow readings (every 10 s) have few points: show them as dots too.
          points: { show: s.points.length < 40, size: 6 },
          value: (_u: uPlot, v: number | null) => (v === null ? '–' : `${fmt(v, s.decimals)} ${props.unit}`),
        })),
      ],
    };
    const p = new uPlot(opts, alignSeries(props.series.map((s) => s.points)) as uPlot.AlignedData, el);
    plot.current = p;
    const ro = new ResizeObserver(() => p.setSize({ width: el.clientWidth, height: props.height ?? 200 }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      p.destroy();
      plot.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, props.height, props.series.map((s) => s.points.length < 40).join()]);

  // New data: the parent re-renders at most 10 times a second.
  useEffect(() => {
    plot.current?.setData(alignSeries(props.series.map((s) => s.points)) as uPlot.AlignedData);
  });

  return <div ref={host} className={`uplot-dark w-full ${props.frozen ? 'opacity-60' : ''}`} />;
}
