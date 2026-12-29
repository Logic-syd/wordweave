import { publicationLevels } from "../src/lib/daily-publication";
import { plainSegments, type SourceBlock } from "../src/lib/markdown";
import type { Generation } from "../src/lib/schemas";
import { sentenceParts } from "../src/lib/translation-source";
import type { Level, Versions } from "./daily-candidate";
import { senseOnly } from "./daily-card-sense";
import { isListInput, listPassages } from "./daily-input-list";

type Row = Generation["paragraphs"][number];
type Anchor = { level: Level; id: string; index: number };
type Finding = {
  source: string;
  rejected: string;
  anchors: Anchor[];
  unify: Set<Level>;
};
const en = new Intl.Segmenter("en", { granularity: "sentence" });
const zh = new Intl.Segmenter("zh", { granularity: "sentence" });
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐‑–]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

// Only quoted, attested pairs from a rejected review are evidence. Advice,
// examples and a bare Chinese substring cannot authorize a prose change.
function matchesSource(text: string, source: string) {
  // The source is restricted to ASCII words and separators by the parser.
  // Allow the participle of a compound process ("... sorting"/"... sorted")
  // but never match an isolated stem or a different compound.
  const variant = /[ -][a-z]{3,}ing$/.test(source)
    ? source.slice(0, -3) + "(?:ing|ed)"
    : source;
  return new RegExp("(?<![a-z0-9_-])" + variant + "(?![a-z0-9_-])").test(
    normalize(text),
  );
}

function align(block: SourceBlock, row: Row) {
  const list = isListInput(block.kind, block.masked);
  const parts = (text: string, locale: Intl.Segmenter) =>
    list
      ? listPassages({ id: block.id, masked: text }).map((p) => p.text)
      : Array.from(sentenceParts(text, locale), (s) => s.segment);
  const original = parts(block.masked, en);
  const translated = parts(plainSegments(row.segments), zh);
  return { list, original, translated };
}

const header =
  /^(?:\[?正文\]?\s*)?(low|medium|high)\s+(p\d{4})(?:\.(s|item)([1-9]\d*))?\s*[：:]\s*(.+)$/u;
const pair =
  /^(?:将|把)?[“"「]([a-zA-Z]+(?:[ ‐‑–-][a-zA-Z]+){0,7})[”"」]\s*(?:被)?误译(?:为|成)\s*[“"「]([\p{Script=Han}]{3,32})[”"」]/u;

export function rejectedTerms(
  blocks: SourceBlock[],
  versions: Versions,
  issues: string[],
) {
  const entries = issues.flatMap((issue) => {
    if (senseOnly(issue)) return [];
    const m = header.exec(issue.trim());
    if (!m || /\bp\d{4}\b/.test(m[5])) return [];
    const level = m[1] as Level,
      id = m[2];
    const block = blocks.find((b) => b.id === id);
    const row = versions[level].content.paragraphs.find((p) => p.id === id);
    if (
      !block ||
      !row ||
      !["heading", "paragraph", "blockquote", "list"].includes(block.kind)
    )
      return [];
    const { list, original, translated } = align(block, row);
    const implicit = !m[3] && translated.length !== 1;
    let index = Number(m[4] ?? 1) - 1;
    if (implicit) {
      const quote = pair.exec(m[5])?.[2];
      if (!quote) return [];
      const matches = translated.flatMap((s, i) =>
        s.includes(quote) ? [i] : [],
      );
      if (matches.length !== 1) return [];
      index = matches[0];
    }
    if ((m[3] && m[3] !== (list ? "item" : "s")) || !translated[index])
      return [];
    return [
      {
        level,
        id,
        index,
        before: translated[index],
        // A merged translation still binds to its source block for checks.
        // Only explicit, aligned positions may confer new edit permissions.
        english:
          original.length === translated.length
            ? original[index]
            : block.masked,
        aligned: !implicit && original.length === translated.length,
        message: m[5],
      },
    ];
  });
  const result = new Map<string, Finding>();
  for (const entry of entries) {
    const m = pair.exec(entry.message);
    if (!m || m[1].length > 80 || m[1].length < 3) continue;
    const source = normalize(m[1]),
      rejected = m[2];
    if (
      !entry.before.includes(rejected) ||
      !matchesSource(entry.english, source)
    )
      continue;
    const key = source + "|" + rejected;
    if (!result.has(key))
      result.set(key, { source, rejected, anchors: [], unify: new Set() });
    const term = result.get(key)!;
    for (const a of entries) {
      if (
        a.level !== entry.level ||
        !a.before.includes(rejected) ||
        !matchesSource(a.english, source)
      )
        continue;
      const unify =
        /(?:^|[；，。;,.\s])(?:同一术语(?:在后文|在全文)?(?:也)?需统一修正|全文统一修正)(?:[。；，;,.\s]|$)/u.test(
          a.message,
        ) &&
        [
          "“" + rejected + "”",
          '"' + rejected + '"',
          "「" + rejected + "」",
        ].some((q) => a.message.includes(q));
      if (a !== entry && !unify) continue;
      if (unify && entry.aligned && a.aligned) term.unify.add(a.level);
      if (
        !term.anchors.some(
          (b) => b.id === a.id && b.index === a.index && b.level === a.level,
        )
      )
        term.anchors.push({ level: a.level, id: a.id, index: a.index });
    }
  }
  return [...result.values()];
}

