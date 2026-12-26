// Daily summaries are updated when a trip ends, not when a page opens (DASHBOARD_PLAN section 6).
import { localDate } from './DashboardData';
import { addTripToDaily, buildDaily } from './summaries';
import { type DailyRecord, storage } from '../trip/storage';
import type { TripRecord } from '../trip/tripRecorder';

export async function recordTripInDaily(trip: TripRecord, limitKmh: number): Promise<void> {
  const date = localDate(trip.start);
  const day = await storage.getDaily(date);
  await storage.putDaily([addTripToDaily(day, trip, limitKmh)]);
}

/** One-time fill for trips recorded before the dashboard existed, or after an import. */
export async function rebuildDaily(limitKmh: number): Promise<DailyRecord[]> {
  const trips = await storage.listTrips();
  const days = buildDaily(trips, limitKmh);
  await storage.putDaily(days);
  return days;
}
