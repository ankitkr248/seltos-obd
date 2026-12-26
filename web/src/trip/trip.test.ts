import { describe, expect, it } from 'vitest';
import { AlertMonitor } from '../obd/alerts';
import { estimateGear, learnRatios } from '../obd/gear';
import { VEHICLE } from '../shared';
import { samplesToCsv } from './csv';
import { instantFuel, isCoasting, newCalibrationFactor, tripAverageKmpl } from './fuel';
import { defaultSettings } from './settings';
import { type SampleRow, type TripRecord, TripRecorder, type TripSnapshot } from './tripRecorder';

const snap = (over: Partial<TripSnapshot>): TripSnapshot => ({ lph: 4, rawLph: 4, gear: null, rpm: 2000, speed: 72, ...over });

describe('TripRecorder', () => {
  it('starts after 5 s above 400 RPM and integrates distance and fuel', () => {
    const ended: TripRecord[] = [];
    const rec = new TripRecorder({ onEnd: (t) => ended.push(t) });
    let t = 0;
    for (; t < 5000; t += 1000) rec.tick(snap({}), t, true);
    expect(rec.active).toBe(false);
    rec.tick(snap({}), t, true);
    expect(rec.active).toBe(true);
    // One hour at 72 km/h and 4 L/h, one tick per second.
    for (let i = 0; i < 3600; i++) rec.tick(snap({}), (t += 1000), true);
    rec.stop(t);
    expect(ended[0].distance_km).toBeCloseTo(72, 1);
    expect(ended[0].fuel_l).toBeCloseTo(4, 2);
    expect(tripAverageKmpl(ended[0].distance_km, ended[0].fuel_l)).toBeCloseTo(18, 1);
    expect(ended[0].incomplete).toBe(false);
  });

  it('skips gaps over 3 s and marks the trip incomplete', () => {
    const ended: TripRecord[] = [];
    const rec = new TripRecorder({ onEnd: (t) => ended.push(t) });
    let t = 0;
    for (; t <= 6000; t += 1000) rec.tick(snap({}), t, true);
    const before = rec.trip!.distance_km;
    t += 10000;
    rec.tick(snap({}), t, true);
    expect(rec.trip!.distance_km).toBe(before);
    rec.stop(t);
    expect(ended[0].incomplete).toBe(true);
  });

  it('ends after the engine is off, and after 3 minutes with the adapter lost', () => {
    const ended: TripRecord[] = [];
    const rec = new TripRecorder({ onEnd: (t) => ended.push(t) });
    let t = 0;
    for (; t <= 6000; t += 1000) rec.tick(snap({}), t, true);
    for (let i = 0; i < 12; i++) rec.tick(snap({ rpm: 0, speed: 0 }), (t += 1000), true);
    expect(ended).toHaveLength(1);

    for (let i = 0; i < 7; i++) rec.tick(snap({}), (t += 1000), true);
    expect(rec.active).toBe(true);
    // First lost tick starts the 3-minute clock; the 181st tick is 180 s later.
    for (let i = 0; i < 180; i++) rec.tick(null, (t += 1000), false);
    expect(ended).toHaveLength(1);
    rec.tick(null, (t += 1000), false);
    expect(ended).toHaveLength(2);
  });

  it('counts harsh braking (more than 12 km/h lost in 1 s)', () => {
    const rec = new TripRecorder();
    let t = 0;
    for (; t <= 6000; t += 1000) rec.tick(snap({ speed: 60 }), t, true);
    // The loop leaves t at 7000, one second after the last tick.
    rec.tick(snap({ speed: 45 }), t, true);
    expect(rec.trip!.harsh_brakes).toBe(1);
  });

  it('writes samples in batches of 10', () => {
    const batches: SampleRow[][] = [];
    const rec = new TripRecorder({ onSamples: (r) => batches.push(r) });
    for (let t = 0; t <= 30000; t += 1000) rec.tick(snap({}), t, true);
    expect(batches.length).toBeGreaterThanOrEqual(2);
    expect(batches[0]).toHaveLength(10);
  });
});

