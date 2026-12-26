// Six months of made-up Seltos driving, so the dashboard works before the first real trip (DASHBOARD_PLAN D1.1).
// Deterministic: the same date gives the same data. Shown with a "Simulated" label everywhere.
import { buildDaily } from './summaries';
import { downsample } from './downsample';
import {
  type Capabilities,
  type DashboardData,
  type DateRange,
  type Fault,
  inRange,
  type Refuel,
  type Sample,
  startOfDay,
  type Trip,
} from './DashboardData';

const DAY = 86_400_000;
/** The sample routes start near India Gate, New Delhi. Made up; no real trip. */
const ORIGIN = { lat: 28.6129, lon: 77.2295 };
const SAMPLE_PIDS = ['01', '03', '04', '05', '06', '07', '0B', '0C', '0D', '0F', '11', '1F', '2F', '31', '33', '42', '44', '46'];
const RPM_PER_KMH = [123.3, 66.7, 43.9, 33.1, 27.1, 22.3];
const SHIFT_UP_KMH = [17, 30, 45, 60, 80];
const FACTOR = 1.04;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

interface Built {
  trips: Trip[];
  refuels: Refuel[];
  faults: Fault[];
}

function makeTrip(r: () => number, start: number, kind: 'city' | 'highway', km: number, coldStart: boolean, monthIndex: number): Trip {
  const between = (lo: number, hi: number) => lo + r() * (hi - lo);
  const avgMoving = kind === 'city' ? between(16, 26) : between(56, 70);
  const movingS = (km / avgMoving) * 3600;
  const idleS = movingS * (kind === 'city' ? between(0.14, 0.24) : between(0.02, 0.06));
  const durationS = movingS + idleS;
  // Summer (April to June) uses more fuel in town because of the AC.
  const month = new Date(start).getMonth();
  const summer = month >= 3 && month <= 5 ? 0.8 : 0;
  const kmpl = kind === 'city' ? between(11.6, 13.6) - summer : between(16.9, 18.9) - summer / 2;
  const fuel = km / kmpl;
  const coastShare = kind === 'city' ? between(0.06, 0.1) : between(0.04, 0.08);
  const highwayShare = kind === 'city' ? between(0, 0.06) : between(0.74, 0.86);
  const coastS = movingS * coastShare;
  const highwayS = (movingS - coastS) * highwayShare;
  const gearShare = kind === 'city' ? [0.08, 0.22, 0.3, 0.25, 0.1, 0.05] : [0.01, 0.03, 0.06, 0.14, 0.26, 0.5];
  const gear_s: Record<string, number> = {};
  gearShare.forEach((g, i) => (gear_s[String(i + 1)] = round(movingS * g * between(0.85, 1.15), 0)));
  const winter = month === 11 || month <= 1;
  const coolantStart = coldStart ? (winter ? between(12, 18) : between(24, 31)) : between(55, 75);
  const restV = round(12.62 - monthIndex * 0.035 + between(-0.05, 0.05));
  const poisson = (mean: number) => {
    let n = 0;
    let p = Math.exp(-mean);
    let s = p;
    const u = r();
    while (u > s && n < 20) {
      n++;
      p *= mean / n;
      s += p;
    }
    return n;
  };
  return {
    id: start,
    start,
    end: Math.round(start + durationS * 1000),
    distance_km: round(km, 3),
    gps_distance_km: round(km * between(0.98, 1.02), 3),
    fuel_l: round(fuel, 3),
    fuel_raw_l: round(fuel / FACTOR, 3),
    idle_s: round(idleS, 0),
    max_speed: Math.round(kind === 'city' ? between(45, 64) : between(96, 118)),
    harsh_brakes: poisson(km * (kind === 'city' ? 0.035 : 0.01)),
    harsh_accels: poisson(km * (kind === 'city' ? 0.02 : 0.008)),
    incomplete: r() < 0.02,
    gear_s,
    method: 'speedDensity',
    estimated: false,
    city_s: round(movingS - coastS - highwayS, 0),
    highway_s: round(highwayS, 0),
    coast_s: round(coastS, 0),
    rest_v: restV,
    crank_v: round(restV - between(1.3, 1.9)),
    charge_v: round(r() < 0.25 ? between(12.9, 13.3) : between(13.9, 14.3)),
    coolant_start: Math.round(coolantStart),
    coolant_max: Math.round(between(90, 96)),
    warmup_s: coolantStart < 70 ? Math.round((winter ? 430 : 330) + between(-60, 80) + (kind === 'highway' ? -60 : 0)) : undefined,
  };
}

