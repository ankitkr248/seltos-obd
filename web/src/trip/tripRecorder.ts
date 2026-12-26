// Trip detection and recording (PLAN.md sections 7 and 10). Pure logic, no storage: callers persist.
import { VEHICLE } from '../shared';
import type { MileageMethod } from './fuel';

export interface TripSnapshot {
  speed?: number;
  rpm?: number;
  map?: number;
  maf?: number;
  coolant?: number;
  voltage?: number;
  throttle?: number;
  load?: number;
  /** Calibrated L/h. */
  lph: number | null;
  /** Uncalibrated L/h. */
  rawLph: number | null;
  gear: number | null;
  lat?: number;
  lon?: number;
}

export interface SampleRow {
  trip_id: number;
  time: number;
  speed: number | null;
  rpm: number | null;
  map: number | null;
  maf: number | null;
  coolant: number | null;
  voltage: number | null;
  throttle: number | null;
  load: number | null;
  fuel_lph: number | null;
  gear: number | null;
  lat: number | null;
  lon: number | null;
}

export interface TripRecord {
  id: number;
  start: number;
  end: number | null;
  distance_km: number;
  gps_distance_km: number | null;
  fuel_l: number;
  fuel_raw_l: number;
  idle_s: number;
  max_speed: number;
  harsh_brakes: number;
  harsh_accels: number;
  incomplete: boolean;
  gear_s: Record<string, number>;
  method: MileageMethod;
  estimated: boolean;
}

export interface TripEvents {
  onStart?: (trip: TripRecord) => void;
  onSamples?: (rows: SampleRow[]) => void;
  onEnd?: (trip: TripRecord, gearObservations: number[]) => void;
  onHarsh?: (type: 'harsh_brake' | 'harsh_accel', deltaKmhPerS: number, time: number, tripId: number) => void;
}

export interface TripConfig {
  startRpm: number;
  startForS: number;
  endEngineOffForS: number;
  endLostForS: number;
  maxGapS: number;
  flushEverySamples: number;
  harshBrakeKmhPerS: number;
  harshAccelKmhPerS: number;
}

export const DEFAULT_TRIP_CONFIG: TripConfig = {
  ...VEHICLE.trip,
  harshBrakeKmhPerS: VEHICLE.harshBrakeKmhPerS,
  harshAccelKmhPerS: VEHICLE.harshAccelKmhPerS,
};

const n = (v: number | undefined | null) => (v === undefined || v === null || !Number.isFinite(v) ? null : v);

export class TripRecorder {
  trip: TripRecord | null = null;
  private aboveSince: number | null = null;
  private offSince: number | null = null;
  private lostSince: number | null = null;
  private lastTick: number | null = null;
  private prevSpeed: { v: number; t: number } | null = null;
  private lastHarsh = 0;
  private buffer: SampleRow[] = [];
  private gearObs: number[] = [];

  constructor(
    private readonly events: TripEvents = {},
    private readonly cfg: TripConfig = DEFAULT_TRIP_CONFIG,
    public method: MileageMethod = 'none',
    public estimated = true,
  ) {}

  get active(): boolean {
    return this.trip !== null;
  }

