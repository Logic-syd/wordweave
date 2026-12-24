import { technicalMeanings } from "./technical-meanings";
import { normalizeDraftEnvelope, restoreHeadingLevels } from "./draft-recovery";
import { keepAIExpression } from "./english-policy";
import type { SourceBlock } from "./markdown";
import {
  isLearningDraft,
  assembleDraft,
  draftInputs,
  parseLearningDraft,
  type Candidate,
  type DraftPolicy,
} from "./learning-draft";
import {
  generationSchema,
  type Generation,
  type Segment,
  type Settings,
} from "./schemas";

type Retention = Settings["retention"];

export const englishPolicy: DraftPolicy = {
  sourceLanguage: "en",
  targetLanguage: "zh-CN",
  keepExpression: keepAIExpression,
  knownMeanings: (form) => {
    const key = form.toLowerCase();
    return Object.hasOwn(technicalMeanings, key) ? technicalMeanings[key] : [];
  },
};

export function englishInputs(blocks: SourceBlock[], retention: Retention) {
  return draftInputs(blocks, retention, "en");
}

/** Returns masked Generation data. Both callers still check source correspondence,
 * protected Markdown and usable prose before saving or publishing any chunk. */
export function parseEnglishReply(
  value: unknown,
  blocks: SourceBlock[],
  retention: Retention,
): Generation {
  const envelope = normalizeDraftEnvelope(value, blocks);
  if (!isLearningDraft(envelope, "en"))
    return recoverRepeatedEnglish(
      generationSchema.parse(value),
      blocks,
      retention,
    );
  const generation = parseLearningDraft(
    envelope,
    englishInputs(blocks, retention),
    englishPolicy,
  );
  restoreHeadingLevels(generation, blocks);
  return generation;
}

// Older providers can return a mixed sentence followed by an extra copy of
// each term. Do not delete arbitrary English from the passage. Rebuild only
// when we have one agreed, independently translated example per source
// sentence and every original occurrence can be aligned to that translation.
export function recoverRepeatedEnglish(
  result: Generation,
  blocks: SourceBlock[],
  retention: Retention,
): Generation {
  const cards = new Map(result.terms.map((t) => [t.id, t]));
  const paragraphs = result.paragraphs.map((p, index) => {
    const block = blocks[index];
    const terms = p.segments.filter((s) => s.type === "term");
    if (
      !block ||
      block.id !== p.id ||
      p.translationStatus === "refused" ||
      block.kind !== "paragraph" ||
      Object.keys(block.protected).length ||
      terms.length < 2 ||
      new Set(terms.map((t) => t.termId)).size === terms.length
    )
      return p;
    const input = englishInputs([block], retention)[0];
    const translations: string[] = [];
    const candidates: Candidate[] = [];
    for (const sentence of input.sentences) {
      const appearances = terms.filter((t) => t.sentence === sentence.text);
      const examples = new Set(
        appearances.map((t) => cards.get(t.termId)?.exampleTranslation),
      );
      const [translation] = examples;
      if (
        examples.size !== 1 ||
        !translation ||
        !/\p{Script=Han}/u.test(translation)
      )
        return p;
      translations.push(translation);
      for (const id of new Set(appearances.map((t) => t.termId))) {
        const card = cards.get(id);
        const copies = appearances.filter((t) => t.termId === id);
        const form = copies[0].text;
        if (
          !card ||
          card.example !== sentence.text ||
          !copies.every((t) => t.text === form) ||
          sentence.text.split(form).length !== 2
        )
          return p;
        const anchors = copies
          .map((c) => c.meaning)
          .filter((m) => translation.includes(m));
        if (!anchors.length) return p;
        candidates.push({
          ...card,
          text: form,
          anchor: anchors[0],
          sentence: sentence.id,
        });
      }
    }
    if (
      candidates.length >= terms.length ||
      terms.some((t) => !input.sentences.some((s) => s.text === t.sentence))
    )
      return p;
    const base = translations.join("");
    // Never use a changed claim about a number as a replacement translation.
    if (
      (block.masked.match(/\d+/g) ?? []).join() !==
      (base.match(/\d+/g) ?? []).join()
    )
      return p;
    const replacements: Generation["terms"] = [];
    const fixed = assembleDraft(
      { id: p.id, translation: base, candidates },
      input,
      replacements,
      englishPolicy,
    );
    if (replacements.length !== candidates.length) return p;
    // Keep existing identifiers so other paragraphs and vocabulary stay valid.
    return {
      ...p,
      segments: fixed.segments.map((s): Segment => {
        if (s.type === "text") return s;
        const match = terms.find(
          (t) => t.text === s.text && t.sentence === s.sentence,
        )!;
        return { ...s, termId: match.termId };
      }),
    };
  });
  return paragraphs.some((p, i) => p !== result.paragraphs[i])
    ? { ...result, paragraphs }
    : result;
}
