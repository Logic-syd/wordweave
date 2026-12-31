import type {
  DraftInput,
  Candidate,
  LearningDraft,
} from "../src/lib/learning-draft";
import {
  expressionCategory,
  expressionMeanings,
} from "../extension/src/expression-meanings";
import {
  learningWord,
  professionalWord,
} from "../extension/src/learning-words";
import { curatedExpressions } from "../extension/src/learning-retention";
import { sentenceParts } from "../src/lib/translation-source";
import { termSchema } from "../src/lib/schemas";
import { compactCandidate } from "./daily-draft-request";
const pair = { sourceLanguage: "en", targetLanguage: "zh-CN" } as const;
const wordPattern = /(?<![\w'’\-])[A-Za-z]+(?:[-'’][A-Za-z]+)*(?![\w'’\-])/g;
export function preferredExpression(
  block: Pick<DraftInput, "sentences"> & { target: number },
) {
  if (!block.target) return;
  const text = block.sentences.map((s) => s.text).join(" | ");
  const phrase = curatedExpressions(text, pair)
    .filter(({ match }) => match[0].length <= 40 && match[0] !== text)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.match[0].length - a.match[0].length ||
        a.match.index! - b.match.index!,
    )[0];
  if (phrase) {
    const form = phrase.match[0];
    // A reference can disambiguate a compound or a translated link label.
    const reference =
      form.includes(" ") ||
      phrase.category === "technical" ||
      text.slice(0, phrase.match.index).endsWith("⟧");
    return reference && phrase.meanings[0] ? [form, phrase.meanings[0]] : form;
  }
  for (const [form] of text.matchAll(wordPattern))
    if (form !== text && professionalWord(form)) return form;
}

export function englishMeanings(form: string) {
  const phrase = expressionMeanings(form);
  if (phrase.length) return phrase;
  const word = professionalWord(form) ?? learningWord(form);
  return word?.meanings.filter((m) => m.length >= 2) ?? [];
}

// Expand only aligned suggestions, using the local glossary and the exact
// translated sentence. The shared assembler still validates the full record.
export function expandCompactRow(
  row: LearningDraft["paragraphs"][number],
  input: DraftInput,
) {
  const segments = Array.from(
    sentenceParts(
      row.translation,
      new Intl.Segmenter("zh-CN", { granularity: "sentence" }),
    ),
  );
  const candidates: Candidate[] = [];
  if (segments.length === input.sentences.length) {
    for (const raw of row.candidates) {
      const parsed = compactCandidate.safeParse(raw);
      if (!parsed.success) continue;
      const { sentence, text, anchor, pos } = parsed.data;
      const index = input.sentences.findIndex((s) => s.id === sentence);
      if (index < 0) continue;
      const example = segments[index].segment.trim();
      if (
        !termSchema.shape.exampleTranslation.safeParse(example).success ||
        input.sentences[index].text
          .match(/⟦PROTECTED_\d+_\d+⟧/g)
          ?.some((t) => !example.includes(t))
      )
        continue;
      const professional = professionalWord(text);
      const word = professional ?? learningWord(text);
      candidates.push({
        sentence,
        text,
        anchor,
        partOfSpeech: pos,
        lemma: word?.partOfSpeech === pos ? word.lemma : text,
        category: professional ? "technical" : expressionCategory(text),
        explanation: anchor,
        exampleTranslation: example,
      });
    }
  }
  return { ...row, candidates };
}
