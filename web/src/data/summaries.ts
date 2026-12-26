// Numbers for the dashboard, as plain functions so they can be checked by hand (DASHBOARD_PLAN D2).
// Mileage for any period is total km / total litres, never an average of averages.
import { type DailySummary, type DateRange, inRange, localDate, type Refuel, type Sample, type Trip } from './DashboardData';

export const tripDurationS = (t: Trip): number => (t.end ? Math.max(0, (t.end - t.start) / 1000) : 0);

export const mileageOf = (distanceKm: number, litres: number): number | null =>
  litres > 0 && distanceKm >= 0.1 ? distanceKm / litres : null;

export interface Totals {
  trips: number;
  distanceKm: number;
  fuelL: number;
  driveS: number;
  idleS: number;
  kmpl: number | null;
}

export function totals(trips: Trip[]): Totals {
  const t = trips.reduce(
    (a, x) => ({
      trips: a.trips + 1,
      distanceKm: a.distanceKm + x.distance_km,
      fuelL: a.fuelL + x.fuel_l,
      driveS: a.driveS + tripDurationS(x),
      idleS: a.idleS + x.idle_s,
    }),
    { trips: 0, distanceKm: 0, fuelL: 0, driveS: 0, idleS: 0 },
  );
  return { ...t, kmpl: mileageOf(t.distanceKm, t.fuelL) };
}

/** City or highway trip: average moving speed below or at/above the limit. */
export function tripKind(t: Trip, limitKmh: number): 'city' | 'highway' {
  const movingH = Math.max(1, tripDurationS(t) - t.idle_s) / 3600;
  return t.distance_km / movingH < limitKmh ? 'city' : 'highway';
}

export const monthKey = (t: number): string => localDate(t).slice(0, 7);

export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

