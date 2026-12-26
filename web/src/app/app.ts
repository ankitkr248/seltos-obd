// App singletons and wiring: session -> live tracker -> storage -> React stores.
import type { LogEntry } from '../elm/ElmClient';
import type { SetupResult } from '../elm/init';
import type { CompatibilityReport } from '../obd/compatibility';
import { recordTripInDaily } from '../data/daily';
import { recoverInterruptedTrips } from '../data/recoverTrips';
import { learnRatios } from '../obd/gear';
import { ObdSession, type SessionStatus } from '../obd/session';
import type { ScenarioId } from '../transport/simScenarios';
import { SimulatorTransport } from '../transport/Simulator';
import type { Transport } from '../transport/Transport';
import { allowedPorts, requestAdapterPort, WebSerialTransport } from '../transport/WebSerial';
import { loadSettings, saveSettings, type Settings } from '../trip/settings';
import { storage } from '../trip/storage';
import type { TripRecord } from '../trip/tripRecorder';
import { AutoConnector, type AutoState } from './autoConnect';
import { EMPTY_LIVE, LiveTracker, type LiveState } from './live';
import { record, recordError } from './logbook';
import { checkStorage, noteStorageFailure } from './persistence';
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

// The last usable compatibility report from the real car: reconnecting skips the check.
const REPORT_KEY = 'seltos-obd.lastGoodReport';
async function knownCar(): Promise<{ report: CompatibilityReport; protocol: string } | null> {
  try {
    const id = localStorage.getItem(REPORT_KEY);
    const protocol = savedProtocol();
    if (!id || !protocol) return null;
    const report = (await storage.listReports()).find((r) => r.id === id);
    return report ? { report, protocol } : null;
  } catch {
    return null;
  }
}

export const session = new ObdSession({
  preferProtocol: savedProtocol,
  // About as long as a trip survives a lost adapter (3 minutes). After that the auto-connect takes over.
  reconnectDelaysMs: [2000, 5000, 10000, 30000, 60000, 60000],
});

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
});

/**
 * The last adapter lines, for the Connect page. Apart from sessionStore and at most twice a second: every command
 * and reply lands here, and pages must not redraw for each one.
 */
export const logStore = new Store<LogEntry[]>([]);
let logLines: LogEntry[] = [];
let logTimer: ReturnType<typeof setTimeout> | null = null;
function pushLog(e: LogEntry): void {
  logLines.push(e);
  logTimer ??= setTimeout(() => {
    logTimer = null;
    logLines = logLines.slice(-LOG_LIMIT);
    logStore.set([...logLines]);
  }, 500);
}

export const liveStore = new Store<LiveState>(EMPTY_LIVE);

/** Bumped whenever trips or faults are written, so lists can reload. */
export const dataVersion = new Store(0);
const bump = () => dataVersion.set((v) => v + 1);
const warnStorage = (err: unknown) => {
  console.warn('Storage failed', err);
  recordError('storage', err);
  noteStorageFailure(err);
};

/** Simulator drives are kept, but marked, so they never pass for the car's own trips. */
const tagSimulated = (t: TripRecord): TripRecord => (sessionStore.get().simulator ? { ...t, simulated: true } : t);

export const tracker = new LiveTracker(
  settingsStore.get,
  {
    onTripStart: (t) => void storage.saveTrip(tagSimulated(t)).then(bump, warnStorage),
    onSamples: (rows) => void storage.addSamples(rows).catch(warnStorage),
    onTripProgress: (t) => void storage.saveTrip(tagSimulated(t)).catch(warnStorage),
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
  // On every page, the driving view included: a phone that sleeps stops recording.
  keepScreenOn(status === 'live' || status === 'recovering');
  auto.statusChanged();
});
session.on('reading', (r) => tracker.handleReading(r));
session.on('stats', (s) => sessionStore.set((v) => ({ ...v, readingsPerSecond: Math.round(s.readingsPerSecond * 10) / 10 })));
session.on('warning', (kind, text) => record('warn', `${kind}: ${text}`));
session.on('warning', (_kind, text) => sessionStore.set((v) => ({ ...v, warnings: [text, ...v.warnings.filter((w) => w !== text)].slice(0, 5) })));
session.on('log', (e) => {
  record(e.dir, e.text);
  pushLog(e);
});

