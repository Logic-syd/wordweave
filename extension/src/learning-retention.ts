import type { NotebookPriority } from "./notebook-priority";
import { proseBudget } from "../../src/lib/learning-density";
import { checkPair, containsAlignedWord } from "../../src/lib/term-alignment";
import type { DraftInput, DraftPolicy } from "../../src/lib/learning-draft";
import {
  citationSources,
  restoreCitation,
  sentenceParts,
  readable,
} from "../../src/lib/translation-source";
import { isLiteral, type SourceBlock } from "../../src/lib/markdown";
import type { Segment, Term } from "../../src/lib/schemas";
import type { Retention } from "./protocol";
import {
  expressionCategory,
  expressionMeanings,
  learningExpressionPattern,
  sameLearningExpression,
} from "./expression-meanings";
import { learningWord, professionalWord } from "./learning-words";
import { keepAIExpression } from "../../src/lib/english-policy";
import {
  germanExpressions,
  germanForm,
  germanWordPattern,
  keepGermanExpression,
} from "./german-words";
import {
  translationLanguages,
  sourceName,
  targetName,
  type LanguagePair,
  type SourceLanguage,
} from "./languages";

// Keep dictionaries in the worker. A shared word can appear in several forms,
// so the evidence belongs to this occurrence, not to the stored vocabulary ID.
export function verifiedFormLemma(
  form: string,
  lemma: string,
  language: SourceLanguage,
) {
  if (form === lemma) return;
  if (language === "de")
    return germanForm(form)?.lemma === lemma ? lemma : undefined;
  if (
    form.toLowerCase() !== lemma.toLowerCase() &&
    (learningWord(form)?.lemma === lemma || sameLearningExpression(form, lemma))
  )
    return lemma;
}

