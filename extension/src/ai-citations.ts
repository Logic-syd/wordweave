import { toString } from "mdast-util-to-string";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import {
  sourceContainsSentence,
  type SourceBlock,
} from "../../src/lib/markdown";
import type { Generation, Segment } from "../../src/lib/schemas";
import { TranslationError } from "./translation-network";
import { learningWord } from "./learning-words";
import {
  learningExpressionPattern,
  sameLearningExpression,
} from "./expression-meanings";

const parser = unified().use(remarkParse).use(remarkGfm);
const readable = (text: string) => toString(parser.parse(text));
const restore = (text: string, block: SourceBlock) =>
  text.replace(
    /⟦PROTECTED_\d+_\d+⟧/g,
    (token) => block.protected[token] ?? token,
  );
const typography = (text: string) =>
  text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

export class CitationError extends TranslationError {
  constructor(
    message: string,
    readonly feedback: string,
  ) {
    super(message, true);
  }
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
    sentences: Array.from(
      segmenter.segment(readable(block.masked)),
      (part, i) => ({
        id: `wws_${block.id}_${i}`,
        text: part.segment.trim(),
      }),
    ).filter((sentence) => sentence.text),
  }));
}
type CitationSource = ReturnType<typeof citationSources>[number];

/** Match complete source forms, tolerating typography only. No stemming,
 * case folding, fuzzy matching, omitted clauses, or semantic substitution. */
function formPattern(
  form: string,
  compoundFragment = false,
  initialCase = false,
) {
  let escaped = typography(form)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/'/g, "['‘’]")
    .replace(/"/g, '["“”]')
    .replace(/-/g, "[-‐‑]")
    .replace(/ /g, "\\s+");
  // Sentence/title capitalization is recoverable; acronyms and camel case are
  // not folded (US != us, iPhone != Iphone).
  if (initialCase && /^[A-Za-z][a-z]+(?=$|[\s-])/.test(typography(form)))
    escaped = `[${escaped[0].toLowerCase()}${escaped[0].toUpperCase()}]${escaped.slice(1)}`;
  const boundary = compoundFragment ? "\\p{L}\\p{N}_'’" : "\\p{L}\\p{N}_'’‐‑-";
  return new RegExp(`(?<![${boundary}])${escaped}(?![${boundary}])`, "gu");
}

function quoteFromSource(quote: string, source: CitationSource) {
  const wanted = typography(readable(restore(quote, source.block)));
  const candidates = source.sentences.filter(
    ({ text }) => typography(readable(restore(text, source.block))) === wanted,
  );
  // Only formatting-equivalent full sentences may be repaired. The original
  // validator still rejects invented, paraphrased or cross-paragraph quotes.
  return candidates.length === 1 ? candidates[0].text : quote;
}

export function citationMatchesSource(source: string, sentence: string) {
  const plain = readable(sentence);
  return (
    !!plain.trim() &&
    (sourceContainsSentence(source, sentence) ||
      sourceContainsSentence(source, plain))
  );
}

export function citationContainsForm(sentence: string, form: string) {
  // Existing cleanup turns self / correct inside self-correct back into Chinese.
  // Permit those genuine source fragments here, but not stemming or substrings
  // such as workflow in workflows. They never survive as retained English.
  return (
    /[A-Za-z]/.test(form) && formPattern(form, true).test(readable(sentence))
  );
}

function sourceForm(
  form: string,
  sentence: string,
  language: "en" | "de" = "en",
) {
  // Code and link destinations remain protected; visible link labels are prose.
  const text = readable(sentence).replace(/⟦PROTECTED_\d+_\d+⟧/g, " ");
  const forms = [...text.matchAll(formPattern(form))].map((match) => match[0]);
  let unique = [...new Set(forms)];
  if (unique.length === 1) return unique[0];
  if (unique.length > 1) return form;
  unique = [
    ...new Set(
      [...text.matchAll(formPattern(form, false, true))].map(
        (match) => match[0],
      ),
    ),
  ];
  if (unique.length === 1) return unique[0];
  if (unique.length > 1) return form;
  if (language === "de") return form; // Never apply English inflection repair to German.
  const phrases = [...text.matchAll(learningExpressionPattern)]
    .map((match) => match[0])
    .filter((candidate) => sameLearningExpression(form, candidate));
  unique = [...new Set(phrases)];
  if (unique.length === 1) return unique[0];
  if (unique.length > 1) return form;
  // A shared noun card often makes the model reuse "agents" where the actual
  // occurrence says "agent". Restore a unique dictionary-confirmed source
  // inflection only. No guessed suffix stripping, synonym or tense changes.
  if (!/^[A-Za-z][a-z]+$/.test(form)) return form;
  const word = learningWord(form);
  if (word?.partOfSpeech !== "noun") return form;
  const nouns = [...text.matchAll(/(?<![\w'’‐‑-])[A-Za-z][a-z]+(?![\w'’‐‑-])/g)]
    .map((match) => match[0])
    .filter((candidate) => {
      const actual = learningWord(candidate);
      return actual?.partOfSpeech === "noun" && actual.lemma === word.lemma;
    });
  unique = [...new Set(nouns)];
  return unique.length === 1 ? unique[0] : form;
}

