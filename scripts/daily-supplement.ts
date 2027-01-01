import { curatedExpressions } from "../extension/src/learning-retention";
import {
  learningWord,
  professionalWord,
} from "../extension/src/learning-words";
import { englishInputs } from "../src/lib/english-translation";
import { readLearningDraft } from "../src/lib/learning-draft";
import { isLiteral, parseSource } from "../src/lib/markdown";
import type { Term } from "../src/lib/schemas";
import { uniqueStart } from "../src/lib/term-alignment";
import { sentenceParts } from "../src/lib/translation-source";
import { compactCandidate } from "./daily-draft-request";

// The learner lexicon skips many basic adjectives and can give the noun
// sense of an adjective. Allow only these attributive senses, never a
// standalone modifier. Both adjacent words and the entire Chinese phrase
// must already occur in the corresponding sentences.
const modifiers = new Map([
  ["additional", "额外的"],
  ["basic", "基本"],
  ["common", "常见的"],
  ["dedicated", "专门的"],
  ["different", "不同的"],
  ["economic", "经济"],
  ["essential", "必要的"],
  ["existing", "现有的"],
  ["financial", "财务"],
  ["indispensable", "不可或缺的"],
  ["key", "关键"],
  ["main", "主要"],
  ["potential", "潜在的"],
  ["significant", "显著的"],
  ["technical", "技术"],
  ["various", "各种"],
]);

function* phrases(text: string) {
  for (const phrase of curatedExpressions(text, {
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
  })) {
    if (phrase.partOfSpeech === "phrase")
      yield { form: phrase.match[0], meanings: phrase.meanings };
  }
  for (const [, adjective, noun] of text.matchAll(
    /(?=\b([A-Za-z]+) ([A-Za-z]+)\b)/g,
  )) {
    const prefix = modifiers.get(adjective.toLowerCase());
    if (!prefix) continue;
    const word = professionalWord(noun) ?? learningWord(noun);
    if (word?.partOfSpeech !== "noun") continue;
    yield {
      form: adjective + " " + noun,
      meanings: word.meanings
        .filter((m) => /^\p{Script=Han}{2,}$/u.test(m))
        .map((m) => prefix + m),
    };
  }
}