async function connectWith(
  transport: Transport,
  simulator: SimulatorTransport | null,
  known: { report: CompatibilityReport; protocol: string } | null = null,
): Promise<SetupResult> {
  tracker.stop();
  sessionStore.set((v) => ({ ...v, transportName: transport.name, simulator, setup: null, report: known?.report ?? null, warnings: [], readingsPerSecond: null }));
  record('info', `connect: ${transport.name}`);
  try {
    const setup = await session.connect(transport, { fixedProtocol: known?.protocol });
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
  void checkStorage(true);
  auto.pause();
  auto.remember(port);
  try {
    return await connectWith(new WebSerialTransport(port), null);
  } finally {
    auto.resume();
  }
}

// ---- Automatic connection and recording ----

export const autoStore = new Store<AutoState>('off');

/** Connects without a click to an adapter the user picked before, and starts live data. */
async function connectKnownPort(port: SerialPort): Promise<void> {
  const known = await knownCar();
  const setup = await connectWith(new WebSerialTransport(port), null, known);
  if (known) {
    // With the ignition off, polling pauses by itself and carries on when the car wakes up.
    session.useReport(known.report);
    startLive();
    return;
  }
  // First time: the check decides what can be read, and starts live data when the car is usable.
  if (setup.obdReachable) await runCompatibility(() => undefined);
  if (!session.isLive) {
    await session.disconnect();
    sessionStore.set((v) => ({ ...v, transportName: null, report: null }));
    throw new Error('The adapter answers but the car does not yet');
  }
}

const auto = new AutoConnector<SerialPort>({
  enabled: () => settingsStore.get().autoConnect,
  status: () => session.status,
  ports: allowedPorts,
  connect: connectKnownPort,
  onState: (s) => {
    if (autoStore.get() !== s) autoStore.set(s);
  },
});

export function setAutoConnect(on: boolean): void {
  updateSettings({ autoConnect: on });
  if (on) auto.resume();
  else auto.kick(); // stops the retries; a running connection stays
}

/** Called once at startup. Only one tab repairs trips and uses the adapter; the next takes over when it closes. */
export function startRecorder(): void {
  void checkStorage(false);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') tracker.recorder.checkpoint();
    else auto.kick();
  });
  window.addEventListener('pagehide', () => tracker.recorder.checkpoint());
  navigator.serial?.addEventListener('connect', () => auto.kick());

  const own = async () => {
    try {
      const trips = await recoverInterruptedTrips(settingsStore.get(), tracker.recorder.trip?.id ?? null);
      if (trips.length > 0) {
        record('info', `finished ${trips.length} interrupted trip(s)`);
        updateSettings((s) => ({
          ...s,
          rawLitresTotal: s.rawLitresTotal + trips.reduce((a, t) => a + t.fuel_raw_l, 0),
          distanceTotalKm: s.distanceTotalKm + trips.reduce((a, t) => a + t.distance_km, 0),
        }));
        bump();
      }
    } catch (err) {
      recordError('recover trips', err);
    }
    if ((await allowedPorts().catch(() => [])).length > 0) void checkStorage(true);
    auto.start();
    await new Promise(() => undefined); // holds the lock until the tab closes
  };
  if (navigator.locks) void navigator.locks.request('seltos-obd.recorder', own);
  else void own();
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
      if (session.transport?.kind === 'serial' && report.service01 && report.result !== 'Not compatible') {
        try {
          localStorage.setItem(REPORT_KEY, report.id);
        } catch {
          /* private mode: the check runs again next time */
        }
        // The real car: record from here on, without another tap.
        if (settingsStore.get().autoConnect && session.status === 'ready') startLive();
      }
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
  // Stay disconnected until the user connects again or reopens the app.
  if (!sessionStore.get().simulator) auto.pause();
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

function keepScreenOn(on: boolean): void {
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
