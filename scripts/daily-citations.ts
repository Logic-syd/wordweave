import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { toString } from "mdast-util-to-string";
import { sourceContainsSentence, type SourceBlock } from "../src/lib/markdown";
import type { Generation } from "../src/lib/schemas";

const parser = unified().use(remarkParse).use(remarkGfm);
const readable = (text: string) => toString(parser.parse(text));
const typography = (text: string) =>
  readable(text)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

/** Segment the masked Markdown itself, preserving exact source characters.
 * Code and link values never enter the sentence table sent to the model. */
export function dailyCitationSources(blocks: SourceBlock[]) {
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  return blocks.map((block) => ({
    block,
    sentences: Array.from(segmenter.segment(block.masked), (part, index) => ({
      id: `daily_sentence_${block.id}_${index}`,
      text: part.segment.trim(),
    })).filter((sentence) => sentence.text),
  }));
}
type CitationSource = ReturnType<typeof dailyCitationSources>[number];

export const dailyCitationInstruction =
  "每个原文段落提供 sentences（id 和 text）。词卡 sentence 请填写所在段落 sentences 的 id，由程序还原逐字原句，不要自行重抄、改写、补标点或引用其他段落。term.text 必须是该原句中实际出现的英文表达，保留其实际词形。terms.example 若引用原文也可填写该句 id。所有编号仅作引用，不放进正文 text。";

/** Resolve only local references or exact/typography-equivalent quotations.
 * Never guess a sentence from a vocabulary term or repair semantic changes. */
export function resolveDailyCitations(
  result: Generation,
  sources: CitationSource[],
): Generation {
  const references = new Map(
    sources.flatMap((source) =>
      source.sentences.map(
        (sentence) => [sentence.id, { ...sentence, source }] as const,
      ),
    ),
  );
  const quote = (sentence: string, source: CitationSource) => {
    const ref = references.get(sentence);
    if (ref) {
      if (ref.source.block.id !== source.block.id)
        throw new Error(
          `Paragraph ${source.block.id}: word-card sentence references another paragraph. Use a sentence id from this paragraph.`,
        );
      return ref.text;
    }
    if (!sentence.trim() || sentence.startsWith("daily_sentence_"))
      throw new Error(
        `Paragraph ${source.block.id}: unknown word-card sentence reference. Use a supplied sentence id.`,
      );
    let masked = sentence;
    for (const [token, literal] of Object.entries(source.block.protected))
      masked = masked.replaceAll(literal, token);
    // Keep valid older responses/checkpoints compatible. The existing source
    // validator still runs after protected Markdown is restored.
    if (sourceContainsSentence(source.block.masked, masked)) return masked;
    const matches = source.sentences.filter(
      (candidate) => typography(candidate.text) === typography(masked),
    );
    if (matches.length === 1) return matches[0].text;
    throw new Error(
      `Paragraph ${source.block.id}: word-card quotation does not match the source. Use its supplied sentence id without paraphrasing.`,
    );
  };
  return {
    ...result,
    terms: result.terms.map((term) => {
      const ref = references.get(term.example);
      if (!ref && term.example.startsWith("daily_sentence_"))
        throw new Error("Unknown word-card example sentence reference.");
      return ref ? { ...term, example: ref.text } : { ...term };
    }),
    paragraphs: result.paragraphs.map((paragraph) => {
      const source = sources.find((entry) => entry.block.id === paragraph.id);
      if (!source) return paragraph; // The structural validator rejects bad IDs.
      return {
        ...paragraph,
        segments: paragraph.segments.map((segment) =>
          segment.type === "term"
            ? { ...segment, sentence: quote(segment.sentence, source) }
            : { ...segment },
        ),
      };
    }),
  };
}
