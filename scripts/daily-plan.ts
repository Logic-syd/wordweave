// Offline only. Port of the joint planner from e7ea78f:scripts/daily-plan.ts.
// The web and extension draft assembler owns alignment. Never accept a model's
// term IDs, costs, budget, markup or editorial verdict as planning inputs.
import {
  learningEnglishWords,
  learningParagraphWords,
  publicationLevels,
} from "../src/lib/daily-publication";
import {
  dailyRetentionPolicy as policy,
  hasDistinctDailyRetention,
} from "../src/lib/daily-retention";
import { englishInputs, englishPolicy } from "../src/lib/english-translation";
import { assembleDraft, readLearningDraft } from "../src/lib/learning-draft";
import {
  isLiteral,
  parseSource,
  restoreAndValidate,
  sourceContainsSentence,
} from "../src/lib/markdown";
import type { Generation, Term } from "../src/lib/schemas";
import { sha256 } from "./daily-journal";

type Level = (typeof publicationLevels)[number];
type Occurrence = {
  paragraphId: string;
  // UTF-16 offsets in the restored Chinese paragraph. One card per occurrence
  // so two meanings of the same headword never share mutable teaching fields.
  start: number;
  end: number;
  term: Term;
  words: number;
  concept: string;
};

function prepareDraft(sourceText: string, reply: unknown) {
  const sourceHash = sha256(sourceText);
  const blocks = parseSource(sourceText);
  const editable = blocks.filter((b) => !isLiteral(b));
  const inputs = englishInputs(editable, "high");
  const draft = readLearningDraft(reply, "en");
  if (
    inputs.length !== draft.paragraphs.length ||
    inputs.some((input, i) => draft.paragraphs[i].id !== input.id)
  )
    throw new Error("Missing or reordered Chinese base paragraphs.");

  const pool: Occurrence[] = [];
  let rowIndex = 0;
  const paragraphs = blocks.map((block) => {
    const { id, original } = block;
    const base = (text: string) => ({
      id,
      original,
      segments: [{ type: "text" as const, text }],
    });
    if (isLiteral(block)) return base(original);
    const input = inputs[rowIndex],
      row = draft.paragraphs[rowIndex++];
    const prose = ["paragraph", "list", "blockquote"].includes(block.kind);
    // Keep every locally eligible suggestion. Per-level budgets apply to
    // the whole article later, never to a single paragraph in isolation.
    input.learningDensity.target = prose ? row.candidates.length : 0;
    const terms: Term[] = [];
    const assembled = assembleDraft(row, input, terms, englishPolicy);
    if (
      assembled.translationStatus === "refused" ||
      row.translationStatus === "refused" ||
      (prose &&
        !/\p{Script=Han}/u.test(
          row.translation.replace(/⟦PROTECTED_\d+_\d+⟧/g, ""),
        ))
    )
      throw new Error("Missing or refused Chinese base in " + id);
    const checked = restoreAndValidate(
      { title: draft.title, terms, paragraphs: [assembled] },
      [block],
    );
    const cards = new Map(checked.terms.map((t) => [t.id, t]));
    let text = "";
    for (const segment of checked.paragraphs[0].segments) {
      if (segment.type === "text") {
        text += segment.text;
        continue;
      }
      const start = text.length;
      text += segment.meaning;
      const term = cards.get(segment.termId);
      if (
        !term ||
        term.example !== segment.sentence ||
        !sourceContainsSentence(original, segment.sentence) ||
        !segment.sentence.includes(segment.text)
      )
        throw new Error("Unverified expression in " + id);
      const words =
        learningParagraphWords({ id, segments: [segment] }) -
        learningParagraphWords(base(segment.meaning));
      if (words <= 0) continue;
      if (pool.length >= 256)
        throw new Error("Too many verified daily candidates.");
      pool.push({
        paragraphId: id,
        start,
        end: text.length,
        words,
        term: {
          ...term,
          id:
            "d_" +
            sha256(
              JSON.stringify([
                sourceHash,
                id,
                start,
                segment.text,
                segment.meaning,
              ]),
            ).slice(0, 24),
        },
        concept: JSON.stringify([
          term.lemma.toLowerCase(),
          term.partOfSpeech,
          term.meaning,
        ]),
      });
    }
    return base(text);
  });
  const base: Generation = { title: draft.title, terms: [], paragraphs };
  return {
    sourceHash,
    base,
    baseWords: learningEnglishWords(base, sourceText),
    pool,
  };
}

