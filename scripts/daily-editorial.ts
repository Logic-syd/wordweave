import { createHash } from "node:crypto";
import corrections from "../src/content/daily-editorial-revisions.json";
import {
  publicationLevels,
  validateDailyLearningVersion,
  type DailyArticle,
} from "../src/lib/daily-publication";

export function dailyVersionsFingerprint(
  sourceText: string,
  versions: DailyArticle["versions"],
) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        sourceText,
        versions: publicationLevels.map((level) => versions[level].content),
      }),
    )
    .digest("hex")
    .slice(0, 20);
}

/** A documented human correction only applies to its exact reviewed draft.
 * It changes the review fingerprint; it never creates or reuses an approval.
 */
export function applyDailyEditorialCorrections(
  date: string,
  slot: number,
  sourceText: string,
  versions: DailyArticle["versions"],
  records = corrections,
) {
  const fingerprint = dailyVersionsFingerprint(sourceText, versions);
  const correction = records.find(
    (item) =>
      item.date === date &&
      item.slot === slot &&
      item.expectedFingerprint === fingerprint,
  );
  if (!correction) return versions;
  const result = structuredClone(versions);
  for (const edit of correction.edits) {
    if (!publicationLevels.some((level) => level === edit.level))
      throw new Error("Unknown editorial correction level.");
    const level = edit.level as (typeof publicationLevels)[number];
    const paragraph = result[level].content.paragraphs.find(
      (p) => p.id === edit.paragraphId,
    );
    const segment = paragraph?.segments[edit.segmentIndex];
    if (segment?.type !== "text" || segment.text !== edit.before)
      throw new Error(
        "The documented editorial correction does not match its exact text segment.",
      );
    segment.text = edit.after;
  }
  const counts = publicationLevels.map((level) =>
    validateDailyLearningVersion(result[level].content, sourceText),
  );
  if (!(counts[0] * 1.3 <= counts[1] && counts[1] * 1.3 <= counts[2]))
    throw new Error(
      "Editorial corrections must preserve distinct English retention levels.",
    );
  return result;
}
