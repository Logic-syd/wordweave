import {
  notebookEntryForDisplay,
  notebookSyncKey,
  parseNotebookEntry,
} from "../../src/lib/notebook-transfer";
import { expressionMeanings } from "./expression-meanings";
import type { SourceLanguage } from "./languages";
import { verifiedFormLemma } from "./learning-retention";

/** Worker-only membership check for an already aligned source / gloss pair. */
export type NotebookPriority = (
  form: string,
  meaning: string,
  lemma?: string,
) => boolean;

// Variants like "trade-off" and "trade-offs" share a dictionary entry by
// reference. Different entries with identical glosses must stay separate.
type FormKey = string | readonly string[];
type Senses = Map<FormKey, Set<string>>;
const clean = (text: string) =>
  text.normalize("NFKC").trim().replace(/\s+/gu, " ");
function formKey(language: SourceLanguage, text: string): FormKey {
  const form = clean(text);
  if (language === "de")
    return form.replace(/^(?:[Dd]er|[Dd]ie|[Dd]as) (?=[A-ZÄÖÜ]\p{L}*$)/u, "");
  const phrase = expressionMeanings(form);
  return phrase.length ? phrase : form.toLowerCase();
}

// Neither a legacy model's lemma nor one in an imported backup is trusted.
// Only dictionary-attested inflections can match beyond the observed form.
function alias(language: SourceLanguage, form: string, lemma?: string) {
  if (!lemma || form === lemma) return;
  const headword = formKey(language, lemma);
  if (typeof headword !== "string") return;
  if (verifiedFormLemma(form, headword, language)) return headword;
}

function matcher(
  language: SourceLanguage,
  senses: Senses,
): NotebookPriority | undefined {
  if (!senses.size) return;
  return (form, meaning, lemma) => {
    const gloss = clean(meaning).toLowerCase();
    if (senses.get(formKey(language, form))?.has(gloss)) return true;
    const other = alias(language, form, lemma);
    return !!other && senses.get(other)?.has(gloss) === true;
  };
}

/** Discard saved sentences, IDs and timestamps before returning the index. */
export function indexNotebook(rows: Iterable<unknown>) {
  // Highlighting reflects the actual card state, including part of speech.
  // Priority alone is deliberately more permissive about inflections.
  const savedForms = new Map<string, string>();
  const en: Senses = new Map();
  const de: Senses = new Map();
  for (const raw of rows) {
    const row = parseNotebookEntry(raw);
    if (!row) continue;
    savedForms.set(notebookSyncKey(notebookEntryForDisplay(row)), row.form);
    const { language, form, meaning, lemma } = row;
    const senses = language === "en" ? en : de;
    const gloss = clean(meaning).toLowerCase();
    for (const key of [formKey(language, form), alias(language, form, lemma)]) {
      if (!key) continue;
      const current = senses.get(key);
      if (current) current.add(gloss);
      else senses.set(key, new Set([gloss]));
    }
  }
  return { savedForms, en: matcher("en", en), de: matcher("de", de) };
}