// Preserve V2's diversity penalties. Source order resolves ties and all
// positions are already disjoint after the shared draft selector.
function rank(pool: Occurrence[]) {
  const remaining = [...pool],
    ranked: Occurrence[] = [];
  const concepts = new Map<string, number>(),
    paragraphs = new Map<string, number>();
  const score = (c: Occurrence) =>
    (c.term.category === "technical"
      ? 100
      : c.term.partOfSpeech === "phrase"
        ? 70
        : 30) +
    Math.min(c.words, 6) * 2 -
    (concepts.get(c.concept) ?? 0) * 55 -
    (paragraphs.get(c.paragraphId) ?? 0) * 4;
  while (remaining.length) {
    const best = remaining.reduce((a, b) => (score(b) > score(a) ? b : a));
    remaining.splice(remaining.indexOf(best), 1);
    ranked.push(best);
    concepts.set(best.concept, (concepts.get(best.concept) ?? 0) + 1);
    paragraphs.set(
      best.paragraphId,
      (paragraphs.get(best.paragraphId) ?? 0) + 1,
    );
  }
  return ranked;
}

/** Jointly select nested prefixes. For a fixed middle prefix the low and high
 * losses are independent, so the search is quadratic at most. A plan is never
 * an approval or a published version. */
export function planDailyDraft(sourceText: string, reply: unknown) {
  const { pool, ...draft } = prepareDraft(sourceText, reply);
  const ranked = rank(pool);
  const counts = [draft.baseWords];
  const cards: string[] = [];
  const seen = new Set<string>();
  let first = Infinity;
  for (const [i, c] of ranked.entries()) {
    counts.push(counts[i] + c.words);
    if (!seen.has(c.concept)) {
      seen.add(c.concept);
      cards.push(c.term.id);
    }
    if (
      cards.length >= policy.minimumCards &&
      counts[i + 1] - draft.baseWords >= policy.minimumWords
    )
      first = Math.min(first, i + 1);
  }
  function loss(level: Level, end: number) {
    const bounds = policy.levels[level];
    const target = (bounds.minimum + bounds.maximum) / 2;
    return Math.abs(counts[end] - target) / target;
  }
  let best: { ends: Record<Level, number>; loss: number } | undefined;
  for (let medium = first + 1; medium < ranked.length; medium++) {
    let low = 0,
      high = 0;
    for (let i = first; i < medium; i++) {
      if (counts[i] * policy.separation > counts[medium]) break;
      if (!low || loss("low", i) < loss("low", low)) low = i;
    }
    if (!low) continue;
    for (let i = medium + 1; i <= ranked.length; i++) {
      if (!hasDistinctDailyRetention([counts[low], counts[medium], counts[i]]))
        continue;
      if (!high || loss("high", i) < loss("high", high)) high = i;
    }
    if (!high) continue;
    const ends = { low, medium, high };
    const total = publicationLevels.reduce(
      (sum, key) => sum + loss(key, ends[key]),
      0,
    );
    if (!best || total < best.loss) best = { ends, loss: total };
  }
  const input = { ...draft, candidates: ranked };
  if (!best)
    return {
      ...input,
      status: "needs_candidates" as const,
      availableWords: counts.at(-1)! - draft.baseWords,
      distinctCards: cards.length,
    };
  function level(key: Level) {
    const end = best!.ends[key];
    const ids = ranked.slice(0, end).map((c) => c.term.id);
    return {
      wordCount: counts[end],
      ids,
      cardIds: cards
        .filter((id) => ids.includes(id))
        .slice(0, policy.levels[key].cards),
    };
  }
  return {
    ...input,
    status: "planned" as const,
    levels: { low: level("low"), medium: level("medium"), high: level("high") },
  };
}
