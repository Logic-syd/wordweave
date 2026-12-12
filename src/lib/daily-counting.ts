import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Nodes } from "mdast";
import {
  entityProposalV2Schema,
  sourceRangeV2Schema,
  V2_COUNTER_VERSION,
  type SourceRangeV2,
} from "./daily-v2";

type ProtectedRange = {
  start: number;
  end: number;
  kind: "protected" | "marker";
};
export type ExcludedEntityV2 = SourceRangeV2 & {
  surface: string;
  kind: "brand" | "person" | "company" | "unit" | "identifier";
  origin: "dictionary" | "declared";
};
export type LearningSourceV2 = {
  sourceHash: string;
  blocks: {
    id: string;
    kind: string;
    original: string;
    protectedRanges: ProtectedRange[];
    sentences: {
      id: string;
      start: number;
      end: number;
      text: string;
      masked: string;
    }[];
  }[];
  entities: ExcludedEntityV2[];
};
const parser = unified().use(remarkParse).use(remarkGfm);
const prose = new Set(["paragraph", "list", "blockquote"]);
export const isProtectedMarkdownV2 = (type: string) => protectedTypes.has(type);
const protectedTypes = new Set([
  "code",
  "inlineCode",
  "link",
  "image",
  "linkReference",
  "imageReference",
  "html",
  "definition",
]);
// Small, explicit dictionary; ambiguous names such as Apple require a source-
// anchored declaration. Acronyms API/HTTP/SQL are learning concepts, not brands.
const knownBrands = [
  "React",
  "PostgreSQL",
  "Next.js",
  "Node.js",
  "GitHub",
  "DeepSeek",
];
export const overlapsV2 = (
  a: { start: number; end: number },
  b: { start: number; end: number },
) => a.start < b.end && b.start < a.end;
const latin = /[\p{Script=Latin}\p{M}]/u;

export function englishTokensV2(text: string) {
  return Array.from(
    text.matchAll(
      /\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['’‘‐‑-]\p{Script=Latin}[\p{Script=Latin}\p{M}]*)*/gu,
    ),
    (m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length }),
  );
}
function splitsEnglishWord(
  text: string,
  range: { start: number; end: number },
) {
  return englishTokensV2(text).some(
    (token) =>
      overlapsV2(token, range) &&
      (token.start < range.start || token.end > range.end),
  );
}
export async function fingerprintV2(text: string) {
  const bytes = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
function protectedRanges(text: string, root: Nodes, offset: number) {
  const ranges: ProtectedRange[] = [];
  const visit = (node: Nodes) => {
    if (isProtectedMarkdownV2(node.type)) {
      ranges.push({
        start: node.position!.start.offset! - offset,
        end: node.position!.end.offset! - offset,
        kind: "protected",
      });
    } else if ("children" in node) node.children.forEach(visit);
  };
  visit(root);
  for (const match of text.matchAll(/⟦[^⟦⟧]*⟧|[⟦⟧]/g))
    ranges.push({
      start: match.index!,
      end: match.index! + match[0].length,
      kind: "marker",
    });
  // A literal marker can itself contain Markdown, and vice versa.
  const merged: ProtectedRange[] = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && last.end > range.start)
      last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return merged;
}
export function protectedTokenV2(id: string, index: number) {
  return `⟦PROTECTED_V2_${id}_${index}⟧`;
}

// Slice by the actual source coordinates. Replacing literal strings can target
// an earlier identical span, or accidentally replace a token we just inserted.
export function maskSourceV2(
  block: Pick<
    LearningSourceV2["blocks"][number],
    "id" | "original" | "protectedRanges"
  >,
  start = 0,
  end = block.original.length,
) {
  let masked = "",
    cursor = start;
  for (const [i, range] of block.protectedRanges.entries()) {
    if (!overlapsV2(range, { start, end })) continue;
    masked +=
      block.original.slice(cursor, range.start) + protectedTokenV2(block.id, i);
    cursor = range.end;
  }
  return masked + block.original.slice(cursor, end);
}
function sentenceTable(text: string, ranges: ProtectedRange[], id: string) {
  // A non-space sentinel keeps a leading code span with its own sentence.
  // Use the exact UTF-16 length so all offsets refer to the unmodified source.
  let masked = text;
  for (const r of [...ranges].reverse())
    masked =
      masked.slice(0, r.start) +
      "X".repeat(r.end - r.start) +
      masked.slice(r.end);
  return Array.from(
    new Intl.Segmenter("en", { granularity: "sentence" }).segment(masked),
    (part, index) => {
      const originalPart = text.slice(
        part.index,
        part.index + part.segment.length,
      );
      const leading = originalPart.length - originalPart.trimStart().length;
      const start = part.index + leading,
        end = part.index + originalPart.trimEnd().length;
      return {
        id: `v2_sentence_${id}_${index}`,
        start,
        end,
        text: text.slice(start, end),
        masked: maskSourceV2(
          { original: text, protectedRanges: ranges, id },
          start,
          end,
        ),
      };
    },
  ).filter((s) => s.end > s.start);
}

