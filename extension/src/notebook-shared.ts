export const NOTEBOOK_HIGHLIGHT_KEY = "wordweave.highlight.enabled";
export const NOTEBOOK_PRIORITY_KEY = "wordweave.priority.enabled";
export const NOTEBOOK_PREFIX = "wordweave.notebook.v1.";

// A retry can reuse a paragraph position for a different expression.
// Match the same pair of opaque IDs as the word card, never just the position.
export function highlightKey(card: { id: string; vocabularyId: string }) {
  return JSON.stringify([card.id, card.vocabularyId]);
}

// Keep the spelling of this occurrence. The dictionary key is only a display
// fallback for legacy records that did not retain the original form.
export function expressionTitle(form: string, lemma: string) {
  return form?.trim() ? form : lemma;
}

// Use the same word boundaries for clipping and highlighting. A shorter
// German noun can occur inside an unrelated compound earlier in a sentence.
export function notebookFormIndex(sentence: string, form: string) {
  if (!form) return -1;
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const boundary = "[\\p{L}\\p{M}\\p{N}_’'‐‑-]";
  return sentence.search(
    new RegExp(`(?<!${boundary})${escaped}(?!${boundary})`, "u"),
  );
}
