import { toString } from "mdast-util-to-string";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { SourceBlock } from "./markdown";
import type { Settings } from "./schemas";

const parser = unified().use(remarkParse).use(remarkGfm);
export const readable = (text: string) => toString(parser.parse(text));
export const retentionInterval = { low: 35, medium: 20, high: 12 } as const;

export function shortExpressionLimit(
  letters: number,
  retention: Settings["retention"],
) {
  if (letters > 120) return;
  return retention === "high" ? 3 : 2;
}

export function expressionBudget(
  wordCount: number,
  retention: Settings["retention"],
) {
  const interval = retentionInterval[retention];
  return { wordCount, interval, target: Math.ceil(wordCount / interval) };
}

// Intl can end "Many (most?) outputs ..." at the closing parenthesis.
// Also keep Chinese asides like "许多（也许是大多数？）输出" together.
export function* sentenceParts(text: string, segmenter: Intl.Segmenter) {
  let index = 0;
  let joinedBreaks = 0;
  const german = segmenter.resolvedOptions().locale.startsWith("de");
  for (const part of segmenter.segment(text)) {
    const end = part.index + part.segment.length;
    if (
      // The period in a German day-of-month ordinal is not sentence-final.
      // Otherwise "ab dem 1. Mai" would introduce a spurious citation.
      (german &&
        /(?:^|\s)(?:0?[1-9]|[12]\d|3[01])\.\s+$/u.test(part.segment) &&
        /^(?:Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\b/u.test(
          text.slice(end),
        )) ||
      (/\p{L}\s+\([^()]{1,60}[?!]\)\s+$/u.test(part.segment) &&
        /\p{Ll}/u.test(text[end] ?? "")) ||
      (/\p{Script=Han}（[^（）]{1,60}[？！]）$/u.test(part.segment) &&
        /\p{Script=Han}/u.test(text[end] ?? ""))
    ) {
      joinedBreaks++;
      continue;
    }
    yield { index, segment: text.slice(index, end), joinedBreaks };
    index = end;
  }
}

// Intl.Segmenter can split "codebase.⟦PROTECTED_12_0⟧ The team..." just
// after ⟦. A partial token cannot be restored or verified against the source.
// Keep opening markers with the following text, closing ones with the label,
// and never cut a reference in the middle of a multi-sentence link.
function citationSentences(block: SourceBlock, segmenter: Intl.Segmenter) {
  const text = readable(block.masked);
  const tokens = [...text.matchAll(/⟦PROTECTED_\d+_\d+⟧/g)].filter(([token]) =>
    Object.hasOwn(block.protected, token),
  );
  const links = new Map(
    block.linkBoundaries?.map(({ open, close }) => [open, close]),
  );
  const sentences: { id: string; text: string }[] = [];
  let start = 0;
  let cursor = 0;
  let closing: string | undefined;
  for (const part of sentenceParts(text, segmenter)) {
    let end = part.index + part.segment.length;
    while (cursor < tokens.length && tokens[cursor].index < end) {
      const { 0: token, index } = tokens[cursor];
      if (token === closing) {
        end = Math.max(end, index + token.length);
        closing = undefined;
      } else if (index + token.length > end) {
        end = index;
        break;
      } else if (links.has(token)) closing = links.get(token);
      cursor++;
    }
    if (closing && end < text.length) continue;
    const sentence = text.slice(start, end).trim();
    if (sentence)
      sentences.push({
        // A joined sentence retains the ID of its final clause. This keeps
        // existing provider citations for that clause and later sentences valid.
        id: `wws_${block.id}_${sentences.length + part.joinedBreaks}`,
        text: sentence,
      });
    start = end;
  }
  return sentences;
}

/** IDs avoid asking the model to copy the same long, formatted sentence for
 * every vocabulary occurrence. All references are resolved locally, in scope. */
export function citationSources(
  blocks: SourceBlock[],
  sourceLanguage: "en" | "de" = "en",
) {
  const segmenter = new Intl.Segmenter(sourceLanguage, {
    granularity: "sentence",
  });
  return blocks.map((block) => ({
    block,
    sourceLanguage,
    sentences: citationSentences(block, segmenter),
  }));
}

export function restoreCitation(text: string, block: SourceBlock) {
  return text.replace(
    /⟦PROTECTED_\d+_\d+⟧/g,
    (token) => block.protected[token] ?? token,
  );
}

// Local references omit emphasis, but restoring a masked code span or link
// puts its Markdown back. Only normalize that mixed form when one complete
// sentence from this very block reproduces it, including protected values.
export function matchSourceCitation(
  block: SourceBlock,
  sentence: string,
  language: "en" | "de" = "en",
): string | undefined {
  if (!sentence.trim()) return;
  if (block.original.includes(sentence)) return sentence;
  const source = readable(block.original);
  if (source.includes(sentence)) return sentence;
  const plain = readable(sentence);
  if (!plain.trim() || plain === sentence) return;
  const at = source.indexOf(plain);
  if (at < 0 || at !== source.lastIndexOf(plain)) return;
  const [{ sentences }] = citationSources([block], language);
  if (
    sentences.filter(({ text }) => restoreCitation(text, block) === sentence)
      .length === 1
  )
    return plain;
}
