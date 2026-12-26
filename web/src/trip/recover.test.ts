import { describe, expect, it } from 'vitest';
import { finishInterruptedTrip } from './recover';
import { type SampleRow, type TripRecord, TripRecorder, type TripSnapshot } from './tripRecorder';

const snap = (over: Partial<TripSnapshot> = {}): TripSnapshot => ({ lph: 4, rawLph: 5, gear: 4, rpm: 2000, speed: 72, coolant: 85, ...over });

/** Drives `seconds`, then the app is killed: only what was handed to storage is left. */
function killedDrive(seconds: number) {
  const saved = { started: null as TripRecord | null, latest: null as TripRecord | null, samples: [] as SampleRow[] };
  const rec = new TripRecorder({
    onStart: (t) => (saved.started = saved.latest = t),
    onSamples: (rows) => saved.samples.push(...rows),
    onProgress: (t) => (saved.latest = t),
  });
  let t = 0;
  for (; t < 5000; t += 1000) rec.tick(snap(), t, true);
  for (let i = 0; i < seconds; i++, t += 1000) rec.tick(snap(i < 100 ? { speed: 0, rpm: 800, gear: null } : {}), t, true);
  return { rec, saved };
}

describe('a trip cut off by a crash', () => {
  it('keeps everything up to the last 10 s', () => {
    const { rec, saved } = killedDrive(1005);
    const done = finishInterruptedTrip(saved.latest!, saved.samples, 0.8)!;
    expect(done.end).toBe(saved.samples[saved.samples.length - 1].time);
    expect(done.incomplete).toBe(true);
    expect(rec.trip!.distance_km - done.distance_km).toBeGreaterThanOrEqual(0);
    expect(rec.trip!.distance_km - done.distance_km).toBeLessThanOrEqual(0.2 + 1e-9); // 10 s at 72 km/h
    expect(done.city_s! + done.highway_s!).toBeGreaterThan(800);
  });

  it('adds up older trips, saved with zero totals, from their samples', () => {
    const { saved } = killedDrive(1000);
    const live = saved.latest!;
    const done = finishInterruptedTrip(saved.started!, saved.samples, 0.8)!;
    expect(done.distance_km).toBeCloseTo(live.distance_km, 6);
    expect(done.fuel_l).toBeCloseTo(live.fuel_l, 6);
    expect(done.fuel_raw_l).toBeCloseTo(live.fuel_raw_l, 6);
    expect(done.idle_s).toBe(live.idle_s);
    expect(done.gear_s).toEqual(live.gear_s);
    expect(done.max_speed).toBe(72);
  });

  it('drops a trip with nothing recorded', () => {
    expect(finishInterruptedTrip(killedDrive(3).saved.started!, [], 1)).toBeNull();
  });
});

describe('ending a trip by hand', () => {
  it('ends when the adapter was lost, not when the reconnect came', () => {
    const ended: TripRecord[] = [];
    const rec = new TripRecorder({ onEnd: (t) => ended.push(t) });
    let t = 0;
    for (; t < 20_000; t += 1000) rec.tick(snap(), t, true);
    rec.tick(null, t, false);
    rec.stop(t + 100_000);
    expect(ended[0].end).toBe(t);
  });
});