// Propose compact nominations only. The caller reassembles and validates
// them with the same policy as provider nominations before ranking.
export function supplementCompactDraft(
  sourceText: string,
  reply: unknown,
  pool: readonly { paragraphId: string; term: Term }[],
) {
  const draft = readLearningDraft(reply, "en");
  const inputs = englishInputs(
    parseSource(sourceText).filter((b) => !isLiteral(b)),
    "high",
  );
  const used = new Set(
    pool.map(({ term }) => term.grammar.currentForm.toLowerCase()),
  );
  const sentences = new Intl.Segmenter("zh-CN", { granularity: "sentence" });
  const words = new Intl.Segmenter("zh-CN", { granularity: "word" });
  let added = 0;
  for (const [i, row] of draft.paragraphs.entries()) {
    const input = inputs[i],
      zh = row.translation;
    if (input.kind !== "paragraph" || input.protectedTokens || /[⟦⟧]/.test(zh))
      continue;
    const original = pool.filter((c) => c.paragraphId === row.id);
    let room = Math.min(
      input.learningDensity.target - original.length,
      256 - pool.length - added,
    );
    if (room <= 0) continue;
    const translated = Array.from(
      sentenceParts(zh, sentences),
      (part) => part.segment,
    );
    if (translated.length !== input.sentences.length) continue;
    const boundaries = new Set(
      Array.from(words.segment(zh), (part) => part.index),
    );
    boundaries.add(zh.length);
    const nominated = new Set<string>();
    function propose(
      index: number,
      text: string,
      anchor: string,
      pos: "phrase" | "noun" = "phrase",
    ) {
      const key = text.toLowerCase();
      if (
        room <= 0 ||
        used.has(key) ||
        (pos === "phrase" && !text.includes(" ")) ||
        anchor.length < 2 ||
        !input.sentences[index]?.text.includes(text) ||
        !translated[index].includes(anchor) ||
        uniqueStart(input.text, text) < 0
      )
        return;
      const start = uniqueStart(zh, anchor, true);
      if (
        start < 0 ||
        !boundaries.has(start) ||
        !boundaries.has(start + anchor.length)
      )
        return;
      used.add(key);
      room--;
      added++;
      return {
        sentence: input.sentences[index].id,
        text,
        anchor,
        pos,
      };
    }
    // A provider-nominated noun phrase may include an English article.
    // Keep quantifiers in the Chinese prose, never silently delete one.
    row.candidates = row.candidates.map((raw) => {
      const parsed = compactCandidate.safeParse(raw);
      if (!parsed.success) return raw;
      const { sentence, text, anchor, pos } = parsed.data;
      nominated.add(text.toLowerCase());
      if (pos !== "phrase") return raw;
      const index = input.sentences.findIndex((s) => s.id === sentence);
      if (
        index < 0 ||
        uniqueStart(input.sentences[index].text, text) < 0 ||
        uniqueStart(translated[index], anchor, true) < 0
      )
        return raw;
      if (/^(?:a|an|the) /i.test(text) && !/^[一这那]/.test(anchor))
        return propose(index, text.slice(text.indexOf(" ") + 1), anchor) ?? raw;
      if (/^all /i.test(text) && anchor.startsWith("所有"))
        return propose(index, text.slice(4), anchor.slice(2)) ?? raw;
      // Preserve a repeated unchanged name in both languages and extract
      // only the paired phrase after it. Never shorten a one-off name.
      const prefix = text.match(/^[A-Z][A-Za-z0-9-]{2,}(?= )/)?.[0];
      if (
        prefix &&
        anchor.startsWith(prefix + " ") &&
        inputs.some(
          (other, j) =>
            j !== i &&
            uniqueStart(other.text, prefix) >= 0 &&
            uniqueStart(draft.paragraphs[j].translation, prefix, true) >= 0,
        )
      ) {
        const n = prefix.length + 1;
        if (/^\p{Script=Han}{2,}$/u.test(anchor.slice(n)))
          return propose(index, text.slice(n), anchor.slice(n)) ?? raw;
      }
      return raw;
    });
    for (const [index, sentence] of input.sentences.entries()) {
      if (room <= 0 || row.candidates.length >= 100) break;
      for (const { form, meanings } of phrases(sentence.text)) {
        if (room <= 0 || row.candidates.length >= 100) break;
        if (nominated.has(form.toLowerCase())) continue;
        const matches = [...new Set(meanings)].filter((m) =>
          translated[index].includes(m),
        );
        if (matches.length !== 1) continue;
        const candidate = propose(index, form, matches[0]);
        if (candidate) row.candidates.push(candidate);
      }
      // A determiner or "for" plus punctuation bounds a noun without
      // splitting a compound. Avoid infinitives and guessed inflections.
      for (const [, form] of sentence.text.matchAll(
        /\b(?:the|an?|our|its|their|your|[Ff]or(?: more)?) ([a-z]{4,})(?=[,.;:!?])/g,
      )) {
        if (room <= 0 || row.candidates.length >= 100) break;
        if (nominated.has(form)) continue;
        const word = professionalWord(form) ?? learningWord(form);
        if (word?.partOfSpeech !== "noun") continue;
        if (
          pool.some(
            ({ term }) => term.lemma.toLowerCase() === word.lemma.toLowerCase(),
          )
        )
          continue;
        const matches = [...new Set(word.meanings)].filter(
          (m) =>
            /^\p{Script=Han}{2,}$/u.test(m) && translated[index].includes(m),
        );
        if (matches.length !== 1) continue;
        const candidate = propose(index, form, matches[0], "noun");
        if (candidate) row.candidates.push(candidate);
      }
      // Require matching noun frames, an attested plural and one whole
      // dictionary gloss. Never infer a noun from an isolated suffix.
      for (const [, form] of sentence.text.matchAll(/\bthe ([a-z]+s) of\b/g)) {
        if (room <= 0 || row.candidates.length >= 100) break;
        if (nominated.has(form)) continue;
        const word = professionalWord(form) ?? learningWord(form);
        if (word?.partOfSpeech !== "noun" || word.lemma === form) continue;
        const matches = [...new Set(word.meanings)].filter((m) =>
          translated[index].includes("的" + m),
        );
        if (matches.length !== 1) continue;
        const candidate = propose(index, form, matches[0], "noun");
        if (candidate) row.candidates.push(candidate);
      }
    }
  }
  return added ? draft : undefined;
}
