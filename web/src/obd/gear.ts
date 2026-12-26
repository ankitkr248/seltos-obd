// Gear estimate for the 6-speed manual (PLAN.md section 8, "Manual gearbox extras").
// RPM / speed is nearly constant in each gear.

export interface GearConfig {
  matchTolerance: number;
  minSpeedKmh: number;
}

/** Returns 1..6, or null for clutch down / neutral / unknown. */
export function estimateGear(
  rpm: number | undefined,
  speed: number | undefined,
  ratios: number[],
  cfg: GearConfig,
): number | null {
  if (rpm === undefined || speed === undefined || speed < cfg.minSpeedKmh || rpm < 600) return null;
  const ratio = rpm / speed;
  let best = 0;
  let bestErr = Infinity;
  for (let i = 0; i < ratios.length; i++) {
    const err = Math.abs(ratio / ratios[i] - 1);
    if (err < bestErr) {
      bestErr = err;
      best = i + 1;
    }
  }
  return best > 0 && bestErr <= cfg.matchTolerance ? best : null;
}

/**
 * Learns the ratios by grouping observed rpm/speed values (1-D k-means in log space, seeded with the
 * current ratios). A gear with too few observations keeps its old value.
 */
export function learnRatios(observations: number[], current: number[], minPerGear = 20): number[] {
  const obs = observations.filter((v) => Number.isFinite(v) && v > 5 && v < 250).map(Math.log);
  if (obs.length < minPerGear) return current;
  let centres = current.map(Math.log);
  let counts = centres.map(() => 0);
  for (let iter = 0; iter < 25; iter++) {
    const sums = centres.map(() => 0);
    counts = centres.map(() => 0);
    for (const v of obs) {
      let k = 0;
      for (let i = 1; i < centres.length; i++) if (Math.abs(v - centres[i]) < Math.abs(v - centres[k])) k = i;
      sums[k] += v;
      counts[k]++;
    }
    const next = centres.map((c, i) => (counts[i] > 0 ? sums[i] / counts[i] : c));
    const moved = next.some((c, i) => Math.abs(c - centres[i]) > 1e-6);
    centres = next;
    if (!moved) break;
  }
  const learned = centres.map((c, i) => (counts[i] >= minPerGear ? Math.exp(c) : current[i]));
  // Ratios must keep falling from 1st to 6th; otherwise keep the old set.
  for (let i = 1; i < learned.length; i++) if (learned[i] >= learned[i - 1]) return current;
  return learned.map((r) => Math.round(r * 10) / 10);
}

export interface ShiftHintConfig {
  upAboveRpm: number;
  upBelowLoadPct: number;
  downBelowRpm: number;
  downAboveLoadPct: number;
}

export function shiftHint(
  gear: number | null,
  rpm: number | undefined,
  load: number | undefined,
  gears: number,
  cfg: ShiftHintConfig,
): 'up' | 'down' | null {
  if (gear === null || rpm === undefined || load === undefined) return null;
  if (gear < gears && rpm > cfg.upAboveRpm && load < cfg.upBelowLoadPct) return 'up';
  if (gear > 1 && rpm < cfg.downBelowRpm && load > cfg.downAboveLoadPct) return 'down';
  return null;
}
