import type { Nodes } from "mdast";
import { unified } from "unified";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import {
  createLearningSourceV2,
  englishTokensV2,
  isProtectedMarkdownV2,
  overlapsV2,
  protectedTokenV2,
  type LearningSourceV2,
} from "./daily-counting";
import type { EntityProposalV2, SourceRangeV2 } from "./daily-v2";
import { ContentRefusalError, isParagraphRefusal } from "./model-refusal";

const parser = unified().use(remarkParse).use(remarkGfm);
const fixedBlocks = new Set(["code", "html", "definition", "thematicBreak"]);

export function assertCardTextV2(
  paragraphId: string,
  sentence: string,
  fields: readonly string[],
) {
  for (const text of fields) {
    if (
      !/\p{Script=Han}/u.test(text) ||
      /[⟦⟧]|https?:\/\/|<\/?[a-z]/i.test(text)
    )
      throw Error("Invalid V2 card source or card text.");
    if (
      isParagraphRefusal(
        { id: paragraphId, segments: [{ type: "text", text }] },
        sentence,
      )
    )
      throw new ContentRefusalError();
  }
}

export function editable(
  source: LearningSourceV2,
  block: LearningSourceV2["blocks"][number],
) {
  if (fixedBlocks.has(block.kind)) return false;
  const excluded = [
    ...block.protectedRanges,
    ...source.entities.filter(
      (e) => e.paragraphId === block.id && e.origin === "dictionary",
    ),
  ];
  return englishTokensV2(block.original).some(
    (t) => !excluded.some((r) => overlapsV2(t, r)),
  );
}

export function protectedLiteralsV2(block: LearningSourceV2["blocks"][number]) {
  return new Map(
    block.protectedRanges.map((range, i) => [
      protectedTokenV2(block.id, i),
      block.original.slice(range.start, range.end),
    ]),
  );
}

// Keep list items, heading levels, table layout, formatting and raw Markdown
// literals. An inline link and inline code may swap order in a Chinese sentence.
function layout(markdown: string, definitions: string) {
  const document = markdown + definitions;
  const shape = (node: Nodes): unknown[] => {
    if (isProtectedMarkdownV2(node.type))
      return [
        node.type,
        document.slice(
          node.position!.start.offset!,
          node.position!.end.offset!,
        ),
      ];
    const children =
      "children" in node
        ? node.children.filter((c) => c.type !== "text").map(shape)
        : [];
    if (["heading", "paragraph", "tableCell"].includes(node.type))
      children.sort();
    return [
      node.type,
      node.type === "heading"
        ? node.depth
        : node.type === "list"
          ? [node.ordered, node.start]
          : node.type === "listItem"
            ? node.checked
            : node.type === "table"
              ? node.align
              : null,
      children,
    ];
  };
  return JSON.stringify(shape(parser.parse(document)));
}

/** Keep the validated masked Chinese for embedding. This return value is the
 * restored, inspectable text only. Never expand markers inside a raw literal. */
export function validateBaseText(
  source: LearningSourceV2,
  paragraphId: string,
  chinese: string,
): string {
  const block = source.blocks.find((block) => block.id === paragraphId);
  if (!block || !editable(source, block))
    throw Error("Unknown or noneditable base paragraph.");
  const expected = protectedLiteralsV2(block);
  const restored = chinese.replace(/⟦[^⟦⟧]*⟧|[⟦⟧]/g, (token) => {
    const literal = expected.get(token);
    if (literal === undefined)
      throw Error("Unknown, malformed or repeated base protection marker.");
    expected.delete(token);
    return literal;
  });
  if (expected.size) throw Error("Missing base protection marker.");
  if (!/\p{Script=Han}/u.test(chinese))
    throw Error("English prose needs a Chinese base translation.");
  // Keep the original definitions in scope so that new reference-style links
  // cannot masquerade as plain text in an isolated paragraph.
  const definitions = source.blocks
    .filter((b) => b.kind === "definition")
    .map((b) => "\n\n" + b.original)
    .join("");
  if (layout(restored, definitions) !== layout(block.original, definitions))
    throw Error(
      "Base translation changed Markdown structure or protected content.",
    );
  return restored;
}

export function assertOnlyVerifiedEntitiesV2(
  source: LearningSourceV2,
  paragraphId: string,
  maskedProse: string,
  occupied: readonly SourceRangeV2[] = [],
) {
  // Only verified names/units may appear in ordinary prose. A source
  // position already restored within an expression is no longer available.
  let prose = maskedProse.replaceAll(/⟦PROTECTED_V2_[^⟧]*⟧/g, "\u0000");
  const used = [...occupied];
  const entities = source.entities
    .filter((e) => e.paragraphId === paragraphId)
    .sort((a, b) => b.surface.length - a.surface.length);
  for (const entity of entities) {
    if (used.some((r) => overlapsV2(r, entity))) continue;
    const { surface } = entity;
    const start = prose.indexOf(surface);
    if (start < 0) continue;
    prose = prose.slice(0, start) + " " + prose.slice(start + surface.length);
    used.push(entity);
  }
  // Markdown readers decode numeric character references before display.
  // Do not let them introduce uncounted Latin text into a Chinese paragraph.
  prose = prose.replace(
    /&#([0-9]{1,7}|[xX][a-fA-F0-9]{1,6});/g,
    (raw, digits: string) => {
      const code = Number(/^[xX]/.test(digits) ? "0" + digits : digits);
      return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    },
  );
  if (englishTokensV2(prose).length)
    throw Error(
      "Translate remaining English or declare the exact source name.",
    );
}

