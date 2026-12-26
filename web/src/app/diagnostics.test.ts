import { describe, expect, it } from 'vitest';
import type { CompatibilityReport } from '../obd/compatibility';
import { defaultSettings } from '../trip/settings';
import type { SampleRow } from '../trip/tripRecorder';
import { buildBundle, logToText, redactVin, type SavedLogEntry } from './diagnostics';

const t0 = new Date(2026, 11, 26, 18, 4, 5, 7).getTime();

const log: SavedLogEntry[] = [
  { time: t0, dir: 'tx', text: '010C' },
  { time: t0 + 1, dir: 'rx', text: '41 0C 1A F8\\r\\r>' },
  { time: t0 + 2, dir: 'tx', text: '0902' },
  { time: t0 + 3, dir: 'rx', text: '014 0: 49 02 01 4B 4E 41' },
  { time: t0 + 4, dir: 'rx', text: '1: 41 42 43 44 45 46 47' },
  { time: t0 + 5, dir: 'info', text: 'vin read' },
  { time: t0 + 6, dir: 'tx', text: '010D' },
  { time: t0 + 7, dir: 'rx', text: '41 0D 32' },
];

describe('diagnostics export', () => {
  it('hides the replies to the VIN request only', () => {
    const out = redactVin(log);
    expect(out[1].text).toBe('41 0C 1A F8\\r\\r>');
    expect(out[3].text).toBe('[VIN reply hidden]');
    expect(out[4].text).toBe('[VIN reply hidden]');
    expect(out[5].text).toBe('vin read');
    expect(out[7].text).toBe('41 0D 32');
    // The input is not changed.
    expect(log[3].text).toContain('49 02');
  });

  it('writes one readable line per entry with local time and milliseconds', () => {
    const text = logToText(log.slice(0, 2), ['Header']);
    expect(text).toBe('Header\n\n2026-12-26 18:04:05.007 → 010C\n2026-12-26 18:04:05.008 ← 41 0C 1A F8\\r\\r>\n');
  });

  it('masks the VIN in reports and drops GPS positions from samples', () => {
    const report = { id: 'r1', createdAt: '2026-12-26T12:00:00Z', vin: 'MZBABCDEFGH123456' } as CompatibilityReport;
    const row = { trip_id: 1, time: t0, speed: 40, lat: 28.6, lon: 77.2 } as SampleRow;
    const b = buildBundle({
      createdAt: t0,
      device: { userAgent: 'test', url: 'x', webSerial: true, secureContext: true, screen: '1x1' },
      settings: defaultSettings(),
      reports: [report],
      faults: [],
      alerts: [],
      refuels: [],
      trips: [],
      samples: { 1: [row] },
      logs: log,
    });
    const json = JSON.stringify(b);
    expect(json).not.toContain('MZBABCDEFGH123456');
    expect(b.reports[0].vin).toBe('MZB••••••••••3456');
    expect(b.samples[1][0]).not.toHaveProperty('lat');
    expect(b.samples[1][0]).not.toHaveProperty('lon');
    expect(b.samples[1][0].speed).toBe(40);
    expect(json).not.toContain('4B 4E 41');
  });
});
