// IndexedDB storage, on this device only. Clearing browser data deletes it, so the UI offers CSV export.
import type { SavedLogEntry } from '../app/diagnostics';
import type { AlertType } from '../obd/alerts';
import type { CompatibilityReport } from '../obd/compatibility';
import type { FaultSnapshot } from '../obd/session';
import type { SampleRow, TripRecord } from './tripRecorder';

export interface RefuelRecord {
  id?: number;
  date: string;
  litres: number;
  price: number | null;
  full_tank: boolean;
  /** Litres the app calculated (calibrated with the factor in use) since the previous full tank. */
  app_litres: number | null;
  distance_km: number | null;
  factor_before: number;
  factor_after: number;
}

export interface AlertRecord {
  id?: number;
  time: number;
  type: AlertType;
  value: number;
  trip_id: number | null;
}

export interface FaultRecord extends FaultSnapshot {
  id?: number;
}

const DB_NAME = 'seltos-obd';
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (event.oldVersion < 1) {
        db.createObjectStore('trips', { keyPath: 'id' });
        const samples = db.createObjectStore('samples', { autoIncrement: true });
        samples.createIndex('trip_id', 'trip_id');
        db.createObjectStore('faults', { keyPath: 'id', autoIncrement: true });
        db.createObjectStore('refuels', { keyPath: 'id', autoIncrement: true });
        const alerts = db.createObjectStore('alerts', { keyPath: 'id', autoIncrement: true });
        alerts.createIndex('trip_id', 'trip_id');
        db.createObjectStore('reports', { keyPath: 'id' });
      }
      // Version 2: the diagnostic log (app/logbook.ts). Keys go up in time order.
      if (event.oldVersion < 2) db.createObjectStore('logs', { autoIncrement: true });
    };
    req.onsuccess = () => {
      const db = req.result;
      // A newer version of the app opened in another tab: let it upgrade, reopen on next use.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function put(store: string, value: unknown): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await done(tx);
}

async function getAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return result(db.transaction(store).objectStore(store).getAll() as IDBRequest<T[]>);
}

export const storage = {
  saveTrip: (trip: TripRecord) => put('trips', trip),

  async listTrips(): Promise<TripRecord[]> {
    const trips = await getAll<TripRecord>('trips');
    return trips.sort((a, b) => b.start - a.start);
  },

  async getTrip(id: number): Promise<TripRecord | undefined> {
    const db = await openDb();
    return result(db.transaction('trips').objectStore('trips').get(id) as IDBRequest<TripRecord | undefined>);
  },

  async addSamples(rows: SampleRow[]): Promise<void> {
    if (rows.length === 0) return;
    const db = await openDb();
    const tx = db.transaction('samples', 'readwrite');
    const store = tx.objectStore('samples');
    for (const r of rows) store.add(r);
    await done(tx);
  },

  async getSamples(tripId: number): Promise<SampleRow[]> {
    const db = await openDb();
    const idx = db.transaction('samples').objectStore('samples').index('trip_id');
    const rows = await result(idx.getAll(IDBKeyRange.only(tripId)) as IDBRequest<SampleRow[]>);
    return rows.sort((a, b) => a.time - b.time);
  },

  async deleteTrip(id: number): Promise<void> {
    const db = await openDb();
    const tx = db.transaction(['trips', 'samples', 'alerts'], 'readwrite');
    tx.objectStore('trips').delete(id);
    for (const name of ['samples', 'alerts']) {
      const idx = tx.objectStore(name).index('trip_id');
      const req = idx.openKeyCursor(IDBKeyRange.only(id));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          tx.objectStore(name).delete(cursor.primaryKey);
          cursor.continue();
        }
      };
    }
    await done(tx);
  },

  addAlert: (a: AlertRecord) => put('alerts', a),
  async listAlerts(): Promise<AlertRecord[]> {
    return (await getAll<AlertRecord>('alerts')).sort((a, b) => b.time - a.time);
  },
  async getTripAlerts(tripId: number): Promise<AlertRecord[]> {
    const db = await openDb();
    const idx = db.transaction('alerts').objectStore('alerts').index('trip_id');
    return result(idx.getAll(IDBKeyRange.only(tripId)) as IDBRequest<AlertRecord[]>);
  },

  addFaultSnapshot: (f: FaultRecord) => put('faults', f),
  async listFaultSnapshots(): Promise<FaultRecord[]> {
    return (await getAll<FaultRecord>('faults')).sort((a, b) => b.time.localeCompare(a.time));
  },

  addRefuel: (r: RefuelRecord) => put('refuels', r),
  async listRefuels(): Promise<RefuelRecord[]> {
    return (await getAll<RefuelRecord>('refuels')).sort((a, b) => b.date.localeCompare(a.date));
  },

  saveReport: (r: CompatibilityReport) => put('reports', r),
  async latestReport(): Promise<CompatibilityReport | null> {
    return (await storage.listReports())[0] ?? null;
  },
  async listReports(): Promise<CompatibilityReport[]> {
    return (await getAll<CompatibilityReport>('reports')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async addLogs(rows: SavedLogEntry[]): Promise<void> {
    if (rows.length === 0) return;
    const db = await openDb();
    const tx = db.transaction('logs', 'readwrite');
    const store = tx.objectStore('logs');
    for (const r of rows) store.add(r);
    await done(tx);
  },
  /** Oldest first. */
  listLogs: () => getAll<SavedLogEntry>('logs'),
  async countLogs(): Promise<number> {
    const db = await openDb();
    return result(db.transaction('logs').objectStore('logs').count());
  },
  /** Keeps the newest `keep` entries. */
  async pruneLogs(keep: number): Promise<void> {
    const db = await openDb();
    const tx = db.transaction('logs', 'readwrite');
    const store = tx.objectStore('logs');
    const cursor = await result(store.openKeyCursor(null, 'prev'));
    if (cursor && typeof cursor.key === 'number' && cursor.key > keep) store.delete(IDBKeyRange.upperBound(cursor.key - keep));
    await done(tx);
  },
  async clearLogs(): Promise<void> {
    const db = await openDb();
    const tx = db.transaction('logs', 'readwrite');
    tx.objectStore('logs').clear();
    await done(tx);
  },
};
