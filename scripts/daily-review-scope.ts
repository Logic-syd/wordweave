import { termEvidence, evidenceScope } from "./daily-terminology";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { publicationLevels } from "../src/lib/daily-publication";
import {
  assertNoGeneratedMarkup,
  isLiteral,
  parseSource,
  type SourceBlock,
} from "../src/lib/markdown";
import { sentenceParts } from "../src/lib/translation-source";
import type { Generation } from "../src/lib/schemas";
import type { Level, Versions } from "./daily-candidate";
import { dailyVersionsFingerprint } from "./daily-editorial";

const score = z.number().min(0).max(5);
const fields = [
  "meaning",
  "explanation",
  "exampleTranslation",
  "example",
  "lemma",
  "partOfSpeech",
  "category",
  "grammar",
  "currentForm",
  "grammarNote",
  "sentence",
  "text",
] as const;
const common = {
  references: z
    .array(
      z
        .string()
        .regex(
          /^(?:S\.(?:article|p\d{4})|[LMH]\.(?:title|p\d{4}(?:\.[sic][1-9]\d*)?))$/,
        ),
    )
    .refine((ids) => new Set(ids).size === ids.length),
  reason: z
    .string()
    .regex(/\S/)
    .refine((s) => Array.from(s).length <= 800),
};
const issue = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...common,
      kind: z.enum(["fidelity", "fluency", "consistency", "embedding"]),
      target: z.string().regex(/^[LMH]\.(?:title|p\d{4}\.[si][1-9]\d*)$/),
      field: z.null(),
    }),
    z.strictObject({
      ...common,
      kind: z.literal("card"),
      target: z.string().regex(/^[LMH]\.p\d{4}\.c[1-9]\d*$/),
      field: z.enum(fields),
    }),
    z.strictObject({
      ...common,
      kind: z.enum(["source_missing", "source_question"]),
      target: z.string().regex(/^S\.(?:article|p\d{4})$/),
      field: z.null(),
    }),
    z.strictObject({
      ...common,
      kind: z.literal("unresolved"),
      target: z.null(),
      field: z.null(),
    }),
  ])
  .refine((i) => i.kind !== "consistency" || i.references.length > 0);

const verdict = {
  approved: z.boolean(),
  fidelity: score,
  naturalness: score,
  learningValue: score,
};
function validVerdict(r: {
  approved: boolean;
  fidelity: number;
  naturalness: number;
  learningValue: number;
  issues: unknown[];
}) {
  return r.approved
    ? !r.issues.length &&
        Math.min(r.fidelity, r.naturalness, r.learningValue) >= 4
    : r.issues.length > 0;
}
export const reviewReply = z
  .strictObject({ ...verdict, issues: z.array(issue).max(12) })
  .refine(validVerdict);

export const termReviewReply = reviewReply
  .safeExtend({
    terminology: z.array(termEvidence).max(12).optional(),
  })
  .refine((r) => !r.approved || !r.terminology?.length);
// A group shares evidence, never authority. Reuse the legacy location
// shapes so a group cannot introduce an alias, wildcard or paragraph edit.
export const groupTargetLimit = 24;
// One distinct task may have up to one explicitly authorized occurrence
// per level. The editor limit applies after comparing the actual content.
const groupLocationLimit = groupTargetLimit * publicationLevels.length;
const [body, card, source, unresolved] = issue.options;
const location = z.discriminatedUnion("kind", [
  body.omit({ reason: true }),
  card.omit({ reason: true }),
  source.omit({ reason: true }),
  unresolved.omit({ reason: true }),
]);
const quote = z.string().regex(/\S/).max(500);
const group = z.strictObject({
  basis: z.enum(["term", "fact", "meaning", "grammar", "source", "unresolved"]),
  reason: common.reason,
  term: termEvidence.nullable(),
  contrast: z.strictObject({ original: quote, rendered: quote }).optional(),
  locations: z.array(location).min(1).max(groupLocationLimit),
});
export const groupReviewReply = z
  .strictObject({
    ...verdict,
    issues: z.array(group).max(12),
  })
  .refine(validVerdict)
  .refine(
    (r) =>
      r.issues.reduce((n, g) => n + g.locations.length, 0) <=
      groupLocationLimit,
  );

