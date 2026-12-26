// Compatibility check (PLAN.md section 5): the first screen after connecting.
import { type ElmClient, TimeoutError } from '../elm/ElmClient';
import type { SetupResult } from '../elm/init';
import { PIDS } from '../shared';
import { chooseMethod, METHOD_LABELS, type MileageMethod } from '../trip/fuel';
import { formatValue } from './decode';
import { knownSupported, queryPid, readBatteryVoltage, readPid, readRpmService22, readSupportedPids, readVin } from './queries';

export type CompatResult = 'Full' | 'Partial' | 'Not compatible';

export interface CompatibilityReport {
  id: string;
  createdAt: string;
  adapterVersion: string | null;
  adapterInfo: string | null;
  batteryVoltage: number | null;
  protocol: { number: string | null; name: string };
  service01: boolean;
  service22Rpm: number | null;
  supportedPids: string[];
  readings: { pid: string; name: string; value: string; unit: string }[];
  vin: string | null;
  readingsPerSecond: number | null;
  mileageMethod: MileageMethod;
  mileageMethodLabel: string;
  result: CompatResult;
  reason: string;
  nextStep: string;
  notes: string[];
}

export interface CompatOptions {
  progress?: (step: string) => void;
  /** How long to measure readings per second. PLAN: measure it, do not assume it. */
  measureMs?: number;
}

/** A key reading counts as available when the car supports any of its PIDs. */
const KEY_PIDS: { pids: string[]; name: string }[] = [
  { pids: ['0C'], name: 'RPM' },
  { pids: ['0D'], name: 'speed' },
  { pids: ['05', '67'], name: 'coolant' },
];

export function maskVin(vin: string | null): string {
  if (!vin) return '–';
  return vin.length <= 7 ? '•••' : `${vin.slice(0, 3)}${'•'.repeat(vin.length - 7)}${vin.slice(-4)}`;
}

export async function runCompatibilityCheck(
  client: ElmClient,
  setup: SetupResult,
  opts: CompatOptions = {},
): Promise<CompatibilityReport> {
  const progress = opts.progress ?? (() => undefined);
  const measureMs = opts.measureMs ?? 3000;
  const notes = [...setup.notes];

  // A timeout on one step is noted in the report instead of failing the whole check.
  const safe = async <T>(step: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof TimeoutError)) throw err;
      notes.push(`${step}: no reply from the adapter`);
      return fallback;
    }
  };

  progress('Adapter version and battery voltage');
  const adapterInfo = await safe(
    'Adapter version',
    async () => {
      const ati = await client.send('ATI');
      return ati.kind === 'ok' ? (ati.lines[0] ?? null) : null;
    },
    null,
  );
  const batteryVoltage = await safe('Battery voltage', () => readBatteryVoltage(client), null);

  progress('Supported readings');
  const { pids: supported, service01 } = setup.obdReachable
    ? await safe('Supported readings', () => readSupportedPids(client), { pids: new Set<string>(), service01: false })
    : { pids: new Set<string>(), service01: false };

  progress('Reading each supported value once');
  const readings: CompatibilityReport['readings'] = [];
  for (const def of knownSupported(supported)) {
    const r = await safe(`PID ${def.pid}`, () => readPid(client, def.pid), null);
    let value = 'no reply';
    let unit = '';
    if (r?.detail && 'text' in r.detail) value = r.detail.text;
    else if (r?.detail && 'mil' in r.detail) value = `Light ${r.detail.mil ? 'on' : 'off'}, ${r.detail.dtcCount} code${r.detail.dtcCount === 1 ? '' : 's'}`;
    else if (r) {
      value = formatValue(def, r.value);
      unit = def.unit;
    }
    readings.push({ pid: def.pid, name: def.name, value, unit });
  }

  progress('Vehicle identification number');
  const vin = service01 ? await safe('VIN', () => readVin(client), null) : null;

  let service22Rpm: number | null = null;
  if (!service01 && setup.first0100?.kind !== 'unable') {
    progress('Trying service 22 (22F40C)');
    service22Rpm = await safe('Service 22', () => readRpmService22(client), null);
  }

  let readingsPerSecond: number | null = null;
  if (service01 && supported.has('0C')) {
    progress('Measuring readings per second');
    const start = Date.now();
    let count = 0;
    let timeouts = 0;
    let lastOk = start;
    while (Date.now() - start < measureMs && timeouts < 3) {
      try {
        const r = await queryPid(client, '0C');
        if (r.status === 'ok') {
          count++;
          lastOk = Date.now();
        }
      } catch (err) {
        if (!(err instanceof TimeoutError)) throw err;
        timeouts++;
      }
    }
    // Rate over the time of the good replies: a dropped reply's 2 s timeout is not the adapter's speed.
    if (count > 0) readingsPerSecond = Math.round((count / Math.max(0.001, (lastOk - start) / 1000)) * 10) / 10;
    if (timeouts > 0) notes.push(`Speed test: ${timeouts} repl${timeouts === 1 ? 'y' : 'ies'} dropped by the adapter`);
    if (count === 0) notes.push('Speed test: no reply from the adapter');
    else if (readingsPerSecond !== null && readingsPerSecond < 5) notes.push('Slow adapter: fewer fast readings will be requested.');
  }

  const mileageMethod = service01 ? chooseMethod(supported) : 'none';
  const { result, reason, nextStep } = verdict(setup, service01, supported, service22Rpm, mileageMethod);

  return {
    id: `report-${Date.now()}`,
    createdAt: new Date().toISOString(),
    adapterVersion: setup.version,
    adapterInfo,
    batteryVoltage,
    protocol: { number: setup.protocolNumber, name: setup.protocolName },
    service01,
    service22Rpm,
    supportedPids: [...supported].sort(),
    readings,
    vin,
    readingsPerSecond,
    mileageMethod,
    mileageMethodLabel: METHOD_LABELS[mileageMethod],
    result,
    reason,
    nextStep,
    notes,
  };
}

