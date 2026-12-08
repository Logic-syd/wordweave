import { expect, it } from "vitest";
import {
  dailyRepairWordLimits,
  hasDistinctDailyRetention,
  needsDailyDensityRepair,
} from "../src/lib/daily-retention";

it("accepts the real 69/98 boundary consistently in repair and publication", () => {
  const counts = [69, 98, 128];
  expect(hasDistinctDailyRetention(counts)).toBe(true);
  const bounds = dailyRepairWordLimits(0, counts, false);
  expect(bounds.maximum).toBe(75);
  expect(counts[0]).toBeLessThanOrEqual(bounds.maximum!);
  expect(hasDistinctDailyRetention([69, 89, 128])).toBe(false);
  expect(dailyRepairWordLimits(1, [69, 89, 128], false).minimum).toBe(90);
});

it("reduces an overcrowded low level before escalating medium and high", () => {
  const counts = [246, 251, 246];
  expect(needsDailyDensityRepair(0, counts)).toBe(true);
  expect(dailyRepairWordLimits(0, counts, false).maximum).toBeLessThan(110);
  expect(needsDailyDensityRepair(1, [74, 251, 246])).toBe(false);
  const high = dailyRepairWordLimits(2, [74, 251, 246], false);
  expect(high.minimum).toBe(327);
  expect(high.maximum).toBeLessThan(650);
});

it("lets a semantic correction change density without imposing a second stricter contract", () => {
  for (const index of [0, 1, 2])
    expect(dailyRepairWordLimits(index, [69, 98, 98], true)).toEqual({
      minimum: 20,
    });
  // The merged artifact still needs a density repair before publication.
  expect(hasDistinctDailyRetention([69, 98, 98])).toBe(false);
  expect(dailyRepairWordLimits(2, [69, 98, 98], false).minimum).toBe(128);
});