function build(now: number): Built {
  const r = rng(2026);
  const between = (lo: number, hi: number) => lo + r() * (hi - lo);
  const first = startOfDay(now) - 182 * DAY;
  const trips: Trip[] = [];
  for (let day = first, i = 0; day <= now; day += DAY, i++) {
    const weekday = (new Date(day).getDay() + 6) % 7; // 0 = Monday
    const monthIndex = Math.floor(i / 30);
    const at = (h: number, jitterMin: number) => day + h * 3600_000 + Math.round(between(-jitterMin, jitterMin) * 60_000);
    const plan: { start: number; kind: 'city' | 'highway'; km: number; cold: boolean }[] = [];
    if (weekday < 5) {
      if (r() < 0.93) plan.push({ start: at(8.5, 20), kind: 'city', km: between(10, 16), cold: true });
      if (r() < 0.2) plan.push({ start: at(13, 40), kind: 'city', km: between(4, 8), cold: false });
      if (r() < 0.93) plan.push({ start: at(18.3, 30), kind: 'city', km: between(11, 17), cold: true });
    } else {
      if (r() < 0.45) plan.push({ start: at(10, 45), kind: 'highway', km: between(60, 160), cold: true });
      if (r() < 0.5) plan.push({ start: at(17, 60), kind: 'city', km: between(6, 15), cold: r() < 0.5 });
    }
    for (const p of plan) {
      const t = makeTrip(r, p.start, p.kind, p.km, p.cold, monthIndex);
      if (t.end! <= now) trips.push(t);
    }
  }

  // Fill-ups: to the first click whenever about 34 L have been used.
  const refuels: Refuel[] = [];
  let used = 0;
  let km = 0;
  for (const t of trips) {
    used += t.fuel_l;
    km += t.distance_km;
    if (used >= 34) {
      const litres = round(used * between(0.98, 1.03));
      const pricePerL = between(104.4, 106.2);
      refuels.push({
        id: refuels.length + 1,
        date: new Date(t.end! + 20 * 60_000).toISOString(),
        litres,
        price: Math.round(litres * pricePerL),
        full_tank: true,
        app_litres: round(used),
        distance_km: round(km, 1),
        factor_before: FACTOR,
        factor_after: FACTOR,
      });
      used = 0;
      km = 0;
    }
  }

  const past = new Date(now - 75 * DAY).toISOString();
  const faults: Fault[] = [
    { code: 'P0456', status: 'past', firstSeen: past, lastSeen: new Date(now - 68 * DAY).toISOString(), freezeFrame: null },
  ];
  return { trips, refuels, faults };
}

/** One sample per second for a sample trip, with a made-up route. */
function makeSamples(t: Trip): Sample[] {
  const r = rng(t.id % 2147483647);
  const duration = Math.max(60, Math.round((t.end! - t.start) / 1000));
  const highway = (t.highway_s ?? 0) > (t.city_s ?? 0);
  // Speed profile, scaled afterwards so the distance matches the trip.
  const raw: number[] = [];
  let v = 0;
  let target = 0;
  let hold = 0;
  for (let i = 0; i < duration; i++) {
    if (hold-- <= 0) {
      target = highway ? (r() < 0.08 ? 40 + r() * 30 : 80 + r() * 30) : r() < 0.25 ? 0 : 20 + r() * 35;
      hold = Math.round((highway ? 60 : 15) + r() * (highway ? 180 : 40));
    }
    v += Math.max(-4, Math.min(3, target - v));
    raw.push(Math.max(0, v));
  }
  const rawKm = raw.reduce((a, x) => a + x / 3600, 0);
  const scale = rawKm > 0 ? t.distance_km / rawKm : 0;
  let heading = r() * Math.PI * 2;
  let lat = ORIGIN.lat;
  let lon = ORIGIN.lon;
  const ws = (t.warmup_s ?? 0) || 1;
  const out: Sample[] = [];
  for (let i = 0; i < duration; i++) {
    const speed = Math.min(t.max_speed, raw[i] * scale);
    const gear = speed < 2 ? null : SHIFT_UP_KMH.filter((x) => speed >= x).length + 1;
    const rpm = gear ? speed * RPM_PER_KMH[gear - 1] : 780 + r() * 30;
    if (r() < 0.02) heading += (r() - 0.5) * 1.6;
    const metres = speed / 3.6;
    lat += (Math.cos(heading) * metres) / 111_320;
    lon += (Math.sin(heading) * metres) / (111_320 * Math.cos((lat * Math.PI) / 180));
    const cs = t.coolant_start ?? 85;
    const coolant = t.warmup_s ? Math.min(91, cs + (80 - cs) * Math.min(1, i / ws) + Math.max(0, i - ws) * 0.02) : Math.min(92, cs + i * 0.05);
    const map = gear ? 35 + speed * 0.22 + r() * 6 : 33;
    out.push({
      trip_id: t.id,
      time: t.start + i * 1000,
      speed: Math.round(speed),
      rpm: Math.round(rpm),
      map: Math.round(map),
      maf: null,
      coolant: Math.round(coolant),
      voltage: round((t.charge_v ?? 14) + (r() - 0.5) * 0.1),
      throttle: round(gear ? 18 + speed * 0.12 + r() * 6 : 16.1, 1),
      load: round((map / 99) * 85, 1),
      fuel_lph: round(speed > 2 ? speed / ((t.distance_km / t.fuel_l) * (0.85 + r() * 0.3)) : 0.75, 2),
      gear,
      lat: round(lat, 6),
      lon: round(lon, 6),
    });
  }
  return out;
}

let cache: { day: number; built: Built } | null = null;

function data(now = Date.now()): Built {
  const day = startOfDay(now);
  if (!cache || cache.day !== day) cache = { day, built: build(now) };
  return cache.built;
}

export const sampleCapabilities: Capabilities = { known: true, pids: SAMPLE_PIDS, mileageMethod: 'speedDensity', gps: true };

export function createSampleData(): DashboardData {
  return {
    kind: 'sample',
    live: () => () => undefined,
    trips: async (range: DateRange) => data().trips.filter((t) => inRange(t.start, range)).sort((a, b) => b.start - a.start),
    samples: async (tripId: number, maxPoints: number) => {
      const t = data().trips.find((x) => x.id === tripId);
      return t ? downsample(makeSamples(t), maxPoints, (s) => s.speed) : [];
    },
    daily: async (range: DateRange) => buildDaily(data().trips, 50).filter((d) => inRange(new Date(`${d.date}T12:00:00`).getTime(), range)),
    refuels: async (range: DateRange) => data().refuels.filter((x) => inRange(new Date(x.date).getTime(), range)).sort((a, b) => b.date.localeCompare(a.date)),
    faults: async () => data().faults,
    capabilities: async () => sampleCapabilities,
  };
}

/** For tests. */
export const _sampleInternals = { build, makeSamples };
