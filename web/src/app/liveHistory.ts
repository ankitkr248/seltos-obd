// Rolling history of every live reading, and the last value of each one, kept after a disconnect so
// pages can freeze and dim it with its age (DASHBOARD_PLAN section 4).
import type { DerivedSnapshot } from './live';
import { liveStore, session } from './app';
import { Store, useStore } from './store';

export interface Point {
  t: number;
  v: number;
}

const KEEP_MS = 10 * 60_000;
const buffers = new Map<string, Point[]>();
const last = new Map<string, Point>();
let lastSnapshot: DerivedSnapshot | null = null;

/** Bumped at most 5 times a second: quick enough to read, light enough for a phone. */
export const liveVersion = new Store(0);
let pending = false;
function bump(): void {
  if (pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    liveVersion.set((v) => v + 1);
  }, 200);
}

export function pushReading(key: string, value: number, time: number): void {
  const buf = buffers.get(key) ?? [];
  buf.push({ t: time, v: value });
  while (buf.length > 0 && time - buf[0].t > KEEP_MS) buf.shift();
  buffers.set(key, buf);
  last.set(key, { t: time, v: value });
  bump();
}

session.on('reading', (r) => pushReading(r.key, r.value, r.time));

// Derived values (km/l, L/h, gear) come from the tracker's 1 Hz snapshot.
const DERIVED: (keyof DerivedSnapshot)[] = ['kmpl', 'lph', 'gear', 'voltage'];
liveStore.subscribe(() => {
  const s = liveStore.get().snapshot;
  if (!s) return;
  lastSnapshot = s;
  for (const k of DERIVED) {
    const v = s[k];
    if (typeof v === 'number' && Number.isFinite(v)) pushReading(`derived.${k}`, v, s.time);
  }
});

export function series(key: string, sinceMs = KEEP_MS, now = Date.now()): Point[] {
  return (buffers.get(key) ?? []).filter((p) => now - p.t <= sinceMs);
}

export const lastValue = (key: string): Point | undefined => last.get(key);
export const getLastSnapshot = (): DerivedSnapshot | null => lastSnapshot;

export function useLiveVersion(): number {
  return useStore(liveVersion);
}
