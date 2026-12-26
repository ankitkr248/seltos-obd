// Reduce a long trip to about maxPoints before drawing, keeping peaks and dips (DASHBOARD_PLAN section 6).

/**
 * Splits the rows into buckets and keeps the lowest and highest row of each (by `value`), in time order.
 * The first and last rows are always kept.
 */
export function downsample<T>(rows: T[], maxPoints: number, value: (r: T) => number | null): T[] {
  if (rows.length <= maxPoints || maxPoints < 4) return rows;
  const buckets = Math.floor((maxPoints - 2) / 2);
  const size = (rows.length - 2) / buckets;
  const out: T[] = [rows[0]];
  for (let b = 0; b < buckets; b++) {
    const start = 1 + Math.floor(b * size);
    const end = Math.min(rows.length - 1, 1 + Math.floor((b + 1) * size));
    let lo = -1;
    let hi = -1;
    for (let i = start; i < end; i++) {
      const v = value(rows[i]);
      if (v === null) continue;
      if (lo < 0 || v < (value(rows[lo]) as number)) lo = i;
      if (hi < 0 || v > (value(rows[hi]) as number)) hi = i;
    }
    if (lo < 0) {
      if (start < end) out.push(rows[start]);
      continue;
    }
    if (lo === hi) out.push(rows[lo]);
    else out.push(rows[Math.min(lo, hi)], rows[Math.max(lo, hi)]);
  }
  out.push(rows[rows.length - 1]);
  return out;
}
