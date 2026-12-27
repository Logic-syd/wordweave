import { scopedHeadword } from "../../src/lib/term-alignment";
import { parseSource } from "../../src/lib/markdown";
import {
  MAX_NOTEBOOK_ROWS,
  NOTEBOOK_LIMIT,
  notebookEntryForDisplay,
  notebookLemma,
  notebookSenseKey,
  notebookSyncKey,
  parseNotebookEntry,
} from "../../src/lib/notebook-transfer";
import type { OccurrenceView } from "../../src/lib/types";
import type { NotebookEntry, NotebookSnapshot } from "./protocol";
import {
  highlightKey,
  NOTEBOOK_HIGHLIGHT_KEY,
  NOTEBOOK_PREFIX,
  NOTEBOOK_PRIORITY_KEY,
  notebookFormIndex,
} from "./notebook-shared";
import type { SourceLanguage } from "./languages";
import { indexNotebook } from "./notebook-priority";
import {
  expressionMeanings,
  sameLearningExpression,
} from "./expression-meanings";

// The worker serializes all mutations. Each operation writes only its changed
// buckets. No index or byte counter can go stale on service worker restart.
export { NOTEBOOK_LIMIT };
const keys = Array.from(
  { length: 256 },
  (_, i) => NOTEBOOK_PREFIX + i.toString(16).padStart(2, "0"),
);
const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value).length;

// Only keep the fields a verified card needs, never a second copy of the
// article, the dictionary example or the translation provider's explanation.
export type NotebookSource = Pick<
  OccurrenceView,
  "id" | "vocabularyId" | "form" | "meaning" | "sentence"
> & {
  word: Pick<OccurrenceView["word"], "language" | "lemma" | "partOfSpeech">;
};
export function notebookSource(occurrence: NotebookSource): NotebookSource {
  const { id, vocabularyId, form, meaning, sentence, word } = occurrence;
  const { language, lemma, partOfSpeech } = scopedHeadword(word, form);
  return {
    id,
    vocabularyId,
    form,
    meaning,
    sentence,
    word: { language, lemma, partOfSpeech },
  };
}

// New cards use the canonical ID. Probe the three possible legacy IDs on
// German words without rewriting older cards.
export function notebookIdentities({ word, meaning }: NotebookSource) {
  const { language, lemma, partOfSpeech } = word;
  const sense = { language, lemma, partOfSpeech, meaning };
  const canonical = notebookSyncKey(sense);
  if (language !== "de") return [canonical];
  const bare = notebookLemma(lemma, language);
  return [
    canonical,
    ...["der", "die", "das"].map((article) =>
      notebookSenseKey({ ...sense, lemma: article + " " + bare }),
    ),
  ];
}

// Never persist restored link destinations, code, HTML or the entire article.
// Count code points for truncation so a surrogate pair cannot be split.
export function notebookContext(sentence: string, form: string): string {
  const clean = parseSource(sentence, { translateLinkLabels: true })
    .map((block) => block.masked)
    .join(" ")
    .replace(/⟦PROTECTED_\d+_\d+⟧/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const chars = Array.from(clean);
  if (chars.length <= 200) return clean;
  const index = notebookFormIndex(clean, form);
  const position = index < 0 ? 0 : Array.from(clean.slice(0, index)).length;
  const width = 198;
  const start = Math.min(
    chars.length - width,
    Math.max(
      0,
      position - Math.max(0, Math.floor((width - Array.from(form).length) / 2)),
    ),
  );
  return (
    (start ? "…" : "") +
    chars.slice(start, start + width).join("") +
    (start + width < chars.length ? "…" : "")
  );
}

function entryFor(id: string, occurrence: NotebookSource): NotebookEntry {
  const { word, form, meaning, sentence } = occurrence;
  const { language, lemma, partOfSpeech } = word;
  if (language !== "en" && language !== "de")
    throw new Error("暂不支持此语言。");
  return {
    id,
    language,
    lemma,
    form,
    meaning,
    partOfSpeech,
    sentence: notebookContext(sentence, form),
    savedAt: Date.now(),
  };
}
function bucketKey(id: string) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("生词编号无效。");
  return NOTEBOOK_PREFIX + id.slice(0, 2);
}
function entries(value: unknown): NotebookEntry[] {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    !value.every(
      (e) =>
        e &&
        typeof e.id === "string" &&
        typeof e.savedAt === "number" &&
        (e.language === "en" || e.language === "de") &&
        [e.form, e.lemma, e.partOfSpeech, e.sentence, e.meaning].every(
          (t) => typeof t === "string",
        ),
    )
  )
    throw new Error("无法读取本机生词，请先保留现有数据。");
  return value;
}

