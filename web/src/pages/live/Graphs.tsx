// Pick up to 4 readings; one chart per unit, all sharing one time cursor (DASHBOARD_PLAN section 4).
import { useState } from 'react';
import { sessionStore } from '../../app/app';
import { lastValue, series, useLiveVersion } from '../../app/liveHistory';
import { useStore } from '../../app/store';
import { LiveGraph } from '../../charts/LiveGraph';
import { EmptyState } from '../../components/EmptyState';
import { LiveBar } from './LiveBar';

interface Option {
  key: string;
  label: string;
  unit: string;
  decimals: number;
  pid?: string;
}

const OPTIONS: Option[] = [
  { key: 'speed', label: 'Speed', unit: 'km/h', decimals: 0, pid: '0D' },
  { key: 'rpm', label: 'RPM', unit: 'rpm', decimals: 0, pid: '0C' },
  { key: 'coolant', label: 'Coolant', unit: '°C', decimals: 0 },
  { key: 'iat', label: 'Intake air', unit: '°C', decimals: 0, pid: '0F' },
  { key: 'throttle', label: 'Throttle', unit: '%', decimals: 1, pid: '11' },
  { key: 'load', label: 'Engine load', unit: '%', decimals: 0, pid: '04' },
  { key: 'map', label: 'Manifold pressure', unit: 'kPa', decimals: 0, pid: '0B' },
  { key: 'derived.voltage', label: 'Voltage', unit: 'V', decimals: 1 },
  { key: 'derived.lph', label: 'Fuel use', unit: 'L/h', decimals: 2 },
  { key: 'stft', label: 'Short fuel trim', unit: '%', decimals: 1, pid: '06' },
  { key: 'ltft', label: 'Long fuel trim', unit: '%', decimals: 1, pid: '07' },
];

const MAX = 4;
const WINDOWS = [
  { ms: 60_000, label: '1 min' },
  { ms: 180_000, label: '3 min' },
  { ms: 600_000, label: '10 min' },
];

export default function Graphs() {
  useLiveVersion(); // re-render at most 10 times a second
  const view = useStore(sessionStore);
  const [picked, setPicked] = useState<string[]>(['speed', 'rpm', 'coolant']);
  const [windowMs, setWindowMs] = useState(180_000);
  const pids = view.report?.supportedPids ?? null;
  const available = OPTIONS.filter((o) => !pids || !o.pid || pids.includes(o.pid));
  const frozen = view.status !== 'live';
  const now = frozen ? Math.max(0, ...picked.map((k) => lastValue(k)?.t ?? 0)) : Date.now();

  const toggle = (key: string) =>
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= MAX ? p : [...p, key]));

  // Group by unit: RPM and temperature never share a chart.
  const chosen = available.filter((o) => picked.includes(o.key));
  const units = [...new Set(chosen.map((o) => o.unit))];
  const anyData = chosen.some((o) => series(o.key, windowMs, now).length > 0);

  return (
    <>
      <LiveBar hasValues={anyData} />
      <section className="card mb-gap">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Choose up to {MAX} readings ({picked.length} chosen).
          </p>
          <div className="flex gap-1" role="group" aria-label="Time window">
            {WINDOWS.map((w) => (
              <button key={w.ms} className="plain chip min-h-[32px] text-xs" aria-pressed={windowMs === w.ms} onClick={() => setWindowMs(w.ms)}>
                {w.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Readings">
          {available.map((o) => (
            <button
              key={o.key}
              className="plain chip"
              aria-pressed={picked.includes(o.key)}
              disabled={!picked.includes(o.key) && picked.length >= MAX}
              onClick={() => toggle(o.key)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </section>

      {chosen.length === 0 ? (
        <EmptyState title="Pick a reading" text="Choose one to four readings above." />
      ) : !anyData ? (
        <EmptyState title="No live readings yet" text="Connect and start live data. Graphs keep the last 10 minutes." action={{ label: 'Connect', to: '/connect' }} />
      ) : (
        <div className="grid grid-cols-1 gap-gap">
          {units.map((unit) => {
            const inUnit = chosen.filter((o) => o.unit === unit);
            return (
              <section key={unit} className="card">
                <h2 className="mb-2">{inUnit.map((o) => o.label).join(' and ')}</h2>
                <LiveGraph
                  unit={unit}
                  frozen={frozen}
                  from={now - windowMs}
                  to={now}
                  series={inUnit.map((o) => ({
                    key: o.key,
                    label: o.label,
                    colorIndex: chosen.indexOf(o),
                    decimals: o.decimals,
                    points: series(o.key, windowMs, now),
                  }))}
                />
              </section>
            );
          })}
          {frozen && <p className="text-sm text-muted">Disconnected: the graphs show the last readings and are frozen.</p>}
        </div>
      )}
    </>
  );
}
