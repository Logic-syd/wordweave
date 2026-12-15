import type { Generation, Settings } from "../src/lib/schemas";
import { dailyRetentionPolicy } from "../src/lib/daily-retention";
import { validateDailyLearningVersion } from "../src/lib/daily-publication";

/** Reuse an earlier source-aligned draft when a later edit missed the level.
 * It still needs final cross-level checks and a fresh exact-content review. */
export function chooseDailyDraft(
  sourceText: string,
  retention: Settings["retention"],
  polished: Generation,
  base: Generation,
) {
  // Polishing can copy a whole list back from the source. Restore only
  // identical, card-free blocks so dictionary references cannot change.
  polished = {
    ...polished,
    paragraphs: polished.paragraphs.map((paragraph, index) => {
      const earlier = base.paragraphs[index];
      if (
        earlier?.id === paragraph.id &&
        earlier.original === paragraph.original &&
        paragraph.translationStatus !== "refused" &&
        paragraph.segments.every((s) => s.type === "text") &&
        paragraph.segments.map((s) => s.text).join("") === paragraph.original &&
        earlier.segments.every((s) => s.type === "text") &&
        earlier.segments.some((s) => /\p{Script=Han}/u.test(s.text))
      )
        return earlier;
      return paragraph;
    }),
  };
  const band = dailyRetentionPolicy.levels[retention];
  const currentWords = validateDailyLearningVersion(polished, sourceText);
  if (currentWords >= band.minimum && currentWords <= band.maximum)
    return { content: polished, usedBase: false };
  const used = new Set(
    base.paragraphs.flatMap((p) =>
      p.segments.flatMap((s) => (s.type === "term" ? [s.termId] : [])),
    ),
  );
  const candidate = {
    ...base,
    terms: base.terms.filter((t) => used.has(t.id)),
  };
  try {
    const words = validateDailyLearningVersion(candidate, sourceText);
    if (words >= band.minimum && words <= band.maximum)
      return { content: candidate, usedBase: true };
  } catch {
    // Missing cards, original quotations or markers cannot be bypassed.
  }
  return { content: polished, usedBase: false };
}
