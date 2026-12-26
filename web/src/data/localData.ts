// This device's own data: IndexedDB trips and the live adapter session.
import { session, sessionStore } from '../app/app';
import { storage } from '../trip/storage';
import { rebuildDaily } from './daily';
import { type Capabilities, type DashboardData, type DateRange, type Fault, inRange } from './DashboardData';
import { downsample } from './downsample';
import { loadSettings } from '../trip/settings';

/** Active, pending and permanent codes from the newest reading; codes only seen in older readings are past. */
export async function faultsFromSnapshots(): Promise<Fault[]> {
  const snaps = await storage.listFaultSnapshots(); // newest first
  if (snaps.length === 0) return [];
  const latest = snaps[0];
  const seen = new Map<string, { first: string; last: string }>();
  for (const s of [...snaps].reverse()) {
    for (const code of [...s.stored, ...s.pending, ...s.permanent]) {
      const e = seen.get(code);
      seen.set(code, { first: e?.first ?? s.time, last: s.time });
    }
  }
  const out: Fault[] = [];
  for (const [code, when] of seen) {
    const status = latest.stored.includes(code)
      ? 'active'
      : latest.pending.includes(code)
        ? 'pending'
        : latest.permanent.includes(code)
          ? 'permanent'
          : 'past';
    const ff = snaps.find((s) => s.freezeFrame?.code === code)?.freezeFrame ?? null;
    out.push({ code, status, firstSeen: when.first, lastSeen: when.last, freezeFrame: ff });
  }
  return out.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}

export function createLocalData(): DashboardData {
  return {
    kind: 'local',
    live: (listener) => session.on('reading', listener),
    trips: async (range: DateRange) => (await storage.listTrips()).filter((t) => inRange(t.start, range)),
    samples: async (tripId, maxPoints) => downsample(await storage.getSamples(tripId), maxPoints, (s) => s.speed),
    daily: async (range) => {
      let days = await storage.listDaily();
      if (days.length === 0) days = await rebuildDaily(loadSettings().cityHighwayKmh);
      return days.filter((d) => inRange(new Date(`${d.date}T12:00:00`).getTime(), range));
    },
    refuels: async (range) => (await storage.listRefuels()).filter((r) => inRange(new Date(r.date).getTime(), range)),
    faults: faultsFromSnapshots,
    capabilities: async (): Promise<Capabilities> => {
      const report = sessionStore.get().report ?? (await storage.latestReport().catch(() => null));
      const trips = await storage.listTrips().catch(() => []);
      return {
        known: !!report,
        pids: report?.supportedPids ?? [],
        mileageMethod: report?.mileageMethod ?? 'none',
        gps: trips.some((t) => t.gps_distance_km !== null),
      };
    },
  };
}
