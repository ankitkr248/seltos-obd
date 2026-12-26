// PID decoders (PLAN.md section 6). A and B are the first and second data bytes.
import { hexToBytes } from '../elm/parser';
import { type FormulaId, PID_BY_HEX, type PidDef } from '../shared';

export interface FuelSystemStatus {
  system1: number;
  system2: number;
  text: string;
  /** Open loop because of load or deceleration fuel cut. */
  fuelCutOrLoad: boolean;
}

export interface MonitorInfo {
  name: string;
  available: boolean;
  complete: boolean;
}

export interface MonitorStatus {
  mil: boolean;
  dtcCount: number;
  monitors: MonitorInfo[];
}

export interface Reading {
  pid: string;
  key: string;
  value: number;
  detail?: FuelSystemStatus | MonitorStatus;
  time: number;
}

const FUEL_STATUS_TEXT: Record<number, string> = {
  0: 'Engine off',
  1: 'Open loop, warming up',
  2: 'Closed loop',
  4: 'Open loop, load or fuel cut',
  8: 'Open loop, system fault',
  16: 'Closed loop, sensor fault',
};

export function decodeFuelStatus(a: number, b = 0): FuelSystemStatus {
  return {
    system1: a,
    system2: b,
    text: FUEL_STATUS_TEXT[a] ?? `Status ${a}`,
    fuelCutOrLoad: a === 4,
  };
}

const SPARK_MONITORS = [
  'Catalyst',
  'Heated catalyst',
  'Fuel vapour (EVAP)',
  'Secondary air',
  'A/C refrigerant',
  'Oxygen sensor',
  'Oxygen sensor heater',
  'EGR / VVT',
];

export function decodeMonitorStatus(bytes: number[]): MonitorStatus {
  const [a = 0, b = 0, c = 0, d = 0] = bytes;
  const monitors: MonitorInfo[] = [
    { name: 'Misfire', available: (b & 0x01) !== 0, complete: (b & 0x10) === 0 },
    { name: 'Fuel system', available: (b & 0x02) !== 0, complete: (b & 0x20) === 0 },
    { name: 'Components', available: (b & 0x04) !== 0, complete: (b & 0x40) === 0 },
  ];
  // Bit 3 of B set means a diesel engine; the Seltos 1.5 is petrol (spark ignition).
  if ((b & 0x08) === 0) {
    SPARK_MONITORS.forEach((name, i) => {
      monitors.push({ name, available: (c & (1 << i)) !== 0, complete: (d & (1 << i)) === 0 });
    });
  }
  return { mil: (a & 0x80) !== 0, dtcCount: a & 0x7f, monitors: monitors.filter((m) => m.available) };
}

/** Numeric formulas. Returns null for formulas that are not a single number. */
export function applyFormula(formula: FormulaId, data: number[]): number | null {
  const a = data[0] ?? 0;
  const b = data[1] ?? 0;
  const ab = 256 * a + b;
  switch (formula) {
    case 'uint8':
      return a;
    case 'uint8_minus40':
      return a - 40;
    case 'pct255':
      return (100 * a) / 255;
    case 'uint16':
      return ab;
    case 'uint16_div4':
      return ab / 4;
    case 'uint16_div20':
      return ab / 20;
    case 'uint16_div100':
      return ab / 100;
    case 'uint16_div1000':
      return ab / 1000;
    case 'lambda':
      return (2 * ab) / 65536;
    case 'fuel_trim':
      return (100 * a) / 128 - 100;
    case 'coolant_ab': {
      // PID 67: A says which sensors are fitted (bit 0 = sensor A in B, bit 1 = sensor B in C).
      if (a & 0x01) return b - 40;
      if (a & 0x02) return (data[2] ?? 0) - 40;
      return null;
    }
    case 'fuel_system_status':
      return a;
    case 'monitor_status':
      return a & 0x7f;
  }
}

/** Decodes the data bytes that follow "41 PID". Returns null when the value is missing or out of range. */
export function decodePid(def: PidDef, data: number[], time = Date.now()): Reading | null {
  if (data.length < def.bytes) return null;
  const value = applyFormula(def.formula, data);
  if (value === null || !Number.isFinite(value)) return null;
  if (def.min !== undefined && value < def.min - 1e-9) return null;
  if (def.max !== undefined && value > def.max + 1e-9) return null;
  const reading: Reading = { pid: def.pid, key: def.key, value, time };
  if (def.formula === 'fuel_system_status') reading.detail = decodeFuelStatus(data[0], data[1]);
  if (def.formula === 'monitor_status') reading.detail = decodeMonitorStatus(data);
  return reading;
}

/** Decodes a full service 01 reply without header, e.g. "410C1AF8". */
export function decodeReplyHex(hex: string, time = Date.now()): Reading | null {
  const bytes = hexToBytes(hex);
  if (bytes[0] !== 0x41 || bytes.length < 3) return null;
  const pid = bytes[1].toString(16).toUpperCase().padStart(2, '0');
  const def = PID_BY_HEX[pid];
  return def ? decodePid(def, bytes.slice(2), time) : null;
}

/** Decodes a supported-PIDs bitmask reply (0100, 0120, ...). */
export function parseSupportedPids(base: number, data: number[]): { pids: string[]; nextBlock: boolean } {
  const pids: string[] = [];
  for (let byte = 0; byte < 4; byte++) {
    for (let bit = 0; bit < 8; bit++) {
      if ((data[byte] ?? 0) & (0x80 >> bit)) {
        const pid = base + byte * 8 + bit + 1;
        pids.push(pid.toString(16).toUpperCase().padStart(2, '0'));
      }
    }
  }
  const nextHex = (base + 0x20).toString(16).toUpperCase().padStart(2, '0');
  return { pids: pids.filter((p) => p !== nextHex), nextBlock: pids.includes(nextHex) };
}

export function formatValue(def: PidDef | undefined, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  return value.toFixed(def?.decimals ?? 1);
}