type CardField = (typeof fields)[number];
type Row = { level: Level; paragraphId: string };
type Span = { start: number; end: number };
export type Target =
  | { type: "reference" | "source" }
  | { type: "title"; level: Level }
  | (Row & Span & { type: "sentence" | "item"; index: number; locked: boolean })
  | (Row &
      Span & {
        type: "card";
        segmentIndex: number;
        termId: string;
        shared: boolean;
      });
export type Candidate = Record<Level, Pick<Versions[Level], "content">>;
const prefix = { low: "L", medium: "M", high: "H" };
const segmenter = new Intl.Segmenter("zh", { granularity: "sentence" });

// Only flat, aligned Markdown lists have indexable items. Keep bullets and
// indentation outside the writable text even when the item changes length.
function items(text: string) {
  const result: Span[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    const m = /^(?:[-*+]|\d+[.)])[ \t]+(?=\S)/.exec(line);
    if (!m) return [];
    result.push({
      start: offset + m[0].length,
      end: offset + line.trimEnd().length,
    });
    offset += line.length + 1;
  }
  return result;
}
function ranges(block: SourceBlock, text: string) {
  if (block.kind === "list") {
    const list = items(text);
    return list.length === items(block.original).length ? list : [];
  }
  if (
    !["paragraph", "heading", "blockquote"].includes(block.kind) ||
    text.includes("\n")
  )
    return [];
  // Keep literal punctuation and abbreviations from manufacturing targets.
  let masked = text;
  for (const literal of Object.values(block.protected)) {
    masked = masked.replaceAll(literal, "x".repeat(literal.length));
  }
  masked = masked.replace(
    /\b(?:(?:[a-z]\.){2,}|(?:Mr|Mrs|Ms|Dr|Prof|St|vs|etc)\.)/gi,
    (m) => m.replaceAll(".", "x"),
  );
  const spans: Span[] = [];
  for (const { index, segment } of segmenter.segment(masked)) {
    const start = index + segment.length - segment.trimStart().length;
    const end = index + segment.trimEnd().length;
    if (start < end) spans.push({ start, end });
  }
  return spans;
}

export function reviewTargets(sourceText: string, versions: Candidate) {
  const blocks = parseSource(sourceText);
  const targets = new Map<string, Target>();
  const add = (id: string, target: Target) => {
    if (targets.has(id)) throw new Error("Duplicate review target.");
    targets.set(id, target);
  };
  add("S.article", { type: "source" });
  for (const b of blocks)
    if (b.kind !== "code") add("S." + b.id, { type: "source" });
  for (const level of publicationLevels) {
    const content = versions[level]?.content;
    if (!content || content.paragraphs.length !== blocks.length)
      throw new Error("Missing review level or paragraph.");
    const uses = new Map(content.terms.map((t) => [t.id, 0]));
    if (uses.size !== content.terms.length)
      throw new Error("Duplicate review term.");
    for (const p of content.paragraphs)
      for (const s of p.segments)
        if (s.type === "term") {
          const count = uses.get(s.termId);
          if (count === undefined) throw new Error("Missing review term.");
          uses.set(s.termId, count + 1);
        }
    if ([...uses.values()].includes(0)) throw new Error("Unbound review term.");
    add(prefix[level] + ".title", { type: "title", level });
    content.paragraphs.forEach((p, n) => {
      const block = blocks[n];
      if (block.id !== p.id || p.original !== block.original)
        throw new Error("Unaligned review paragraph.");
      if (block.kind === "code") return;
      const id = prefix[level] + "." + p.id;
      add(id, { type: "reference" });
      if (isLiteral(block)) return;
      const row = { level, paragraphId: p.id };
      const cards: Span[] = [];
      let text = "";
      p.segments.forEach((s, segmentIndex) => {
        const start = text.length;
        text += s.text;
        if (s.type === "term") {
          const span = { start, end: text.length };
          cards.push(span);
          add(id + ".c" + cards.length, {
            ...row,
            ...span,
            type: "card",
            segmentIndex,
            termId: s.termId,
            shared: uses.get(s.termId)! > 1,
          });
        }
      });
      if (text.includes("\0")) invalid();
      const list = block.kind === "list";
      const spans = ranges(block, text);
      if (
        cards.some(
          (c) => !spans.some((r) => r.start <= c.start && c.end <= r.end),
        )
      )
        return;
      spans.forEach(({ start, end }, i) => {
        const value = text.slice(start, end);
        const locked =
          block.kind === "heading" ||
          block.kind === "blockquote" ||
          Object.values(block.protected).some((l) => value.includes(l)) ||
          cards.some((c) => c.start === start && c.end === end);
        add(id + (list ? ".i" : ".s") + (i + 1), {
          ...row,
          type: list ? "item" : "sentence",
          index: i + 1,
          start,
          end,
          locked,
        });
      });
    });
  }
  return targets;
}

