import { unified } from "unified";
import { toString } from "mdast-util-to-string";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Root, RootContent } from "mdast";
import type { Generation, Segment } from "./schemas";

export type SourceBlock = {
  id: string;
  kind: string;
  original: string;
  masked: string;
  /** Visible source words preceding this block, before any viewport split. */
  wordOffset?: number;
  protected: Record<string, string>;
  linkBoundaries?: { open: string; close: string }[];
};
export function isLiteral(block: SourceBlock) {
  return ["code", "html", "definition", "thematicBreak"].includes(block.kind);
}

type Node = {
  type: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: Node[];
  depth?: number;
  ordered?: boolean;
  url?: string;
  title?: string | null;
  value?: string;
};
const parser = unified().use(remarkParse).use(remarkGfm);
function tree(markdown: string): Root {
  return parser.parse(markdown);
}

// mdast's toString joins every child without a separator. Flatten only
// containers so inline emphasis stays attached but list items cannot fuse.
// The raw offsets let the draft assembler keep markers in the final text.
export function markdownPassages(markdown: string) {
  const passages: { start: number; end: number; text: string }[] = [];
  function visit(node: RootContent) {
    if (
      node.type === "list" ||
      node.type === "listItem" ||
      node.type === "blockquote"
    ) {
      node.children.forEach(visit);
      return;
    }
    passages.push({
      start: node.position!.start.offset!,
      end: node.position!.end.offset!,
      text: toString(node),
    });
  }
  tree(markdown).children.forEach(visit);
  return passages;
}

