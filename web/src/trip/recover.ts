// A trip cut off by a closed tab, a crash or an empty phone battery has no end. Close it from what was saved.
import type { SampleRow, TripConfig, TripRecord } from './tripRecorder';
import { DEFAULT_TRIP_CONFIG } from './tripRecorder';

/**
 * Returns the finished trip, or null when nothing was recorded.
 * `samples` in time order. `factor` is the tank calibration, to get back to uncalibrated litres.
 */
export function finishInterruptedTrip(
  trip: TripRecord,
  samples: SampleRow[],
  factor: number,
  cfg: TripConfig = DEFAULT_TRIP_CONFIG,
): TripRecord | null {
  const hasTotals = trip.distance_km > 0 || trip.fuel_l > 0 || trip.idle_s > 0;
  if (samples.length === 0) return hasTotals ? { ...trip, end: trip.start, incomplete: true } : null;
  const end = samples[samples.length - 1].time;
  // Totals are saved together with each batch of samples, so they match.
  if (hasTotals) return { ...trip, end, incomplete: true };

  // Recorded before totals were saved during the drive: add them up from the samples, as the recorder does.
  const out: TripRecord = { ...trip, end, incomplete: true, gear_s: {} };
  // Without a split the summaries class the whole trip as city or highway.
  delete out.city_s;
  delete out.highway_s;
  delete out.coast_s;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.speed !== null) out.max_speed = Math.max(out.max_speed, s.speed);
    if (s.coolant !== null) {
      out.coolant_start ??= s.coolant;
      out.coolant_max = Math.max(out.coolant_max ?? -Infinity, s.coolant);
    }
    const dt = i === 0 ? 0 : (s.time - samples[i - 1].time) / 1000;
    if (dt <= 0 || dt > cfg.maxGapS) continue;
    const speed = s.speed ?? 0;
    out.distance_km += (speed * dt) / 3600;
    out.fuel_l += ((s.fuel_lph ?? 0) * dt) / 3600;
    if (speed < 1 && s.rpm !== null && s.rpm >= cfg.startRpm) out.idle_s += dt;
    if (s.gear !== null) out.gear_s[String(s.gear)] = (out.gear_s[String(s.gear)] ?? 0) + dt;
  }
  out.fuel_raw_l = factor > 0 ? out.fuel_l / factor : out.fuel_l;
  return out;
}
