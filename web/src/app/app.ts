// App singletons and wiring: session -> live tracker -> storage -> React stores.
import type { LogEntry } from '../elm/ElmClient';
import type { SetupResult } from '../elm/init';
import type { CompatibilityReport } from '../obd/compatibility';
import { recordTripInDaily } from '../data/daily';
import { learnRatios } from '../obd/gear';
import { ObdSession, type SessionStatus } from '../obd/session';
import type { ScenarioId } from '../transport/simScenarios';
import { SimulatorTransport } from '../transport/Simulator';
import type { Transport } from '../transport/Transport';
import { requestAdapterPort, WebSerialTransport } from '../transport/WebSerial';
import { loadSettings, saveSettings, type Settings } from '../trip/settings';
import { storage } from '../trip/storage';
import type { TripRecord } from '../trip/tripRecorder';
import { EMPTY_LIVE, LiveTracker, type LiveState } from './live';
import { record, recordError } from './logbook';
import { Store } from './store';

export interface SessionView {
  status: SessionStatus;
  detail?: string;
  transportName: string | null;
  simulator: SimulatorTransport | null;
  setup: SetupResult | null;
  report: CompatibilityReport | null;
  readingsPerSecond: number | null;
  warnings: string[];
  log: LogEntry[];
}

const LOG_LIMIT = 300;

// The protocol that worked last time, so a failed automatic search can go straight to it.
const PROTOCOL_KEY = 'seltos-obd.lastProtocol';
function savedProtocol(): string | null {
  try {
    return localStorage.getItem(PROTOCOL_KEY);
  } catch {
    return null;
  }
}

export const session = new ObdSession({ preferProtocol: savedProtocol });

export const settingsStore = new Store<Settings>(loadSettings());
export function updateSettings(patch: Partial<Settings> | ((s: Settings) => Settings)): void {
  settingsStore.set((prev) => (typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }));
  saveSettings(settingsStore.get());
}

export const sessionStore = new Store<SessionView>({
  status: 'disconnected',
  transportName: null,
  simulator: null,
  setup: null,
  report: null,
  readingsPerSecond: null,
  warnings: [],
  log: [],
});

export const liveStore = new Store<LiveState>(EMPTY_LIVE);

/** Bumped whenever trips or faults are written, so lists can reload. */
export const dataVersion = new Store(0);
const bump = () => dataVersion.set((v) => v + 1);
const warnStorage = (err: unknown) => {
  console.warn('Storage failed', err);
  recordError('storage', err);
};

/** Simulator drives are kept, but marked, so they never pass for the car's own trips. */
const tagSimulated = (t: TripRecord): TripRecord => (sessionStore.get().simulator ? { ...t, simulated: true } : t);

export const tracker = new LiveTracker(
  settingsStore.get,
  {
    onTripStart: (t) => void storage.saveTrip(tagSimulated(t)).then(bump, warnStorage),
    onSamples: (rows) => void storage.addSamples(rows).catch(warnStorage),
    onTripEnd: (raw, obs) => {
      const t = tagSimulated(raw);
      void storage
        .saveTrip(t)
        .then(() => recordTripInDaily(t, settingsStore.get().cityHighwayKmh))
        .then(bump, warnStorage);
      updateSettings((s) => {
        const observations = [...s.gearObservations, ...obs].slice(-3000);
        return {
          ...s,
          rawLitresTotal: s.rawLitresTotal + t.fuel_raw_l,
          distanceTotalKm: s.distanceTotalKm + t.distance_km,
          gearObservations: observations,
          gearRatios: learnRatios(observations, s.gearRatios),
        };
      });
    },
    onAlert: (a, tripId) => void storage.addAlert({ ...a, trip_id: tripId }).then(bump, warnStorage),
  },
  (s) => liveStore.set(s),
);

// The recorder splits city and highway time with the limit from Settings.
tracker.recorder.cityHighwayKmh = settingsStore.get().cityHighwayKmh;
settingsStore.subscribe(() => {
  tracker.recorder.cityHighwayKmh = settingsStore.get().cityHighwayKmh;
});

