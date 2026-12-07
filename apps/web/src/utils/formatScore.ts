const scoreFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

export function formatScore(score: number): string {
  return scoreFormat.format(score);
}
