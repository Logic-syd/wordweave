// Port of the joint planner from e7ea78f:scripts/daily-plan.ts.
// The web and extension draft assembler owns alignment. Never accept a model's
// term IDs, costs, budget, markup or editorial verdict as planning inputs.
import {
  learningEnglishWords,
  learningParagraphWords,
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import {
  dailyRetentionPolicy as policy,
  hasDistinctDailyRetention,
} from "../src/lib/daily-retention";
import { expandCompactRow } from "./daily-input-helpers";
import { restoreHeadingLevels } from "../src/lib/draft-recovery";
import { englishInputs, englishPolicy } from "../src/lib/english-translation";
import { assembleDraft, readLearningDraft } from "../src/lib/learning-draft";
import {
  isLiteral,
  parseSource,
  restoreAndValidate,
  sourceContainsSentence,
} from "../src/lib/markdown";
import {
  generationSchema,
  type Generation,
  type Term,
  type Segment,
} from "../src/lib/schemas";
import { assertNoDailySourceCopy } from "./daily-overlap";
import {
  assertSourceFileIndex,
  compactPolicy,
  isSourceFileIndex,
  isStandaloneCard,
} from "./daily-compact";
import { sha256 } from "./daily-journal";
import { supplementCompactDraft } from "./daily-supplement";
import { hasCompleteGloss, restoreNounLemma } from "./daily-gloss-guard";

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

function conceptKey(term: Term) {
  return JSON.stringify([
    term.lemma.toLowerCase(),
    term.partOfSpeech,
    term.meaning,
  ]);
}

export function prepareDraft(
  sourceText: string,
  reply: unknown,
  blocks = parseSource(sourceText),
  format: "full" | "compact" = "full",
) {
  const sourceHash = sha256(sourceText);
  const editable = blocks.filter((b) => !isLiteral(b));
  const inputs = englishInputs(editable, "high");
  const compact = format === "compact";
  const alignment = compact ? compactPolicy() : englishPolicy;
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
    if (!prose || (compact && block.kind !== "paragraph"))
      input.learningDensity.target = 0;
    else if (!compact) input.learningDensity.target = row.candidates.length;
    const terms: Term[] = [];
    const assembled = assembleDraft(
      compact ? expandCompactRow(row, input) : row,
      input,
      terms,
      alignment,
    );
    const files = compact && isSourceFileIndex(block);
    if (files) assertSourceFileIndex(block, assembled);
    if (
      assembled.translationStatus === "refused" ||
      row.translationStatus === "refused" ||
      (prose &&
        !files &&
        !/\p{Script=Han}/u.test(
          row.translation.replace(/⟦PROTECTED_\d+_\d+⟧/g, ""),
        ))
    )
      throw new Error("Missing or refused Chinese base in " + id);
    const translated = { title: draft.title, terms, paragraphs: [assembled] };
    restoreHeadingLevels(translated, [block]);
    const checked = restoreAndValidate(translated, [block]);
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
      if (compact && !isStandaloneCard(term)) continue;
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
        concept: conceptKey(term),
      });
    }
    return base(text);
  });
  const base: Generation = { title: draft.title, terms: [], paragraphs };
  assertNoDailySourceCopy(base, blocks);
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
export function planDailyDraft(
  sourceText: string,
  reply: unknown,
  format: "full" | "compact" = "full",
  options: { supplement?: boolean } = {},
) {
  const input = prepareDraft(sourceText, reply, undefined, format);
  const extended = format === "compact" && options.supplement === true;
  const plan = choosePlan(input, format, extended);
  if (!extended || plan.status === "planned") return plan;
  const supplemented = supplementCompactDraft(sourceText, reply, input.pool);
  if (!supplemented) return plan;
  const expanded = prepareDraft(sourceText, supplemented, undefined, format);
  const next = choosePlan(expanded, format, extended);
  // A local rescue may add evidence, never rewrite the base or displace
  // an already selected card to hit a word-count target.
  if (
    next.status !== "planned" ||
    JSON.stringify(next.base) !== JSON.stringify(plan.base)
  )
    return plan;
  const ids = new Set(next.candidates.map((c) => c.term.id));
  return plan.candidates.every((c) => ids.has(c.term.id)) ? next : plan;
}

