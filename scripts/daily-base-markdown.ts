import type { Nodes } from "mdast";
import { unified } from "unified";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import {
  englishTokensV2,
  isProtectedMarkdownV2,
  maskSourceV2,
  overlapsV2,
  protectedTokenV2,
  type LearningSourceV2,
} from "../src/lib/daily-counting";

const parser = unified().use(remarkParse).use(remarkGfm);
const fixedBlocks = new Set(["code", "html", "definition", "thematicBreak"]);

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

/** Project only model-facing fields. Originals and protected literals stay local. */
export function prepareBaseBlocks(source: LearningSourceV2) {
  return source.blocks.map((block) => {
    const masked = maskSourceV2(block);
    return {
      paragraphId: block.id,
      kind: block.kind,
      masked,
      sentences: block.sentences.map(({ id, masked }) => ({ id, masked })),
      editable: editable(source, block),
    };
  });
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
