import { parseSource, plainSegments } from "../src/lib/markdown";
import type { Generation, Segment, Term } from "../src/lib/schemas";
import { sentenceParts } from "../src/lib/translation-source";
import { isListInput, listPassages } from "./daily-input-list";
import {
  applyCardSensePatch,
  planCardSense,
  senseOnly,
  type RepairContext,
} from "./daily-card-sense";
import { locateIssues } from "./daily-targets";

export class UnclearTarget extends Error {
  constructor(readonly reason: "ambiguous-card" | "ambiguous-prose") {
    super("Unresolved review target: " + reason);
  }
}

const teaching = [
  "meaning",
  "explanation",
  "example",
  "exampleTranslation",
] as const;
type Field = (typeof teaching)[number];
const segmenter = new Intl.Segmenter("zh-CN", { granularity: "sentence" });
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const locked = () =>
  new Error("Revision changed a locked field outside the review scope.");

// An explicit field list wins over words appearing in examples or suggestions.
// Older verdicts have prose descriptions instead of a field list.
function fieldsFor(issue: string) {
  const tags = issue.match(/\[fields=[^\]]*\]/g) ?? [];
  if (issue.includes("[fields=")) {
    if (tags.length !== 1) throw new UnclearTarget("ambiguous-card");
    const explicit = tags[0]
      .slice(8, -1)
      .split(",")
      .map((s) => s.trim());
    const known = teaching.filter((k) => explicit.includes(k));
    if (known.length !== explicit.length)
      throw new UnclearTarget("ambiguous-card");
    return known;
  }
  const fields: Field[] = [];
  if (/释为|释义|词义|译为|meaning/i.test(issue)) fields.push("meaning");
  if (/解释|定义|explanation|词义/.test(issue)) fields.push("explanation");
  if (/例句译文|例句翻译|未译|漏译|exampleTranslation|词义/.test(issue))
    fields.push("exampleTranslation");
  if (/英文例句|例句(?!译文|翻译)|\bexample\b/.test(issue))
    fields.push("example");
  if (!fields.length) throw new UnclearTarget("ambiguous-card");
  return fields;
}

// Some older reviews enumerate all affected cards in a single header,
// e.g. "词卡 low p0005 idA、medium p0005 idA 和 idB：...". Split only a
// complete list of explicit addresses, never an ID found in the explanation.
function expandAddresses(issue: string, level: string) {
  const parts = /^词卡\s+([^：:]+)[：:](.+)$/u.exec(issue.trim());
  if (!parts || !/d_[a-f0-9]{24}、/.test(parts[1])) return [issue];
  const addresses = new Map<string, string[]>(),
    paragraphs = new Set<string>();
  for (const entry of parts[1].split("、")) {
    const match =
      /^(low|medium|high)\s+(p\d{4})\s+(d_[a-f0-9]{24}(?:\s+和\s+d_[a-f0-9]{24})*)$/.exec(
        entry.trim(),
      );
    if (!match || addresses.has(match[1]))
      throw new UnclearTarget("ambiguous-card");
    const [, name, paragraph, ids] = match;
    paragraphs.add(paragraph);
    addresses.set(
      name,
      ids
        .split(/\s+和\s+/)
        .map(
          (id) =>
            "[card-sense] " +
            name +
            " " +
            paragraph +
            " " +
            id +
            " " +
            parts[2],
        ),
    );
  }
  const lines = addresses.get(level);
  if (!lines || paragraphs.size !== 1)
    throw new UnclearTarget("ambiguous-card");
  return lines;
}

// Bind a multi-level header only to the listed levels. Do not infer access
// from names in free-form comments or combine two different card IDs.
function cardIssue(issue: string, level: string) {
  const head =
    /^(\[card-sense\]|词卡)\s+((?:low|medium|high)(?:[、,，/]\s*(?:low|medium|high))*)\s+(p\d{4})\s+(d_[a-f0-9]{24})\b/i.exec(
      issue,
    );
  if (!head) return issue;
  if (
    !head[2].split(/[、,，/]\s*/).includes(level) ||
    (issue.match(/\bd_[a-f0-9]{24}\b/g) ?? []).length !== 1 ||
    /\b(?:low|medium|high|p\d{4})\b/i.test(issue.slice(head[0].length))
  )
    throw new UnclearTarget("ambiguous-card");
  return (
    "[card-sense] " +
    level +
    " " +
    head[3] +
    " " +
    head[4] +
    issue.slice(head[0].length)
  );
}

