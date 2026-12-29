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
import { restoreHeadingLevels } from "../src/lib/draft-recovery";
import { englishInputs, englishPolicy } from "../src/lib/english-translation";
import { assembleDraft, readLearningDraft } from "../src/lib/learning-draft";
import { sentenceParts } from "../src/lib/translation-source";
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

// Exact positions alone cannot establish equal scope. For the shared draft,
// keep the grammatical frame in Chinese and teach short lexical units. A
// rejected nomination costs nothing: its original Chinese remains in place.
function lexicalSpan(form: string, anchor: string) {
  const words = form.trim().split(/\s+/);
  if (words.length > 3) return false;
  // Dependent fragments often swallow the object of a preposition, a
  // relative clause or an example when pasted into the Chinese sentence.
  if (
    /\b(?:a|an|the|of|to|for|from|by|as|on|at|with|in|into|and|or|than|that|which|who|is|was|are|were|be|been|has|have|had|their|your|its|they|we|you|this|these|those|it)\b/i.test(
      form,
    )
  )
    return false;
  // Don't remove attributive clauses, enumerations or quantified facts
  // just because they have a unique location in the translated sentence.
  if (
    /的|以及|包括|例如|之一|至少|至多|只有|仅有|超过|不到|而且|[一二三四五六七八九十两几多]+[个项次种类年月天倍家位份条]/u.test(
      anchor,
    )
  )
    return false;
  return anchor.length <= Math.max(6, words.length * 4);
}

export function prepareDraft(
  sourceText: string,
  reply: unknown,
  blocks = parseSource(sourceText),
) {
  const sourceHash = sha256(sourceText);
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
      const words =
        learningParagraphWords({ id, segments: [segment] }) -
        learningParagraphWords(base(segment.meaning));
      if (words <= 0 || !lexicalSpan(segment.text, segment.meaning)) continue;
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

// Technical articles can contain many unavoidable product names, so even
// using every verified card may leave high too close to medium. Only replace
// the single unmarked sentence of a plain paragraph when every other pair
// is pinned in order by a verified card and its verbatim translated example.
// Never append a translation, invent a card or copy the whole paragraph.
export function alignedSentences(
  source: string,
  base: Generation,
  pool: Occurrence[],
) {
  const segmenter = new Intl.Segmenter("zh-CN", { granularity: "sentence" });
  const count = (text: string) =>
    learningParagraphWords({ id: "", segments: [{ type: "text", text }] });
  const blocks = parseSource(source);
  return englishInputs(blocks, "high").flatMap(
    ({ id, kind, sentences, protectedTokens }, i) => {
      if (
        kind !== "paragraph" ||
        protectedTokens ||
        sentences.length < 2 ||
        blocks[i].original !== sentences.map((s) => s.text).join(" ")
      )
        return [];
      const text = base.paragraphs[i].segments[0].text;
      const parts = Array.from(sentenceParts(text, segmenter));
      if (parts.length !== sentences.length) return [];
      // The initial pool follows source order, whereas a repair receives the
      // ranked pool. Reconstruct the verified order within this paragraph.
      const terms = pool
        .filter((c) => c.paragraphId === id)
        .sort((a, b) => a.start - b.start);
      const gaps = [];
      let chinese = "";
      for (const [j, { index, segment }] of parts.entries()) {
        const start = index,
          end = index + segment.length;
        const local = terms.filter((t) => t.start < end && start < t.end);
        const original = sentences[j].text;
        if (!local.length) {
          const words = count(original) - count(segment);
          if (
            words <= 0 ||
            !/[.!?]$/.test(original) ||
            !/[。！？]$/.test(segment.trim()) ||
            !/\p{Script=Han}/u.test(segment)
          )
            return [];
          gaps.push({
            paragraphId: id,
            start,
            end,
            meaning: segment,
            form: original,
            words,
          });
          continue;
        }
        let cursor = start;
        for (const c of local) {
          if (
            c.start < cursor ||
            c.end > end ||
            c.term.example !== original ||
            c.term.exampleTranslation.trim() !== segment.trim()
          )
            return [];
          chinese += text.slice(cursor, c.start);
          cursor = c.end;
        }
        chinese += text.slice(cursor, end);
      }
      return gaps.length === 1 && /\p{Script=Han}/u.test(chinese) ? gaps : [];
    },
  );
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
  const second = Number.isFinite(first)
    ? counts.findIndex((n) => n >= counts[first] * policy.separation)
    : -1;
  const passages =
    second > first && counts.at(-1)! < counts[second] * policy.separation
      ? alignedSentences(sourceText, draft.base, pool)
      : [];
  for (const p of passages) counts.push(counts.at(-1)! + p.words);
  let best: { ends: Record<Level, number>; loss: number } | undefined;
  for (
    let medium = first + 1;
    medium <= ranked.length && medium + 1 < counts.length;
    medium++
  ) {
    let low = 0,
      high = 0;
    for (let i = first; i < medium; i++) {
      if (counts[i] * policy.separation > counts[medium]) break;
      if (!low || loss("low", i) < loss("low", low)) low = i;
    }
    if (!low) continue;
    for (let i = medium + 1; i < counts.length; i++) {
      if (!hasDistinctDailyRetention([counts[low], counts[medium], counts[i]]))
        continue;
      if (!high || loss("high", i) < loss("high", high)) high = i;
      // Take only the passages necessary to meet the existing separation.
      if (i > ranked.length) break;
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
      availableWords: counts[ranked.length] - draft.baseWords,
      distinctCards: cards.length,
    };
  function level(key: Level) {
    const end = best!.ends[key];
    const ids = ranked.slice(0, end).map((c) => c.term.id);
    return {
      wordCount: counts[end],
      ids,
      passages: passages.slice(0, Math.max(0, end - ranked.length)),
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

// Replace only verified ranges in the same Chinese base. Extra expressions
// beyond the card quota are plain English, never orphan term IDs.
export function renderDailyLevel(
  sourceText: string,
  plan: Extract<ReturnType<typeof planDailyDraft>, { status: "planned" }>,
  level: Level,
) {
  if (sha256(sourceText) !== plan.sourceHash)
    throw new Error("Daily source changed.");
  const { ids, cardIds, wordCount, passages } = plan.levels[level];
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
    // Both card and plain forms are joined with no separator by the reader.
    // Add a boundary only where a replacement creates an English word seam.
    const separate = (next: string) => {
      if (
        /[A-Za-z0-9]$/.test(segments.at(-1)?.text ?? "") &&
        /^[A-Za-z0-9]/.test(next)
      )
        append(" ");
    };
    const expressions = plan.candidates
      .filter((c) => c.paragraphId === p.id && ids.includes(c.term.id))
      .map(({ term, start, end }) => ({
        term,
        start,
        end,
        meaning: term.meaning,
        form: term.grammar.currentForm,
      }));
    const sentences = passages
      .filter((s) => s.paragraphId === p.id)
      .map((s) => ({ ...s, term: undefined }));
    for (const { term, start, end, meaning, form } of [
      ...expressions,
      ...sentences,
    ].sort((a, b) => a.start - b.start)) {
      if (start < offset || text.slice(start, end) !== meaning)
        throw new Error("Invalid daily candidate anchor.");
      const gap = text.slice(offset, start);
      separate(gap);
      append(gap);
      if (!term && !sourceContainsSentence(p.original!, form))
        throw new Error("Unverified daily sentence.");
      separate(form);
      if (term && cardIds.includes(term.id)) {
        terms.push(term);
        segments.push({
          type: "term",
          termId: term.id,
          text: form,
          meaning: term.meaning,
          sentence: term.example,
        });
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
