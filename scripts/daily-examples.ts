import {
  markdownPassages,
  plainSegments,
  type SourceBlock,
} from "../src/lib/markdown";
import { termSchema, type Generation } from "../src/lib/schemas";
import { uniqueStart } from "../src/lib/term-alignment";
import { sentenceParts } from "../src/lib/translation-source";
import type { Level, Versions } from "./daily-candidate";
import type { planDailyDraft } from "./daily-plan";

type Plan = Extract<ReturnType<typeof planDailyDraft>, { status: "planned" }>;
type Row = Generation["paragraphs"][number];
const zh = new Intl.Segmenter("zh", { granularity: "sentence" });
const compact = (s: string) => s.replace(/\s+/gu, "");

// Locate the actual inline range, not a quotation copied from the review.
// Slice the source Markdown spans so list markers stay outside the example.
function sentences(row: Row, block: SourceBlock) {
  const text = plainSegments(row.segments);
  const passages =
    block.kind === "list" || block.kind === "blockquote"
      ? markdownPassages(text)
      : [{ start: 0, end: text.length }];
  const spans = passages.flatMap(({ start, end }) =>
    Array.from(
      sentenceParts(text.slice(start, end), zh),
      ({ index, segment }) => ({
        start: start + index,
        end: start + index + segment.length,
        text: segment,
        tags: new Map<string, { start: number; meaning: string }>(),
      }),
    ),
  );
  const positions = new Map<string, number>();
  let cursor = 0;
  for (const s of row.segments) {
    const start = cursor;
    cursor += s.text.length;
    if (s.type !== "term") continue;
    const index = spans.findIndex((r) => start >= r.start && cursor <= r.end);
    if (index < 0) continue;
    const span = spans[index];
    span.tags.set(s.termId, { start: start - span.start, meaning: s.meaning });
    positions.set(s.termId, index);
  }
  return { spans, positions };
}

// Use the actual inline meanings. Plain English beyond the card quota
// must have a unique, whole-word anchor.
function chinese(
  span: ReturnType<typeof sentences>["spans"][number],
  expressions: Plan["candidates"],
) {
  let text = span.text;
  const edits = [];
  for (const { term } of expressions) {
    const form = term.grammar.currentForm;
    const tag = span.tags.get(term.id);
    // A prose edit may have restored the exact Chinese anchor already.
    if (
      !tag &&
      !text.includes(form) &&
      uniqueStart(text, term.meaning, true) >= 0
    )
      continue;
    const start = tag?.start ?? uniqueStart(text, form, true);
    if (start < 0 || !text.startsWith(form, start)) return;
    edits.push({
      start,
      end: start + form.length,
      meaning: tag?.meaning ?? term.meaning,
    });
  }
  let right = text.length;
  for (const { start, end, meaning } of edits.sort(
    (a, b) => b.start - a.start,
  )) {
    if (end > right) return;
    text = text.slice(0, start) + meaning + text.slice(end);
    right = start;
  }
  return text.trim();
}

export type ExampleChange = {
  level: Level;
  paragraph: string;
  id: string;
  example: string;
  old: string;
  replacement?: string;
};

// Only a verbatim copy of the pre-edit sentence is a derived field. A
// separately authored example or an explicitly edited translation stays put.
export function linkedExamples(
  blocks: SourceBlock[],
  plan: Plan,
  level: Level,
  before: Generation,
  after: Generation,
) {
  const changes: ExampleChange[] = [];
  const selection = plan.levels[level];
  for (const [i, row] of after.paragraphs.entries()) {
    const prior = before.paragraphs[i];
    if (plainSegments(row.segments) === plainSegments(prior.segments)) continue;
    const block = blocks.find((b) => b.id === row.id);
    if (!block || prior.id !== row.id) continue;
    const base = sentences(plan.base.paragraphs[i], block);
    const a = sentences(prior, block),
      b = sentences(row, block);
    const candidates = plan.candidates.filter(
      (c) => c.paragraphId === row.id && selection.ids.includes(c.term.id),
    );
    for (const s of row.segments) {
      if (s.type !== "term") continue;
      const id = s.termId;
      const original = candidates.find((c) => c.term.id === id);
      const card = before.terms.find((t) => t.id === id);
      const current = after.terms.find((t) => t.id === id);
      if (
        !original ||
        !selection.cardIds.includes(id) ||
        original.term.example !== s.sentence ||
        original.term.grammar.currentForm !== s.text ||
        !card ||
        card.example !== s.sentence ||
        current?.example !== card.example ||
        compact(current.exampleTranslation) !== compact(card.exampleTranslation)
      )
        continue;
      const index = a.positions.get(id);
      if (index === undefined) continue;
      const source = a.spans[index];
      const target = b.spans[index];
      if (source.text === target?.text && b.positions.get(id) === index)
        continue;
      // Two occurrences of the same English sentence need not share a sense.
      const anchor = base.spans.find(
        (r) => r.start <= original.start && original.end <= r.end,
      );
      if (!anchor) continue;
      const forms = candidates.filter(
        (c) =>
          c.start >= anchor.start &&
          c.end <= anchor.end &&
          c.term.example === s.sentence,
      );
      // A scoped gloss repair can move a modifier next to the tag. Leave
      // just that case to the dictionary recheck. A changed gloss cannot
      // exempt a separate correction elsewhere in the sentence.
      if (
        target &&
        forms.some(({ term }) => {
          const old = source.tags.get(term.id);
          const next = target.tags.get(term.id);
          if (!old || !next || old.meaning === next.meaning) return false;
          const size = term.grammar.currentForm.length;
          const prefix = source.text.slice(0, old.start);
          const suffix = source.text.slice(old.start + size);
          const left = target.text.slice(0, next.start);
          const right = target.text.slice(next.start + size);
          return (
            left.startsWith(prefix) &&
            right.endsWith(suffix) &&
            /^\p{Script=Han}+$/u.test(
              left.slice(prefix.length) +
                right.slice(0, right.length - suffix.length),
            )
          );
        })
      )
        continue;
      const previous = chinese(source, forms);
      if (compact(previous ?? anchor.text) !== compact(card.exampleTranslation))
        continue;
      const aligned =
        previous &&
        a.spans.length === b.spans.length &&
        b.positions.get(id) === index;
      const updated = aligned ? chinese(target, forms) : undefined;
      if (updated && compact(updated) === compact(card.exampleTranslation))
        continue;
      changes.push({
        level,
        paragraph: row.id,
        id,
        example: card.example,
        old: card.exampleTranslation,
        replacement:
          updated &&
          /\p{Script=Han}/u.test(updated) &&
          termSchema.shape.exampleTranslation.safeParse(updated).success
            ? updated
            : undefined,
      });
    }
  }
  return changes;
}

export function refreshExamples(draft: Generation, changes: ExampleChange[]) {
  const content = structuredClone(draft);
  for (const { id, replacement } of changes) {
    const card = content.terms.find((t) => t.id === id);
    if (!card || !replacement) return;
    card.exampleTranslation = replacement;
  }
  return content;
}

export function remainingExamples(
  versions: Versions,
  changes: ExampleChange[],
) {
  const issues = new Set<string>();
  for (const { level, paragraph, id, example, old } of changes) {
    const card = versions[level].content.terms.find((t) => t.id === id);
    if (
      card?.example === example &&
      compact(card.exampleTranslation) === compact(old)
    )
      issues.add(
        `[card-sense] ${level} ${paragraph} ${id} [fields=exampleTranslation] 正文已修订，例句译文仍为旧句`,
      );
  }
  return [...issues];
}