// Each address for this level must be covered to suppress a peer repair.
// A new example does not address a separate complaint about the gloss.
export function coveredBySync(
  issue: string,
  level: string,
  ids: Set<string>,
  before: Generation,
  after: Generation,
) {
  if (!/^(?:\[card-sense\]|词卡)\s/i.test(issue)) return false;
  try {
    return expandAddresses(issue, level).every((entry) => {
      const single = cardIssue(entry, level);
      const head =
        /^\[card-sense\] (?:low|medium|high) (p\d{4}) (d_[a-f0-9]{24})\b/.exec(
          single,
        );
      if (
        !head ||
        !ids.has(head[2]) ||
        !after.paragraphs
          .find((p) => p.id === head[1])
          ?.segments.some((s) => s.type === "term" && s.termId === head[2])
      )
        return false;
      const a = before.terms.find((t) => t.id === head[2]),
        b = after.terms.find((t) => t.id === head[2]);
      return (
        a && b && fieldsFor(single).every((field) => a[field] !== b[field])
      );
    });
  } catch (error) {
    if (error instanceof UnclearTarget) return false;
    throw error;
  }
}

// A comparison against another sentence is not permission to change it.
// Allow the existing same-level prefix "high p0021 p0022" for single-sentence
// paragraphs, but never multiply a list of levels by a list of paragraphs.
function proseHeader(issue: string, level: string) {
  const head =
    /^(?:\[?正文\]?\s*)?((?:low|medium|high)(?:[、,，/]\s*(?:low|medium|high))*)(?:\s*档)?\s+((?:p\d{4}(?:\.(?:s|item)[1-9]\d*)?\b)(?:\s+p\d{4}(?:\.(?:s|item)[1-9]\d*)?\b)*)/i.exec(
      issue,
    );
  if (!head) return false;
  const levels = head[1].toLowerCase().split(/[、,，/]\s*/);
  const rest = issue.slice(head[0].length);
  return (
    levels.includes(level) &&
    !(levels.length > 1 && /\s/.test(head[2])) &&
    !/^\.[A-Za-z0-9]/.test(rest) &&
    !/\b(?:low|medium|high|p\d{4})\b/i.test(rest)
  );
}

type Row = Generation["paragraphs"][number];
function parts(p: Row, list: boolean) {
  const text = plainSegments(p.segments);
  if (list)
    return listPassages({ id: p.id, masked: text }).map(({ start, end }) =>
      text.slice(start, end),
    );
  return Array.from(sentenceParts(text, segmenter), (s) => s.segment);
}

