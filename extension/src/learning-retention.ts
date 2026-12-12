import { toString } from "mdast-util-to-string";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { SourceBlock } from "../../src/lib/markdown";
import type { Segment, Term } from "../../src/lib/schemas";
import type { Retention } from "./protocol";
import {
  expressionCategory,
  expressionMeanings,
  learningExpressionPattern,
} from "./expression-meanings";
import { learningWord, professionalWord } from "./learning-words";
import { keepAIExpression } from "./retention-policy";
import {
  germanExpressions,
  germanWordPattern,
  keepGermanExpression,
} from "./german-words";
import {
  translationLanguages,
  sourceName,
  targetName,
  type LanguagePair,
} from "./languages";

const parser = unified().use(remarkParse);
const wordPattern = /(?<![\w'’\-])[A-Za-z]+(?:[-'’][A-Za-z]+)*(?![\w'’\-])/g;
function prose(block: SourceBlock) {
  return toString(parser.parse(block.masked)).replace(
    /⟦PROTECTED_\d+_\d+⟧/g,
    " ",
  );
}
export function retentionDensity(
  block: SourceBlock,
  retention: Retention,
  pair: Partial<LanguagePair> = {},
) {
  const wordCount = [
    ...prose(block).matchAll(
      pair.sourceLanguage === "de" ? germanWordPattern : wordPattern,
    ),
  ].length;
  const interval = { low: 35, medium: 20, high: 12 }[retention];
  const target = wordCount
    ? Math.min(
        Math.max(
          { low: 1, medium: 2, high: 3 }[retention],
          Math.ceil(wordCount / interval),
        ),
        Math.max(1, Math.ceil(wordCount / 4)),
      )
    : 0;
  return { wordCount, interval, target };
}

type Candidate = {
  text: string;
  sentence: string;
  lemma: string;
  meanings: string[];
  partOfSpeech: Term["partOfSpeech"];
  category: Term["category"];
  start: number;
  end: number;
  wordIndex: number;
  score: number;
};

export function selectExpressions(
  block: SourceBlock,
  pair: Partial<LanguagePair> = {},
): Candidate[] {
  const languages = translationLanguages(pair);
  const keep =
    languages.sourceLanguage === "de" ? keepGermanExpression : keepAIExpression;
  const text = prose(block);
  const words = [
    ...text.matchAll(
      languages.sourceLanguage === "de" ? germanWordPattern : wordPattern,
    ),
  ];
  const sentences = Array.from(
    new Intl.Segmenter(languages.sourceLanguage, {
      granularity: "sentence",
    }).segment(toString(parser.parse(block.original))),
    (part) => part.segment.trim(),
  );
  const found: Candidate[] = [];
  const add = (
    match: RegExpMatchArray,
    word: Pick<
      Candidate,
      "lemma" | "meanings" | "partOfSpeech" | "category" | "score"
    >,
  ) => {
    const sentence = sentences.find((part) => part.includes(match[0]));
    if (!sentence || sentence.length > 1200 || !keep(match[0], sentence))
      return;
    const start = match.index!;
    found.push({
      ...word,
      text: match[0],
      sentence,
      start,
      end: start + match[0].length,
      wordIndex: words.filter((w) => w.index! < start).length,
    });
  };
  if (languages.sourceLanguage === "de") {
    for (const { match, ...word } of germanExpressions(
      text,
      languages.targetLanguage,
    ))
      add(match, word);
    return found;
  }
  for (const match of text.matchAll(learningExpressionPattern)) {
    const category = expressionCategory(match[0]);
    add(match, {
      lemma: match[0].toLowerCase(),
      meanings: expressionMeanings(match[0]),
      partOfSpeech: "phrase",
      category,
      score: category === "technical" ? 100 : 70,
    });
  }
  for (const match of words) {
    const professional = professionalWord(match[0]);
    const word = professional ?? learningWord(match[0]);
    if (!word) continue;
    const sentence = sentences.find((part) => part.includes(match[0]));
    if (/^[A-Z]/.test(match[0]) && !sentence?.startsWith(match[0])) continue;
    add(match, {
      ...word,
      category: professional ? "technical" : "general",
      score: professional
        ? 80
        : 30 +
          Math.min("rank" in word ? Number(word.rank) : 5000, 10000) / 2000,
    });
  }
  return found;
}

type Range = { start: number; end: number };
type Match = Range & { candidate: Candidate; meaning: string; score: number };
const overlaps = (a: Range, b: Range) => a.start < b.end && a.end > b.start;

/** Local only: add aligned terms to free or AI Chinese without retranslation.
 * Existing AI terms and protected code/link markers are never rewritten. */
export function retainLearningExpressions(
  block: SourceBlock,
  segments: Segment[],
  retention: Retention,
  idPrefix: string,
  label: "免费翻译" | "本地补充",
  pair: Partial<LanguagePair> = {},
): { segments: Segment[]; terms: Term[] } {
  if (["code", "html", "definition", "thematicBreak"].includes(block.kind))
    return { segments, terms: [] };
  const languages = translationLanguages(pair);
  const density = retentionDensity(block, retention, languages);
  const candidates = selectExpressions(block, languages);
  const text = segments.map((s) => s.text).join("");
  const source = prose(block);
  const sourceWords = [
    ...source.matchAll(
      languages.sourceLanguage === "de" ? germanWordPattern : wordPattern,
    ),
  ];
  const existing: (Range & {
    segment: Extract<Segment, { type: "term" }>;
    wordIndex: number;
    sourceRange: Range;
  })[] = [];
  let offset = 0;
  for (const segment of segments) {
    if (segment.type === "term") {
      const start = source.indexOf(segment.text);
      existing.push({
        start: offset,
        end: offset + segment.text.length,
        segment,
        wordIndex: sourceWords.filter((w) => w.index! < start).length,
        sourceRange: { start, end: start + segment.text.length },
      });
    }
    offset += segment.text.length;
  }
  if (existing.length >= density.target) return { segments, terms: [] };
  const matches: Match[] = [];
  for (const candidate of candidates) {
    if (
      existing.some(
        (e) =>
          e.segment.text.toLowerCase() === candidate.text.toLowerCase() ||
          overlaps(e.sourceRange, candidate),
      )
    )
      continue;
    const peers = candidates.filter(
      (c) => c.text.toLowerCase() === candidate.text.toLowerCase(),
    );
    for (const [sense, meaning] of [...new Set(candidate.meanings)].entries()) {
      if (
        meaning.length < 2 ||
        meaning.length > 300 ||
        (languages.targetLanguage === "zh-CN" &&
          !/[\u3400-\u9fff]/.test(meaning))
      )
        continue;
      const positions: number[] = [];
      const translated =
        languages.targetLanguage === "en" ? text.toLowerCase() : text;
      const needle =
        languages.targetLanguage === "en" ? meaning.toLowerCase() : meaning;
      let start = translated.indexOf(needle);
      while (start >= 0) {
        const end = start + needle.length;
        if (
          languages.targetLanguage !== "en" ||
          (!/[\p{L}\p{N}_-]/u.test(text[start - 1] ?? "") &&
            !/[\p{L}\p{N}_-]/u.test(text[end] ?? ""))
        )
          positions.push(start);
        start = translated.indexOf(needle, end);
      }
      // Repeated identical source forms may align by order only when the counts
      // also agree. Otherwise ambiguity is left in Chinese, never guessed.
      if (positions.length !== peers.length) continue;
      const index = peers.indexOf(candidate);
      start = positions[index];
      const end = start + meaning.length;
      if (existing.some((e) => overlaps(e, { start, end }))) continue;
      matches.push({
        start,
        end,
        candidate,
        meaning,
        score: candidate.score - Math.min(sense, 8) * 2,
      });
    }
  }
  // Prefer the complete translated expression (e.g. 代理工作流程 over 代理工作流)
  // so choosing an earlier dictionary sense cannot leave a stray Chinese suffix.
  const aligned = matches.filter(
    (m) =>
      !matches.some(
        (other) =>
          other.candidate === m.candidate &&
          other.start <= m.start &&
          other.end >= m.end &&
          other.end - other.start > m.end - m.start,
      ),
  );
  const chosen: Match[] = [];
  const available = (m: Match) =>
    !chosen.some(
      (c) =>
        overlaps(c, m) ||
        overlaps(c.candidate, m.candidate) ||
        c.candidate.lemma === m.candidate.lemma,
    );
  const width = density.wordCount / density.target;
  // One choice per source window keeps the beginning, middle and end mixed.
  for (let bucket = 0; bucket < density.target; bucket++) {
    if (chosen.length + existing.length >= density.target) break;
    const left = bucket * width,
      right = (bucket + 1) * width,
      center = (left + right) / 2;
    if (existing.some((e) => e.wordIndex >= left && e.wordIndex < right))
      continue;
    const choices = aligned.filter(
      (m) =>
        available(m) &&
        m.candidate.wordIndex >= left &&
        m.candidate.wordIndex < right,
    );
    choices.sort(
      (a, b) =>
        b.score -
        Math.abs(b.candidate.wordIndex - center) -
        (a.score - Math.abs(a.candidate.wordIndex - center)),
    );
    if (choices[0]) chosen.push(choices[0]);
  }
  // Fill empty windows from the nearest reliable alternatives, favoring gaps
  // rather than concentrating extra terms at the start of the paragraph.
  while (chosen.length + existing.length < density.target) {
    const anchors = [
      ...chosen.map((c) => c.candidate.wordIndex),
      ...existing.map((e) => e.wordIndex),
    ];
    const score = (m: Match) =>
      m.score / 10 +
      (anchors.length
        ? Math.min(...anchors.map((a) => Math.abs(a - m.candidate.wordIndex)))
        : 0);
    const next = aligned
      .filter(available)
      .sort((a, b) => score(b) - score(a))[0];
    if (!next) break;
    chosen.push(next);
  }
  if (!chosen.length) return { segments, terms: [] };
  const terms: Term[] = [];
  const events: (Range & { segment: Segment })[] = existing.map((e) => ({
    ...e,
    segment: e.segment,
  }));
  for (const match of chosen) {
    const candidate = match.candidate;
    const termId = `${idPrefix}_${terms.length}`;
    terms.push({
      id: termId,
      lemma: candidate.lemma,
      partOfSpeech: candidate.partOfSpeech,
      meaning: match.meaning,
      grammar: {
        article: "",
        plural: "",
        infinitive: "",
        currentForm: "",
        note: "",
      },
      explanation: `${label} · ${sourceName(languages.sourceLanguage)}表达与本段${targetName(languages.targetLanguage)}译文匹配。词典释义请结合原句理解。`,
      example: candidate.sentence,
      exampleTranslation: "",
      category: candidate.category,
    });
    events.push({
      start: match.start,
      end: match.end,
      segment: {
        type: "term",
        text: candidate.text,
        termId,
        meaning: match.meaning,
        sentence: candidate.sentence,
      },
    });
  }
  const result: Segment[] = [];
  let cursor = 0;
  for (const event of events.sort((a, b) => a.start - b.start)) {
    if (cursor < event.start)
      result.push({ type: "text", text: text.slice(cursor, event.start) });
    result.push(event.segment);
    cursor = event.end;
  }
  if (cursor < text.length)
    result.push({ type: "text", text: text.slice(cursor) });
  return { segments: result, terms };
}
