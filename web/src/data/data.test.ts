import { describe, expect, it } from 'vitest';
import { TripRecorder, type TripRecord, type TripSnapshot } from '../trip/tripRecorder';
import { onlyNew } from './backup';
import { ALL_TIME, localDate, rangeFor } from './DashboardData';
import { downsample } from './downsample';
import { _sampleInternals, createSampleData } from './sampleData';
import {
  addTripToDaily,
  buildDaily,
  changeFromLastMonth,
  drivingStyle,
  monthlyMileage,
  shiftRpm,
  timeSplit,
  totals,
  tripKind,
  weekdayDistance,
} from './summaries';

const H = 3600_000;

function trip(over: Partial<TripRecord> & { start: number }): TripRecord {
  return {
    id: over.start,
    end: over.start + H,
    distance_km: 10,
    gps_distance_km: null,
    fuel_l: 1,
    fuel_raw_l: 1,
    idle_s: 0,
    max_speed: 50,
    harsh_brakes: 0,
    harsh_accels: 0,
    incomplete: false,
    gear_s: {},
    method: 'speedDensity',
    estimated: false,
    ...over,
  };
}

describe('summaries match a hand calculation', () => {
  // Mon 7 Dec 2026, 09:00 local and Sat 12 Dec 2026, 10:00 local.
  const mon = new Date(2026, 11, 7, 9).getTime();
  const sat = new Date(2026, 11, 12, 10).getTime();
  const city = trip({ start: mon, distance_km: 12, fuel_l: 1, end: mon + 0.75 * H, idle_s: 600, harsh_brakes: 1 });
  const hw = trip({ start: sat, distance_km: 120, fuel_l: 7, end: sat + 2 * H, idle_s: 120, harsh_accels: 2 });

  it('totals: mileage is total km / total litres', () => {
    const t = totals([city, hw]);
    expect(t.distanceKm).toBe(132);
    expect(t.fuelL).toBe(8);
    expect(t.kmpl).toBeCloseTo(16.5, 6); // 132 / 8, not the mean of 12 and 17.14
    expect(t.driveS).toBe(2.75 * 3600);
  });

  it('classifies trips by average moving speed', () => {
    // City: 12 km in 45 min less 10 min idle = 35 min -> 20.6 km/h. Highway: 120 km in 118 min -> 61 km/h.
    expect(tripKind(city, 50)).toBe('city');
    expect(tripKind(hw, 50)).toBe('highway');
    const m = monthlyMileage([city, hw], 50);
    expect(m).toHaveLength(1);
    expect(m[0].city).toBeCloseTo(12, 6);
    expect(m[0].highway).toBeCloseTo(120 / 7, 6);
  });

  it('distance by weekday', () => {
    const w = weekdayDistance([city, hw]);
    expect(w[0]).toEqual({ day: 'Mon', km: 12 });
    expect(w[5]).toEqual({ day: 'Sat', km: 120 });
  });

  it('driving style per 100 km', () => {
    const s = drivingStyle([city, hw]);
    expect(s.brakesPer100).toBeCloseTo((1 / 132) * 100, 6);
    expect(s.accelsPer100).toBeCloseTo((2 / 132) * 100, 6);
    expect(s.idlePct).toBeCloseTo((720 / (2.75 * 3600)) * 100, 6);
  });

  it('daily summary: old trips without a split are classed whole; adding twice does nothing', () => {
    const day = addTripToDaily(undefined, city, 50);
    expect(day.date).toBe(localDate(mon));
    expect(day.cityS).toBe(0.75 * 3600 - 600);
    expect(day.highwayS).toBe(0);
    expect(day.idleS).toBe(600);
    expect(addTripToDaily(day, city, 50)).toBe(day);
    const split = trip({ start: mon + 2 * H, city_s: 100, highway_s: 200, coast_s: 50, idle_s: 30 });
    const both = addTripToDaily(day, split, 50);
    expect(both.cityS).toBe(day.cityS + 100);
    expect(both.highwayS).toBe(200);
    expect(both.coastS).toBe(50);
    expect(timeSplit([both])).toEqual({ city: both.cityS, highway: 200, idle: 630, coasting: 50 });
  });

  it('change from last month compares the same number of days, hidden without last month', () => {
    const now = new Date(2026, 11, 10, 12).getTime(); // 10 Dec
    const nov3 = trip({ start: new Date(2026, 10, 3, 9).getTime(), distance_km: 20 });
    const nov20 = trip({ start: new Date(2026, 10, 20, 9).getTime(), distance_km: 50 }); // after 10 Nov: not compared
    const dec5 = trip({ start: new Date(2026, 11, 5, 9).getTime(), distance_km: 30 });
    const km = (l: TripRecord[]) => l.reduce((a, t) => a + t.distance_km, 0);
    const c = changeFromLastMonth([nov3, nov20, dec5], km, now);
    expect(c.current).toBe(30);
    expect(c.previous).toBe(20);
    expect(c.changePct).toBeCloseTo(50, 6);
    expect(changeFromLastMonth([dec5], km, now).changePct).toBeNull();
  });
});

