import {
  type DraftPolicy,
  type DraftInput,
} from "../../src/lib/learning-draft";
import type { Segment } from "../../src/lib/schemas";
import { germanExpressions, keepGermanExpression } from "./german-words";
import { hasTargetProse, targetName, type TargetLanguage } from "./languages";
import { TranslationError } from "./translation-network";

// Comparing plain target sentences also catches a full translation followed by
// the same sentence with term slots. A lowercase gloss may follow a period.
function repeatedSentences(text: string) {
  const sentences = text.split(/(?<=[。！？])\s*|(?<=[.!?])\s+/u);
  let repeats = 0;
  let previous = "";
  for (const sentence of sentences) {
    const current = sentence.trim().replace(/\s+/g, " ").toLowerCase();
    if (current.length >= 8 && current === previous) repeats++;
    previous = current;
  }
  return repeats;
}

function checkTranslation(
  text: string,
  input: DraftInput,
  targetLanguage: TargetLanguage,
) {
  const plain = (s: string) => s.replace(/⟦PROTECTED_\d+_\d+⟧/g, " ").trim();
  const source = plain(input.sentences.map((s) => s.text).join(" "));
  const translated = plain(text);
  if (
    /\p{Script=Latin}{2}/u.test(source) &&
    input.kind !== "heading" &&
    !hasTargetProse(source, translated, {
      sourceLanguage: "de",
      targetLanguage,
    })
  )
    throw new TranslationError(
      `AI 未提供完整的${targetName(targetLanguage)}译文。`,
      true,
    );
  if (repeatedSentences(translated) > repeatedSentences(source))
    throw new TranslationError("AI 重复翻译了同一句话。", true);
}

export function germanPolicy(targetLanguage: TargetLanguage): DraftPolicy {
  return {
    sourceLanguage: "de",
    targetLanguage,
    keepExpression: keepGermanExpression,
    knownMeanings: (form) =>
      germanExpressions(form, targetLanguage)
        .filter(
          (item) => item.match[0] === form && item.category === "technical",
        )
        .flatMap((item) => item.meanings),
    checkTranslation: (text, input, candidates) => {
      checkTranslation(text, input, targetLanguage);
      if (targetLanguage !== "zh-CN") return;
      // Only flag adjacent copies of a declared gloss for a unique source
      // occurrence. Never rewrite deliberate repetitions by guessing.
      for (const candidate of candidates) {
        if (
          !candidate ||
          typeof candidate !== "object" ||
          !("anchor" in candidate) ||
          typeof candidate.anchor !== "string" ||
          !("text" in candidate) ||
          typeof candidate.text !== "string"
        )
          continue;
        const { anchor, text: form } = candidate;
        if (
          /^\p{Script=Han}{3,48}$/u.test(anchor) &&
          text.includes(anchor + anchor) &&
          form.length > 0 &&
          input.text.split(form).length === 2 &&
          keepGermanExpression(form, input.text)
        )
          throw new TranslationError("AI 在译文中重复写入了同一词义。", true);
      }
    },
  };
}

// Old providers may ignore the requested draft format. A dictionary entry
// with several meanings cannot safely replace a dropped term in running prose.
export function checkLegacyGerman(
  segments: Segment[],
  input: DraftInput,
  target: TargetLanguage,
) {
  const translation = segments
    .map((s) => (s.type === "term" ? s.meaning : s.text))
    .join("");
  if (
    segments.some((s) => s.type === "term" && /[、；;]|\s\/\s/u.test(s.meaning))
  )
    throw new TranslationError("AI 返回了多义词表，需要完整译文。", true);
  checkTranslation(translation, input, target);
}
