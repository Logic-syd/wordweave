import { generationSchema, type Generation } from "../src/lib/schemas";
import {
  editorialReviewSchema,
  publicationLevels,
  validateDailyLearningVersion,
  type DailyArticle,
} from "../src/lib/daily-publication";
import { dailyVersionsFingerprint } from "./daily-editorial";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";

/** Recover older journals that saved versions/reviews but not the complete
 * approved article. A matching approval and all current validators are required;
 * recency or high scores alone never authorize a different text. */
export function restoreApprovedDailyVersions(
  sourceText: string,
  prefix: string,
  checkpoints: Record<string, unknown>,
) {
  const reviews = new Map<
    string,
    { stage: string; result: DailyArticle["review"]["result"] }
  >();
  for (const [stage, value] of Object.entries(checkpoints)) {
    const match = stage.match(
      new RegExp(`^${prefix}\\.review-v[45]-([a-f0-9]{20})$`),
    );
    const parsed = editorialReviewSchema.safeParse(value);
    if (
      match &&
      parsed.success &&
      parsed.data.approved &&
      !parsed.data.issues.length &&
      Math.min(
        parsed.data.fidelity,
        parsed.data.naturalness,
        parsed.data.learningValue,
      ) >= 4
    )
      reviews.set(match[1], { stage, result: parsed.data });
  }
  if (!reviews.size) return;
  const candidates = Object.fromEntries(
    publicationLevels.map((level) => {
      const found: { content: Generation; stage: string; words: number }[] = [];
      for (const [stage, value] of Object.entries(checkpoints).reverse()) {
        if (
          !new RegExp(
            `^${prefix}\\.${level}\\.(?:polish-v1|revision-v[234]-[a-f0-9]+)$`,
          ).test(stage)
        )
          continue;
        const parsed = generationSchema.safeParse(value);
        if (!parsed.success) continue;
        try {
          found.push({
            content: parsed.data,
            stage: stage.replace(/\.polish-v1$/, ".polish"),
            words: validateDailyLearningVersion(parsed.data, sourceText),
          });
        } catch {
          /* Invalid candidates cannot recover an approval. */
        }
        if (found.length === 8) break;
      }
      return [level, found];
    }),
  ) as Record<
    (typeof publicationLevels)[number],
    { content: Generation; stage: string; words: number }[]
  >;
  for (const low of candidates.low)
    for (const medium of candidates.medium)
      for (const high of candidates.high) {
        if (!hasDistinctDailyRetention([low.words, medium.words, high.words]))
          continue;
        const versions = {
          low: { content: low.content },
          medium: { content: medium.content },
          high: { content: high.content },
        };
        // The fingerprint deliberately includes source and exact content, excluding
        // receipts. Metadata is reattached only from the actual saved API calls.
        const fingerprint = dailyVersionsFingerprint(
          sourceText,
          versions as DailyArticle["versions"],
        );
        const review = reviews.get(fingerprint);
        if (review) return { contents: { low, medium, high }, review };
      }
}
