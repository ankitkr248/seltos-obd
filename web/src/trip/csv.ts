// CSV export (PLAN.md section 10). Empty cell when there is no reading; never 0. No VIN.
import type { SampleRow } from './tripRecorder';

const BASE_COLUMNS = ['time_iso', 'speed_kmh', 'rpm', 'coolant_c', 'voltage_v', 'throttle_pct', 'load_pct', 'fuel_lph', 'gear'];

function cell(v: number | null | undefined, decimals: number): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '' : String(Number(v.toFixed(decimals)));
}

export function samplesToCsv(rows: SampleRow[], includeLocation = true): string {
  const header = includeLocation ? [...BASE_COLUMNS, 'lat', 'lon'] : BASE_COLUMNS;
  const lines = [header.join(',')];
  for (const r of rows) {
    const values = [
      new Date(r.time).toISOString(),
      cell(r.speed, 0),
      cell(r.rpm, 0),
      cell(r.coolant, 0),
      cell(r.voltage, 2),
      cell(r.throttle, 1),
      cell(r.load, 1),
      cell(r.fuel_lph, 3),
      cell(r.gear, 0),
    ];
    if (includeLocation) values.push(cell(r.lat, 6), cell(r.lon, 6));
    lines.push(values.join(','));
  }
  return lines.join('\n') + '\n';
}
