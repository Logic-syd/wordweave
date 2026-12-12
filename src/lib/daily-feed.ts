import {
  DAILY_FEED,
  MAX_EDITION_BYTES,
  dailyIndexSchema,
  dayFromDailyId,
  type DailyIndex,
} from "./daily-publication";
import type { PublicEdition } from "./daily-publication-v2";
import {
  getPublishedSample,
  latestDailyEdition,
  registerPublicEdition,
} from "./published-catalog";

const INDEX_KEY = "wordweave.daily-index.v1";
let database: Promise<IDBDatabase> | undefined;
function openCache() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("wordweave-public-editions", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("editions");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(new Error("Could not open the daily article cache."));
    };
  }));
}
type CachedRow = { day: string; value: unknown };
async function readRow(
  day: string,
  mode: "exact" | "through" | "before" = "exact",
) {
  try {
    const db = await openCache();
    return await new Promise<CachedRow | null>((resolve, reject) => {
      // ISO date keys sort chronologically. Only read one edition at a time.
      const range =
        mode === "exact"
          ? day
          : IDBKeyRange.bound("", day, false, mode === "before");
      const request = db
        .transaction("editions")
        .objectStore("editions")
        .openCursor(range, "prev");
      request.onsuccess = () => {
        const row = request.result;
        resolve(
          row && typeof row.key === "string"
            ? { day: row.key, value: row.value }
            : null,
        );
      };
      request.onerror = () => reject(request.error);
    });
  } catch {
    return null;
  }
}

async function restoreRow(row: CachedRow | null) {
  if (!row?.value || typeof row.value !== "object") return null;
  const { day, value } = row;
  const checksum =
    "checksum" in value && typeof value.checksum === "string"
      ? value.checksum
      : undefined;
  try {
    if ("text" in value) {
      if (typeof value.text !== "string" || !checksum) return null;
      return {
        edition: await checkedEdition(day, value.text, checksum),
        checksum,
      };
    }
    // Both historical V1 formats predate storage of the original JSON bytes.
    const raw = "edition" in value ? value.edition : value;
    if (
      !raw ||
      typeof raw !== "object" ||
      !("schemaVersion" in raw) ||
      raw.schemaVersion !== 1 ||
      !("date" in raw) ||
      raw.date !== day
    )
      return null;
    return { edition: await registerPublicEdition(raw), checksum };
  } catch {
    return null;
  }
}

async function cacheEdition(
  edition: PublicEdition,
  text: string,
  checksum: string,
  previous: CachedRow | null,
) {
  try {
    const db = await openCache();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("editions", "readwrite");
      const store = tx.objectStore("editions");
      const request = store.get(edition.date);
      request.onsuccess = () => {
        // A slower request in another tab must not roll back an appended issue.
        if (JSON.stringify(request.result) !== JSON.stringify(previous?.value))
          return;
        // Keep V1 readable by older clients. Preserve the exact V2 payload so
        // its SHA and expression provenance can be checked again offline.
        store.put(
          edition.schemaVersion === 1
            ? { edition, checksum }
            : { text, checksum },
          edition.date,
        );
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    /* Reading still works if the public download cannot be cached. */
  }
}
async function fetchText(url: string, maximum: number) {
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-cache",
    signal: AbortSignal.timeout(7000),
  });
  if (
    !response.ok ||
    Number(response.headers.get("content-length") ?? 0) > maximum
  )
    throw new Error("Daily feed is unavailable.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Daily feed is empty.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maximum) {
        await reader.cancel();
        throw new Error("Daily feed is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  // Do not silently drop bytes before hashing the public payload.
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
}
function readIndex(): DailyIndex | null {
  try {
    return dailyIndexSchema.parse(
      JSON.parse(localStorage.getItem(INDEX_KEY) ?? "null"),
    );
  } catch {
    return null;
  }
}
async function freshIndex() {
  const index = dailyIndexSchema.parse(
    JSON.parse(await fetchText(`${DAILY_FEED}/index.json`, 512000)),
  );
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    /* Optional cache. */
  }
  return index;
}
async function checkedEdition(day: string, text: string, checksum: string) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_EDITION_BYTES)
    throw new Error("Daily edition is too large.");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (hash !== checksum)
    throw new Error("Daily edition integrity check failed.");
  const value = JSON.parse(text);
  if (value?.date !== day) throw new Error("Daily edition date mismatch.");
  return registerPublicEdition(value);
}
async function downloadEdition(entry: DailyIndex["editions"][number]) {
  // Even with a new hash, restore the immutable prefix before registration.
  const previous = await readRow(entry.date);
  const cached = await restoreRow(previous);
  if (cached?.checksum === entry.sha256) return cached.edition;
  const text = await fetchText(
    `${DAILY_FEED}/editions/${entry.date}.json`,
    MAX_EDITION_BYTES,
  );
  const edition = await checkedEdition(entry.date, text, entry.sha256);
  await cacheEdition(edition, text, entry.sha256, previous);
  return edition;
}
export async function loadDailyEdition(
  day: string,
): Promise<PublicEdition | null> {
  // Check the manifest before trusting a date-only cache: a partial day may
  // gain a second article while its first article stays immutable.
  let index = readIndex();
  try {
    index = await freshIndex();
  } catch {
    /* Offline keeps the last known manifest. */
  }
  const entry = index?.editions
    .filter((item) => item.date <= day)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (entry) {
    try {
      const edition = await downloadEdition(entry);
      if (edition.date === day) return edition;
    } catch {
      /* Keep the last valid edition, including a partial day. */
    }
  }
  // A stale or missing localStorage manifest must not hide a newer valid
  // IndexedDB edition. Never show a future date or relabel yesterday's issue.
  const latest = latestDailyEdition(day);
  if (
    latest?.date === day &&
    (entry?.date === day || latest.articles.length === 2)
  )
    return latest;
  let row = await readRow(day, "through");
  while (row && (!latest || row.day >= latest.date)) {
    // downloadEdition already checked this row, including its old prefix.
    if (row.day === entry?.date && latest?.date === row.day) return latest;
    const cached = await restoreRow(row);
    if (cached) return cached.edition;
    row = await readRow(row.day, "before");
  }
  return latest;
}
export async function loadPublishedSample(id: string) {
  const builtIn = getPublishedSample(id);
  if (builtIn) return builtIn;
  const date = dayFromDailyId(id);
  if (!date)
    throw new Error("这不是每日文章链接。 / Invalid daily article link.");
  if (await restoreRow(await readRow(date))) {
    const cached = getPublishedSample(id);
    if (cached) return cached;
  }
  let index = readIndex();
  try {
    index = await freshIndex();
  } catch {
    /* Try the last known manifest. */
  }
  const entry = index?.editions.find((entry) => entry.date === date);
  if (!entry)
    throw new Error(
      "这期文章暂时无法读取，请稍后重试。 / This edition is temporarily unavailable.",
    );
  await downloadEdition(entry);
  const article = getPublishedSample(id);
  if (!article)
    throw new Error(
      "这篇文章尚未发布，已发布的文章可以先阅读。 / This article is not published yet.",
    );
  return article;
}