export async function createLearningSourceV2(
  text: string,
): Promise<LearningSourceV2> {
  if (!text.trim() || text.length > 100000)
    throw Error("V2 source must be nonempty and bounded.");
  // Match parseSource's block IDs, but retain offsets from the whole document.
  // Reparsing a lone paragraph loses links with definitions in other blocks.
  const blocks = parser.parse(text).children.map((node, index) => {
    const id = `p${String(index + 1).padStart(4, "0")}`;
    const start = node.position!.start.offset!;
    const original = text.slice(start, node.position!.end.offset!);
    const ranges = protectedRanges(original, node, start);
    return {
      id,
      kind: node.type,
      original,
      protectedRanges: ranges,
      sentences: sentenceTable(original, ranges, id),
    };
  });
  const entities: ExcludedEntityV2[] = [];
  for (const b of blocks.filter(
    (b) => prose.has(b.kind) || b.kind === "heading",
  )) {
    for (const name of knownBrands) {
      let from = 0;
      for (
        let start = b.original.indexOf(name, from);
        start >= 0;
        start = b.original.indexOf(name, from)
      ) {
        const end = start + name.length;
        from = end;
        if (
          (start && latin.test(b.original[start - 1])) ||
          latin.test(b.original[end] ?? "") ||
          b.protectedRanges.some((r) => overlapsV2(r, { start, end }))
        )
          continue;
        entities.push({
          paragraphId: b.id,
          start,
          end,
          surface: name,
          kind: "brand",
          origin: "dictionary",
        });
      }
    }
    for (const m of b.original.matchAll(
      /\b\d+(?:\.\d+)?\s*(KB|MB|GB|TB|ms)\b/g,
    )) {
      const start = m.index! + m[0].lastIndexOf(m[1]),
        end = start + m[1].length;
      if (!b.protectedRanges.some((r) => overlapsV2(r, { start, end })))
        entities.push({
          paragraphId: b.id,
          start,
          end,
          surface: m[1],
          kind: "unit",
          origin: "dictionary",
        });
    }
  }
  return { sourceHash: await fingerprintV2(text), blocks, entities };
}

export function quotePositionsV2(
  source: LearningSourceV2,
  location: {
    paragraphId: string;
    sourceSentenceId: string;
    quote: string;
  },
  { allowHeading = false }: { allowHeading?: boolean } = {},
) {
  const b = source.blocks.find((b) => b.id === location.paragraphId);
  if (!b || (!prose.has(b.kind) && !(allowHeading && b.kind === "heading")))
    throw Error("Unknown or non-prose paragraph.");
  const s = b.sentences.find((s) => s.id === location.sourceSentenceId);
  if (!s) throw Error("Unknown sentence or sentence from another paragraph.");
  const matches: number[] = [];
  let protectedMatch = false;
  let from = s.start;
  for (
    let start = b.original.indexOf(location.quote, from);
    start >= s.start && start + location.quote.length <= s.end;
    start = b.original.indexOf(location.quote, from)
  ) {
    const end = start + location.quote.length;
    from = start + 1;
    if (splitsEnglishWord(b.original, { start, end })) continue;
    // Occurrence indices refer to the visible text shown to the model.
    if (b.protectedRanges.some((r) => overlapsV2(r, { start, end }))) {
      protectedMatch = true;
      continue;
    }
    matches.push(start);
  }
  if (!matches.length && protectedMatch)
    throw Error("Quote intersects code, link or literal marker protection.");
  return matches;
}

export function locateQuoteV2(
  source: LearningSourceV2,
  location: Parameters<typeof quotePositionsV2>[1] & {
    occurrenceIndex: number;
  },
  options?: { allowHeading?: boolean },
) {
  const start = quotePositionsV2(source, location, options)[
    location.occurrenceIndex
  ];
  if (start === undefined)
    throw Error(
      "Quote occurrence does not match an exact whole-word source span.",
    );
  const range = {
    paragraphId: location.paragraphId,
    start,
    end: start + location.quote.length,
  };
  return range;
}

export const normalizedV2 = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

export function occurrenceIdV2(sourceHash: string, r: SourceRangeV2) {
  return `e_${sourceHash.slice(0, 12)}_${r.paragraphId}_${r.start}_${r.end}`;
}