// Reject prose disguised as a name while allowing, for example, Bank of
// America. The independent language review still needs to check semantics.
export function plausibleEntity({
  quote,
  kind,
}: Pick<EntityProposalV2, "quote" | "kind">) {
  if (/[⟦⟧]/.test(quote) || !/\p{Script=Latin}/u.test(quote)) return false;
  if (kind === "unit")
    return /^(?:[KMGTP]i?B|[KMGTP]?Hz|[mun]?s|min|h|[cmk]?m|kg|px|fps|Mbps|Gbps|%|°C)$/i.test(
      quote,
    );
  if (kind === "identifier")
    return !/\s/.test(quote) && /[A-Z0-9._-]/.test(quote);
  const words = quote.split(/\s+/);
  return words.every(
    (word, i) =>
      /[A-Z0-9]/.test(word) ||
      (i > 0 &&
        i < words.length - 1 &&
        /^(of|and|the|for|&|van|de|von)$/.test(word)),
  );
}

type PublicParagraph = {
  paragraphId: string;
  text: string;
  segments: readonly (
    | { type: "text"; text: string }
    | { type: "term" | "expression"; text: string; sourceRange: SourceRangeV2 }
  )[];
};

/** Re-parse all paragraphs together so references to other blocks retain their
 * protection. Source coordinates alone cannot prove where a card is displayed. */
export async function validatePublicLayoutV2(
  source: LearningSourceV2,
  paragraphs: readonly PublicParagraph[],
): Promise<void> {
  if (
    paragraphs.length !== source.blocks.length ||
    paragraphs.some(
      (p, i) =>
        p.paragraphId !== source.blocks[i].id ||
        p.text !== p.segments.map((s) => s.text).join(""),
    )
  )
    throw Error("V2 paragraphs or segments do not match the document.");

  const rendered = await createLearningSourceV2(
    paragraphs.map((p) => p.text).join("\n\n"),
  );
  if (rendered.blocks.length !== paragraphs.length)
    throw Error("V2 translation changed the number of Markdown blocks.");

  for (const [i, p] of paragraphs.entries()) {
    const original = source.blocks[i];
    const block = rendered.blocks[i];
    if (block.kind !== original.kind || block.original !== p.text)
      throw Error("V2 translation changed Markdown block boundaries.");
    if (!editable(source, original)) {
      if (
        p.text !== original.original ||
        p.segments.some((s) => s.type !== "text")
      )
        throw Error("V2 noneditable block must be unchanged.");
      continue;
    }

    // Match by value, once per copy. Translation can reorder the protected
    // literals. Reuse the same Markdown checks as the masked Chinese base.
    const expected = [...protectedLiteralsV2(original)];
    let masked = p.text;
    for (const r of [...block.protectedRanges].reverse()) {
      const literal = p.text.slice(r.start, r.end);
      const idx = expected.findIndex(([, value]) => value === literal);
      if (idx < 0) throw Error("Unexpected V2 protected literal.");
      const [[token]] = expected.splice(idx, 1);
      masked = masked.slice(0, r.start) + token + masked.slice(r.end);
    }
    validateBaseText(source, p.paragraphId, masked);
    if (
      isParagraphRefusal(
        { id: p.paragraphId, segments: [{ type: "text", text: masked }] },
        original.original,
      )
    )
      throw new ContentRefusalError();

    // Hide the exact rendered ranges. Removing words by value could hide an
    // additional unplanned copy in plain prose instead of the selected one.
    const hidden: { start: number; end: number }[] = [...block.protectedRanges];
    const occupied: SourceRangeV2[] = [];
    const tokens = englishTokensV2(p.text);
    const excluded = rendered.entities.filter(
      (e) => e.paragraphId === block.id,
    );
    let cursor = 0;
    for (const s of p.segments) {
      const span = { start: cursor, end: cursor + s.text.length };
      cursor = span.end;
      if (s.type === "text") continue;
      if (
        !["paragraph", "list", "blockquote"].includes(block.kind) ||
        block.protectedRanges.some((r) => overlapsV2(r, span)) ||
        excluded.some((r) => r.start <= span.start && r.end >= span.end)
      )
        throw Error(
          "V2 learning expression inside excluded or protected content.",
        );
      if (
        tokens.some(
          (t) =>
            overlapsV2(t, span) && (t.start < span.start || t.end > span.end),
        )
      )
        throw Error("A word crosses a V2 learning expression boundary.");
      hidden.push(span);
      occupied.push(s.sourceRange);
    }
    let prose = "";
    cursor = 0;
    for (const span of hidden.sort((a, b) => a.start - b.start)) {
      prose += p.text.slice(cursor, span.start) + "\u0000";
      cursor = span.end;
    }
    prose += p.text.slice(cursor);
    if (!/\p{Script=Han}/u.test(prose))
      throw Error("V2 paragraph requires Chinese prose.");
    assertOnlyVerifiedEntitiesV2(source, p.paragraphId, prose, occupied);
  }
}