/** Count readable English prose; headings, code blocks and link destinations do not pad it. */
export function englishProseWordCount(blocks: SourceBlock[]): number {
  return blocks
    .filter((block) => ["paragraph", "list", "blockquote"].includes(block.kind))
    .reduce(
      (total, block) =>
        total +
        (toString(tree(block.original)).match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)
          ?.length ?? 0),
      0,
    );
}
// Model text must not introduce executable markup or new outbound resources.
// Comparing raw protected nodes also prevents a model from adding extra code.
function protectedMarkup(markdown: string, translateLinkLabels = false) {
  const values: string[] = [];
  function visit(node: Node) {
    // GFM can infer a bare address after unescaping punctuation. Those links
    // have no source range, but their destination must still be validated.
    if (node.type === "link" && (translateLinkLabels || !node.position)) {
      values.push(
        JSON.stringify([
          "link",
          node.url,
          node.title ?? null,
          !!toString(node as RootContent).trim(),
        ]),
      );
      node.children?.forEach(visit);
      return;
    }
    if (
      [
        "code",
        "inlineCode",
        "link",
        "image",
        "linkReference",
        "imageReference",
        "html",
        "definition",
      ].includes(node.type)
    ) {
      values.push(
        markdown.slice(
          node.position!.start.offset!,
          node.position!.end.offset!,
        ),
      );
    } else node.children?.forEach(visit);
  }
  visit(tree(markdown) as Node);
  return values.sort();
}
export function assertNoGeneratedMarkup(markdown: string) {
  if (protectedMarkup(markdown).length)
    throw new Error("生成短文不得包含 HTML、代码或外部链接与图片");
}
// GFM's second pass can promote "www\.example\.org" to a positionless
// link. Match its visible text inside the current inline run, retaining the
// raw offsets so the original escapes are protected and restored verbatim.
function protectInferredLinks(
  source: string,
  from: number,
  to: number,
  run: Node[],
  protect: (start: number, end: number) => string,
) {
  const offsets: number[] = [];
  let plain = "";
  for (let i = from; i < to; i++) {
    offsets.push(i);
    if (source[i] === "\\" && /[!-/:-@\[-`{-~]/.test(source[i + 1] ?? "")) i++;
    plain += source[i];
  }
  offsets.push(to);
  // Match the whole run once. Identical domains may occur multiple times,
  // or also be part of a word that GFM did not recognize as a URL.
  const parts = run.map((node) => toString(node as RootContent));
  const text = parts.join("");
  let at = plain.indexOf(text);
  if (!text || at < 0 || plain.indexOf(text, at + 1) >= 0)
    throw new Error("无法定位原文网址，已停止发送本段。");
  run.forEach((node, i) => {
    const end = at + parts[i].length;
    if (node.type === "link") protect(offsets[at], offsets[end]);
    at = end;
  });
}

export function parseSource(
  source: string,
  options: {
    translateLinkLabels?: boolean;
    protectLinkAddresses?: boolean;
  } = {},
): SourceBlock[] {
  const root = tree(source);
  return root.children.map((node: RootContent, index) => {
    const start = node.position!.start.offset!;
    const original = source.slice(start, node.position!.end.offset!);
    const protectedParts: Record<string, string> = {};
    const ranges: { start: number; end: number; token: string }[] = [];
    const linkBoundaries: { open: string; close: string }[] = [];
    function protect(s: number, e: number) {
      const token = `⟦PROTECTED_${index}_${ranges.length}⟧`;
      protectedParts[token] = source.slice(s, e);
      ranges.push({ start: s - start, end: e - start, token });
      return token;
    }
    function visit(n: Node) {
      // Extension prose: expose link wording to the same sentence translation,
      // while keeping the exact URL/title syntax opaque and locally restored.
      const labelEnd = n.children?.at(-1)?.position?.end.offset;
      const linkStart = n.position?.start.offset;
      if (
        options.translateLinkLabels &&
        n.type === "link" &&
        linkStart !== undefined &&
        labelEnd !== undefined &&
        source[linkStart] === "[" &&
        source.slice(labelEnd, labelEnd + 2) === "](" &&
        // A visible URL is not prose. Protect its exact Markdown (including
        // escapes) as one unit so a plain-text retry cannot turn it into a
        // new automatic link or send the address to the translator.
        !(
          options.protectLinkAddresses &&
          /^(?:https?:\/\/|www\.|mailto:)\S+$/i.test(
            toString(n as RootContent).trim(),
          )
        )
      ) {
        const open = protect(linkStart, linkStart + 1);
        n.children?.forEach(visit);
        const close = protect(labelEnd, n.position!.end.offset!);
        linkBoundaries.push({ open, close });
        return;
      }
      if (
        [
          "code",
          "inlineCode",
          "link",
          "image",
          "linkReference",
          "imageReference",
          "html",
          "definition",
        ].includes(n.type)
      ) {
        const s = n.position!.start.offset!,
          e = n.position!.end.offset!;
        protect(s, e);
      } else if (n.children) {
        let cursor = n.position?.start.offset ?? start;
        for (let i = 0; i < n.children.length;) {
          const child = n.children[i];
          if (child.position) {
            visit(child);
            cursor = child.position.end.offset!;
            i++;
            continue;
          }
          const first = i;
          while (i < n.children.length && !n.children[i].position) i++;
          const run = n.children.slice(first, i);
          if (run.some((item) => item.type === "link")) {
            const end =
              n.children[i]?.position?.start.offset ?? n.position!.end.offset!;
            protectInferredLinks(source, cursor, end, run, protect);
          }
        }
      }
    }
    visit(node as Node);
    let masked = original;
    for (const range of [...ranges].reverse())
      masked =
        masked.slice(0, range.start) + range.token + masked.slice(range.end);
    return {
      id: `p${String(index + 1).padStart(4, "0")}`,
      kind: node.type,
      original,
      masked,
      protected: protectedParts,
      ...(linkBoundaries.length ? { linkBoundaries } : {}),
    };
  });
}
export function plainSegments(segments: Segment[]) {
  return segments.map((s) => s.text).join("");
}
function structure(markdown: string) {
  function shape(node: Node): unknown {
    // Text/emphasis may vary during translation, block layout must not.
    if (["root", "list", "listItem", "blockquote"].includes(node.type))
      return [node.type, node.ordered ?? null, node.children?.map(shape)];
    if (node.type === "heading") return ["heading", node.depth];
    return node.type;
  }
  return JSON.stringify(shape(tree(markdown) as Node));
}
// The repair planner must reject the same malformed pairs as the final check.
// Complete pairs may move as units when the sentence is reordered.
export function hasBrokenLinkBoundaries(block: SourceBlock, text: string) {
  const pairs = block.linkBoundaries;
  if (!pairs?.length) return false;
  return pairs.some(({ open, close }) => {
    const start = text.indexOf(open);
    const end = text.indexOf(close);
    return (
      start < 0 ||
      end <= start ||
      text.lastIndexOf(open) !== start ||
      text.lastIndexOf(close) !== end ||
      !text.slice(start + open.length, end).trim() ||
      pairs.some((other) => {
        const at = text.indexOf(other.open);
        return at > start && at < end;
      })
    );
  });
}

// The retry planner and the final renderer must agree on missing, duplicate
// and invented tokens. Count each occurrence once, even in a long paragraph.
export function protectedTokenError(block: SourceBlock, text: string) {
  const seen = new Set<string>();
  for (const token of text.match(/⟦PROTECTED_\d+_\d+⟧/g) ?? []) {
    if (!Object.hasOwn(block.protected, token)) return "未知保护标记";
    if (seen.has(token)) return "代码或链接保护标记丢失或重复";
    seen.add(token);
  }
  if (seen.size !== Object.keys(block.protected).length)
    return "代码或链接保护标记丢失或重复";
}

export class MarkdownStructureError extends Error {
  constructor(readonly blockId: string) {
    super("Markdown 标题、列表或段落结构被改变");
  }
}

export function restoreAndValidate(
  result: Generation,
  blocks: SourceBlock[],
): Generation {
  if (result.paragraphs.length !== blocks.length)
    throw new Error("段落数量与原文不一致");
  const ids = new Set(result.terms.map((t) => t.id));
  if (ids.size !== result.terms.length) throw new Error("词条 ID 重复");
  const paragraphs = result.paragraphs.map((p, i) => {
    const block = blocks[i];
    if (p.id !== block.id) throw new Error("段落顺序或对应 ID 不一致");
    if (isLiteral(block)) {
      return {
        id: block.id,
        original: block.original,
        segments: [{ type: "text" as const, text: block.original }],
      };
    }
    const text = plainSegments(p.segments);
    const issue = protectedTokenError(block, text);
    if (issue) throw new Error(issue);
    if (
      p.segments.some(
        (s) => s.type === "term" && /⟦PROTECTED_\d+_\d+⟧/.test(s.text),
      )
    )
      throw new Error("保护标记不可作为学习词");
    if (hasBrokenLinkBoundaries(block, text))
      throw new Error("链接边界保护标记错位或链接文字为空");
    const restore = (text: string) =>
      text.replace(
        /⟦PROTECTED_\d+_\d+⟧/g,
        (token) => block.protected[token] ?? token,
      );
    const segments = p.segments.map((s) =>
      s.type === "text"
        ? { ...s, text: restore(s.text) }
        : { ...s, sentence: restore(s.sentence) },
    );
    for (const s of segments)
      if (s.type === "term" && !ids.has(s.termId))
        throw new Error("出现未声明的词条");
    if (structure(plainSegments(segments)) !== structure(block.original))
      throw new MarkdownStructureError(block.id);
    if (
      JSON.stringify(
        protectedMarkup(
          plainSegments(segments),
          !!block.linkBoundaries?.length,
        ),
      ) !==
      JSON.stringify(
        protectedMarkup(block.original, !!block.linkBoundaries?.length),
      )
    )
      throw new Error("模型新增或改变了 HTML、代码、链接或图片，已拒绝保存");
    return { ...p, original: block.original, segments };
  });
  const protectedParts = Object.assign(
    {},
    ...blocks.map((b) => b.protected),
  ) as Record<string, string>;
  const restore = (text: string) =>
    text.replace(
      /⟦PROTECTED_\d+_\d+⟧/g,
      (token) => protectedParts[token] ?? token,
    );
  return {
    ...result,
    paragraphs,
    terms: result.terms.map((t) => ({
      ...t,
      example: restore(t.example),
      exampleTranslation: restore(t.exampleTranslation),
    })),
  };
}
export function chunkBlocks(blocks: SourceBlock[], max = 5000) {
  const chunks: SourceBlock[][] = [];
  let current: SourceBlock[] = [];
  let length = 0;
  for (const block of blocks) {
    if (current.length && length + block.masked.length > max) {
      chunks.push(current);
      current = [];
      length = 0;
    }
    current.push(block);
    length += block.masked.length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function sourceContainsSentence(source: string, sentence: string) {
  if (!/[\r\n]/.test(sentence) && source.includes(sentence)) return true;
  return markdownPassages(source).some(
    ({ start, end, text }) =>
      text.includes(sentence) || source.slice(start, end).includes(sentence),
  );
}
