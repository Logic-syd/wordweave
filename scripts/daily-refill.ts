import {
  learningEnglishWords,
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import {
  dailyRetentionPolicy,
  hasDistinctDailyRetention,
} from "../src/lib/daily-retention";
import { parseSource } from "../src/lib/markdown";
import type { Generation } from "../src/lib/schemas";
import type { Level, Versions } from "./daily-candidate";
import { sha256 } from "./daily-journal";
import { assertNoDailySourceCopy } from "./daily-overlap";
import {
  alignedSentences,
  type planDailyDraft,
  renderDailyLevel,
} from "./daily-plan";

type Plan = Extract<ReturnType<typeof planDailyDraft>, { status: "planned" }>;

// Pure replanning from the verified base. Never reverse an editor's changes
// or create more cards. The resulting fingerprint still needs full review.
export function localDensityRefill(
  sourceText: string,
  plan: Plan,
  versions: Versions,
  level: Level,
  excluded: readonly string[],
): Generation | undefined {
  if (level === "low" || sha256(sourceText) !== plan.sourceHash) return;
  const counts = publicationLevels.map((l) =>
    learningEnglishWords(versions[l].content, sourceText),
  );
  const { separation, minimumWords, levels } = dailyRetentionPolicy;
  const index = publicationLevels.indexOf(level);
  const gap = Math.ceil(counts[index - 1] * separation) - counts[index];
  const room = levels[level].maximum - counts[index];
  if (gap <= 0 || gap > room) return;
  const current = versions[level].content;
  const initial = renderDailyLevel(sourceText, plan, level);
  const selection = plan.levels[level];
  const blocks = parseSource(sourceText);
  const forbidden = new Set(excluded);
  const untouched = new Set<string>();
  const cards = new Map(current.terms.map((t) => [t.id, t]));
  const original = new Map(initial.terms.map((t) => [t.id, t]));
  for (const [i, p] of initial.paragraphs.entries()) {
    if (
      blocks[i].kind !== "paragraph" ||
      Object.keys(blocks[i].protected).length ||
      forbidden.has(p.id) ||
      JSON.stringify(current.paragraphs[i]) !== JSON.stringify(p) ||
      p.segments.some(
        (s) =>
          s.type === "term" &&
          JSON.stringify(cards.get(s.termId)) !==
            JSON.stringify(original.get(s.termId)),
      )
    )
      continue;
    untouched.add(p.id);
  }

  const pool = plan.candidates.filter(
    (c) => untouched.has(c.paragraphId) && !selection.ids.includes(c.term.id),
  );
  // Choose the smallest sufficient lexical gain. A verified phrase spans
  // at most three words. Keep source ranking for equally small alternatives.
  const options = new Map<number, typeof pool>([[0, []]]);
  for (const candidate of pool) {
    for (const [gain, used] of [...options]) {
      const total = gain + candidate.words;
      if (gain >= gap || total > room || options.has(total)) continue;
      options.set(total, [...used, candidate]);
    }
  }
  const lexical = [...options.keys()]
    .filter((n) => n >= gap)
    .sort((a, b) => a - b)[0];
  const words = options.get(lexical) ?? [];
  // Only Q28's one-to-one aligned sentence can cover a spent candidate
  // pool. Prefer the shortest complete fit; never append or truncate it.
  const sentence =
    level === "high" && !words.length
      ? alignedSentences(sourceText, plan.base, plan.candidates)
          .filter(
            (s) =>
              untouched.has(s.paragraphId) &&
              s.words >= gap &&
              s.words <= room &&
              !selection.passages.some((p) => p.paragraphId === s.paragraphId),
          )
          .sort((a, b) => a.words - b.words)[0]
      : undefined;
  if (!words.length && !sentence) return;
  const gain = sentence?.words ?? lexical;
  const selected = {
    ...selection,
    ids: selection.ids.concat(words.map((c) => c.term.id)),
    passages: sentence
      ? selection.passages.concat(sentence)
      : selection.passages,
    wordCount: selection.wordCount + gain,
  };
  const changed = new Set(words.map((c) => c.paragraphId));
  if (sentence) changed.add(sentence.paragraphId);
  try {
    const next = renderDailyLevel(
      sourceText,
      { ...plan, levels: { ...plan.levels, [level]: selected } },
      level,
    );
    const result = {
      ...current,
      paragraphs: current.paragraphs.map((p, i) =>
        changed.has(p.id) ? next.paragraphs[i] : p,
      ),
    };
    const total = validateDailyLearningVersion(result, sourceText);
    if (
      total !== counts[index] + gain ||
      total - plan.baseWords < minimumWords ||
      !hasDistinctDailyRetention(
        counts.map((n, i) => (i === index ? total : n)),
      )
    )
      return;
    assertNoDailySourceCopy(result, blocks);
    return result;
  } catch {
    // All proposed replacements are optional. An invalid seam or an
    // unrenderable paragraph may not overwrite the current reviewed draft.
    return;
  }
}