session.on('status', (status, detail) => {
  record('status', detail ? `${status}: ${detail}` : status);
  sessionStore.set((v) => ({ ...v, status, detail }));
  // Ignition off still counts as connected: the readings stop, so the trip ends as an engine-off.
  if (status === 'live' || status === 'ignitionOff') tracker.setConnected(true);
  if (status === 'recovering' || status === 'lost') tracker.setConnected(false);
});
session.on('reading', (r) => tracker.handleReading(r));
session.on('stats', (s) => sessionStore.set((v) => ({ ...v, readingsPerSecond: Math.round(s.readingsPerSecond * 10) / 10 })));
session.on('warning', (kind, text) => record('warn', `${kind}: ${text}`));
session.on('warning', (_kind, text) => sessionStore.set((v) => ({ ...v, warnings: [text, ...v.warnings.filter((w) => w !== text)].slice(0, 5) })));
session.on('log', (e) => {
  record(e.dir, e.text);
  sessionStore.set((v) => ({ ...v, log: [...v.log.slice(-(LOG_LIMIT - 1)), e] }));
});

async function connectWith(transport: Transport, simulator: SimulatorTransport | null): Promise<SetupResult> {
  tracker.stop();
  sessionStore.set((v) => ({ ...v, transportName: transport.name, simulator, setup: null, report: null, warnings: [], readingsPerSecond: null }));
  record('info', `connect: ${transport.name}`);
  try {
    const setup = await session.connect(transport);
    record('info', `setup done: ${JSON.stringify(setup)}`);
    if (setup.obdReachable && setup.protocolNumber && transport.kind === 'serial') {
      try {
        localStorage.setItem(PROTOCOL_KEY, setup.protocolNumber);
      } catch {
        /* private mode: nothing saved */
      }
    }
    sessionStore.set((v) => ({ ...v, setup }));
    return setup;
  } catch (err) {
    recordError('connect', err);
    throw err;
  }
}

export function connectSimulator(scenario: ScenarioId): Promise<SetupResult> {
  const sim = new SimulatorTransport({ scenario, seed: Date.now() & 0xffff });
  record('info', `simulator scenario: ${scenario}`);
  return connectWith(sim, sim);
}

/** Must run from a click: the browser shows its port picker. */
export async function connectAdapter(): Promise<SetupResult> {
  let port: SerialPort;
  try {
    port = await requestAdapterPort();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') record('info', 'port picker closed without a choice');
    else recordError('port picker', err);
    throw err;
  }
  record('info', `port chosen: ${JSON.stringify(port.getInfo())}`);
  return connectWith(new WebSerialTransport(port), null);
}

let compatRun: Promise<CompatibilityReport> | null = null;

/** Single-flight, so a double click (or React's dev double effects) runs the check once. */
export function runCompatibility(progress: (step: string) => void): Promise<CompatibilityReport> {
  compatRun ??= session
    .runCompatibility(progress)
    .then((report) => {
      record('info', `compatibility: ${report.result}, ${report.protocol.name}. ${report.reason}`);
      sessionStore.set((v) => ({ ...v, report }));
      void storage.saveReport(report).catch(warnStorage);
      return report;
    })
    .catch((err: unknown) => {
      recordError('compatibility', err);
      throw err;
    })
    .finally(() => {
      compatRun = null;
    });
  return compatRun;
}

export function startLive(): void {
  const report = session.report;
  if (!report) throw new Error('Run the compatibility check first');
  record('info', `live start, mileage method ${report.mileageMethod}`);
  session.startLive();
  tracker.start(report.mileageMethod);
}

export async function disconnect(): Promise<void> {
  record('info', 'disconnect pressed');
  tracker.stop();
  await session.disconnect();
  sessionStore.set((v) => ({ ...v, simulator: null, transportName: null }));
}

// ---- Screen wake lock (browsers pause hidden tabs) ----

interface WakeLockSentinelLike {
  release(): Promise<void>;
}
let wakeLock: WakeLockSentinelLike | null = null;
let wantWakeLock = false;

async function acquireWakeLock(): Promise<void> {
  const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
  if (!wl || wakeLock) return;
  try {
    wakeLock = await wl.request('screen');
  } catch {
    wakeLock = null;
  }
}

export function keepScreenOn(on: boolean): void {
  wantWakeLock = on;
  if (on) void acquireWakeLock();
  else {
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wantWakeLock) {
      wakeLock = null;
      void acquireWakeLock();
    }
  });
}