export async function conceptIdV2(
  lemma: string,
  partOfSpeech: string,
  meaningZh: string,
) {
  const value = [
    normalizedV2(lemma),
    partOfSpeech,
    normalizedV2(meaningZh),
  ].join("\u001f");
  return "c_" + (await fingerprintV2(value)).slice(0, 20);
}

export function addExcludedEntitiesV2(
  source: LearningSourceV2,
  proposals: unknown[],
) {
  if (proposals.length > 128) throw Error("Too many V2 entity proposals.");
  const entities = [...source.entities];
  for (const input of proposals) {
    const p = entityProposalV2Schema.parse(input);
    const tokens = englishTokensV2(p.quote);
    if (
      tokens.length > 6 ||
      /[!?;\n]/.test(p.quote) ||
      (/\.$/.test(p.quote) && !/(?:Inc|Ltd|Co|Corp)\.$/.test(p.quote))
    )
      throw Error(
        "Entity declarations must be short source names, not sentences.",
      );
    if (
      tokens.length &&
      tokens.every((t) => /^(?:API|HTTP|SQL|LLM|CPU|GPU)$/i.test(t.text))
    )
      throw Error("Technical acronyms cannot be silently excluded as brands.");
    const range = locateQuoteV2(source, p, { allowHeading: true });
    if (
      !entities.some(
        (e) =>
          e.paragraphId === range.paragraphId &&
          e.start === range.start &&
          e.end === range.end,
      )
    )
      entities.push({
        ...range,
        surface: p.quote,
        kind: p.kind,
        origin: "declared",
      });
  }
  return { ...source, entities };
}

export function inspectSourceEnglishV2(source: LearningSourceV2) {
  let eligibleWords = 0,
    protectedWords = 0,
    entityWords = 0;
  for (const b of source.blocks.filter((b) => prose.has(b.kind)))
    for (const t of englishTokensV2(b.original)) {
      if (b.protectedRanges.some((r) => overlapsV2(r, t))) protectedWords++;
      else if (
        source.entities.some((e) => e.paragraphId === b.id && overlapsV2(e, t))
      )
        entityWords++;
      else eligibleWords++;
    }
  return {
    counterVersion: V2_COUNTER_VERSION,
    eligibleWords,
    protectedWords,
    entityWords,
  };
}

export type RetainedOccurrenceV2 = {
  id: string;
  conceptId: string;
  surface: string;
  sourceRange: SourceRangeV2;
};
export function countLearningEnglishV2(
  source: LearningSourceV2,
  occurrences: readonly RetainedOccurrenceV2[],
) {
  const ids = new Set<string>(),
    concepts = new Set<string>();
  const byParagraph: Record<string, number> = {};
  let learningWords = 0,
    excludedEntityWords = 0;
  for (let i = 0; i < occurrences.length; i++) {
    const o = occurrences[i],
      r = sourceRangeV2Schema.parse(o.sourceRange);
    const b = source.blocks.find((b) => b.id === r.paragraphId);
    if (ids.has(o.id)) throw Error("Duplicate retained occurrence ID.");
    ids.add(o.id);
    if (
      !b ||
      !prose.has(b.kind) ||
      r.end > b.original.length ||
      b.original.slice(r.start, r.end) !== o.surface
    )
      throw Error("Retained expression does not match its exact source range.");
    if (splitsEnglishWord(b.original, r))
      throw Error("Retained expression splits an English word.");
    if (b.protectedRanges.some((p) => overlapsV2(p, r)))
      throw Error("Retained expression intersects protected content.");
    if (
      occurrences
        .slice(0, i)
        .some(
          (p) =>
            p.sourceRange.paragraphId === r.paragraphId &&
            overlapsV2(p.sourceRange, r),
        )
    )
      throw Error("Overlapping retained expressions would double count words.");
    let words = 0;
    for (const token of englishTokensV2(o.surface)) {
      const t = { start: r.start + token.start, end: r.start + token.end };
      if (
        source.entities.some(
          (e) => e.paragraphId === r.paragraphId && overlapsV2(e, t),
        )
      )
        excludedEntityWords++;
      else words++;
    }
    if (words) concepts.add(o.conceptId);
    learningWords += words;
    byParagraph[r.paragraphId] = (byParagraph[r.paragraphId] ?? 0) + words;
  }
  return {
    counterVersion: V2_COUNTER_VERSION,
    learningWords,
    expressionOccurrences: ids.size,
    uniqueConcepts: concepts.size,
    excludedEntityWords,
    byParagraph,
  };
}
