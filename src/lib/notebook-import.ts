import { browserData, wordKey, type BrowserData } from "./browser-store";
import { sampleVocabulary } from "./sample-storage";
import { reviewUpdate } from "./review";
import type { VocabularyView } from "./types";
import {
  MAX_NOTEBOOK_ROWS,
  NOTEBOOK_LIMIT,
  NOTEBOOK_VERSION,
  parseNotebookEntry,
  type NotebookEntry,
} from "./notebook-transfer";

// The stored book fits in 4 MiB. Allow room for the JSON envelope.
export const MAX_NOTEBOOK_FILE = NOTEBOOK_LIMIT + 1024;

export type NotebookBatch = { entries: NotebookEntry[]; invalid: number };
export function parseNotebook(value: unknown): NotebookBatch {
  if (
    !value ||
    typeof value !== "object" ||
    !("version" in value) ||
    value.version !== NOTEBOOK_VERSION ||
    !("entries" in value) ||
    !Array.isArray(value.entries) ||
    value.entries.length > MAX_NOTEBOOK_ROWS
  )
    throw new Error("format");

  const entries: NotebookEntry[] = [];
  const encoder = new TextEncoder();
  let total = 0;
  for (const raw of value.entries) {
    // Drop unknown fields, including any URLs, user state or imported keys.
    const row = parseNotebookEntry(raw);
    if (!row) continue;
    total += encoder.encode(JSON.stringify(row)).length;
    if (total > NOTEBOOK_LIMIT) throw new Error("size");
    entries.push(row);
  }
  return { entries, invalid: value.entries.length - entries.length };
}

type Sense = Pick<
  VocabularyView,
  "language" | "lemma" | "partOfSpeech" | "meaning"
>;
export function planNotebookImport(
  batch: NotebookBatch,
  local: Sense[],
  samples: Sense[],
) {
  const keys = new Set([...local, ...samples].map(wordKey));
  const additions: NotebookEntry[] = [];
  for (const entry of batch.entries) {
    const key = wordKey(entry);
    if (keys.has(key)) continue;
    keys.add(key);
    additions.push(entry);
  }
  return {
    additions,
    duplicates: batch.entries.length - additions.length,
    invalid: batch.invalid,
  };
}
export type NotebookPlan = ReturnType<typeof planNotebookImport>;

function collections(data: BrowserData) {
  return [
    Object.values(data.words),
    sampleVocabulary().filter((w) => w.user),
  ] as const;
}

export function previewNotebookImport(batch: NotebookBatch) {
  return browserData(false, (data) =>
    planNotebookImport(batch, ...collections(data)),
  );
}