function invalid(): never {
  throw new Error("Invalid structured review response.");
}
const editable = ["meaning", "explanation", "exampleTranslation"];
type ReviewContext = {
  versions: Candidate;
  sourceTitle: string;
  grouped?: boolean;
  embeddedEvidence?: boolean;
};
type Group = z.infer<typeof group>;

// Require a factual/semantic objection to be grounded in the actual source
// and *this* rendition. Another level's choice of words alone is not evidence.
function grounded(
  context: ReviewContext,
  t: Target | undefined,
  field: string | null,
  contrast: Group["contrast"],
) {
  if (!contrast || !t || !("level" in t)) return false;
  const content = context.versions[t.level].content;
  let original = context.sourceTitle,
    rendered = content.title;
  if (t.type !== "title") {
    const p = content.paragraphs.find((p) => p.id === t.paragraphId)!;
    original = p.original!;
    if (t.type === "card") {
      if (
        field !== "meaning" &&
        field !== "explanation" &&
        field !== "exampleTranslation"
      )
        return false;
      const term = content.terms.find((row) => row.id === t.termId)!;
      if (field === "exampleTranslation") original = term.example;
      rendered = term[field];
    } else
      rendered = p.segments
        .map((s) => s.text)
        .join("")
        .slice(t.start, t.end);
  }
  return (
    original.includes(contrast.original) && rendered.includes(contrast.rendered)
  );
}

// A reviewer may cite the exact Chinese example shared by a sentence
// and its cards. Verify the whole sentence in this level, never the full
// paragraph or an example from another group. This grants no extra targets.
function groundedExample(
  context: ReviewContext,
  targets: ReadonlyMap<string, Target>,
  target: string,
  { contrast, locations }: Pick<Group, "contrast" | "locations">,
) {
  const t = targets.get(target);
  if (
    !context.grouped ||
    !context.embeddedEvidence ||
    !contrast ||
    t?.type !== "sentence" ||
    t.locked
  )
    return false;
  const content = context.versions[t.level].content;
  const p = content.paragraphs.find((row) => row.id === t.paragraphId)!;
  const source = Array.from(
    sentenceParts(
      p.original!,
      new Intl.Segmenter("en", { granularity: "sentence" }),
    ),
  )[t.index - 1]?.segment.trim();
  if (!source?.includes(contrast.original)) return false;
  const cited = new Set(
    locations
      .filter((l) => l.kind === "card" && l.field === "exampleTranslation")
      .map((l) => l.target),
  );
  const rendered = p.segments.map((s) => s.text).join("");
  let cursor = t.start;
  let restored = "";
  const examples: string[] = [];
  for (const [id, c] of targets) {
    if (
      c.type !== "card" ||
      c.level !== t.level ||
      c.paragraphId !== p.id ||
      c.end <= t.start ||
      c.start >= t.end
    )
      continue;
    const s = p.segments[c.segmentIndex];
    const term = content.terms.find((row) => row.id === c.termId);
    if (
      !cited.has(id) ||
      c.shared ||
      c.start < cursor ||
      c.end > t.end ||
      !term ||
      s.type !== "term" ||
      s.termId !== term.id ||
      s.text !== rendered.slice(c.start, c.end) ||
      s.text !== term.grammar.currentForm ||
      s.meaning !== term.meaning ||
      s.sentence !== source ||
      term.example !== source ||
      !source.includes(s.text)
    )
      return false;
    restored += rendered.slice(cursor, c.start) + term.meaning;
    cursor = c.end;
    examples.push(term.exampleTranslation);
  }
  restored += rendered.slice(cursor, t.end);
  return (
    examples.length > 0 &&
    examples.every((text) => text === restored) &&
    restored.includes(contrast.rendered)
  );
}

