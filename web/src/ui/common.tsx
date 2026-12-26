import type { ReactNode } from 'react';
import { liveStore } from '../app/app';
import type { HistoryPoint } from '../app/live';
import { useStore } from '../app/store';

/** While moving, show large gauges only and block clearing codes and settings (PLAN section 13). */
export function useMoving(): boolean {
  const live = useStore(liveStore);
  return (live.snapshot?.speed ?? 0) > 5;
}

export function downloadFile(name: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function fmt(v: number | null | undefined, decimals = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  if (v === Infinity) return '∞';
  return v.toFixed(decimals);
}

export function Tile(props: { label: string; value: string; unit?: string; big?: boolean; tone?: 'warn' | 'bad' | 'good'; note?: string }) {
  return (
    <div className={`tile${props.big ? ' big' : ''}${props.tone ? ` ${props.tone}` : ''}`}>
      <div className="tile-label">{props.label}</div>
      <div className="tile-value">
        {props.value}
        {props.unit && <span className="tile-unit"> {props.unit}</span>}
      </div>
      {props.note && <div className="tile-note">{props.note}</div>}
    </div>
  );
}

export function Card(props: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {(props.title || props.actions) && (
        <div className="card-head">
          {props.title && <h2>{props.title}</h2>}
          {props.actions && <div className="card-actions">{props.actions}</div>}
        </div>
      )}
      {props.children}
    </section>
  );
}

/** Two lines on one chart, each scaled to its own range. */
export function LiveGraph(props: { points: HistoryPoint[]; height?: number }) {
  const w = 600;
  const h = props.height ?? 160;
  const pts = props.points;
  const span = 120_000;
  const end = pts.length ? pts[pts.length - 1].t : Date.now();
  const x = (t: number) => w - ((end - t) / span) * w;
  const line = (get: (p: HistoryPoint) => number | null, max: number) => {
    const segs: string[] = [];
    let cur = '';
    for (const p of pts) {
      const v = get(p);
      if (v === null) {
        if (cur) segs.push(cur);
        cur = '';
        continue;
      }
      const y = h - 4 - (Math.min(v, max) / max) * (h - 8);
      cur += `${cur ? 'L' : 'M'}${x(p.t).toFixed(1)},${y.toFixed(1)}`;
    }
    if (cur) segs.push(cur);
    return segs.join(' ');
  };
  return (
    <figure className="graph">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Speed and RPM, last 2 minutes">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={0} x2={w} y1={h * f} y2={h * f} className="grid" />
        ))}
        <path d={line((p) => p.rpm, 6000)} className="series rpm" />
        <path d={line((p) => p.speed, 140)} className="series speed" />
      </svg>
      <figcaption>
        <span className="key speed">Speed (0–140 km/h)</span>
        <span className="key rpm">RPM (0–6000)</span>
        <span className="muted">last 2 minutes</span>
      </figcaption>
    </figure>
  );
}
