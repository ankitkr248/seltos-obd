// Fuel use and mileage for the 1.5 petrol (PLAN.md section 7).
import type { FuelProps } from '../shared';

export type MileageMethod = 'fuelRate' | 'maf' | 'speedDensity' | 'none';

export const METHOD_LABELS: Record<MileageMethod, string> = {
  fuelRate: 'Fuel rate from the car (PID 5E)',
  maf: 'Airflow sensor (PID 10)',
  speedDensity: 'Speed-density (RPM, manifold pressure, intake temperature)',
  none: 'Not available',
};

const R = 8.314; // J/(mol K)
const AIR_MOLAR_MASS = 28.97; // g/mol

/** Best method the car supports: 5E, then MAF, then speed-density. */
export function chooseMethod(supported: Iterable<string>): MileageMethod {
  const s = new Set(supported);
  if (s.has('5E')) return 'fuelRate';
  if (s.has('10')) return 'maf';
  if (s.has('0C') && s.has('0B') && s.has('0F')) return 'speedDensity';
  return 'none';
}

/** L/h = MAF x 3600 / (AFR x lambda x density). Fuel trims are deliberately not applied. */
export function lphFromMaf(mafGps: number, fuel: FuelProps, lambda = 1): number {
  return (mafGps * 3600) / (fuel.afr * lambda * fuel.densityGPerL);
}

/** MAF = (RPM / 120) x MAP x displacement x VE x 28.97 / (8.314 x (IAT + 273.15)). */
export function mafFromSpeedDensity(p: {
  rpm: number;
  mapKpa: number;
  iatC: number;
  ve: number;
  displacementL: number;
}): number {
  return ((p.rpm / 120) * p.mapKpa * p.displacementL * p.ve * AIR_MOLAR_MASS) / (R * (p.iatC + 273.15));
}

/** km/l, or null while stationary (show L/h instead). Infinity while coasting with fuel cut. */
export function kmPerLitre(speedKmh: number | null | undefined, lph: number | null | undefined): number | null {
  if (speedKmh === null || speedKmh === undefined || lph === null || lph === undefined) return null;
  if (speedKmh < 3) return null;
  if (lph <= 0) return Infinity;
  return speedKmh / lph;
}

export interface CoastInputs {
  rpm?: number;
  speed?: number;
  map?: number;
  throttle?: number;
  /** PID 03 system 1 status, when the car reports it. */
  fuelStatus?: number;
}

export interface CoastConfig {
  minRpm: number;
  minSpeedKmh: number;
  maxMapKpa: number;
  throttleMarginPct: number;
}

/**
 * Engine braking in gear: the engine normally cuts fuel. Throttle at its closed value, RPM above 1300,
 * speed above 20 km/h, very low manifold pressure. PID 03 confirms it when available.
 */
export function isCoasting(s: CoastInputs, closedThrottlePct: number | null, cfg: CoastConfig): boolean {
  if (s.rpm === undefined || s.speed === undefined) return false;
  if (s.rpm <= cfg.minRpm || s.speed <= cfg.minSpeedKmh) return false;
  if (s.throttle !== undefined && closedThrottlePct !== null && s.throttle > closedThrottlePct + cfg.throttleMarginPct) return false;
  if (s.map !== undefined && s.map >= cfg.maxMapKpa) return false;
  if (s.map === undefined && s.throttle === undefined) return false;
  if (s.fuelStatus !== undefined && s.fuelStatus !== 4) return false;
  return true;
}

export interface FuelInputs extends CoastInputs {
  maf?: number;
  fuelRate?: number;
  lambda?: number;
  iat?: number;
}

export interface FuelContext {
  method: MileageMethod;
  fuel: FuelProps;
  displacementL: number;
  ve: { driving: number; idle: number; idleMaxRpm: number; idleMaxSpeedKmh: number };
  coast: CoastConfig;
  closedThrottlePct: number | null;
  /** Tank calibration factor; 1 until calibrated. */
  factor: number;
}

export interface FuelResult {
  /** Uncalibrated L/h. */
  rawLph: number | null;
  /** Calibrated L/h (raw x factor). */
  lph: number | null;
  kmpl: number | null;
  coasting: boolean;
  method: MileageMethod;
}

export function instantFuel(s: FuelInputs, ctx: FuelContext): FuelResult {
  const coasting = isCoasting(s, ctx.closedThrottlePct, ctx.coast);
  let raw: number | null = null;
  let method = ctx.method;

  // Fall back down the list if the chosen reading is missing right now.
  const tryOrder: MileageMethod[] =
    method === 'fuelRate' ? ['fuelRate', 'maf', 'speedDensity'] : method === 'maf' ? ['maf', 'speedDensity'] : [method];
  for (const m of tryOrder) {
    raw = rawLphFor(m, s, ctx);
    if (raw !== null) {
      method = m;
      break;
    }
  }
  if (raw !== null && coasting) raw = 0;
  const lph = raw === null ? null : raw * ctx.factor;
  return { rawLph: raw, lph, kmpl: kmPerLitre(s.speed, lph), coasting, method };
}

function rawLphFor(method: MileageMethod, s: FuelInputs, ctx: FuelContext): number | null {
  const lambda = s.lambda && s.lambda > 0 ? s.lambda : 1;
  switch (method) {
    case 'fuelRate':
      return s.fuelRate ?? null;
    case 'maf':
      return s.maf === undefined ? null : lphFromMaf(s.maf, ctx.fuel, lambda);
    case 'speedDensity': {
      if (s.rpm === undefined || s.map === undefined || s.iat === undefined) return null;
      if (s.rpm <= 0) return 0;
      const idle = s.rpm < ctx.ve.idleMaxRpm && (s.speed ?? 0) <= ctx.ve.idleMaxSpeedKmh;
      const maf = mafFromSpeedDensity({
        rpm: s.rpm,
        mapKpa: s.map,
        iatC: s.iat,
        ve: idle ? ctx.ve.idle : ctx.ve.driving,
        displacementL: ctx.displacementL,
      });
      return lphFromMaf(maf, ctx.fuel, lambda);
    }
    case 'none':
      return null;
  }
}

/** new factor = old factor x (litres filled / litres the app calculated). */
export function newCalibrationFactor(oldFactor: number, litresFilled: number, appLitres: number): number {
  if (appLitres <= 0 || litresFilled <= 0) return oldFactor;
  return oldFactor * (litresFilled / appLitres);
}

/** Trip average: total distance / total litres. Never the mean of live km/l values. Null until 100 m driven. */
export function tripAverageKmpl(distanceKm: number, litres: number): number | null {
  return litres > 0 && distanceKm >= 0.1 ? distanceKm / litres : null;
}
