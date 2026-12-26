// Diagnostics export: the saved log as text, and one JSON bundle with everything needed to debug a session.
// Plain functions, no browser APIs, so they can be tested.
import { maskVin, type CompatibilityReport } from '../obd/compatibility';
import type { AlertRecord, FaultRecord, RefuelRecord } from '../trip/storage';
import type { Settings } from '../trip/settings';
import type { SampleRow, TripRecord } from '../trip/tripRecorder';

export type LogDir = 'tx' | 'rx' | 'info' | 'status' | 'warn' | 'error';

export interface SavedLogEntry {
  time: number;
  dir: LogDir;
  text: string;
}

const MARK: Record<LogDir, string> = { tx: '→', rx: '←', info: '·', status: '#', warn: '!', error: '✗' };

const VIN_HIDDEN = '[VIN reply hidden]';

/** Hides the adapter's replies to the VIN request (0902), which hold the VIN in hex. */
export function redactVin(entries: SavedLogEntry[]): SavedLogEntry[] {
  let inVinReply = false;
  return entries.map((e) => {
    if (e.dir === 'tx') inVinReply = e.text.replace(/\s/g, '').toUpperCase().startsWith('0902');
    return inVinReply && e.dir === 'rx' ? { ...e, text: VIN_HIDDEN } : e;
  });
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Local time with milliseconds, e.g. 2026-12-26 18:04:05.123. */
export function stamp(time: number): string {
  const d = new Date(time);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
  );
}

/** For file names: 2026-12-26-18-04. */
export function fileStamp(time: number): string {
  return stamp(time).slice(0, 16).replace(/[ :]/g, '-');
}

export function logToText(entries: SavedLogEntry[], header: string[] = []): string {
  const lines = [...header, ...(header.length ? [''] : []), ...redactVin(entries).map((e) => `${stamp(e.time)} ${MARK[e.dir]} ${e.text}`)];
  return lines.join('\n') + '\n';
}

export interface DeviceInfo {
  userAgent: string;
  url: string;
  webSerial: boolean;
  secureContext: boolean;
  screen: string;
}

export interface BundleParts {
  createdAt: number;
  device: DeviceInfo;
  settings: Settings;
  reports: CompatibilityReport[];
  faults: FaultRecord[];
  alerts: AlertRecord[];
  refuels: RefuelRecord[];
  trips: TripRecord[];
  /** Samples of the most recent trips only, keyed by trip id. */
  samples: Record<number, SampleRow[]>;
  logs: SavedLogEntry[];
}

/** Trips whose samples go into the bundle. Older trips: use the CSV export on the Trips screen. */
export const BUNDLE_SAMPLE_TRIPS = 3;

/** The VIN is masked and GPS positions are left out. */
export function buildBundle(p: BundleParts) {
  return {
    kind: 'seltos-obd-diagnostics',
    format: 1,
    createdAt: new Date(p.createdAt).toISOString(),
    device: p.device,
    settings: p.settings,
    reports: p.reports.map((r) => ({ ...r, vin: maskVin(r.vin) })),
    faults: p.faults,
    alerts: p.alerts,
    refuels: p.refuels,
    trips: p.trips,
    samples: Object.fromEntries(
      Object.entries(p.samples).map(([id, rows]) => [id, rows.map(({ lat: _lat, lon: _lon, ...rest }) => rest)]),
    ),
    logs: redactVin(p.logs),
  };
}