export async function listNotebook(): Promise<NotebookSnapshot> {
  const [values, size] = await Promise.all([
    chrome.storage.local.get(keys),
    chrome.storage.local.getBytesInUse(keys),
  ]);
  return {
    entries: keys
      .flatMap((key) => entries(values[key]))
      .map(notebookEntryForDisplay)
      .sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id)),
    bytes: size,
    maxBytes: NOTEBOOK_LIMIT,
  };
}

type Buckets = Record<string, NotebookEntry[]>;

async function readBuckets(names: string[]): Promise<Buckets> {
  const values = await chrome.storage.local.get(names);
  const buckets: Buckets = {};
  for (const name of names)
    if (values[name] !== undefined) buckets[name] = entries(values[name]);
  return buckets;
}

// Reads and mutations share the worker's serial queue. Only the small preference
// setting is read per new job; the dictionary is built once between writes.
let notebook: ReturnType<typeof indexNotebook> | undefined;
async function localIndex() {
  return (notebook ??= indexNotebook(
    Object.values(await readBuckets(keys)).flat(),
  ));
}
export async function notebookPriorityFor(language: SourceLanguage) {
  try {
    const settings = await chrome.storage.local.get(NOTEBOOK_PRIORITY_KEY);
    if (settings[NOTEBOOK_PRIORITY_KEY] === false) return;
    return (await localIndex())[language];
  } catch {
    // Notebook access is optional. Leave data untouched and try next time.
    return undefined;
  }
}

async function writeBuckets(changes: Buckets) {
  try {
    if (Object.values(changes).every((rows) => !rows.length))
      await chrome.storage.local.remove(Object.keys(changes));
    else await chrome.storage.local.set(changes);
    notebook = undefined;
  } catch {
    throw new Error("无法更新本机生词本，请检查浏览器存储空间后重试。");
  }
}

async function appendEntries(buckets: Buckets, additions: NotebookEntry[]) {
  const changes: Buckets = {};
  let delta = 0;
  for (const row of additions) {
    const key = bucketKey(row.id);
    const rows = (changes[key] ??= [...(buckets[key] ?? [])]);
    if (rows.some((item) => item.id === row.id))
      throw new Error("生词编号冲突，未写入任何词条。");
    const size = bytes(JSON.stringify(row));
    if (size > 2048) throw new Error("这条词卡内容过长，未能保存。");
    delta += size + (rows.length ? 1 : buckets[key] ? 0 : bytes(key) + 2);
    rows.push(row);
  }
  if ((await chrome.storage.local.getBytesInUse(keys)) + delta > NOTEBOOK_LIMIT)
    throw new Error("生词本已满。请先导出并移除部分生词，再试一次。");
  await writeBuckets(changes);
}

