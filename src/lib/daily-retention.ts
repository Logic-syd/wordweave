/** One contract for generation, repair, recovery and publication. Word bands
 * guide editing; the shared 30% separation is the publication requirement. */
export const dailyRetentionPolicy = {
  minimumWords: 20,
  separation: 1.3,
  levels: {
    low: { minimum: 30, maximum: 90, cards: 12 },
    medium: { minimum: 110, maximum: 230, cards: 26 },
    high: { minimum: 250, maximum: 550, cards: 48 },
  },
} as const;

export function hasDistinctDailyRetention(counts: readonly number[]) {
  return (
    counts.length === 3 &&
    counts.every((n) => Number.isFinite(n) && n >= 0) &&
    counts[0] * dailyRetentionPolicy.separation <= counts[1] &&
    counts[1] * dailyRetentionPolicy.separation <= counts[2]
  );
}

/** Fix language first. A semantic patch is not required to meet a newly
 * derived density target; the merged versions are measured and checked again. */
export function dailyRepairWordLimits(
  index: number,
  counts: readonly number[],
  semanticRepair: boolean,
): { minimum: number; maximum?: number } {
  if (semanticRepair) return { minimum: dailyRetentionPolicy.minimumWords };
  const { separation, minimumWords } = dailyRetentionPolicy;
  return index === 0
    ? {
        minimum: minimumWords,
        maximum: Math.max(minimumWords, Math.floor(counts[1] / separation)),
      }
    : { minimum: Math.ceil(counts[index - 1] * separation) };
}
