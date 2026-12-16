const scoreFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

/** Round a finite score or percentage to at most `digits` decimal places, normalizing `-0` to `0`. */
export function roundScore(score: number, digits = 2): number {
  if (!Number.isFinite(score)) return 0;
  const factor = 10 ** digits;
  const sign = score < 0 ? -1 : 1;
  const rounded = (sign * Math.round((Math.abs(score) + Number.EPSILON) * factor)) / factor;
  return rounded === 0 ? 0 : rounded;
}

/** Format a numeric score with at most 2 decimals, returning `'—'` for non-finite values. */
export function formatScore(score: number): string {
  if (!Number.isFinite(score)) return '—';
  return scoreFormat.format(roundScore(score, 2));
}
