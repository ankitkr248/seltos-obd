// Turns raw readings into the live dashboard state once a second: fuel use, gear, coasting,
// alerts and trip recording.
import { AlertMonitor, type AlertEvent } from '../obd/alerts';
import type { FuelSystemStatus, Reading } from '../obd/decode';
import { estimateGear, shiftHint } from '../obd/gear';
import { BATTERY_KEY } from '../obd/scheduler';
import { PID_BY_KEY, VEHICLE } from '../shared';
import { instantFuel, type MileageMethod } from '../trip/fuel';
import type { Settings } from '../trip/settings';
import { type SampleRow, type TripRecord, TripRecorder, type TripSnapshot } from '../trip/tripRecorder';

export interface LiveValue {
  value: number;
  time: number;
}

export interface DerivedSnapshot extends TripSnapshot {
  time: number;
  iat?: number;
  fuelLevel?: number;
  lambda?: number;
  kmpl: number | null;
  coasting: boolean;
  method: MileageMethod;
  shift: 'up' | 'down' | null;
  fuelStatusText?: string;
}

export interface HistoryPoint {
  t: number;
  speed: number | null;
  rpm: number | null;
}

export interface LiveState {
  values: Record<string, LiveValue>;
  snapshot: DerivedSnapshot | null;
  history: HistoryPoint[];
  trip: TripRecord | null;
  recentAlerts: AlertEvent[];
}

export interface LivePersistence {
  onTripStart(trip: TripRecord): void;
  onSamples(rows: SampleRow[]): void;
  onTripProgress(trip: TripRecord): void;
  onTripEnd(trip: TripRecord, gearObservations: number[]): void;
  onAlert(a: AlertEvent, tripId: number | null): void;
}

const HISTORY_POINTS = 120;
const MAX_AGE_MS = { fast: 5000, medium: 8000, slow: 25000, once: Infinity };

export const EMPTY_LIVE: LiveState = { values: {}, snapshot: null, history: [], trip: null, recentAlerts: [] };

export class LiveTracker {
  private values: Record<string, LiveValue> = {};
  private fuelStatus: FuelSystemStatus | null = null;
  private closedThrottle: number | null = null;
  private history: HistoryPoint[] = [];
  private recentAlerts: AlertEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private connected = false;
  private method: MileageMethod = 'none';
  readonly recorder: TripRecorder;
  private readonly alerts: AlertMonitor;

  constructor(
    private readonly getSettings: () => Settings,
    private readonly persist: LivePersistence,
    private readonly publish: (s: LiveState) => void,
  ) {
    this.alerts = new AlertMonitor(getSettings().limits);
    this.recorder = new TripRecorder({
      onStart: (t) => persist.onTripStart(t),
      onSamples: (rows) => persist.onSamples(rows),
      onProgress: (t) => persist.onTripProgress(t),
      onEnd: (t, obs) => persist.onTripEnd(t, obs),
      onHarsh: (type, value, time, tripId) => this.raise({ type, value, time }, tripId),
    });
  }

  handleReading(r: Reading): void {
    this.values[r.key] = { value: r.value, time: r.time };
    if (r.detail && 'fuelCutOrLoad' in r.detail) this.fuelStatus = r.detail;
    if (r.key === 'throttle' && (this.values.rpm?.value ?? 0) > 400) {
      // The closed-throttle reading is the lowest value seen with the engine running.
      this.closedThrottle = this.closedThrottle === null ? r.value : Math.min(this.closedThrottle, r.value);
    }
  }

  start(method: MileageMethod): void {
    this.method = method;
    this.connected = true;
    this.recorder.method = method;
    this.recorder.estimated = !this.getSettings().calibrated;
    if (!this.timer) this.timer = setInterval(() => this.tick(), 1000);
  }

  setConnected(connected: boolean): void {
    this.connected = connected;
  }

  /** User disconnect: end the trip and stop ticking. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.recorder.stop(Date.now());
    this.connected = false;
    this.values = {};
    this.publishState(null);
  }

  private fresh(key: string, now: number): number | undefined {
    const v = this.values[key];
    if (!v) return undefined;
    const refresh = key === BATTERY_KEY ? 'slow' : (PID_BY_KEY[key]?.refresh ?? 'fast');
    return now - v.time <= MAX_AGE_MS[refresh] ? v.value : undefined;
  }

  tick(now = Date.now()): void {
    const settings = this.getSettings();
    this.alerts.limits = settings.limits;
    const f = (k: string) => this.fresh(k, now);
    const fuelStatus = this.fuelStatus && f('fuelStatus') !== undefined ? this.fuelStatus : null;

    let snapshot: DerivedSnapshot | null = null;
    if (this.connected) {
      const method = settings.mileageMethod === 'auto' ? this.method : settings.mileageMethod;
      const inputs = {
        rpm: f('rpm'),
        speed: f('speed'),
        map: f('map'),
        maf: f('maf'),
        throttle: f('throttle'),
        fuelRate: f('fuelRate'),
        lambda: f('lambda'),
        iat: f('iat'),
        fuelStatus: fuelStatus?.system1,
      };
      const fuel = instantFuel(inputs, {
        method,
        fuel: VEHICLE.fuels[settings.fuel],
        displacementL: VEHICLE.displacementL,
        ve: { ...VEHICLE.ve, ...settings.ve },
        coast: VEHICLE.coasting,
        closedThrottlePct: this.closedThrottle,
        factor: settings.calibrationFactor,
      });
      const gear = estimateGear(inputs.rpm, inputs.speed, settings.gearRatios, VEHICLE.gearbox);
      const load = f('load');
      snapshot = {
        time: now,
        ...inputs,
        load,
        coolant: f('coolant'),
        voltage: f('moduleVoltage') ?? f(BATTERY_KEY),
        fuelLevel: f('fuelLevel'),
        lph: fuel.lph,
        rawLph: fuel.rawLph,
        kmpl: fuel.kmpl,
        coasting: fuel.coasting,
        method: fuel.method,
        gear,
        shift: settings.shiftHint ? shiftHint(gear, inputs.rpm, load, VEHICLE.gearbox.gears, VEHICLE.shiftHint) : null,
        fuelStatusText: fuelStatus?.text,
      };
      for (const a of this.alerts.check(snapshot, now)) this.raise(a, this.recorder.trip?.id ?? null);
    }

    this.recorder.tick(snapshot, now, this.connected);
    this.history.push({ t: now, speed: snapshot?.speed ?? null, rpm: snapshot?.rpm ?? null });
    if (this.history.length > HISTORY_POINTS) this.history.shift();
    this.publishState(snapshot);
  }

  private raise(a: AlertEvent, tripId: number | null): void {
    this.recentAlerts = [a, ...this.recentAlerts].slice(0, 5);
    this.persist.onAlert(a, tripId);
  }

  dismissAlerts(): void {
    this.recentAlerts = [];
  }

  private publishState(snapshot: DerivedSnapshot | null): void {
    this.publish({
      values: { ...this.values },
      snapshot,
      history: [...this.history],
      trip: this.recorder.trip ? { ...this.recorder.trip } : null,
      recentAlerts: [...this.recentAlerts],
    });
  }
}
