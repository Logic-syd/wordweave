import type { DraftPolicy } from "../../src/lib/learning-draft";
import { sentenceParts } from "../../src/lib/translation-source";
import type { LanguagePair } from "./languages";
import { curatedExpressions } from "./learning-retention";

// "工作流" and "工作流程" at the same position describe one span. Count
// occurrences first. The shared planner checks the exact sentence positions.
function uniqueMeaning(translation: string, meanings: string[], count: number) {
  const lower = translation.toLowerCase();
  if (lower.length !== translation.length) return;
  let start = -1;
  let length = 0;
  for (const meaning of meanings) {
    const value = meaning.toLowerCase();
    const i = lower.indexOf(value);
    if (i < 0) continue;
    if (
      lower.split(value).length !== count + 1 ||
      (start !== -1 && i !== start)
    )
      return;
    start = i;
    length = Math.max(length, value.length);
  }
  if (start >= 0) return translation.slice(start, start + length);
}

// Run only after the normal selector has returned no card. Never copy a
// rejected definition, example, or sentence reference into a local suggestion.
export function localSuggestions(
  pair: LanguagePair,
  supplemented: Set<string>,
): NonNullable<DraftPolicy["fallbackCandidates"]> {
  const segmenter = new Intl.Segmenter(pair.targetLanguage, {
    granularity: "sentence",
  });
  return (input, translation, rejected) => {
    if (
      input.kind !== "paragraph" ||
      input.protectedTokens ||
      /[⟦⟧]/.test(translation)
    )
      return [];
    const source = input.sentences.map((s) => s.text).join(" ");
    const terms = curatedExpressions(source, pair).filter(
      (word) => word.category === "technical",
    );
    if (!terms.length) return [];
    const targets = Array.from(sentenceParts(translation, segmenter), (part) =>
      part.segment.trim(),
    );
    if (targets.length !== input.sentences.length) return [];
    const lower = source.toLowerCase();
    const translated = translation.toLowerCase();
    const seen = new Set<string>();
    const candidates = terms.flatMap(
      ({ match, lemma, meanings, partOfSpeech, category }) => {
        const text = match[0];
        const form = text.toLowerCase();
        if (seen.has(form) || translated.includes(form)) return [];
        seen.add(form);
        const count = lower.split(form).length - 1;
        const anchor = uniqueMeaning(translation, meanings, count);
        const n = input.sentences.findIndex((s) => s.text.includes(text));
        if (!anchor || n < 0 || !targets[n].includes(anchor)) return [];
        // An explicitly wrong citation for this form must stay rejected.
        if (
          rejected.some(
            (value) =>
              value &&
              typeof value === "object" &&
              "text" in value &&
              value.text === text &&
              "sentence" in value &&
              value.sentence &&
              value.sentence !== input.sentences[n].id,
          )
        )
          return [];
        return [
          {
            text,
            lemma,
            partOfSpeech,
            category,
            anchor,
            sentence: input.sentences[n].id,
            exampleTranslation: targets[n],
            explanation:
              pair.targetLanguage === "en"
                ? "Technical term matched locally in this sentence."
                : "本地术语表匹配到的原句表达。",
          },
        ];
      },
    );
    if (candidates.length) supplemented.add(input.id);
    return candidates.slice(0, 100);
  };
}