// Free-form selections can themselves contain links or credentials. Never
// change the sense of a word to redact it; skip that card instead.
const sensitive =
  /(?:\b|_)(?:bearer\s+\S+|(?:api[ _-]?key|token|password|secret|authorization)["']?\s*[:=]|(?:sk|xai)-[\w-]{6,}|AIza[\w-]{20,}|gh[pousr]_[\w-]{12,})/iu;
const address =
  /(?:\b(?:[a-z][\w+.-]*:\/\/|www\.|mailto:|data:)\S+|\b[\w.+-]+@[\w.-]+\.[\w-]+\b)/giu;

function safeLabel(value: string) {
  return !sensitive.test(value) && value.replace(address, "") === value;
}

function shortContext(text: string, form: string) {
  if (sensitive.test(text)) return "";
  const clean = text.replace(address, "…").replace(/\s+/gu, " ").trim();
  const chars = Array.from(clean);
  if (chars.length <= 200) return clean;
  const index = clean.indexOf(form);
  const position = index < 0 ? 0 : Array.from(clean.slice(0, index)).length;
  const padding = Math.max(0, Math.floor((198 - Array.from(form).length) / 2));
  const start = Math.min(chars.length - 198, Math.max(0, position - padding));
  return (
    (start ? "…" : "") +
    chars.slice(start, start + 198).join("") +
    (start + 198 < chars.length ? "…" : "")
  );
}

function exportFavorite(
  word: VocabularyView,
  includeContext: boolean,
  now: number,
) {
  const { language, lemma, meaning, partOfSpeech, appearances } = word;
  if (!safeLabel(lemma) || !safeLabel(meaning)) return null;
  const base = {
    // The extension calculates the actual ID. Never send local IDs.
    id: "0".repeat(32),
    language,
    lemma,
    meaning,
    partOfSpeech,
    savedAt: appearances.find((a) => a.savedAt !== undefined)?.savedAt ?? now,
    sentence: "",
    form: lemma,
  };
  if (includeContext) {
    const source = appearances.find((a) => a.sentence.trim());
    const form = source?.form && safeLabel(source.form) ? source.form : lemma;
    const sentence = shortContext(source?.sentence ?? word.example, form);
    if (sentence) {
      const card = parseNotebookEntry({ ...base, form, sentence });
      if (card) return card;
    }
  }
  return parseNotebookEntry(base);
}

// Plan additions in both directions. Neither a missing row nor an existing
// unfavorited word is permission to delete or change learning state.
export function planNotebookSync(
  batch: NotebookBatch,
  local: VocabularyView[],
  samples: VocabularyView[],
  includeContext = false,
) {
  const known = new Set(batch.entries.map(wordKey));
  const outgoing: NotebookEntry[] = [];
  const encoder = new TextEncoder();
  const now = Date.now();
  let bytes = encoder.encode(
    JSON.stringify({ version: NOTEBOOK_VERSION, entries: [] }),
  ).length;
  const omitted = new Set<string>();
  for (const word of [...local, ...samples]) {
    if (word.user?.favorite !== true) continue;
    const key = wordKey(word);
    if (known.has(key)) continue;
    const entry = exportFavorite(word, includeContext, now);
    const size = entry ? encoder.encode(JSON.stringify(entry)).length + 1 : 0;
    if (
      !entry ||
      bytes + size > NOTEBOOK_LIMIT ||
      outgoing.length >= MAX_NOTEBOOK_ROWS
    ) {
      omitted.add(key);
      continue;
    }
    known.add(key);
    omitted.delete(key);
    bytes += size;
    outgoing.push(entry);
  }
  return {
    ...planNotebookImport(batch, local, samples),
    outgoing,
    skipped: omitted.size,
  };
}

export async function previewNotebookSync(
  batch: NotebookBatch,
  includeContext = false,
) {
  return browserData(false, (data) =>
    planNotebookSync(batch, ...collections(data), includeContext),
  );
}

export async function saveNotebookImport(batch: NotebookBatch) {
  // Recheck both stores when the user confirms. Concurrent tabs serialize
  // through the existing readwrite transaction; a quota error rolls it all back.
  const result = await browserData(true, (data) => {
    const current = planNotebookImport(batch, ...collections(data));
    const dueAt = reviewUpdate("LEARNING", 0).dueAt!.toISOString();
    for (const entry of current.additions) {
      const id = `local-word-${crypto.randomUUID()}`;
      const {
        language,
        lemma,
        form,
        meaning,
        partOfSpeech,
        sentence,
        savedAt,
      } = entry;
      data.words[id] = {
        id,
        language,
        lemma,
        partOfSpeech,
        meaning,
        grammar: {
          article: "",
          plural: "",
          infinitive: "",
          currentForm: "",
          note: "",
        },
        explanation: "",
        example: sentence || form,
        exampleTranslation: "",
        user: {
          status: "LEARNING",
          favorite: true,
          category: null,
          exposureCount: 1,
          reviewCount: 0,
          knownStreak: 0,
          dueAt,
        },
        appearances: [
          {
            skill: "extension",
            articleId: "extension",
            sourceId: id,
            title: "",
            sentence,
            form,
            savedAt,
          },
        ],
      };
    }
    return current;
  });
  window.dispatchEvent(new Event("wordweave:vocabulary"));
  return result;
}