  /**
   * Call about once a second. `connected` is false while the adapter is lost; `s` may be null then.
   */
  tick(s: TripSnapshot | null, now: number, connected: boolean): void {
    if (!this.trip) {
      this.maybeStart(s, now, connected);
      return;
    }

    if (!connected || !s) {
      this.lostSince ??= now;
      if (now - this.lostSince >= this.cfg.endLostForS * 1000) this.end(this.lostSince);
      return;
    }
    this.lostSince = null;

    const engineOff = s.rpm === undefined || s.rpm < this.cfg.startRpm;
    if (engineOff) {
      this.offSince ??= now;
      if (now - this.offSince >= this.cfg.endEngineOffForS * 1000) {
        this.end(this.offSince);
        return;
      }
    } else {
      this.offSince = null;
    }

    const trip = this.trip;
    const dt = this.lastTick === null ? 0 : (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (dt > this.cfg.maxGapS) {
      trip.incomplete = true; // skip the gap
    } else if (dt > 0) {
      const speed = s.speed ?? 0;
      trip.distance_km += (speed * dt) / 3600;
      if (s.lph !== null) trip.fuel_l += (s.lph * dt) / 3600;
      if (s.rawLph !== null) trip.fuel_raw_l += (s.rawLph * dt) / 3600;
      if (speed < 1 && !engineOff) trip.idle_s += dt;
      if (s.gear !== null) trip.gear_s[String(s.gear)] = (trip.gear_s[String(s.gear)] ?? 0) + dt;
    }
    if (s.speed !== undefined) trip.max_speed = Math.max(trip.max_speed, s.speed);

    this.checkHarsh(s, now, trip);
    if (s.rpm !== undefined && s.speed !== undefined && s.speed > 10 && s.rpm > 1000) this.gearObs.push(s.rpm / s.speed);

    this.buffer.push({
      trip_id: trip.id,
      time: now,
      speed: n(s.speed),
      rpm: n(s.rpm),
      map: n(s.map),
      maf: n(s.maf),
      coolant: n(s.coolant),
      voltage: n(s.voltage),
      throttle: n(s.throttle),
      load: n(s.load),
      fuel_lph: n(s.lph),
      gear: s.gear,
      lat: n(s.lat),
      lon: n(s.lon),
    });
    // Written in batches so a crash loses about 10 s at most.
    if (this.buffer.length >= this.cfg.flushEverySamples) this.flush();
  }

  /** Ends the trip now, e.g. when the user disconnects. */
  stop(now: number): void {
    if (this.trip) this.end(now);
  }

  private maybeStart(s: TripSnapshot | null, now: number, connected: boolean): void {
    if (connected && s?.rpm !== undefined && s.rpm > this.cfg.startRpm) {
      this.aboveSince ??= now;
      if (now - this.aboveSince >= this.cfg.startForS * 1000) {
        this.trip = {
          id: now,
          start: now,
          end: null,
          distance_km: 0,
          gps_distance_km: null,
          fuel_l: 0,
          fuel_raw_l: 0,
          idle_s: 0,
          max_speed: 0,
          harsh_brakes: 0,
          harsh_accels: 0,
          incomplete: false,
          gear_s: {},
          method: this.method,
          estimated: this.estimated,
        };
        this.lastTick = null;
        this.offSince = null;
        this.lostSince = null;
        this.prevSpeed = null;
        this.gearObs = [];
        this.events.onStart?.({ ...this.trip });
        this.tick(s, now, connected);
      }
    } else {
      this.aboveSince = null;
    }
  }

  private checkHarsh(s: TripSnapshot, now: number, trip: TripRecord): void {
    if (s.speed === undefined) return;
    const prev = this.prevSpeed;
    this.prevSpeed = { v: s.speed, t: now };
    if (!prev) return;
    const dt = (now - prev.t) / 1000;
    if (dt < 0.5 || dt > 1.5) return;
    const rate = (s.speed - prev.v) / dt;
    if (now - this.lastHarsh < 3000) return;
    if (rate <= -this.cfg.harshBrakeKmhPerS) {
      trip.harsh_brakes++;
      this.lastHarsh = now;
      this.events.onHarsh?.('harsh_brake', rate, now, trip.id);
    } else if (rate >= this.cfg.harshAccelKmhPerS) {
      trip.harsh_accels++;
      this.lastHarsh = now;
      this.events.onHarsh?.('harsh_accel', rate, now, trip.id);
    }
  }

  private flush(): void {
    if (this.buffer.length === 0) return;
    const rows = this.buffer;
    this.buffer = [];
    this.events.onSamples?.(rows);
  }

  private end(at: number): void {
    const trip = this.trip;
    if (!trip) return;
    this.flush();
    trip.end = at;
    this.trip = null;
    this.aboveSince = null;
    this.lastTick = null;
    this.events.onEnd?.({ ...trip }, this.gearObs);
    this.gearObs = [];
  }
}