/** Some providers return a correct mixed paragraph and declarations, but put
 * all its text in one segment. Recover only declared, source-grounded forms;
 * never invent a definition or guess a translated phrase's alignment. */
function markDeclaredForms(
  segments: Segment[],
  terms: Generation["terms"],
  source: CitationSource,
): Segment[] {
  const candidates = terms.flatMap((term) => {
    const forms = [
      ...new Set([term.grammar.currentForm, term.lemma].filter(Boolean)),
    ];
    return forms.flatMap((form) => {
      if (!/[A-Za-z]/.test(form) || form.length > 250) return [];
      const local = source.sentences.filter(({ text }) =>
        formPattern(sourceForm(form, text, source.sourceLanguage)).test(
          text.replace(/⟦PROTECTED_\d+_\d+⟧/g, " "),
        ),
      );
      const example = quoteFromSource(term.example, source);
      const sentence =
        local.find(({ text }) => text === example) ??
        (local.length === 1 ? local[0] : undefined);
      if (!sentence) return [];
      return [
        {
          term,
          form: sourceForm(form, sentence.text, source.sourceLanguage),
          searchForm: form,
          sentence: sentence.text,
        },
      ];
    });
  });
  return segments.flatMap((segment): Segment[] => {
    if (segment.type !== "text") return [segment];
    const protectedRanges = [...segment.text.matchAll(/⟦PROTECTED_\d+_\d+⟧/g)];
    const matches = candidates
      .flatMap((candidate) =>
        [
          ...segment.text.matchAll(
            formPattern(candidate.searchForm, false, true),
          ),
        ].map((match) => ({
          ...candidate,
          start: match.index!,
          end: match.index! + match[0].length,
        })),
      )
      .filter(
        (match) =>
          !protectedRanges.some(
            (token) =>
              match.start < token.index! + token[0].length &&
              match.end > token.index!,
          ),
      );
    // Prefer a whole expression over a nested word; conflicting definitions
    // for the same span remain plain text instead of choosing one arbitrarily.
    const unambiguous = matches
      .filter(
        (match) =>
          !matches.some(
            (other) =>
              other.start === match.start &&
              other.end === match.end &&
              other.term.id !== match.term.id,
          ),
      )
      .sort((a, b) => a.start - b.start || b.end - a.end);
    const output: Segment[] = [];
    let offset = 0;
    for (const match of unambiguous) {
      if (match.start < offset) continue;
      if (match.start > offset)
        output.push({
          type: "text",
          text: segment.text.slice(offset, match.start),
        });
      output.push({
        type: "term",
        text: match.form,
        termId: match.term.id,
        meaning: match.term.meaning,
        sentence: match.sentence,
      });
      offset = match.end;
    }
    if (offset < segment.text.length || !output.length)
      output.push({ type: "text", text: segment.text.slice(offset) });
    return output;
  });
}

export function resolveAICitations(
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
  const terms = result.terms.map((term) => {
    const reference = references.get(term.example);
    if (reference) return { ...term, example: reference.text };
    const candidates = sources.map((source) =>
      quoteFromSource(term.example, source),
    );
    const repaired = [
      ...new Set(candidates.filter((quote) => quote !== term.example)),
    ];
    return repaired.length === 1
      ? { ...term, example: repaired[0] }
      : { ...term };
  });
  return {
    ...result,
    terms,
    paragraphs: result.paragraphs.map((paragraph, index) => {
      const source = sources.find(({ block }) => block.id === paragraph.id);
      if (!source) return paragraph; // The structural validator reports bad IDs.
      const segments = paragraph.segments.map((segment): Segment => {
        if (segment.type !== "term") return { ...segment };
        const reference = references.get(segment.sentence);
        if (reference && reference.source.block.id !== paragraph.id)
          throw new CitationError(
            "AI 词卡原句引用了其他段落，原文已保留。",
            `第 ${index + 1} 个段落的 sentence 引用了其他 block。只能填写本 block 的 sentences 中的 id。`,
          );
        const sentence =
          reference?.text ?? quoteFromSource(segment.sentence, source);
        return {
          ...segment,
          sentence,
          text: sourceForm(segment.text, sentence, source.sourceLanguage),
        };
      });
      return {
        ...paragraph,
        segments: markDeclaredForms(segments, terms, source),
      };
    }),
  };
}
