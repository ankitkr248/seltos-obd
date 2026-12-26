// Saved diagnostic log: adapter traffic, status changes, warnings and errors, kept in IndexedDB so it
// survives reloads and crashes. Exported with the rest of the data as files (share sheet or download).
import { isSecureContextOk, isWebSerialSupported } from '../transport/WebSerial';
import { loadSettings } from '../trip/settings';
import { storage } from '../trip/storage';
import { BUNDLE_SAMPLE_TRIPS, buildBundle, fileStamp, logToText, type DeviceInfo, type LogDir, type SavedLogEntry } from './diagnostics';

/** Newest entries kept on the phone. About 1 to 2 hours of live polling. */
const MAX_SAVED = 100_000;
const FLUSH_MS = 2000;

let buffer: SavedLogEntry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let failed = false;

export function record(dir: LogDir, text: string): void {
  buffer.push({ time: Date.now(), dir, text });
  timer ??= setTimeout(() => void flush(), FLUSH_MS);
}

export function recordError(where: string, err: unknown): void {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  record('error', `${where}: ${msg}`);
}

export async function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (buffer.length === 0) return;
  const rows = buffer;
  buffer = [];
  try {
    await storage.addLogs(rows);
  } catch (err) {
    if (!failed) console.warn('Saving the log failed', err);
    failed = true;
  }
}

function device(): DeviceInfo {
  return {
    userAgent: navigator.userAgent,
    url: location.href,
    webSerial: isWebSerialSupported(),
    secureContext: isSecureContextOk(),
    screen: `${screen.width}x${screen.height} @${devicePixelRatio}`,
  };
}

export const savedLogCount = async (): Promise<number> => {
  await flush();
  return storage.countLogs();
};

export async function clearSavedLog(): Promise<void> {
  buffer = [];
  await storage.clearLogs();
}

/** The two export files: a readable log and a JSON bundle with everything else. */
export async function exportFiles(): Promise<File[]> {
  await flush();
  const now = Date.now();
  const d = device();
  const [logs, reports, faults, alerts, refuels, trips] = await Promise.all([
    storage.listLogs(),
    storage.listReports(),
    storage.listFaultSnapshots(),
    storage.listAlerts(),
    storage.listRefuels(),
    storage.listTrips(),
  ]);
  const samples: Record<number, Awaited<ReturnType<typeof storage.getSamples>>> = {};
  for (const t of trips.slice(0, BUNDLE_SAMPLE_TRIPS)) samples[t.id] = await storage.getSamples(t.id);

  const bundle = buildBundle({ createdAt: now, device: d, settings: loadSettings(), reports, faults, alerts, refuels, trips, samples, logs });
  const header = [
    `Seltos OBD log, exported ${new Date(now).toString()}`,
    `Browser: ${d.userAgent}`,
    `Web Serial: ${d.webSerial ? 'yes' : 'no'} · secure context: ${d.secureContext ? 'yes' : 'no'}`,
    `${logs.length} entries. → sent  ← received  · info  # status  ! warning  ✗ error`,
  ];
  const name = `seltos-obd-${fileStamp(now)}`;
  return [
    new File([logToText(logs, header)], `${name}-log.txt`, { type: 'text/plain' }),
    new File([JSON.stringify(bundle, null, 1)], `${name}-data.json`, { type: 'application/json' }),
  ];
}

export function describeFiles(files: File[]): string {
  return files.map((f) => `${f.name} (${Math.max(1, Math.round(f.size / 1024))} kB)`).join(', ');
}

export function downloadFiles(files: File[]): void {
  record('info', `export: download ${describeFiles(files)}`);
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

export const canShareFiles = (): boolean =>
  typeof navigator !== 'undefined' &&
  !!navigator.canShare?.({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] });

/**
 * Opens the phone's share sheet (WhatsApp, Gmail, Drive…). 'blocked' means the browser wants a fresh tap:
 * Chrome only allows sharing shortly after one, and a large export can take longer than that.
 */
export async function shareFiles(files: File[]): Promise<'shared' | 'cancelled' | 'blocked' | 'unsupported'> {
  if (!navigator.canShare?.({ files })) return 'unsupported';
  try {
    await navigator.share({ files, title: 'Seltos OBD log' });
    record('info', `export: shared ${describeFiles(files)}`);
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    if (err instanceof DOMException && err.name === 'NotAllowedError') return 'blocked';
    recordError('share', err);
    return 'unsupported';
  }
}

// ---- Startup: page errors go into the log, and the buffer is saved before the page goes away ----

if (typeof window !== 'undefined') {
  record('info', `app opened: ${location.href}`);
  window.addEventListener('error', (e) => record('error', `page error: ${e.message} (${e.filename}:${e.lineno})`));
  window.addEventListener('unhandledrejection', (e) => recordError('unhandled', e.reason));
  window.addEventListener('pagehide', () => void flush());
  document.addEventListener('visibilitychange', () => {
    record('info', `page ${document.visibilityState}`);
    if (document.visibilityState === 'hidden') void flush();
  });
  void storage.pruneLogs(MAX_SAVED).catch(() => undefined);
}
