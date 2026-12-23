export const NOTEBOOK_PREFIX = "wordweave.notebook.v1.";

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
