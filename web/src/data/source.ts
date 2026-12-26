// Which data the dashboard shows: this device's trips, or the sample set (DASHBOARD_PLAN section 6).
import { useEffect, useState } from 'react';
import { dataVersion, settingsStore } from '../app/app';
import { Store, useStore } from '../app/store';
import { storage } from '../trip/storage';
import { type DashboardData, type PeriodId, rangeFor } from './DashboardData';
import { createLocalData } from './localData';
import { createSampleData } from './sampleData';

const local = createLocalData();
const sample = createSampleData();

/** Whether the car's own trips exist (simulator drives do not count). null until the first look at IndexedDB. */
export const hasTripsStore = new Store<boolean | null>(null);
const refreshHasTrips = () =>
  storage.listTrips().then(
    (t) => hasTripsStore.set(t.some((x) => !x.simulated)),
    () => hasTripsStore.set(false),
  );
void refreshHasTrips();
dataVersion.subscribe(() => void refreshHasTrips());

export interface DataContext {
  data: DashboardData;
  isSample: boolean;
  /** Changes whenever stored data changes, so pages reload. */
  version: number;
  ready: boolean;
}

export function useDashboardData(): DataContext {
  const settings = useStore(settingsStore);
  const version = useStore(dataVersion);
  const hasTrips = useStore(hasTripsStore);
  const kind = settings.dataSource === 'auto' ? (hasTrips ? 'local' : 'sample') : settings.dataSource;
  return {
    data: kind === 'sample' ? sample : local,
    isSample: kind === 'sample',
    version,
    ready: settings.dataSource !== 'auto' || hasTrips !== null,
  };
}

export interface AsyncState<T> {
  value: T | undefined;
  loading: boolean;
  error: string | null;
}

/** Runs fn when deps change and keeps the latest result. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ value: undefined, loading: true, error: null });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    fn().then(
      (value) => alive && setState({ value, loading: false, error: null }),
      (err: unknown) => alive && setState({ value: undefined, loading: false, error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

// ---- Period filter, shared by every page that has one ----

const PERIOD_KEY = 'seltos-obd.period';
function loadPeriod(): PeriodId {
  try {
    const v = localStorage.getItem(PERIOD_KEY);
    if (v === '7d' || v === '30d' || v === '6m' || v === 'all') return v;
  } catch {
    /* storage blocked */
  }
  return '30d';
}
export const periodStore = new Store<PeriodId>(loadPeriod());
periodStore.subscribe(() => {
  try {
    localStorage.setItem(PERIOD_KEY, periodStore.get());
  } catch {
    /* storage blocked */
  }
});

export function usePeriodRange() {
  const period = useStore(periodStore);
  return { period, range: rangeFor(period) };
}