describe('fuel rules', () => {
  const ctx = {
    method: 'speedDensity' as const,
    fuel: VEHICLE.fuels.E20,
    displacementL: VEHICLE.displacementL,
    ve: VEHICLE.ve,
    coast: VEHICLE.coasting,
    closedThrottlePct: 15.7,
    factor: 1,
  };

  it('counts 0 L/h while coasting in gear', () => {
    const s = { rpm: 2000, speed: 60, map: 24, throttle: 15.7, iat: 35 };
    expect(isCoasting(s, 15.7, VEHICLE.coasting)).toBe(true);
    const r = instantFuel(s, ctx);
    expect(r.coasting).toBe(true);
    expect(r.lph).toBe(0);
    expect(r.kmpl).toBe(Infinity);
  });

  it('does not treat light cruising as coasting', () => {
    expect(isCoasting({ rpm: 2000, speed: 60, map: 45, throttle: 22 }, 15.7, VEHICLE.coasting)).toBe(false);
    expect(isCoasting({ rpm: 2000, speed: 60, map: 24, throttle: 15.7, fuelStatus: 2 }, 15.7, VEHICLE.coasting)).toBe(false);
  });

  it('shows no km/l while stationary', () => {
    const r = instantFuel({ rpm: 750, speed: 0, map: 33, iat: 45 }, ctx);
    expect(r.lph).toBeCloseTo(0.72, 2);
    expect(r.kmpl).toBeNull();
  });

  it('applies the calibration factor', () => {
    expect(newCalibrationFactor(1, 40, 36)).toBeCloseTo(1.1111, 4);
    expect(newCalibrationFactor(1.1, 40, 44)).toBeCloseTo(1, 6);
    const r = instantFuel({ rpm: 2200, speed: 80, map: 55, iat: 40 }, { ...ctx, factor: 1.1 });
    expect(r.lph).toBeCloseTo(4.746 * 1.1, 2);
  });
});

describe('gear estimate', () => {
  const ratios = defaultSettings().gearRatios;
  it('matches a gear from rpm / speed and shows nothing with the clutch down', () => {
    expect(estimateGear(80 * 21.4, 80, ratios, VEHICLE.gearbox)).toBe(6);
    expect(estimateGear(30 * 64.1, 30, ratios, VEHICLE.gearbox)).toBe(2);
    // 800 rpm at 60 km/h fits no gear: clutch down or neutral.
    expect(estimateGear(800, 60, ratios, VEHICLE.gearbox)).toBeNull();
    expect(estimateGear(800, 2, ratios, VEHICLE.gearbox)).toBeNull();
  });
  it('learns ratios by grouping observations', () => {
    const truth = [123.3, 66.7, 43.9, 33.1, 27.1, 22.3];
    const obs = truth.flatMap((r) => Array.from({ length: 50 }, (_, i) => r * (1 + ((i % 5) - 2) * 0.005)));
    const learned = learnRatios(obs, ratios);
    learned.forEach((r, i) => expect(Math.abs(r / truth[i] - 1)).toBeLessThan(0.01));
  });
});

describe('alerts', () => {
  it('needs 2 minutes of low running voltage before alerting', () => {
    const m = new AlertMonitor(defaultSettings().limits);
    expect(m.check({ rpm: 800, voltage: 12.2 }, 0)).toEqual([]);
    expect(m.check({ rpm: 800, voltage: 12.2 }, 119_000)).toEqual([]);
    expect(m.check({ rpm: 800, voltage: 12.2 }, 120_000).map((a) => a.type)).toEqual(['low_voltage_running']);
    expect(m.check({ rpm: 800, voltage: 12.2 }, 121_000)).toEqual([]);
  });
  it('fires coolant warning then critical', () => {
    const m = new AlertMonitor(defaultSettings().limits);
    expect(m.check({ coolant: 109 }, 0).map((a) => a.type)).toEqual(['coolant_warning']);
    expect(m.check({ coolant: 116 }, 1000).map((a) => a.type)).toEqual(['coolant_critical']);
  });
});

describe('CSV export', () => {
  it('leaves missing readings empty instead of writing 0', () => {
    const csv = samplesToCsv([
      {
        trip_id: 1,
        time: Date.UTC(2026, 11, 26, 6, 0, 0),
        speed: 0,
        rpm: 780,
        map: 33,
        maf: null,
        coolant: null,
        voltage: 14.12,
        throttle: 16.1,
        load: null,
        fuel_lph: 0.72,
        gear: null,
        lat: null,
        lon: null,
      },
    ]);
    const [header, row] = csv.trim().split('\n');
    expect(header).toBe('time_iso,speed_kmh,rpm,coolant_c,voltage_v,throttle_pct,load_pct,fuel_lph,gear,lat,lon');
    expect(row).toBe('2026-12-26T06:00:00.000Z,0,780,,14.12,16.1,,0.72,,,');
    expect(csv).not.toMatch(/VIN/i);
  });
});
