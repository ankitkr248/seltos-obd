// Typed access to the JSON files in ../shared. Both apps read the same files.
import dtcJson from '@shared/dtc.json';
import pidsJson from '@shared/pids.json';
import vehicleJson from '@shared/vehicle.json';

export type Refresh = 'fast' | 'medium' | 'slow' | 'once';

export type FormulaId =
  | 'uint8'
  | 'uint8_minus40'
  | 'pct255'
  | 'uint16'
  | 'uint16_div4'
  | 'uint16_div20'
  | 'uint16_div100'
  | 'uint16_div1000'
  | 'lambda'
  | 'fuel_trim'
  | 'coolant_ab'
  | 'fuel_system_status'
  | 'monitor_status';

export interface PidDef {
  pid: string;
  key: string;
  name: string;
  unit: string;
  bytes: number;
  formula: FormulaId;
  min?: number;
  max?: number;
  refresh: Refresh;
  decimals?: number;
  /** Read only when the car does not support this other PID. */
  fallbackFor?: string;
}

export interface FuelProps {
  label: string;
  afr: number;
  densityGPerL: number;
}

export type FuelId = 'E20' | 'E10' | 'E0';

export interface VehicleConfig {
  name: string;
  displacementL: number;
  ve: { driving: number; idle: number; idleMaxRpm: number; idleMaxSpeedKmh: number };
  coolant: { warnC: number; criticalC: number };
  voltage: {
    lowEngineOffV: number;
    lowRunningV: number;
    lowRunningForS: number;
    highV: number;
    highForS: number;
  };
  highRpm: number;
  harshBrakeKmhPerS: number;
  harshAccelKmhPerS: number;
  fuels: Record<FuelId, FuelProps>;
  defaultFuel: FuelId;
  coasting: { minRpm: number; minSpeedKmh: number; maxMapKpa: number; throttleMarginPct: number };
  trip: {
    startRpm: number;
    startForS: number;
    endEngineOffForS: number;
    endLostForS: number;
    maxGapS: number;
    sampleEveryS: number;
    flushEverySamples: number;
  };
  gearbox: { gears: number; initialRpmPerKmh: number[]; matchTolerance: number; minSpeedKmh: number };
  shiftHint: { upAboveRpm: number; upBelowLoadPct: number; downBelowRpm: number; downAboveLoadPct: number };
  calibration: { minDistanceKm: number };
}

export const PIDS: PidDef[] = pidsJson.service01 as unknown as PidDef[];
export const SUPPORT_BLOCKS: string[] = pidsJson.supportBlocks;
export const PID_BY_HEX: Record<string, PidDef> = Object.fromEntries(PIDS.map((p) => [p.pid, p]));
// Fallback PIDs share their key with the main one; the main one is listed here.
export const PID_BY_KEY: Record<string, PidDef> = Object.fromEntries(PIDS.filter((p) => !p.fallbackFor).map((p) => [p.key, p]));

export const VEHICLE: VehicleConfig = vehicleJson as unknown as VehicleConfig;

export const DTC_TEXT: Record<string, string> = dtcJson.codes;
export const DTC_GROUPS: Record<string, string> = dtcJson.groups;
export const DTC_SUBSYSTEMS: Record<string, string> = dtcJson.subsystems;
