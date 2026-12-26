// Export and import a backup, to move trips from the phone to the laptop (DASHBOARD_PLAN section 6).
// Trips are matched by id, so importing the same file twice adds nothing.
import { type AlertRecord, type FaultRecord, type RefuelRecord, type ReminderRecord, storage } from '../trip/storage';
import { loadSettings, type Settings, withDefaults } from '../trip/settings';
import type { SampleRow, TripRecord } from '../trip/tripRecorder';
import { rebuildDaily } from './daily';

export interface Backup {
  format: 'seltos-obd-backup';
  version: 1;
  createdAt: string;
  includesLocation: boolean;
  trips: TripRecord[];
  samples: SampleRow[];
  refuels: RefuelRecord[];
  faults: FaultRecord[];
  alerts: AlertRecord[];
  reminders: ReminderRecord[];
  /** Fuel price, limits, tank calibration, learned gears and the recorded totals. Missing in older backups. */
  settings?: Partial<Settings>;
}

export interface ImportCounts {
  trips: number;
  samples: number;
  refuels: number;
  faults: number;
  alerts: number;
  reminders: number;
  skippedTrips: number;
  /** Settings to apply. Only when this device had no trips yet, so a phone import never replaces a laptop's own. */
  settings: Settings | null;
}

/** Items whose key is not already present (and not repeated within the incoming list). */
export function onlyNew<T>(existing: T[], incoming: T[], key: (x: T) => string): T[] {
  const seen = new Set(existing.map(key));
  const out: T[] = [];
  for (const x of incoming) {
    const k = key(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

function withoutId<T extends { id?: number }>(x: T): T {
  const copy = { ...x };
  delete copy.id;
  return copy;
}

export const refuelKey =(r: RefuelRecord) => `${r.date}|${r.litres}`;
export const faultKey = (f: FaultRecord) => f.time;
export const alertKey = (a: AlertRecord) => `${a.time}|${a.type}`;

export async function makeBackup(includeLocation: boolean): Promise<Backup> {
  const [allTrips, refuels, faults, alerts, reminders] = await Promise.all([
    storage.listTrips(),
    storage.listRefuels(),
    storage.listFaultSnapshots(),
    storage.listAlerts(),
    storage.listReminders(),
  ]);
  // A trip still being recorded waits for the next backup: imports skip known ids, so half a trip would stay half.
  const trips = allTrips.filter((t) => t.end !== null);
  const samples: SampleRow[] = [];
  for (const t of trips) {
    for (const s of await storage.getSamples(t.id)) samples.push(includeLocation ? s : { ...s, lat: null, lon: null });
  }
  return {
    format: 'seltos-obd-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    includesLocation: includeLocation,
    trips,
    samples,
    refuels,
    faults,
    alerts,
    reminders,
    settings: loadSettings(),
  };
}

export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Seltos OBD backup (not valid JSON).');
  }
  const b = data as Partial<Backup>;
  if (b?.format !== 'seltos-obd-backup' || b.version !== 1 || !Array.isArray(b.trips)) {
    throw new Error('This file is not a Seltos OBD backup. Use Settings, Export backup to make one.');
  }
  return {
    ...b,
    samples: b.samples ?? [],
    refuels: b.refuels ?? [],
    faults: b.faults ?? [],
    alerts: b.alerts ?? [],
    reminders: b.reminders ?? [],
  } as Backup;
}

export async function importBackup(b: Backup, cityHighwayKmh: number): Promise<ImportCounts> {
  const [trips, refuels, faults, alerts, reminders] = await Promise.all([
    storage.listTrips(),
    storage.listRefuels(),
    storage.listFaultSnapshots(),
    storage.listAlerts(),
    storage.listReminders(),
  ]);
  const newTrips = onlyNew(trips, b.trips, (t) => String(t.id));
  const newIds = new Set(newTrips.map((t) => t.id));
  const newSamples = b.samples.filter((s) => newIds.has(s.trip_id));
  const newRefuels = onlyNew(refuels, b.refuels, refuelKey);
  const newFaults = onlyNew(faults, b.faults, faultKey);
  const newAlerts = onlyNew(alerts, b.alerts, alertKey);
  const newReminders = onlyNew(reminders, b.reminders, (r) => r.id);

  for (const t of newTrips) await storage.saveTrip(t);
  for (let i = 0; i < newSamples.length; i += 2000) await storage.addSamples(newSamples.slice(i, i + 2000));
  // Auto-numbered stores get fresh ids on this device.
  for (const r of newRefuels) await storage.addRefuel(withoutId(r));
  for (const f of newFaults) await storage.addFaultSnapshot(withoutId(f));
  for (const a of newAlerts) await storage.addAlert(withoutId(a));
  for (const r of newReminders) await storage.saveReminder(r);
  if (newTrips.length > 0) await rebuildDaily(cityHighwayKmh);

  return {
    trips: newTrips.length,
    samples: newSamples.length,
    refuels: newRefuels.length,
    faults: newFaults.length,
    alerts: newAlerts.length,
    reminders: newReminders.length,
    skippedTrips: b.trips.length - newTrips.length,
    settings: trips.length === 0 && b.settings ? withDefaults(b.settings) : null,
  };
}