const wordPattern = /(?<![\w'’\-])[A-Za-z]+(?:[-'’][A-Za-z]+)*(?![\w'’\-])/g;
function prose(block: SourceBlock) {
  return unmaskSpaces(readable(block.masked));
}
function unmaskSpaces(value: string) {
  return value.replace(/⟦PROTECTED_\d+_\d+⟧/g, " ");
}
export function retentionDensity(block: SourceBlock, retention: Retention) {
  return proseBudget(prose(block), retention, block.wordOffset);
}

type Candidate = {
  text: string;
  sentence: string;
  sentenceIndex: number;
  sentenceCount: number;
  lemma: string;
  meanings: string[];
  partOfSpeech: Term["partOfSpeech"];
  category: Term["category"];
  start: number;
  end: number;
  wordIndex: number;
  score: number;
};

// The curated phrase lists can also align a draft without loading the
// general-purpose word dictionary or guessing the sense of a single word.
export function curatedExpressions(text: string, pair: LanguagePair) {
  if (pair.sourceLanguage === "de")
    return germanExpressions(text, pair.targetLanguage);
  return Array.from(text.matchAll(learningExpressionPattern), (match) => {
    const category = expressionCategory(match[0]);
    return {
      match,
      lemma: match[0].toLowerCase(),
      meanings: expressionMeanings(match[0]),
      partOfSpeech:
        match[0].toLowerCase() === "async"
          ? ("adjective" as const)
          : ("phrase" as const),
      category,
      score: category === "technical" ? 100 : 70,
    };
  });
}

// With fewer suggestions, a generic single word can crowd out a useful
// expression. Suggest at most one exact span from the already masked input.
// The provider still has to find the right sense and a usable translation.
export function preferredExpression(
  block: Pick<DraftInput, "sentences"> & { target: number },
  pair: LanguagePair,
) {
  if (!block.target) return;
  const text = block.sentences.map((s) => s.text).join(" | ");
  const phrase = curatedExpressions(text, pair)
    .filter(({ match }) => match[0].length <= 40 && match[0] !== text)
    // Prefer a complete compound for Chinese. For an English frame,
    // preserve source order instead of favouring longer German nouns.
    .sort(
      (a, b) =>
        b.score - a.score ||
        (pair.targetLanguage === "en"
          ? 0
          : b.match[0].length - a.match[0].length) ||
        a.match.index! - b.match.index!,
    )[0];
  if (phrase) {
    const form = phrase.match[0];
    // A reference can disambiguate a compound or a translated link label.
    // Never prescribe an English inflection for a German surface form.
    const reference =
      pair.targetLanguage === "zh-CN" &&
      (form.includes(" ") ||
        phrase.category === "technical" ||
        text.slice(0, phrase.match.index).endsWith("⟧"));
    return reference && phrase.meanings[0] ? [form, phrase.meanings[0]] : form;
  }
  if (pair.sourceLanguage === "en")
    for (const [form] of text.matchAll(wordPattern))
      if (form !== text && professionalWord(form)) return form;
}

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
  // Locate the occurrence in the same masked prose used by the word matcher.
  // Restoring Markdown before computing offsets would shift every later match.
  let cursor = 0;
  const sentences = citationSources(
    [block],
    languages.sourceLanguage,
  )[0].sentences.map(({ text: masked }, index) => {
    const part = unmaskSpaces(masked);
    const start = text.indexOf(part, cursor);
    const end = start + part.length;
    cursor = end;
    const restored = restoreCitation(masked, block);
    return {
      index,
      start,
      end,
      sentence: restored === masked ? masked : readable(restored),
    };
  });
  const locate = (match: RegExpMatchArray) =>
    sentences.find(
      (part) =>
        part.start >= 0 &&
        part.start <= match.index! &&
        match.index! + match[0].length <= part.end,
    );
  const found: Candidate[] = [];
  const add = (
    match: RegExpMatchArray,
    word: Pick<
      Candidate,
      "lemma" | "meanings" | "partOfSpeech" | "category" | "score"
    >,
  ) => {
    const part = locate(match);
    if (!part) return;
    const { sentence } = part;
    if (!sentence || sentence.length > 1200 || !keep(match[0], sentence))
      return;
    const start = match.index!;
    found.push({
      ...word,
      text: match[0],
      sentence,
      sentenceIndex: part.index,
      sentenceCount: sentences.length,
      start,
      end: start + match[0].length,
      wordIndex: words.filter((w) => w.index! < start).length,
    });
  };
  for (const { match, ...expression } of curatedExpressions(text, languages))
    add(match, expression);
  if (languages.sourceLanguage === "de") return found;
  for (const match of words) {
    const professional = professionalWord(match[0]);
    const word = professional ?? learningWord(match[0]);
    if (!word) continue;
    const sentence = locate(match)?.sentence;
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

// Keep the full dictionary in the extension worker. Use the same phrase and
// domain senses as local selection, never a component of a longer phrase.
export function englishMeanings(form: string) {
  const phrase = expressionMeanings(form);
  if (phrase.length) return phrase;
  const word = professionalWord(form) ?? learningWord(form);
  return word?.meanings.filter((m) => m.length >= 2) ?? [];
}

// Never stem arbitrary text or infer the sense of a homograph from spelling.
// The provider still chooses the part of speech in context. The same form
// and dictionary checks as the notebook determine whether a lemma is useful.
export function localDraftWord(
  pair: LanguagePair,
): NonNullable<DraftPolicy["localWord"]> {
  return (form, pos) => {
    if (pair.sourceLanguage === "de") {
      const entry = germanForm(form);
      return {
        lemma:
          entry &&
          (entry.partOfSpeech === pos || entry.partOfSpeech === "other")
            ? entry.lemma
            : form,
        category: entry?.category ?? "general",
      };
    }
    const professional = professionalWord(form);
    const word = professional ?? learningWord(form);
    return {
      lemma: word?.partOfSpeech === pos ? word.lemma : form,
      category: professional ? "technical" : expressionCategory(form),
    };
  };
}

// Older responses provide mixed segments. Locate each proposed replacement in
// the reconstructed translation before it can consume a retention slot.
export function conflictingLegacyTerms(
  segments: Segment[],
  sources: { text: string }[],
  policy: DraftPolicy,
) {
  const rejected = new Set<Segment>();
  if (!segments.some((s) => s.type === "term")) return rejected;
  const text = segments
    .map((s) => (s.type === "term" ? s.meaning : s.text))
    .join("");
  const targets = Array.from(
    sentenceParts(
      text,
      new Intl.Segmenter(policy.targetLanguage, { granularity: "sentence" }),
    ),
  );
  let offset = 0;
  for (const segment of segments) {
    const start = offset;
    offset +=
      segment.type === "term" ? segment.meaning.length : segment.text.length;
    if (segment.type !== "term") continue;
    const index = targets.findIndex(
      (t) => start >= t.index && offset <= t.index + t.segment.length,
    );
    if (
      index < 0 ||
      sources.length !== targets.length ||
      sources[index].text !== segment.sentence ||
      checkPair(
        segment.sentence,
        targets[index].segment,
        text.slice(0, start),
        { text: segment.text, anchor: segment.meaning },
        policy,
      )
    )
      rejected.add(segment);
  }
  return rejected;
}

type ExistingTerm = Range & {
  segment: Extract<Segment, { type: "term" }>;
  wordIndex: number;
  sourceRange: Range;
};

// Only the current source, translation and bundled dictionary supply spans.
// A saved card can rank a match, never introduce a new word or translation.
function alignedExpressions(
  block: SourceBlock,
  text: string,
  languages: LanguagePair,
  existing: ExistingTerm[] = [],
) {
  const candidates = selectExpressions(block, languages);
  const matches: Match[] = [];
  const translated =
    languages.targetLanguage === "en" ? text.toLowerCase() : text;
  // Offsets must refer to the unmodified draft, even with Unicode case folding.
  if (translated.length !== text.length) return [];
  const targets = Array.from(
    sentenceParts(
      text,
      new Intl.Segmenter(languages.targetLanguage, { granularity: "sentence" }),
    ),
  );
  for (const candidate of candidates) {
    // A dictionary match elsewhere in a merged paragraph cannot identify
    // which sentence it translates. Keep the provider's plain text instead.
    if (targets.length !== candidate.sentenceCount) continue;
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
    const alternatives: Match[] = [];
    for (const [sense, meaning] of [...new Set(candidate.meanings)].entries()) {
      if (
        meaning.length < 2 ||
        meaning.length > 300 ||
        (languages.targetLanguage === "zh-CN" &&
          !/[\u3400-\u9fff]/.test(meaning))
      )
        continue;
      const positions: number[] = [];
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
      const part = targets[candidate.sentenceIndex];
      if (start < part.index || end > part.index + part.segment.length)
        continue;
      if (
        checkPair(
          candidate.sentence,
          part.segment,
          text.slice(0, start),
          { text: candidate.text, anchor: meaning },
          { ...languages, knownMeanings: () => candidate.meanings },
        )
      )
        continue;
      alternatives.push({
        start,
        end,
        candidate,
        meaning: text.slice(start, end),
        score: candidate.score - Math.min(sense, 8) * 2,
      });
    }
    // Accept nested glosses at one location (工作流 / 工作流程). Multiple
    // unrelated locations for different senses have no reliable alignment.
    const span = alternatives.sort(
      (a, b) => b.meaning.length - a.meaning.length,
    )[0];
    if (
      span &&
      alternatives.every((a) => span.start <= a.start && span.end >= a.end)
    )
      matches.push(span);
  }
  // A phrase outranks its component words only when both sides align.
  return matches.filter(
    (m) =>
      !matches.some((other) =>
        containsAlignedWord(other.candidate, other, m.candidate, m),
      ),
  );
}

// Compact AI replies may suggest just one expression. Offer omitted, verified
// matches to the same draft validator without changing the model request.
export function preferredLocalCandidates(
  block: SourceBlock,
  input: DraftInput,
  translation: string,
  proposed: unknown[],
  languages: LanguagePair,
  priority: NotebookPriority,
) {
  if (
    input.kind !== "paragraph" ||
    input.protectedTokens ||
    /[⟦⟧]/.test(translation)
  )
    return [];
  const mentioned = new Set(
    proposed.flatMap((c) =>
      c && typeof c === "object" && "text" in c && typeof c.text === "string"
        ? [c.text.trim().toLowerCase()]
        : [],
    ),
  );
  return alignedExpressions(block, translation, languages)
    .filter(
      ({ candidate, meaning }) =>
        !mentioned.has(candidate.text.toLowerCase()) &&
        priority(candidate.text, meaning, candidate.lemma),
    )
    .slice(0, 100)
    .map(({ candidate, meaning }) => ({
      text: candidate.text,
      anchor: meaning,
      sentence: input.sentences[candidate.sentenceIndex].id,
      pos: candidate.partOfSpeech,
    }));
}

/** Local only: add aligned terms to free or AI Chinese without retranslation.
 * Existing AI terms and protected code/link markers are never rewritten. */
export function retainLearningExpressions(
  block: SourceBlock,
  segments: Segment[],
  retention: Retention,
  idPrefix: string,
  label: "免费翻译" | "本地补充",
  pair: Partial<LanguagePair> = {},
  priority?: NotebookPriority,
): { segments: Segment[]; terms: Term[] } {
  if (isLiteral(block)) return { segments, terms: [] };
  const languages = translationLanguages(pair);
  const density = retentionDensity(block, retention);
  if (!density.target) return { segments, terms: [] };
  const text = segments.map((s) => s.text).join("");
  const source = prose(block);
  const sourceWords = [
    ...source.matchAll(
      languages.sourceLanguage === "de" ? germanWordPattern : wordPattern,
    ),
  ];
  const existing: ExistingTerm[] = [];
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
  const aligned = alignedExpressions(block, text, languages, existing);
  const preferred = new Set(
    priority
      ? aligned.filter(({ candidate, meaning }) =>
          priority(candidate.text, meaning, candidate.lemma),
        )
      : [],
  );
  const byPriority = (a: Match, b: Match) =>
    Number(preferred.has(b)) - Number(preferred.has(a));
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
    choices.sort((a, b) => {
      const preference = byPriority(a, b);
      if (preference) return preference;
      // As for AI suggestions, prefer a longer German compound when a
      // single slot is shared by equally well-aligned Chinese glosses.
      if (
        density.target === 1 &&
        languages.sourceLanguage === "de" &&
        languages.targetLanguage === "zh-CN"
      )
        return (
          b.score - a.score ||
          b.candidate.text.length - a.candidate.text.length ||
          a.candidate.start - b.candidate.start
        );
      return (
        b.score -
        Math.abs(b.candidate.wordIndex - center) -
        (a.score - Math.abs(a.candidate.wordIndex - center))
      );
    });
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
      .sort((a, b) => byPriority(a, b) || score(b) - score(a))[0];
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