describe('downsample', () => {
  it('keeps the peak and the dip and stays near the limit', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({ i, v: 50 + Math.sin(i / 50) * 10 }));
    rows[4321].v = 140;
    rows[7777].v = 0;
    const out = downsample(rows, 1000, (r) => r.v);
    expect(out.length).toBeLessThanOrEqual(1000);
    expect(out.length).toBeGreaterThan(900);
    expect(out.some((r) => r.i === 4321)).toBe(true);
    expect(out.some((r) => r.i === 7777)).toBe(true);
    expect(out[0].i).toBe(0);
    expect(out[out.length - 1].i).toBe(9999);
    for (let k = 1; k < out.length; k++) expect(out[k].i).toBeGreaterThan(out[k - 1].i);
  });
});

describe('gear change RPM', () => {
  it('uses the last RPM in the lower gear, skipping clutch-down samples', () => {
    const s = (gear: number | null, rpm: number) => ({ gear, rpm }) as never;
    const r = shiftRpm([s(1, 1500), s(1, 2400), s(null, 900), s(2, 1400), s(2, 2600), s(3, 1800), s(2, 2200), s(3, 1700)]);
    expect(r[0]).toEqual({ change: '1→2', rpm: 2400, count: 1 });
    expect(r[1]).toEqual({ change: '2→3', rpm: 2400, count: 2 });
  });
});

describe('backup import', () => {
  it('never adds an item twice', () => {
    const key = (x: { id: number }) => String(x.id);
    expect(onlyNew([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }, { id: 3 }], key)).toEqual([{ id: 3 }]);
  });
});

describe('sample data', () => {
  it('covers 6 months and its daily summaries add up to the trips', async () => {
    const data = createSampleData();
    const trips = await data.trips(ALL_TIME);
    const span = (trips[0].start - trips[trips.length - 1].start) / 86_400_000;
    expect(span).toBeGreaterThan(170);
    expect(trips.length).toBeGreaterThan(250);
    const days = buildDaily(trips, 50);
    const sumDays = days.reduce((a, d) => a + d.distanceKm, 0);
    expect(sumDays).toBeCloseTo(totals(trips).distanceKm, 6);
    const k = totals(trips).kmpl!;
    expect(k).toBeGreaterThan(11);
    expect(k).toBeLessThan(19);
    expect((await data.trips(rangeFor('7d'))).length).toBeLessThan(trips.length);
    expect((await data.refuels(ALL_TIME)).length).toBeGreaterThan(5);
  });

  it('samples follow the trip distance and are reduced to the limit', async () => {
    const data = createSampleData();
    const t = (await data.trips(ALL_TIME)).find((x) => x.distance_km > 60)!;
    const full = _sampleInternals.makeSamples(t);
    const km = full.reduce((a, s) => a + (s.speed ?? 0) / 3600, 0);
    expect(Math.abs(km / t.distance_km - 1)).toBeLessThan(0.08);
    expect((await data.samples(t.id, 1000)).length).toBeLessThanOrEqual(1000);
  });
});

describe('trip recorder dashboard fields', () => {
  it('splits city, highway and coasting time and records warm-up and battery', () => {
    const rec = new TripRecorder();
    let t = 0;
    const snap = (o: Partial<TripSnapshot>): TripSnapshot => ({ lph: 4, rawLph: 4, gear: 3, rpm: 2000, speed: 30, coolant: 30, voltage: 14.1, ...o });
    rec.tick(snap({ rpm: 0, speed: 0, voltage: 12.5 }), t, true);
    for (t = 1000; t <= 6000; t += 1000) rec.tick(snap({ speed: 0, rpm: 900, voltage: 11.2 }), t, true);
    expect(rec.active).toBe(true);
    t = 6000; // the loop leaves t one step ahead
    expect(rec.trip!.rest_v).toBe(12.5);
    expect(rec.trip!.crank_v).toBe(11.2);
    for (let i = 0; i < 60; i++) rec.tick(snap({ coolant: 30 + i }), (t += 1000), true); // city, warming up
    for (let i = 0; i < 300; i++) rec.tick(snap({ speed: 90, coolant: 90 }), (t += 1000), true); // highway after the 2-min window fills
    for (let i = 0; i < 20; i++) rec.tick(snap({ speed: 70, coolant: 90, coasting: true }), (t += 1000), true);
    const trip = rec.trip!;
    expect(trip.coast_s).toBe(20);
    expect(trip.city_s! + trip.highway_s!).toBe(360);
    expect(trip.highway_s!).toBeGreaterThan(200);
    expect(trip.coolant_start).toBe(30);
    expect(trip.warmup_s).toBeGreaterThan(50);
    expect(trip.charge_v).toBeCloseTo(14.1, 2);
  });
});
