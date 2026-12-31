import { z } from "zod";
import { publicationLevels } from "../src/lib/daily-publication";
import type { Candidate, Target } from "./daily-review-scope";

// Evidence is supplied by the independent reviewer, never the patch author.
// It may veto a pass, but cannot create an editable target.
const chinese = z
  .string()
  .min(2)
  .max(80)
  .regex(/\p{Script=Han}/u);
export const termEvidence = z.strictObject({
  english: z.string().min(1).max(100).regex(/[a-z]/i),
  rejected: chinese,
  preferred: chinese,
  otherSenses: z
    .array(
      z.strictObject({
        source: z.string().regex(/^S\.p\d{4}$/),
        quote: z.string().min(1).max(500),
        reason: z.string().max(400).regex(/\S/),
      }),
    )
    .max(12),
});
export type TermEvidence = z.infer<typeof termEvidence>;
export const termInstruction = [
  "术语错译或同一义项不一致时，同时填写 terminology。english 为原文连续词组，rejected 为实际错误中文译名，preferred 为正确译名。只列有直接证据的错误，其他情况用空数组。",
  "每个需要修改的档位和位置必须逐项列入 issues。正文用 consistency，references 引用对应 S.p 原文或正确译法所在位置。词卡用 card 点明字段。不得把参考位置当作修改目标。",
  "同形异义由 otherSenses 标明 S.p 段号、能单独证明不同义项的完整原文引句 quote 和原因 reason，无则为空。termChecks 是前轮只读证据，核对残留位置、所有复用档及例句，仍有同义错译不得批准。",
].join("\n");

type Context = { versions: Candidate; sourceTitle: string };
type Finding = {
  kind: string;
  target: string | null;
  field: string | null;
  references: string[];
};
function norm(s: string) {
  return s.normalize("NFKC").replace(/\s+/gu, " ").trim();
}
function matcher(english: string) {
  const escaped = norm(english).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    "(?<![a-z0-9_])" + escaped + "(?![a-z0-9_])",
    "gi",
  );
  return (source: string) => norm(source).match(pattern)?.length ?? 0;
}
function occurrences(text: string, rule: TermEvidence) {
  const preferred = norm(rule.preferred),
    rejected = norm(rule.rejected);
  // Only mask longer corrections. Masking a shorter preferred name can
  // otherwise erase the very error under inspection.
  const value = norm(text);
  return (
    (preferred.includes(rejected)
      ? value.replaceAll(preferred, "\0")
      : value
    ).split(rejected).length - 1
  );
}
function invalid(): never {
  throw new Error("Invalid terminology evidence.");
}

export function evidenceScope(
  context: Context,
  targets: ReadonlyMap<string, Target>,
  findings: Finding[],
  rules: TermEvidence[],
) {
  const covered = new Set<Finding>();
  const { versions, sourceTitle } = context;
  for (const rule of rules) {
    if (norm(rule.rejected) === norm(rule.preferred)) invalid();
    const matches = matcher(rule.english);
    const anchorSources = new Set<string>();
    for (const f of findings) {
      if (!f.target) continue;
      const t = targets.get(f.target);
      if (!t || !("level" in t)) continue;
      const content = versions[t.level].content;
      const p =
        t.type === "title"
          ? undefined
          : content.paragraphs.find((p) => p.id === t.paragraphId);
      let original = p?.original ?? sourceTitle,
        text: string;
      if (t.type === "title") text = content.title;
      else if (t.type === "card") {
        const term = content.terms.find((row) => row.id === t.termId)!;
        if (
          f.field !== "meaning" &&
          f.field !== "explanation" &&
          f.field !== "exampleTranslation"
        )
          continue;
        original =
          f.field === "exampleTranslation"
            ? term.example
            : p!.segments[t.segmentIndex].text;
        text = term[f.field];
      } else
        text = p!.segments
          .map((s) => s.text)
          .join("")
          .slice(t.start, t.end);
      if (!matches(original) || !occurrences(text, rule)) continue;
      if (
        f.kind === "consistency" &&
        !f.references.some((id) => {
          const ref = targets.get(id);
          if (!ref) return false;
          if (id === "S.article") return t.type === "title";
          if (ref.type === "title")
            return (
              !!matches(sourceTitle) &&
              versions[ref.level].content.title.includes(rule.preferred)
            );
          const row = versions[
            "level" in ref ? ref.level : "low"
          ].content.paragraphs.find((p) => p.id === id.split(".")[1]);
          if (!row || !matches(row.original!)) return false;
          if (ref.type === "source") return row.id === p?.id;
          const value = row.segments.map((s) => s.text).join("");
          return (
            "start" in ref ? value.slice(ref.start, ref.end) : value
          ).includes(rule.preferred);
        })
      )
        continue;
      anchorSources.add(p?.original ?? sourceTitle);
      covered.add(f);
    }
    if (!anchorSources.size) invalid();
    for (const { source, quote } of rule.otherSenses) {
      const original = versions.low.content.paragraphs.find(
        (p) => "S." + p.id === source,
      )?.original;
      if (
        targets.get(source)?.type !== "source" ||
        !original ||
        !original.includes(quote) ||
        matches(original) !== 1 ||
        !matches(quote) ||
        norm(quote).toLowerCase() === norm(rule.english).toLowerCase() ||
        [...anchorSources].some((s) => s.includes(quote))
      )
        invalid();
    }
  }
  return covered;
}

