// Live values for the pages. When disconnected, the last value is frozen, dimmed and shown with its age
// (DASHBOARD_PLAN section 4). Not-supported readings say so instead of showing 0.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { liveStore, sessionStore } from '../app/app';
import { getLastSnapshot, lastValue, useLiveVersion } from '../app/liveHistory';
import { useStore } from '../app/store';
import { PID_BY_KEY } from '../shared';
import { ago, fmt } from './format';
import { type Status, StatusBadge } from './StatusBadge';

export type LiveKey =
  | 'speed'
  | 'rpm'
  | 'coolant'
  | 'voltage'
  | 'kmpl'
  | 'lph'
  | 'gear'
  | 'load'
  | 'throttle'
  | 'map'
  | 'iat'
  | 'fuelLevel'
  | 'lambda'
  | 'stft'
  | 'ltft'
  | 'maf'
  | 'ambient';

/** The PID each value needs, for the not-supported check. Derived values need several. */
const NEEDS: Partial<Record<LiveKey, string[]>> = {
  speed: ['0D'],
  rpm: ['0C'],
  coolant: ['05', '67'],
  gear: ['0C', '0D'],
  load: ['04'],
  throttle: ['11'],
  map: ['0B'],
  iat: ['0F'],
  fuelLevel: ['2F'],
  lambda: ['44'],
  stft: ['06'],
  ltft: ['07'],
  maf: ['10'],
  ambient: ['46'],
};

export interface LiveRead {
  value: number | null;
  /** null while live; age in ms when frozen. */
  ageMs: number | null;
  /** false when the compatibility check says the car does not report it. */
  supported: boolean;
}

export function useLive() {
  useLiveVersion();
  const live = useStore(liveStore);
  const view = useStore(sessionStore);
  const [now, setNow] = useState(Date.now());
  const isLive = view.status === 'live' && live.snapshot !== null;
  // Ages tick while frozen.
  useEffect(() => {
    if (isLive) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isLive]);

  const pids = view.report?.supportedPids ?? null;
  const supported = (key: LiveKey): boolean => {
    if (key === 'kmpl' || key === 'lph') return view.report ? view.report.mileageMethod !== 'none' : true;
    const need = NEEDS[key];
    if (!pids || !need) return true;
    return key === 'coolant' ? need.some((p) => pids.includes(p)) : need.every((p) => pids.includes(p));
  };

  const read = (key: LiveKey): LiveRead => {
    const ok = supported(key);
    const snap = live.snapshot as Record<string, unknown> | null;
    if (isLive && snap) {
      const v = snap[key];
      if (typeof v === 'number') return { value: v, ageMs: null, supported: ok };
      const raw = live.values[key];
      return { value: raw ? raw.value : null, ageMs: null, supported: ok };
    }
    const last = getLastSnapshot() as Record<string, unknown> | null;
    const lv = last?.[key];
    if (typeof lv === 'number' && last) return { value: lv, ageMs: now - (last.time as number), supported: ok };
    const p = lastValue(key) ?? lastValue(PID_BY_KEY[key]?.key ?? key);
    return p ? { value: p.v, ageMs: now - p.t, supported: ok } : { value: null, ageMs: null, supported: ok };
  };

  return { isLive, read, status: view.status, simulator: !!view.simulator, hasReport: !!view.report };
}

export function LiveTile(props: {
  label: string;
  read: LiveRead;
  unit?: string;
  decimals?: number;
  size?: 'md' | 'lg' | 'xl';
  status?: Status | null;
  format?: (v: number) => string;
  note?: string;
}) {
  const { read } = props;
  const frozen = read.ageMs !== null;
  const size = props.size ?? 'md';
  const valueCls = size === 'xl' ? 'text-6xl md:text-7xl' : size === 'lg' ? 'text-5xl' : 'text-3xl';
  return (
    <section className="card min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-muted">{props.label}</h2>
        {props.status && !frozen && <StatusBadge status={props.status} />}
      </div>
      {!read.supported ? (
        <p className="mt-3 text-sm text-muted">
          Not reported by your car.{' '}
          <Link className="text-[#a48bff] underline-offset-2 hover:underline" to="/system/compatibility">
            Compatibility
          </Link>
        </p>
      ) : (
        <>
          <div className={`mt-2 flex items-baseline gap-2 ${frozen ? 'opacity-50' : ''}`}>
            <span className={`${valueCls} font-bold leading-none`}>
              {read.value === null ? '–' : props.format ? props.format(read.value) : fmt(read.value, props.decimals ?? 0)}
            </span>
            {props.unit && read.value !== null && <span className="text-sm text-muted">{props.unit}</span>}
          </div>
          <p className="mt-1 h-4 text-xs text-muted">{frozen ? `Last value, ${ago(read.ageMs!)}` : read.value === null ? 'No reading yet' : props.note}</p>
        </>
      )}
    </section>
  );
}
