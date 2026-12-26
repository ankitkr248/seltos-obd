// User settings, kept in localStorage on this device only.
import type { AlertLimits } from '../obd/alerts';
import { type FuelId, VEHICLE } from '../shared';
import type { MileageMethod } from './fuel';

export interface Settings {
  fuel: FuelId;
  fuelPricePerL: number;
  limits: AlertLimits;
  ve: { driving: number; idle: number };
  /** Tank calibration factor. 1 until a calibration is done. */
  calibrationFactor: number;
  calibrated: boolean;
  /** Totals since the app started recording, uncalibrated litres. */
  rawLitresTotal: number;
  distanceTotalKm: number;
  /** Set when the user taps "Full tank". */
  fullTankMark: { date: string; rawLitresTotal: number; distanceTotalKm: number } | null;
  gearRatios: number[];
  gearObservations: number[];
  shiftHint: boolean;
  mileageMethod: MileageMethod | 'auto';
}

const KEY = 'seltos-obd.settings.v1';
const MAX_GEAR_OBSERVATIONS = 3000;

export function defaultSettings(): Settings {
  const v = VEHICLE;
  return {
    fuel: v.defaultFuel,
    fuelPricePerL: 105,
    limits: {
      coolantWarnC: v.coolant.warnC,
      coolantCriticalC: v.coolant.criticalC,
      lowEngineOffV: v.voltage.lowEngineOffV,
      lowRunningV: v.voltage.lowRunningV,
      lowRunningForS: v.voltage.lowRunningForS,
      highV: v.voltage.highV,
      highForS: v.voltage.highForS,
      highRpm: v.highRpm,
    },
    ve: { driving: v.ve.driving, idle: v.ve.idle },
    calibrationFactor: 1,
    calibrated: false,
    rawLitresTotal: 0,
    distanceTotalKm: 0,
    fullTankMark: null,
    gearRatios: [...v.gearbox.initialRpmPerKmh],
    gearObservations: [],
    shiftHint: false,
    mileageMethod: 'auto',
  };
}

export function loadSettings(): Settings {
  const defaults = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults;
    const saved = JSON.parse(raw) as Partial<Settings>;
    return { ...defaults, ...saved, limits: { ...defaults.limits, ...saved.limits }, ve: { ...defaults.ve, ...saved.ve } };
  } catch {
    return defaults;
  }
}

export function saveSettings(s: Settings): void {
  try {
    const trimmed = { ...s, gearObservations: s.gearObservations.slice(-MAX_GEAR_OBSERVATIONS) };
    localStorage.setItem(KEY, JSON.stringify(trimmed));
  } catch {
    /* storage blocked: settings last for this visit only */
  }
}