/** Every month key from the first to the last, so charts have no missing months. */
export function monthsBetween(from: number, to: number): string[] {
  const out: string[] = [];
  const d = new Date(from);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  const end = monthKey(to);
  for (let i = 0; i < 240; i++) {
    const k = monthKey(d.getTime());
    out.push(k);
    if (k >= end) break;
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}

function byMonth(trips: Trip[]): Map<string, Trip[]> {
  const m = new Map<string, Trip[]>();
  for (const t of trips) {
    const k = monthKey(t.start);
    m.set(k, [...(m.get(k) ?? []), t]);
  }
  return m;
}

function monthKeysFor(trips: Trip[]): string[] {
  if (trips.length === 0) return [];
  const starts = trips.map((t) => t.start);
  return monthsBetween(Math.min(...starts), Math.max(...starts));
}

export interface MonthlyMileage {
  month: string;
  label: string;
  all: number | null;
  city: number | null;
  highway: number | null;
}

export function monthlyMileage(trips: Trip[], limitKmh: number): MonthlyMileage[] {
  const grouped = byMonth(trips);
  return monthKeysFor(trips).map((month) => {
    const list = grouped.get(month) ?? [];
    const city = totals(list.filter((t) => tripKind(t, limitKmh) === 'city'));
    const hw = totals(list.filter((t) => tripKind(t, limitKmh) === 'highway'));
    return { month, label: monthLabel(month), all: totals(list).kmpl, city: city.kmpl, highway: hw.kmpl };
  });
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function weekdayDistance(trips: Trip[]): { day: string; km: number }[] {
  const km = [0, 0, 0, 0, 0, 0, 0];
  for (const t of trips) km[(new Date(t.start).getDay() + 6) % 7] += t.distance_km;
  return WEEKDAYS.map((day, i) => ({ day, km: km[i] }));
}

export interface TimeSplit {
  city: number;
  highway: number;
  idle: number;
  coasting: number;
}

export function timeSplit(days: DailySummary[]): TimeSplit {
  return days.reduce(
    (a, d) => ({ city: a.city + d.cityS, highway: a.highway + d.highwayS, idle: a.idle + d.idleS, coasting: a.coasting + d.coastS }),
    { city: 0, highway: 0, idle: 0, coasting: 0 },
  );
}

/** Adds one trip to its day. Trips recorded before the dashboard lack the split, so their moving time is classed whole. */
export function addTripToDaily(day: DailySummary | undefined, t: Trip, limitKmh: number): DailySummary {
  const date = localDate(t.start);
  const base: DailySummary = day ?? {
    date,
    distanceKm: 0,
    fuelL: 0,
    driveS: 0,
    cityS: 0,
    highwayS: 0,
    idleS: 0,
    coastS: 0,
    harshBrakes: 0,
    harshAccels: 0,
    tripIds: [],
  };
  if (base.tripIds.includes(t.id)) return base;
  const duration = tripDurationS(t);
  let city = t.city_s;
  let highway = t.highway_s;
  const coast = t.coast_s ?? 0;
  if (city === undefined || highway === undefined) {
    const moving = Math.max(0, duration - t.idle_s - coast);
    const kind = tripKind(t, limitKmh);
    city = kind === 'city' ? moving : 0;
    highway = kind === 'highway' ? moving : 0;
  }
  return {
    ...base,
    distanceKm: base.distanceKm + t.distance_km,
    fuelL: base.fuelL + t.fuel_l,
    driveS: base.driveS + duration,
    cityS: base.cityS + city,
    highwayS: base.highwayS + highway,
    idleS: base.idleS + t.idle_s,
    coastS: base.coastS + coast,
    harshBrakes: base.harshBrakes + t.harsh_brakes,
    harshAccels: base.harshAccels + t.harsh_accels,
    tripIds: [...base.tripIds, t.id],
  };
}

export function buildDaily(trips: Trip[], limitKmh: number): DailySummary[] {
  const days = new Map<string, DailySummary>();
  for (const t of [...trips].sort((a, b) => a.start - b.start)) {
    if (!t.end) continue;
    const key = localDate(t.start);
    days.set(key, addTripToDaily(days.get(key), t, limitKmh));
  }
  return [...days.values()];
}

export interface MonthChange {
  current: number;
  previous: number | null;
  /** Percent; null when last month has no data. */
  changePct: number | null;
}

/**
 * This month so far against the same number of days of last month. Hidden (null) when last month has no trips.
 */
export function changeFromLastMonth(trips: Trip[], value: (list: Trip[]) => number, now = Date.now()): MonthChange {
  const d = new Date(now);
  const thisStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const lastStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const lastEnd = Math.min(thisStart, lastStart + (now - thisStart));
  const cur = trips.filter((t) => inRange(t.start, { from: thisStart, to: now + 1 }));
  const lastMonthAll = trips.filter((t) => inRange(t.start, { from: lastStart, to: thisStart }));
  const prev = trips.filter((t) => inRange(t.start, { from: lastStart, to: lastEnd }));
  const current = value(cur);
  if (lastMonthAll.length === 0) return { current, previous: null, changePct: null };
  const previous = value(prev);
  return { current, previous, changePct: previous > 0 ? ((current - previous) / previous) * 100 : null };
}

export function costPerMonth(trips: Trip[], refuels: Refuel[], pricePerL: number): { month: string; label: string; used: number; paid: number }[] {
  const grouped = byMonth(trips);
  const paid = new Map<string, number>();
  for (const r of refuels) if (r.price !== null) paid.set(monthKey(new Date(r.date).getTime()), (paid.get(monthKey(new Date(r.date).getTime())) ?? 0) + r.price);
  const keys = monthKeysFor(trips);
  return keys.map((month) => ({
    month,
    label: monthLabel(month),
    used: (grouped.get(month) ?? []).reduce((a, t) => a + t.fuel_l * pricePerL, 0),
    paid: paid.get(month) ?? 0,
  }));
}

export interface StyleNumbers {
  brakesPer100: number | null;
  accelsPer100: number | null;
  idlePct: number | null;
}

export function drivingStyle(trips: Trip[]): StyleNumbers {
  const t = totals(trips);
  const per100 = (n: number) => (t.distanceKm >= 1 ? (n / t.distanceKm) * 100 : null);
  return {
    brakesPer100: per100(trips.reduce((a, x) => a + x.harsh_brakes, 0)),
    accelsPer100: per100(trips.reduce((a, x) => a + x.harsh_accels, 0)),
    idlePct: t.driveS > 0 ? (t.idleS / t.driveS) * 100 : null,
  };
}

export function drivingStylePerMonth(trips: Trip[]): ({ month: string; label: string } & StyleNumbers)[] {
  const grouped = byMonth(trips);
  return monthKeysFor(trips).map((month) => ({ month, label: monthLabel(month), ...drivingStyle(grouped.get(month) ?? []) }));
}

export function gearTime(trips: Trip[]): { gear: string; seconds: number }[] {
  const s = [0, 0, 0, 0, 0, 0];
  for (const t of trips) for (let g = 1; g <= 6; g++) s[g - 1] += t.gear_s[String(g)] ?? 0;
  return s.map((seconds, i) => ({ gear: String(i + 1), seconds }));
}

/** Average RPM just before each upshift (1→2 … 5→6), from 1 Hz samples. */
export function shiftRpm(samples: Sample[]): { change: string; rpm: number | null; count: number }[] {
  const sums = [0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0];
  let lastGear: { gear: number; rpm: number | null } | null = null;
  for (const s of samples) {
    if (s.gear === null) continue; // clutch down: keep the gear and RPM from before
    if (lastGear && s.gear === lastGear.gear + 1 && lastGear.rpm !== null && lastGear.gear <= 5) {
      sums[lastGear.gear - 1] += lastGear.rpm;
      counts[lastGear.gear - 1]++;
    }
    lastGear = { gear: s.gear, rpm: s.rpm };
  }
  return sums.map((sum, i) => ({ change: `${i + 1}→${i + 2}`, rpm: counts[i] ? sum / counts[i] : null, count: counts[i] }));
}

export function bestAndWorst(trips: Trip[], minKm = 5): { best: Trip[]; worst: Trip[] } {
  const rated = trips
    .filter((t) => t.distance_km >= minKm && mileageOf(t.distance_km, t.fuel_l) !== null)
    .sort((a, b) => mileageOf(b.distance_km, b.fuel_l)! - mileageOf(a.distance_km, a.fuel_l)!);
  return { best: rated.slice(0, 3), worst: rated.slice(-3).reverse() };
}

/** Distance driven since the newest fill-up, or null when there is none. */
export function kmSinceLastFill(refuels: Refuel[], trips: Trip[]): { km: number; since: string } | null {
  if (refuels.length === 0) return null;
  const last = [...refuels].sort((a, b) => b.date.localeCompare(a.date))[0];
  const t0 = new Date(last.date).getTime();
  return { km: trips.filter((t) => t.start >= t0).reduce((a, t) => a + t.distance_km, 0), since: last.date };
}

export const filterRange = <T extends { start: number }>(list: T[], r: DateRange): T[] => list.filter((x) => inRange(x.start, r));
