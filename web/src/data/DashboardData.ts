// The one interface the dashboard reads through (DASHBOARD_PLAN.md section 6), so sample, simulated and
// real data are interchangeable. Trips use the recorder's numeric ids.
import type { Reading } from '../obd/decode';
import type { MileageMethod } from '../trip/fuel';
import type { DailyRecord, RefuelRecord } from '../trip/storage';
import type { FreezeFrame } from '../obd/queries';
import type { SampleRow, TripRecord } from '../trip/tripRecorder';

export type Trip = TripRecord;
export type Sample = SampleRow;
export type Refuel = RefuelRecord;
export type DailySummary = DailyRecord;
export type LiveReading = Reading;

export interface DateRange {
  /** Inclusive, ms since epoch. */
  from: number;
  /** Exclusive. */
  to: number;
}

export type FaultStatus = 'active' | 'pending' | 'permanent' | 'past';

export interface Fault {
  code: string;
  status: FaultStatus;
  firstSeen: string;
  lastSeen: string;
  freezeFrame: FreezeFrame | null;
}

export interface Capabilities {
  /** False until a compatibility check has run. Then nothing is reported as unsupported. */
  known: boolean;
  /** Service 01 PIDs the car answers, e.g. "0C". */
  pids: string[];
  mileageMethod: MileageMethod;
  /** Trips with a route (the Android app, or the sample data). */
  gps: boolean;
}

export interface DashboardData {
  readonly kind: 'local' | 'sample';
  /** Live readings. Returns an unsubscribe function. */
  live(listener: (r: LiveReading) => void): () => void;
  trips(range: DateRange): Promise<Trip[]>;
  /** Reduced to about maxPoints, keeping peaks and dips. */
  samples(tripId: number, maxPoints: number): Promise<Sample[]>;
  daily(range: DateRange): Promise<DailySummary[]>;
  refuels(range: DateRange): Promise<Refuel[]>;
  faults(): Promise<Fault[]>;
  capabilities(): Promise<Capabilities>;
}

// ---- Periods ----

export type PeriodId = '7d' | '30d' | '6m' | 'all';

export const PERIODS: { id: PeriodId; label: string }[] = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '6m', label: '6 months' },
  { id: 'all', label: 'All' },
];

const DAY = 86_400_000;

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function rangeFor(period: PeriodId, now = Date.now()): DateRange {
  const to = startOfDay(now) + DAY;
  switch (period) {
    case '7d':
      return { from: to - 7 * DAY, to };
    case '30d':
      return { from: to - 30 * DAY, to };
    case '6m': {
      const d = new Date(to);
      d.setMonth(d.getMonth() - 6);
      return { from: d.getTime(), to };
    }
    case 'all':
      return { from: 0, to };
  }
}

export const ALL_TIME: DateRange = { from: 0, to: Number.MAX_SAFE_INTEGER };

/** Local date, YYYY-MM-DD. */
export function localDate(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dateToTime(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

export const inRange = (t: number, r: DateRange) => t >= r.from && t < r.to;