function expandGroups(
  targets: ReadonlyMap<string, Target>,
  context: ReviewContext,
  input: unknown,
) {
  const parsed = groupReviewReply.safeParse(input);
  if (!parsed.success) invalid();
  const result = parsed.data;
  let hold = false;
  // Multiple independent objections can point to one sentence. Validate
  // each first, then combine only complementary evidence in a single edit.
  const issues: z.infer<typeof issue>[] = [];
  const issueIndices: number[][] = [];
  const positions = new Map<string, number>();
  for (const [
    index,
    { basis, term, contrast, locations, reason },
  ] of result.issues.entries()) {
    if (
      (basis === "term") !== !!term ||
      (contrast && basis !== "meaning" && basis !== "fact")
    )
      invalid();
    const entries = locations.map((l) => issue.parse({ ...l, reason }));
    for (const entry of entries) {
      const { kind, target, field } = entry;
      if (basis === "term") {
        if (kind !== "consistency" && kind !== "fidelity" && kind !== "card")
          invalid();
      } else if (basis === "fact" || basis === "meaning") {
        if (kind !== "fidelity" && kind !== "card") invalid();
        if (
          !grounded(context, targets.get(target), field, contrast) &&
          !groundedExample(context, targets, target, { contrast, locations })
        )
          hold = true;
      } else if (basis === "grammar") {
        if (kind !== "embedding" && kind !== "fluency" && kind !== "card")
          invalid();
      } else if (basis === "source") {
        if (kind !== "source_missing" && kind !== "source_question") invalid();
      } else if (kind !== "unresolved") invalid();
    }
    // A real match at one location must never legitimize a second,
    // unrelated sentence or another field on the same word card.
    if (term) {
      const covered = evidenceScope(context, targets, entries, [term]);
      if (covered.size !== entries.length) hold = true;
    }
    for (const entry of entries) {
      const key = JSON.stringify([entry.target, entry.field]);
      const found = positions.get(key);
      if (found === undefined) {
        positions.set(key, issues.length);
        issues.push(entry);
        issueIndices.push([index]);
        continue;
      }
      const ids = issueIndices[found];
      const prior = result.issues[ids[0]].basis;
      if (
        ids.length !== 1 ||
        !(
          (basis === "term" && prior === "grammar") ||
          (basis === "grammar" && prior === "term")
        )
      )
        invalid();
      ids.push(index);
      const first = issues[found];
      first.references = [
        ...new Set([...first.references, ...entry.references]),
      ];
    }
  }
  const terminology = result.issues.flatMap((g) => (g.term ? [g.term] : []));
  return {
    result,
    expanded: { ...result, issues, terminology, issueIndices },
    hold,
  };
}

function parseReview(
  targets: ReadonlyMap<string, Target>,
  input: unknown,
  context?: ReviewContext,
) {
  if (context?.grouped) return expandGroups(targets, context, input);
  const parsed = (context ? termReviewReply : reviewReply).safeParse(input);
  if (!parsed.success) invalid();
  const result: z.infer<typeof termReviewReply> = parsed.data;
  return { result, expanded: result, hold: false };
}

export function resolveReview(
  targets: ReadonlyMap<string, Target>,
  input: unknown,
  context?: ReviewContext,
) {
  const parsed = parseReview(targets, input, context);
  const { result, expanded } = parsed;
  const evidenced =
    context && !context.grouped
      ? evidenceScope(
          context,
          targets,
          expanded.issues,
          expanded.terminology ?? [],
        )
      : undefined;
  const seen = new Set<string>();
  let source = false,
    hold = parsed.hold;
  const findings = expanded.issues.map((entry) => {
    const { kind, target, field, references } = entry;
    const t = target === null ? null : targets.get(target);
    if (
      t === undefined ||
      references.some((r) => !targets.has(r) || r === target)
    )
      invalid();
    const key = JSON.stringify([target, field]);
    if (seen.has(key)) invalid();
    seen.add(key);
    if (t?.type === "source") source = true;
    if (
      !t ||
      (kind === "consistency" && !context?.grouped && !evidenced?.has(entry)) ||
      ("locked" in t && t.locked) ||
      (t.type === "card" && (t.shared || !field || !editable.includes(field)))
    )
      hold = true;
    return { kind, target, field, references, location: t };
  });
  // References are evidence only, even if a second finding names the same span.
  if (context)
    for (const { references } of findings)
      for (const ref of references) {
        const read = targets.get(ref)!;
        for (const { target, location } of findings) {
          if (!target || !location) continue;
          if (
            ref === target ||
            (read.type === "reference" && target.startsWith(ref + ".")) ||
            ("start" in read &&
              "start" in location &&
              read.level === location.level &&
              read.paragraphId === location.paragraphId &&
              read.start < location.end &&
              location.start < read.end)
          )
            hold = true;
        }
      }
  // Older prompts forbid overlapping IDs. Grouped patches independently
  // bind card metadata and the surrounding text, never the English segment.
  if (!context?.grouped)
    for (const { location: t } of findings) {
      if (t?.type !== "card") continue;
      if (
        findings.some(
          ({ location: r }) =>
            r &&
            "locked" in r &&
            r.level === t.level &&
            r.paragraphId === t.paragraphId &&
            r.start < t.end &&
            t.start < r.end,
        )
      )
        invalid();
    }
  const decision = result.approved
    ? "approved"
    : source
      ? "source-review"
      : hold
        ? "needs-evidence"
        : "scope-only";
  return {
    result,
    expanded,
    decision,
    findings,
    scope: decision === "scope-only" ? findings : [],
  } as const;
}

