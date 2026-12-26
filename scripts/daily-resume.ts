import { generationSchema, type Generation } from "../src/lib/schemas";
import {
  editorialReviewSchema,
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { dailyVersionsFingerprint } from "./daily-editorial";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";
import { passedReview } from "./daily-candidate";
import { needsDailyCardPolicyReview } from "./daily-review";
import { assertNoDailySourceCopy } from "./daily-overlap";

export function savedReviews(
  checkpoints: Record<string, unknown>,
  prefix: string,
  fingerprint: string,
) {
  const stages = [4, 5, 6, 7].flatMap((version) => {
    const stage = `${prefix}.review-v${version}-${fingerprint}`;
    if (!Object.hasOwn(checkpoints, stage)) return [];
    return [
      {
        stage,
        version,
        result: editorialReviewSchema.parse(checkpoints[stage]),
      },
    ];
  });
  // Only the historical v4 -> policy re-review v5 pair can legitimately
  // have two verdicts for an identical text. Never prefer the higher score.
  if (
    stages.length > 1 &&
    !(
      stages.length === 2 &&
      stages[0].version === 4 &&
      stages[1].version === 5 &&
      needsDailyCardPolicyReview(stages[0].result)
    )
  )
    throw new Error("Ambiguous review contracts for the same candidate.");
  return stages;
}

/** Compatibility lookup for an isolated, single-triple export. This does
 * not authorize publication. A real journal with history uses replayDaily
 * to verify every parent and receipt; never guess combinations here. */
export function restoreApprovedDailyVersions(
  sourceText: string,
  prefix: string,
  checkpoints: Record<string, unknown>,
) {
  if (!/^[12]$/.test(prefix)) return;
  const keys = Object.keys(checkpoints);
  // A local edit has no receipt of its own. Only full replay can bind it to
  // its source, parent receipts and exact deterministic change.
  if (keys.some((k) => k.startsWith(prefix + ".") && k.includes(".local-")))
    return;
  const contents = {} as Record<
    (typeof publicationLevels)[number],
    { content: Generation; stage: string; words: number }
  >;
  try {
    for (const level of publicationLevels) {
      const match = new RegExp(
        `^${prefix}\\.${level}\\.(?:polish-v1|revision-v[23456]-[a-f0-9]{20})$`,
      );
      const candidates = keys.filter((k) => match.test(k));
      if (candidates.length !== 1) return;
      const stage = candidates[0];
      const content = generationSchema.parse(checkpoints[stage]);
      assertNoDailySourceCopy(content, sourceText);
      contents[level] = {
        content,
        stage: stage.replace(/\.polish-v1$/, ".polish"),
        words: validateDailyLearningVersion(content, sourceText),
      };
    }
    if (
      !hasDistinctDailyRetention(
        publicationLevels.map((l) => contents[l].words),
      )
    )
      return;
    const fp = dailyVersionsFingerprint(sourceText, contents);
    const matches = savedReviews(checkpoints, prefix, fp);
    if (
      keys.filter((k) => k.startsWith(prefix + ".review-")).length !==
      matches.length
    )
      return;
    const review = matches.at(-1);
    if (
      review?.version !== 7 &&
      publicationLevels.some((l) => contents[l].stage.includes(".revision-v6-"))
    )
      return;
    if (review && passedReview(review.result)) return { contents, review };
  } catch {
    return;
  }
}
