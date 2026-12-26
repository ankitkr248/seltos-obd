// Asks the browser to keep this site's data for good, and remembers when the last backup was made.
// Without this, a browser that runs low on disk space may delete IndexedDB.
import { Store } from './store';

export interface StorageStatus {
  /** null: not known yet, or the browser cannot say. */
  persisted: boolean | null;
  usedBytes: number | null;
  lastBackup: number | null;
  /** The last write that failed, e.g. disk full: the drive is not being saved. */
  failed: string | null;
}

const BACKUP_KEY = 'seltos-obd.lastBackup';

function loadLastBackup(): number | null {
  try {
    return Number(localStorage.getItem(BACKUP_KEY)) || null;
  } catch {
    return null;
  }
}

export const storageStatus = new Store<StorageStatus>({ persisted: null, usedBytes: null, lastBackup: loadLastBackup(), failed: null });

/** `ask`: request permanent storage too. Chrome decides by itself, without a prompt. */
export async function checkStorage(ask: boolean): Promise<void> {
  const s = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!s?.persisted) return;
  try {
    let persisted = await s.persisted();
    if (!persisted && ask) persisted = await s.persist();
    const usedBytes = (await s.estimate()).usage ?? null;
    storageStatus.set((v) => ({ ...v, persisted, usedBytes }));
  } catch {
    /* status stays unknown */
  }
}

export function noteStorageFailure(err: unknown): void {
  storageStatus.set((v) => ({ ...v, failed: err instanceof Error ? err.message || err.name : String(err) }));
}

export function noteBackup(time = Date.now()): void {
  storageStatus.set((v) => ({ ...v, lastBackup: time }));
  try {
    localStorage.setItem(BACKUP_KEY, String(time));
  } catch {
    /* storage blocked */
  }
}