function choosePlan(
  { pool, ...draft }: ReturnType<typeof prepareDraft>,
  format: "full" | "compact",
  extended: boolean,
) {
  const compact = format === "compact";
  const ordered = rank(
    extended
      ? pool
          .filter(({ term }) => hasCompleteGloss(term))
          .map((candidate) => {
            const term = restoreNounLemma(candidate.term);
            return { ...candidate, term, concept: conceptKey(term) };
          })
      : pool,
  );
  // In the compact publisher one replacement always requires one card.
  // Deduplicate *before* computing word counts. A later trim would invalidate
  // the spacing proof, and could strand a bare expression in the reader.
  const forms = new Set<string>();
  const ranked = compact
    ? ordered
        .filter(({ term }) => {
          const key = term.lemma.toLowerCase();
          if (forms.has(key)) return false;
          forms.add(key);
          return true;
        })
        .slice(0, policy.levels.high.cards)
    : ordered;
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
    if (compact && medium > policy.levels.medium.cards) break;
    let low = 0,
      high = 0;
    for (let i = first; i < medium; i++) {
      if (compact && i > policy.levels.low.cards) break;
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
  const input = { ...draft, candidates: ranked, format };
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
      cardIds: compact
        ? [...ids]
        : cards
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

// Only legacy drafts can have extra expressions without cards.
export function renderDailyLevel(
  sourceText: string,
  plan: Extract<ReturnType<typeof planDailyDraft>, { status: "planned" }>,
  level: Level,
) {
  if (sha256(sourceText) !== plan.sourceHash)
    throw new Error("Daily source changed.");
  const { ids, cardIds, wordCount } = plan.levels[level];
  const terms: Term[] = [];
  const paragraphs = plan.base.paragraphs.map((p) => {
    const text = p.segments[0].text;
    let offset = 0;
    const segments: Segment[] = [];
    const append = (value: string) => {
      if (!value) return;
      const tail = segments.at(-1);
      if (tail?.type === "text") tail.text += value;
      else segments.push({ type: "text", text: value });
    };
    // The reader concatenates all segments, including cards. Separate only
    // word boundaries created by substituting a verified expression.
    const separate = (next: string) => {
      if (
        /[\p{Script=Latin}0-9]$/u.test(segments.at(-1)?.text ?? "") &&
        /^[\p{Script=Latin}0-9]/u.test(next)
      )
        append(" ");
    };
    for (const { term, start, end } of plan.candidates
      .filter((c) => c.paragraphId === p.id && ids.includes(c.term.id))
      .sort((a, b) => a.start - b.start)) {
      if (start < offset || text.slice(start, end) !== term.meaning)
        throw new Error("Invalid daily candidate anchor.");
      const gap = text.slice(offset, start);
      separate(gap);
      append(gap);
      const form = term.grammar.currentForm;
      separate(form);
      if (cardIds.includes(term.id)) {
        terms.push(term);
        segments.push({
          type: "term",
          termId: term.id,
          text: form,
          meaning: term.meaning,
          sentence: term.example,
        });
      } else if (plan.format === "compact") {
        throw new Error("Missing card for compact replacement.");
      } else append(form);
      offset = end;
    }
    const rest = text.slice(offset);
    separate(rest);
    append(rest);
    return { ...p, segments };
  });
  const result = generationSchema.parse({
    title: plan.base.title,
    paragraphs,
    terms,
  });
  if (
    terms.length !== cardIds.length ||
    validateDailyLearningVersion(result, sourceText) !== wordCount
  )
    throw new Error("Rendered daily draft differs from its verified plan.");
  return result;
}
