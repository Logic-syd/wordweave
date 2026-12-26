import { createHash } from "node:crypto";
import corrections from "../src/content/daily-editorial-revisions.json";
import {
  publicationLevels,
  validateDailyLearningVersion,
  type DailyArticle,
} from "../src/lib/daily-publication";

export function dailyEditorialPolicyFingerprint(date: string, slot: number) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        corrections.filter((c) => c.date === date && c.slot === slot),
      ),
    )
    .digest("hex")
    .slice(0, 12);
}

export function dailyVersionsFingerprint(
  sourceText: string,
  versions: Record<
    (typeof publicationLevels)[number],
    Pick<DailyArticle["versions"]["medium"], "content">
  >,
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
    if (!segment || segment.text !== edit.before)
      throw new Error(
        "The documented editorial correction does not match its exact text segment.",
      );
    if (segment.type === "term")
      paragraph!.segments[edit.segmentIndex] = {
        type: "text",
        text: edit.after,
      };
    else segment.text = edit.after;
  }
  // A reviewed human edit may translate an unsuitable learning term back into
  // Chinese. Remove only cards no longer used anywhere in that same version.
  for (const level of publicationLevels) {
    const used = new Set(
      result[level].content.paragraphs.flatMap((p) =>
        p.segments.flatMap((s) => (s.type === "term" ? [s.termId] : [])),
      ),
    );
    result[level].content.terms = result[level].content.terms.filter((t) =>
      used.has(t.id),
    );
  }
  // Semantic edits can change density. Each version must remain structurally
  // valid; the orchestrator remeasures the merged levels and repairs density
  // before validateDailyArticle can authorize publication.
  for (const level of publicationLevels)
    validateDailyLearningVersion(result[level].content, sourceText);
  return result;
}
