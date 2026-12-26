// Number and time formatting shared by the dashboard pages.

export function fmt(v: number | null | undefined, decimals = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  if (v === Infinity) return '∞';
  return v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export const money = (v: number | null | undefined, decimals = 0): string => (v === null || v === undefined ? '–' : `₹${fmt(v, decimals)}`);

/** "3 h 12 min", "45 min", "40 s". */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '–';
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Hours and minutes as two parts, for the headline card. */
export function hoursMinutes(seconds: number): { h: number; m: number } {
  const m = Math.round(seconds / 60);
  return { h: Math.floor(m / 60), m: m % 60 };
}

export type MileageUnit = 'kmpl' | 'l100km';

export function mileage(kmpl: number | null | undefined, unit: MileageUnit): { value: string; unit: string } {
  if (kmpl === null || kmpl === undefined || !Number.isFinite(kmpl) || kmpl <= 0) {
    return { value: kmpl === Infinity ? (unit === 'kmpl' ? '∞' : '0.0') : '–', unit: unit === 'kmpl' ? 'km/l' : 'L/100 km' };
  }
  return unit === 'kmpl' ? { value: fmt(kmpl, 1), unit: 'km/l' } : { value: fmt(100 / kmpl, 1), unit: 'L/100 km' };
}

export const mileageText = (kmpl: number | null | undefined, unit: MileageUnit): string => {
  const m = mileage(kmpl, unit);
  return m.value === '–' ? '–' : `${m.value} ${m.unit}`;
};

/** Converts km/l for a chart axis in the chosen unit. */
export const mileageValue = (kmpl: number | null | undefined, unit: MileageUnit): number | null =>
  kmpl === null || kmpl === undefined || kmpl <= 0 || !Number.isFinite(kmpl) ? null : unit === 'kmpl' ? kmpl : 100 / kmpl;

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const dateTime = (t: number | string): string =>
  new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const dateOnly = (t: number | string): string => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function changeText(pct: number | null): string | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  return `${pct > 0 ? '+' : ''}${fmt(pct, 0)}%`;
}
