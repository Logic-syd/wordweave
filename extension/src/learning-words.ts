import data from "../data/learning-words.json";
import type { Term } from "../../src/lib/schemas";

type Entry = [string[], Term["partOfSpeech"], number, string[]];
const dictionary = data as unknown as Record<string, Entry>;
// Additional technical senses are eligible only when found in the translation.
// Do not assume every agent is an AI, or fall back to an unrelated first sense.
const technicalMeanings: Record<string, string[]> = {
  agent: ["智能体", "代理程序"],
};
const forms = new Map<string, string | null>();
for (const [lemma, entry] of Object.entries(dictionary))
  for (const form of entry[3]) {
    // Ambiguous inflections must not silently acquire a guessed lemma.
    if (!forms.has(form)) forms.set(form, lemma);
    else if (forms.get(form) !== lemma) forms.set(form, null);
  }

export function learningWord(text: string) {
  // Proper names of common software/products are not ordinary dictionary verbs.
  if (
    [
      "React",
      "Python",
      "Java",
      "Rust",
      "Swift",
      "Apple",
      "Amazon",
      "Windows",
      "Excel",
    ].includes(text)
  )
    return null;
  const word = text.toLowerCase();
  const lemma = Object.hasOwn(dictionary, word) ? word : forms.get(word);
  if (!lemma) return null;
  const entry = dictionary[lemma];
  return {
    lemma,
    meanings: [...(technicalMeanings[lemma] ?? []), ...entry[0]],
    partOfSpeech: entry[1],
    rank: entry[2],
  };
}
