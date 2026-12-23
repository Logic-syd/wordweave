// Same contract for notebook downloads (since 1.2.0) and one-time transfers.
// Keep this independent of Chrome, the DOM and storage.
export type NotebookEntry = {
  id: string;
  language: "en" | "de";
  lemma: string;
  form: string;
  meaning: string;
  partOfSpeech: string;
  sentence: string;
  savedAt: number;
};

const normalize = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

// Used to hash existing extension IDs. Changing this would orphan saved cards.
export function notebookSenseKey({
  language,
  lemma,
  partOfSpeech,
  meaning,
}: Pick<NotebookEntry, "lemma" | "partOfSpeech" | "meaning"> & {
  language: string;
}) {
  return JSON.stringify([
    language,
    normalize(lemma),
    partOfSpeech,
    normalize(meaning),
  ]);
}

export const NOTEBOOK_VERSION = 1;
export const NOTEBOOK_LIMIT = 4 * 1024 * 1024;
export const MAX_NOTEBOOK_ROWS = 32768;

// The user reads the short pairing code in their own notebook tab. It is
// never in the link, the message to the extension, or persistent storage.
export async function notebookPairProof(
  id: string,
  token: string,
  session: string,
  pin: string,
) {
  const bytes = encoder.encode(JSON.stringify([id, token, session, pin]));
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// Use a single join key across web cards (article may be separate) and
// legacy extension buckets. Never rewrite the original notebookSenseKey.
export function notebookLemma(lemma: string, language: string) {
  const value = normalize(lemma);
  return language === "de" ? value.replace(/^(der|die|das)\s+/u, "") : value;
}

export function notebookSyncKey(word: Parameters<typeof notebookSenseKey>[0]) {
  return notebookSenseKey({
    language: word.language,
    lemma: notebookLemma(word.lemma, word.language),
    partOfSpeech: word.partOfSpeech,
    meaning: word.meaning,
  });
}

const parts = new Set([
  "noun",
  "verb",
  "adjective",
  "adverb",
  "phrase",
  "other",
]);
const encoder = new TextEncoder();
function text(value: unknown, length: number) {
  return typeof value === "string" && value.length <= length
    ? value.trim()
    : "";
}

// Never persist metadata from a file, website or client-supplied object.
export function parseNotebookEntry(raw: unknown): NotebookEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const {
    id,
    language,
    lemma,
    form,
    meaning,
    partOfSpeech,
    sentence,
    savedAt,
  } = raw as Record<string, unknown>;
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{32}$/.test(id) ||
    (language !== "de" && language !== "en") ||
    typeof partOfSpeech !== "string" ||
    !parts.has(partOfSpeech) ||
    typeof sentence !== "string" ||
    sentence.length > 400 ||
    Array.from(sentence.trim()).length > 200 ||
    typeof savedAt !== "number" ||
    !Number.isSafeInteger(savedAt) ||
    savedAt < 0 ||
    savedAt > 8640000000000000
  )
    return null;
  const row: NotebookEntry = {
    id,
    language,
    lemma: text(lemma, 140),
    form: text(form, 250),
    meaning: text(meaning, 300),
    partOfSpeech,
    sentence: sentence.trim(),
    savedAt,
  };
  if (
    !row.lemma ||
    !row.form ||
    !row.meaning ||
    encoder.encode(JSON.stringify(row)).length > 2048
  )
    return null;
  return row;
}

export function notebookTransfer(entries: readonly NotebookEntry[]) {
  // Explicit allowlist. Future storage fields must not cross this boundary.
  return {
    version: NOTEBOOK_VERSION,
    entries: entries.map(
      ({
        id,
        language,
        lemma,
        form,
        meaning,
        partOfSpeech,
        sentence,
        savedAt,
      }) => ({
        id,
        language,
        lemma,
        form,
        meaning,
        partOfSpeech,
        sentence,
        savedAt,
      }),
    ),
  };
}