// A count mismatch can block automatic acceptance, but cannot confer
// permission to rewrite a sentence whose source is uncertain.
function* occurrences(blocks: SourceBlock[], draft: Generation, term: Finding) {
  const { source, rejected } = term;
  for (const row of draft.paragraphs) {
    if (!plainSegments(row.segments).includes(rejected)) continue;
    const block = blocks.find((b) => b.id === row.id);
    if (
      !block ||
      !["paragraph", "heading", "blockquote", "list"].includes(block.kind) ||
      !matchesSource(block.masked, source)
    )
      continue;
    const { list, translated, original } = align(block, row);
    const aligned = original.length === translated.length;
    for (const [index, text] of translated.entries()) {
      if (
        text.includes(rejected) &&
        (!aligned || matchesSource(original[index], source))
      )
        yield {
          id: row.id,
          index,
          aligned,
          location: row.id + "." + (list ? "item" : "s") + (index + 1),
        };
    }
  }
}

export function remainingTerms(
  blocks: SourceBlock[],
  versions: Versions,
  terms: Finding[],
) {
  const hits = new Set<string>();
  for (const term of terms) {
    const { source, rejected } = term;
    for (const level of publicationLevels) {
      const draft = versions[level].content;
      for (const { location } of occurrences(blocks, draft, term))
        hits.add(level + " " + location + " 仍有审校判错的术语译文");
      const cards = new Map(draft.terms.map((t) => [t.id, t]));
      for (const row of draft.paragraphs) {
        for (const s of row.segments) {
          if (s.type !== "term") continue;
          const card = cards.get(s.termId);
          if (!card) continue;
          if (
            (card.exampleTranslation.includes(rejected) &&
              matchesSource(card.example, source)) ||
            ([s.meaning, card.meaning, card.explanation].some((t) =>
              t.includes(rejected),
            ) &&
              matchesSource(s.sentence, source))
          )
            hits.add(
              "[card-sense] " +
                level +
                " " +
                row.id +
                " " +
                card.id +
                " 仍有审校判错的术语译文",
            );
        }
      }
    }
  }
  return [...hits];
}

// Include only authorized, sentence-aligned occurrences in the same prose
// request. Never promote a card-only correction to prose or add another level.
export function termTargets(
  blocks: SourceBlock[],
  draft: Generation,
  level: Level,
  terms: Finding[],
) {
  const targets = new Set<string>();
  for (const term of terms) {
    if (!term.unify.has(level)) continue;
    for (const { id, index, aligned, location } of occurrences(
      blocks,
      draft,
      term,
    )) {
      if (
        aligned &&
        !term.anchors.some(
          (a) => a.level === level && a.id === id && a.index === index,
        )
      )
        targets.add(
          level +
            " " +
            location +
            "：统一修正同一术语“" +
            term.source +
            "”的误译“" +
            term.rejected +
            "”，按本句语境调整。",
        );
    }
  }
  return [...targets];
}