// A read-only assertion, never a patch executor. Re-index both snapshots,
// erase only admitted fields/runs, and compare everything else verbatim.
export function assertReviewScope(
  sourceText: string,
  before: Candidate,
  after: Candidate,
  reply: unknown,
  expectedFingerprint: string,
  sourceTitle?: string,
  grouped = false,
  embeddedEvidence = false,
) {
  if (dailyVersionsFingerprint(sourceText, before) !== expectedFingerprint)
    throw new Error("Stale review scope.");
  const targets = reviewTargets(sourceText, before);
  const { scope } = resolveReview(
    targets,
    reply,
    sourceTitle === undefined
      ? undefined
      : { versions: before, sourceTitle, grouped, embeddedEvidence },
  );
  if (!scope.length) throw new Error("No review scope.");
  const next = reviewTargets(sourceText, after);
  if (!isDeepStrictEqual([...targets.keys()], [...next.keys()]))
    throw new Error("Changed review boundaries.");
  function protectedView(versions: Candidate, table: Map<string, Target>) {
    const copy = structuredClone(versions);
    const runs = new Map<Generation["paragraphs"][number], Span[]>();
    for (const { target, field } of scope) {
      const t = table.get(target!)!;
      if (!("level" in t)) invalid();
      const content = copy[t.level].content;
      if (t.type === "title") {
        assertNoGeneratedMarkup(content.title);
        content.title = "";
        continue;
      }
      const p = content.paragraphs.find((p) => p.id === t.paragraphId)!;
      if (t.type === "card") {
        const s = p.segments[t.segmentIndex];
        const term = content.terms.find((t2) => t2.id === t.termId)!;
        if (
          s.type !== "term" ||
          t.shared ||
          !field ||
          !editable.includes(field)
        )
          invalid();
        const f = field as Extract<
          CardField,
          "meaning" | "explanation" | "exampleTranslation"
        >;
        if (f === "meaning") {
          if (versions === after && term.meaning !== s.meaning)
            throw new Error("Unpaired card meaning.");
          s.meaning = "";
        }
        assertNoGeneratedMarkup(term[f]);
        term[f] = "";
      } else {
        if (t.locked) invalid();
        const spans = runs.get(p) ?? [];
        spans.push(t);
        runs.set(p, spans);
      }
    }
    for (const [p, spans] of runs) {
      const rendered = p.segments.map((s) => s.text).join("");
      const blocks = parseSource(rendered);
      const original = parseSource(p.original!);
      if (
        blocks.length !== 1 ||
        blocks[0].kind !== original[0]?.kind ||
        !isDeepStrictEqual(
          Object.values(blocks[0].protected),
          Object.values(original[0].protected),
        )
      )
        throw new Error("Changed protected markup.");
      spans.sort((a, b) => b.start - a.start);
      let pos = 0;
      for (const s of p.segments) {
        const offset = pos;
        pos += s.text.length;
        if (s.type !== "text") continue;
        for (const r of spans) {
          const start = Math.max(offset, r.start) - offset,
            end = Math.min(pos, r.end) - offset;
          if (start >= end) continue;
          assertNoGeneratedMarkup(s.text.slice(start, end));
          s.text = s.text.slice(0, start) + "\u0000" + s.text.slice(end);
        }
      }
    }
    return copy;
  }
  if (
    !isDeepStrictEqual(
      protectedView(before, targets),
      protectedView(after, next),
    )
  )
    throw new Error("Change outside review scope.");
}