// The website sends short, plain examples. Discard suspicious context rather
// than parsing thousands of untrusted Markdown fragments in the worker.
const unsafeContext =
  /[<>`]|~~~|\]\s*[(\[:]|(?:\b[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|javascript:|data:[^,\s]*,)|⟦PROTECTED_\d+_\d+⟧/iu;

export async function mergeNotebook(
  input: unknown,
  notebookId: (identity: string) => Promise<string>,
) {
  if (!Array.isArray(input) || input.length > MAX_NOTEBOOK_ROWS)
    throw new Error("无法识别这批生词。");
  const pending = new Map<string, NotebookEntry>();
  let total = 0;
  for (const value of input) {
    const row = parseNotebookEntry(value);
    if (!row) throw new Error("生词格式无效，未写入任何词条。");
    total += bytes(JSON.stringify(row));
    if (total > NOTEBOOK_LIMIT) throw new Error("一次最多可导入 4 MiB 生词。");
    const identity = notebookSyncKey(row);
    if (unsafeContext.test(row.sentence)) row.sentence = "";
    if (!pending.has(identity)) pending.set(identity, row);
  }
  if (!pending.size) return { added: 0, duplicates: 0 };
  const buckets = await readBuckets(keys);
  for (const rows of Object.values(buckets))
    for (const row of rows)
      pending.delete(notebookSyncKey(notebookEntryForDisplay(row)));

  // Hash locally in bounded batches. Never use an external ID as a store key.
  const additions: NotebookEntry[] = [];
  const identities = [...pending.keys()];
  for (let i = 0; i < identities.length; i += 128) {
    const group = identities.slice(i, i + 128);
    const ids = await Promise.all(group.map(notebookId));
    group.forEach((key, index) => {
      additions.push({ ...pending.get(key)!, id: ids[index] });
    });
  }
  if (additions.length) await appendEntries(buckets, additions);
  return {
    added: additions.length,
    duplicates: input.length - additions.length,
  };
}

// Only old rows can have an ID derived from a shortened phrase. Look up
// those IDs once per worker, on first phrase access. Never re-key stored
// buckets or keep copies of sentences. All new writes use the corrected key.
let legacyPhrases: Map<string, string[]> | undefined;
async function legacyPhraseIds(identity: string) {
  if (!legacyPhrases) {
    const aliases = new Map<string, string[]>();
    const buckets = await readBuckets(keys);
    for (const rows of Object.values(buckets))
      for (const row of rows) {
        const fixed = notebookEntryForDisplay(row);
        if (fixed === row) continue;
        const key = notebookSyncKey(fixed);
        const ids = aliases.get(key) ?? [];
        ids.push(row.id);
        aliases.set(key, ids);
      }
    legacyPhrases = aliases;
  }
  return legacyPhrases.get(identity) ?? [];
}

// The local expression dictionary calls e.g. "trade-off" a phrase, while
// another provider may label it a noun. Never equate two lexical POS tags.
function expressionAliases({ form, word, meaning }: NotebookSource) {
  if (
    word.language !== "en" ||
    !sameLearningExpression(form, word.lemma) ||
    !expressionMeanings(form).includes(meaning)
  )
    return [];
  const lexical = ["noun", "verb", "adjective", "adverb"];
  const tags =
    word.partOfSpeech === "phrase"
      ? lexical
      : lexical.includes(word.partOfSpeech)
        ? ["phrase"]
        : [];
  return tags.map((partOfSpeech) =>
    notebookSyncKey({ ...word, partOfSpeech, meaning }),
  );
}

// Only return the IDs of cards already visible to this job. Never return
// stored forms, saved contexts or any part of the index to the page.
export async function savedHighlightKeys(cards: NotebookSource[]) {
  if (!cards.length) return [];
  const settings = await chrome.storage.local.get(NOTEBOOK_HIGHLIGHT_KEY);
  if (settings[NOTEBOOK_HIGHLIGHT_KEY] === false) return [];
  const { savedForms } = await localIndex();
  if (!savedForms.size) return [];
  const marks = new Set<string>();
  for (const card of cards) {
    const source = notebookSource(card);
    const key = notebookSyncKey({ ...source.word, meaning: source.meaning });
    if (!savedForms.has(key)) {
      const aliases = expressionAliases(source).filter((alias) => {
        const form = savedForms.get(alias);
        return form && sameLearningExpression(form, source.form);
      });
      if (aliases.length !== 1) continue;
    }
    marks.add(highlightKey(card));
  }
  return [...marks];
}

// "Set saved" is idempotent. A repeated save keeps the first context and
// timestamp, even after the same expression appears in another tab.
export async function notebookCard(
  ids: string[],
  saved?: boolean,
  occurrence?: NotebookSource,
  notebookId?: (identity: string) => Promise<string>,
) {
  const identity =
    occurrence &&
    notebookSyncKey({ ...occurrence.word, meaning: occurrence.meaning });
  if (identity && occurrence && /\s/u.test(occurrence.form))
    ids = ids.concat(await legacyPhraseIds(identity));
  const aliases = occurrence && notebookId ? expressionAliases(occurrence) : [];
  const aliasIds = notebookId ? await Promise.all(aliases.map(notebookId)) : [];
  const buckets = await readBuckets([
    ...new Set([...ids, ...aliasIds].map(bucketKey)),
  ]);
  // The same old hash could later be reused by an unrelated single word.
  const exact = (row: NotebookEntry) =>
    ids.includes(row.id) &&
    (!identity || notebookSyncKey(notebookEntryForDisplay(row)) === identity);
  const rows = Object.values(buckets).flat();
  const matches = rows.filter(exact);
  if (!matches.length && occurrence && aliasIds.length) {
    const candidates = rows.filter((row) => {
      const i = aliasIds.indexOf(row.id);
      return (
        i >= 0 &&
        notebookSyncKey(row) === aliases[i] &&
        sameLearningExpression(row.form, occurrence.form)
      );
    });
    if (candidates.length === 1) matches.push(candidates[0]);
  }
  const current = matches.length > 0;
  if (saved === undefined || saved === current) return { saved: current };
  if (saved) {
    if (!occurrence) throw new Error("请重新打开词卡。");
    await appendEntries(buckets, [entryFor(ids[0], occurrence)]);
  } else {
    const changes: Buckets = {};
    for (const [key, rows] of Object.entries(buckets))
      if (rows.some((row) => matches.includes(row)))
        changes[key] = rows.filter((row) => !matches.includes(row));
    await writeBuckets(changes);
  }
  return { saved };
}