function verdict(
  setup: SetupResult,
  service01: boolean,
  supported: Set<string>,
  service22Rpm: number | null,
  method: MileageMethod,
): { result: CompatResult; reason: string; nextStep: string } {
  if (!service01 && service22Rpm === null) {
    if (setup.first0100?.kind === 'unable') {
      return {
        result: 'Not compatible',
        reason:
          'The adapter works, but the car did not answer: not on the automatic search (UNABLE TO CONNECT), and not on any protocol set by hand.',
        nextStep:
          'Check the ignition is on and no other app is connected to the adapter, then run the check again. If another OBD app reads this car with the same adapter, send the log (Connect → Share logs & data). Otherwise try another known-good ELM327; if that also fails, the car probably needs a CAN FD adapter.',
      };
    }
    return {
      result: 'Not compatible',
      reason: `The car did not return live data (${setup.first0100?.errorText ?? 'no reply'}).`,
      nextStep: 'Turn the ignition on, re-pair the adapter and try again. If it keeps failing, try another adapter.',
    };
  }
  if (!service01) {
    return {
      result: 'Partial',
      reason: 'Only service 22 answered (RPM). Standard live data (service 01) is not available.',
      nextStep: 'This version reads service 01 only. A CAN FD adapter may give full access.',
    };
  }
  const missing = KEY_PIDS.filter((k) => !k.pids.some((p) => supported.has(p))).map((k) => k.name);
  if (missing.length === 0 && method !== 'none') {
    return {
      result: 'Full',
      reason: `All key readings are available. Mileage: ${METHOD_LABELS[method]}.`,
      nextStep:
        method === 'speedDensity'
          ? 'Open the dashboard. Do a tank-fill calibration for accurate mileage.'
          : 'Open the dashboard.',
    };
  }
  const parts = [];
  if (missing.length) parts.push(`missing ${missing.join(', ')}`);
  if (method === 'none') parts.push('no reading usable for mileage');
  return {
    result: 'Partial',
    reason: `Live data works, but ${parts.join(' and ')}.`,
    nextStep: 'The dashboard will show what is available.',
  };
}

const ESSENTIAL_FAST = ['0C', '0D', '0B', '10', '5E'];

/**
 * The PIDs to poll, from the report. On a slow adapter (under 5 readings/s) only the readings that
 * matter most stay in the fast group; the rest move to medium.
 */
export function planPids(report: CompatibilityReport) {
  const slow = report.readingsPerSecond !== null && report.readingsPerSecond < 5;
  const has = (pid: string) => report.supportedPids.includes(pid);
  return PIDS.filter((p) => has(p.pid) && !(p.fallbackFor && has(p.fallbackFor))).map((p) =>
    slow && p.refresh === 'fast' && !ESSENTIAL_FAST.includes(p.pid) ? { ...p, refresh: 'medium' as const } : p,
  );
}