// A reviewer may quote a participle while a later paragraph uses the
// gerund. Only follow the pair if this article itself uses both forms
// together. This is a read-only check, never evidence for a new edit.
function residualMatcher(rule: TermEvidence, versions: Candidate) {
  const exact = matcher(rule.english);
  const pair = /^(.+\s[a-z]{3,})(ed|ing)$/i.exec(norm(rule.english));
  if (!pair || norm(rule.rejected).length < 3) return exact;
  const other = matcher(
    pair[1] + (pair[2].toLowerCase() === "ed" ? "ing" : "ed"),
  );
  const linked = versions.low.content.paragraphs.some(
    (p) =>
      exact(p.original!) &&
      other(p.original!) &&
      !rule.otherSenses.some((e) => e.source === "S." + p.id),
  );
  return linked ? (source: string) => exact(source) || other(source) : exact;
}

// Recompute from the current candidate on every replay, including release.
// Compare all levels even when the prompt compressed them as sameAs.
export function termChecks(
  { versions, sourceTitle }: Context,
  rules: TermEvidence[],
  targets?: ReadonlyMap<string, Target>,
) {
  // For grouped reviews expose exact positions as read-only hints. Fall
  // back to the full paragraph if a protected/unmapped occurrence remains.
  const ranges = new Map<
    string,
    { target: string; start: number; end: number }[]
  >();
  if (targets)
    for (const [target, t] of targets) {
      if (!("locked" in t)) continue;
      const id = target.slice(0, target.lastIndexOf("."));
      const list = ranges.get(id) ?? [];
      list.push({ target, start: t.start, end: t.end });
      ranges.set(id, list);
    }
  return rules.map((rule) => {
    const matches = targets
      ? residualMatcher(rule, versions)
      : matcher(rule.english);
    const exceptions = new Set(rule.otherSenses.map((e) => e.source));
    const remaining: { target: string; field: string; count: number }[] = [];
    const check = (target: string, field: string, text: string) => {
      const count = occurrences(text, rule);
      if (count) remaining.push({ target, field, count });
    };
    for (const level of publicationLevels) {
      const prefix = level[0].toUpperCase() + ".";
      const { title, terms, paragraphs } = versions[level].content;
      if (matches(sourceTitle)) check(prefix + "title", "title", title);
      const cards = new Map(terms.map((t) => [t.id, t]));
      for (const p of paragraphs) {
        if (exceptions.has("S." + p.id)) continue;
        const id = prefix + p.id;
        if (matches(p.original!)) {
          const text = p.segments.map((s) => s.text).join("");
          let unmatched = occurrences(text, rule);
          for (const span of ranges.get(id) ?? []) {
            const count = occurrences(text.slice(span.start, span.end), rule);
            if (count)
              remaining.push({ target: span.target, field: "text", count });
            unmatched -= count;
          }
          if (unmatched > 0)
            remaining.push({ target: id, field: "text", count: unmatched });
        }
        let index = 0;
        for (const s of p.segments) {
          if (s.type !== "term") continue;
          const card = id + ".c" + ++index;
          const term = cards.get(s.termId)!;
          if (matches(s.text)) {
            check(card, "meaning", term.meaning);
            check(card, "explanation", term.explanation);
          }
          if (matches(term.example))
            check(card, "exampleTranslation", term.exampleTranslation);
        }
      }
    }
    return { rule, remaining };
  });
}
