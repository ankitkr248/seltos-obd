import { series } from '../theme/colors';

/** Speed bands for the route colours, in the chart colour order. */
export const SPEED_BANDS = [
  { upTo: 30, label: 'Under 30 km/h', color: series[0] },
  { upTo: 60, label: '30–60 km/h', color: series[1] },
  { upTo: 90, label: '60–90 km/h', color: series[2] },
  { upTo: Infinity, label: '90 km/h and over', color: series[3] },
];

export const bandFor = (speed: number | null) => SPEED_BANDS.findIndex((b) => (speed ?? 0) < b.upTo);
