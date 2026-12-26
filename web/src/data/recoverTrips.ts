// At startup: finish trips that were still open when the app went away.
import { finishInterruptedTrip } from '../trip/recover';
import type { Settings } from '../trip/settings';
import { storage } from '../trip/storage';
import type { TripRecord } from '../trip/tripRecorder';
import { rebuildDaily } from './daily';

/** `recordingId`: the trip being recorded right now, left alone. Returns the trips it finished. */
export async function recoverInterruptedTrips(settings: Settings, recordingId: number | null): Promise<TripRecord[]> {
  const open = (await storage.listTrips()).filter((t) => t.end === null && t.id !== recordingId);
  const finished: TripRecord[] = [];
  for (const t of open) {
    const done = finishInterruptedTrip(t, await storage.getSamples(t.id), settings.calibrationFactor);
    if (done) {
      await storage.saveTrip(done);
      finished.push(done);
    } else {
      await storage.deleteTrip(t.id); // closed within seconds of starting: no reading was saved
    }
  }
  if (finished.length > 0) await rebuildDaily(settings.cityHighwayKmh);
  return finished;
}
