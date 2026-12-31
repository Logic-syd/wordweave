import type { z } from "zod";
import { publicationLevels } from "../src/lib/daily-publication";
import {
  reviewTargets,
  type Candidate,
  type Target,
  type resolveReview,
  type groupReviewReply,
} from "./daily-review-scope";
import { termChecks, type TermEvidence } from "./daily-terminology";

type Scope = ReturnType<typeof resolveReview>["scope"];
type Groups = z.infer<typeof groupReviewReply>["issues"];
const words = new Intl.Segmenter("zh", { granularity: "word" });
const tokenize = (value: string) =>
  Array.from(words.segment(value.normalize("NFKC")), (w) => w.segment);
const phrase = /^\p{Script=Han}{2,20}$/u;

// Do not generalize an insertion, omission, word reordering or a numeric edit.
function replacement(old: string, value: string) {
  return (
    phrase.test(old) &&
    phrase.test(value) &&
    !old.includes(value) &&
    !value.includes(old) &&
    [...old].sort().join("") !== [...value].sort().join("")
  );
}

// Keep the entire grounded quotation, including shared prefixes/suffixes.
// Only a contiguous replacement at the quoted position is evidence.
function alignedRule(
  before: string,
  after: string,
  contrast: Groups[number]["contrast"],
) {
  if (!contrast) return;
  const { original: english, rendered: rejected } = contrast;
  if (
    !/^[a-z]+(?:[-'’ ][a-z]+){0,5}$/i.test(english) ||
    english.length > 100 ||
    rejected.length < 3 ||
    !phrase.test(rejected)
  )
    return;
  const start = before.indexOf(rejected),
    end = start + rejected.length;
  if (
    start < 0 ||
    before.lastIndexOf(rejected) !== start ||
    !after.startsWith(before.slice(0, start)) ||
    !after.endsWith(before.slice(end))
  )
    return;
  const preferred = after.slice(start, after.length - (before.length - end));
  if (replacement(rejected, preferred))
    return { english, rejected, preferred, otherSenses: [] };
}

// For a missing contrast, compare whole words (a common initial can be
// part of two different Chinese nouns). Keep immediate Chinese neighbours
// to distinguish an unrelated occurrence within the same paragraph.
function localChange(before: string, after: string) {
  const a = tokenize(before),
    b = tokenize(after);
  let i = 0,
    tail = a.length,
    tailB = b.length;
  while (i < a.length && a[i] === b[i]) i++;
  while (tail > i && tailB > i && a[tail - 1] === b[tailB - 1]) {
    tail--;
    tailB--;
  }
  const rejected = a.slice(i, tail).join(""),
    preferred = b.slice(i, tailB).join("");
  if (!replacement(rejected, preferred)) return;
  const han = /^\p{Script=Han}+$/u;
  const marker = a.slice(
    han.test(a[i - 1]) ? i - 1 : i,
    han.test(a[tail]) ? tail + 1 : tail,
  );
  return { marker, preferred };
}

const cardFields = ["meaning", "explanation", "exampleTranslation"] as const;
type Field = (typeof cardFields)[number] | "text" | "title";
type Row = { target: string; field: Field; anchor: string; text: string };
type Local = Pick<Row, "anchor" | "field"> & { marker: string[] };
export type Correction =
  Local | { rule: TermEvidence; sourceText: string; sourceTitle: string };

// Use only the immutable English skeleton for repeated templates. Slots are
// verified card phrases or standalone numbers, not arbitrary unmatched words.
// Short sentences must match exactly to avoid conflating different senses.
function rows(versions: Candidate) {
  // A verified expression can be retained as a card in one row and plain
  // English in another. Compute the vocabulary once across the whole draft.
  const expressions = new Set(
    publicationLevels.flatMap((level) =>
      versions[level].content.paragraphs.flatMap((p) =>
        p.segments.flatMap((s) => (s.type === "term" ? [s.text] : [])),
      ),
    ),
  );
  const phrases = [...expressions]
    .sort((a, b) => b.length - a.length)
    .map((text) => {
      const literal = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp("(?<!\\w)" + literal + "(?!\\w)", "g");
    });
  const anchors = versions.high.content.paragraphs.map((p) => {
    const original = p.original!;
    let skeleton = original.replace(/\b\d+\b/g, "#");
    for (const phrase of phrases) skeleton = skeleton.replace(phrase, "\0");
    return (skeleton.match(/[a-z]+/gi)?.length ?? 0) >= 6 ? skeleton : original;
  });
  const result = new Map<string, Row>();
  function add(row: Row) {
    result.set(row.target + ":" + row.field, row);
  }
  for (const level of publicationLevels) {
    const prefix = level[0].toUpperCase() + ".";
    const { title, paragraphs, terms } = versions[level].content;
    add({ target: prefix + "title", field: "title", anchor: "", text: title });
    const cards = new Map(terms.map((t) => [t.id, t]));
    paragraphs.forEach((p, i) => {
      const id = prefix + p.id;
      add({
        target: id,
        field: "text",
        anchor: anchors[i],
        text: p.segments.map((s) => s.text).join(""),
      });
      let n = 0;
      for (const s of p.segments) {
        if (s.type !== "term") continue;
        const card = cards.get(s.termId)!;
        const target = id + ".c" + ++n;
        for (const field of cardFields)
          add({
            target,
            field,
            anchor:
              field === "exampleTranslation"
                ? card.example
                : JSON.stringify([s.text, card.example]),
            text: card[field],
          });
      }
    });
  }
  return result;
}

// These private checks can only veto an approval. An editor's wording
// cannot create a new correction scope or override an explicit exception.
export function correctionChecks(
  sourceText: string,
  before: Candidate,
  after: Candidate,
  scope: Scope,
  rules: TermEvidence[],
  groups?: Groups,
  sourceTitle = "",
): Correction[] {
  const next = reviewTargets(sourceText, after);
  const a = rows(before),
    b = rows(after);
  const checks = termChecks({ versions: before, sourceTitle }, rules);
  const changes = new Map<string, { check: Local; levels: Set<string> }>();
  const inferred = new Map<string, Correction>();
  for (const { target, field, location } of scope) {
    if (!target || !location || !("level" in location)) continue;
    const t = next.get(target)!;
    const body = "locked" in location && "locked" in t;
    const key = body
      ? target.slice(0, target.lastIndexOf(".")) + ":text"
      : target + ":" + (field ?? "title");
    const old = a.get(key)!,
      current = b.get(key)!;
    const from = body ? old.text.slice(location.start, location.end) : old.text;
    const to = body ? current.text.slice(t.start, t.end) : current.text;
    const covered = (row: Pick<Row, "target"> & { field: string }) =>
      row.target === old.target && row.field === old.field;
    if (
      checks.some(
        ({ rule, remaining }) =>
          remaining.some(covered) &&
          from.includes(rule.rejected) &&
          !to.includes(rule.rejected),
      )
    )
      continue;
    const group = groups?.find((g) =>
      g.locations.some((l) => l.target === target && l.field === field),
    );
    if (group?.term) continue;
    const rule = alignedRule(from, to, group?.contrast);
    if (
      rule &&
      termChecks({ versions: before, sourceTitle }, [rule])[0].remaining.some(
        covered,
      )
    ) {
      inferred.set(JSON.stringify(rule), { rule, sourceText, sourceTitle });
      continue;
    }
    const change = localChange(from, to);
    if (!change) continue;
    const check = {
      anchor: old.anchor,
      field: old.field,
      marker: change.marker,
    };
    const id = JSON.stringify([check, change.preferred]);
    const entry = changes.get(id) ?? { check, levels: new Set<string>() };
    entry.levels.add(location.level);
    changes.set(id, entry);
  }
  // With no grounded bilingual pair, require corroboration in two levels.
  // Card meanings already have a fixed English expression and quoted sentence.
  for (const [id, { check, levels }] of changes)
    if (levels.size >= 2 || check.field === "meaning") inferred.set(id, check);
  return [...inferred.values()];
}

export function correctionRemaining(
  versions: Candidate,
  corrections: Correction[],
  targets?: ReadonlyMap<string, Target>,
) {
  if (!corrections.length) return [];
  const remaining: { target: string; field: string; count: number }[] = [];
  const local: Local[] = [];
  for (const c of corrections) {
    if (!("rule" in c)) {
      local.push(c);
      continue;
    }
    targets ??= reviewTargets(c.sourceText, versions);
    remaining.push(
      ...termChecks(
        { versions, sourceTitle: c.sourceTitle },
        [c.rule],
        targets,
      )[0].remaining,
    );
  }
  if (!local.length) return remaining;
  for (const { target, field, anchor, text } of rows(versions).values()) {
    const candidates = local.filter(
      (c) => c.field === field && c.anchor === anchor,
    );
    if (!candidates.length) continue;
    const tokens = tokenize(text);
    const count = tokens.filter((_, i) =>
      candidates.some(({ marker }) =>
        marker.every((v, n) => tokens[i + n] === v),
      ),
    ).length;
    if (count) remaining.push({ target, field, count });
  }
  return remaining;
}