function proseIndex(issue: string, row: Row, list: boolean) {
  const sentences = parts(row, list);
  const marker = list ? "item" : "s";
  const ids = [...issue.matchAll(/\b(p\d{4})\.(s|item)(\d+)\b/g)].filter(
    (m) => m[1] === row.id,
  );
  if (ids.length) {
    const i = Number(ids[0][3]) - 1;
    if (ids.length !== 1 || ids[0][2] !== marker || !sentences[i])
      throw new UnclearTarget("ambiguous-prose");
    return i;
  }
  if (sentences.length === 1) return 0;
  // Do not guess a sentence from the paragraph number alone.
  const quoted = [...issue.matchAll(/[“「"‘]([^”」"’]{2,})[”」"’]/gu)].map(
    (m) => m[1],
  );
  const matches = sentences.flatMap((s, i) =>
    quoted.some((q) => s.includes(q)) ? [i] : [],
  );
  if (matches.length !== 1) throw new UnclearTarget("ambiguous-prose");
  return matches[0];
}

export function planReviewEdits(context: RepairContext) {
  const { draft, level, sourceText } = context;
  const blocks = parseSource(sourceText);
  const prose = new Map<string, { list: boolean; indexes: Set<number> }>();
  const fields = new Map<string, Set<Field>>();
  const cardIssues: string[] = [],
    proseIssues: string[] = [];
  const findings = context.issues.flatMap((issue) =>
    expandAddresses(issue, level),
  );
  for (const item of locateIssues(findings, {
    [level]: { content: draft },
  })) {
    const issue = item.issue.trim();
    if (senseOnly(issue) || /^词卡\s/.test(issue)) {
      const single = cardIssue(issue, level);
      const target = planCardSense({ ...context, issues: [single] })
        ?.targets[0];
      if (
        !target ||
        target.occurrences.length !== 1 ||
        item.paragraphIds.length !== 1 ||
        (issue.includes("d_") && !issue.includes(target.id))
      )
        throw new UnclearTarget("ambiguous-card");
      const allowed = fields.get(target.id) ?? new Set<Field>();
      for (const field of fieldsFor(single)) allowed.add(field);
      fields.set(target.id, allowed);
      cardIssues.push(single);
      continue;
    }
    if (
      !proseHeader(issue, level) ||
      !item.paragraphIds.length ||
      (/词卡|card-sense/i.test(issue) && !/^(\[正文\]|正文)/.test(issue))
    )
      throw new UnclearTarget("ambiguous-prose");
    for (const id of item.paragraphIds) {
      const row = draft.paragraphs.find((p) => p.id === id);
      const block = blocks.find((b) => b.id === id);
      if (
        !row ||
        !block ||
        !["paragraph", "list", "blockquote", "heading"].includes(block.kind)
      )
        throw new UnclearTarget("ambiguous-prose");
      const list = isListInput(block.kind, block.masked);
      const entry = prose.get(id) ?? { list, indexes: new Set<number>() };
      entry.indexes.add(proseIndex(issue, row, list));
      prose.set(id, entry);
    }
    proseIssues.push(issue);
  }
  const cardContext = { ...context, issues: cardIssues };
  const cards = planCardSense(cardContext);
  if (!cards && !prose.size) throw new UnclearTarget("ambiguous-prose");
  return { cardContext, cards, fields, prose, proseIssues };
}

export type EditPlan = ReturnType<typeof planReviewEdits>;
export function applyTeaching(
  plan: EditPlan,
  terms: Pick<Term, "id" | Field>[],
) {
  const { cardContext, cards, fields } = plan;
  if (!cards) {
    if (terms.length) throw locked();
    return cardContext.draft;
  }
  for (const term of terms) {
    const before = cards.targets.find((t) => t.id === term.id)?.before;
    if (
      !before ||
      teaching.some(
        (k) => !fields.get(term.id)?.has(k) && before[k] !== term[k],
      )
    )
      throw locked();
  }
  return applyCardSensePatch(cardContext, cards, { paragraphs: [], terms });
}

// Recompute permission from the original verdict on both live requests and
// journal readback. A changed example cannot unlock the body, even if a
// different finding in the very same review requests a prose correction.
export function checkEdits(plan: EditPlan, content: Generation) {
  const updates = (plan.cards?.targets ?? []).map(({ id }) => {
    const term = content.terms.find((t) => t.id === id);
    if (!term) throw locked();
    const { meaning, explanation, example, exampleTranslation } = term;
    return { id, meaning, explanation, example, exampleTranslation };
  });
  const expected = applyTeaching(plan, updates);
  const used = new Set(
    content.paragraphs.flatMap((p) =>
      p.segments.flatMap((s) => (s.type === "term" ? [s.termId] : [])),
    ),
  );
  if (
    content.title !== expected.title ||
    content.paragraphs.length !== expected.paragraphs.length ||
    !same(
      content.terms,
      expected.terms.filter((t) => used.has(t.id)),
    )
  )
    throw locked();
  for (const [i, p] of content.paragraphs.entries()) {
    const prior = expected.paragraphs[i];
    if (same(p, prior)) continue;
    const permission = plan.prose.get(p.id);
    if (
      !permission ||
      !same({ ...p, segments: [] }, { ...prior, segments: [] })
    )
      throw locked();
    const before = parts(prior, permission.list),
      after = parts(p, permission.list);
    if (
      before.length !== after.length ||
      before.some((s, j) => !permission.indexes.has(j) && after[j] !== s)
    )
      throw locked();
    const terms = (segments: Segment[]) =>
      segments.filter((s) => s.type === "term");
    const existing = terms(prior.segments),
      retained = terms(p.segments);
    if (
      new Set(retained.map((s) => s.termId)).size !== retained.length ||
      retained.some((s) => !existing.some((t) => same(t, s)))
    )
      throw locked();
    // Text equality by itself would allow flattening or moving an annotation.
    const lockedAnnotations = (row: Row, sentences: string[]) => {
      const text = plainSegments(row.segments);
      let offset = 0,
        cursor = 0;
      const spans = sentences.map((s, j) => {
        const start = text.indexOf(s, cursor);
        cursor = start + s.length;
        return { start, end: cursor, j };
      });
      return row.segments.flatMap((s) => {
        const start = offset;
        offset += s.text.length;
        if (s.type !== "term") return [];
        const span = spans.find((r) => start >= r.start && offset <= r.end);
        if (!span) throw locked();
        return permission.indexes.has(span.j)
          ? []
          : [[span.j, start - span.start, s]];
      });
    };
    if (!same(lockedAnnotations(prior, before), lockedAnnotations(p, after)))
      throw locked();
  }
  return expected;
}
