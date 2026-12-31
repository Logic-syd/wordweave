import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import {
  dailyIndexSchema,
  validateDailyAppend,
  validateDailyEdition,
  type DailyArticle,
  type DailyEdition,
} from "../src/lib/daily-publication";
import { readPublishedDay } from "./daily-checkpoints";
import { sha256 } from "./daily-journal";

function atomicWrite(file: string, value: unknown) {
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify(value, null, 2) + "\n", {
    mode: 0o644,
  });
  renameSync(file + ".tmp", file);
}
function addToIndex(
  edition: DailyEdition,
  path: string,
  indexPath: string,
  appendFromHash?: string,
) {
  const index = existsSync(indexPath)
    ? dailyIndexSchema.parse(JSON.parse(readFileSync(indexPath, "utf8")))
    : { schemaVersion: 1 as const, editions: [] };
  const hash = sha256(readFileSync(path, "utf8"));
  const previous = index.editions.find((item) => item.date === edition.date);
  if (previous && previous.sha256 !== hash) {
    if (previous.sha256 !== appendFromHash)
      throw new Error(
        "Published edition checksum changed outside an approved append.",
      );
    previous.sha256 = hash;
  }
  if (!previous) index.editions.push({ date: edition.date, sha256: hash });
  index.editions.sort((a, b) => b.date.localeCompare(a.date));
  atomicWrite(indexPath, index);
}

// Run the same edition-level checks during preparation and delivery. Two
// individually approved slots can still be duplicates when considered together.
export function validateReadyEdition(
  date: string,
  articles: DailyArticle[],
  now: Date,
  previous?: DailyEdition,
) {
  const value = {
    schemaVersion: 1,
    date,
    publishedAt: previous?.publishedAt ?? now.toISOString(),
    articles,
  };
  return previous
    ? validateDailyAppend(previous, value)
    : validateDailyEdition(value);
}

// The manifest and the edition are published together in one git commit.
// Read back the source bindings and checksum before returning to the caller.
export function stageDailyEdition(
  output: string,
  date: string,
  articles: DailyArticle[],
  expectedHash?: string,
  now = new Date(),
) {
  const previous = readPublishedDay(output, date);
  if (previous?.hash !== expectedHash)
    throw new Error("Published edition changed during this run.");
  const edition = validateReadyEdition(date, articles, now, previous?.edition);
  const path = join(output, "editions", date + ".json");
  atomicWrite(path, edition);
  addToIndex(edition, path, join(output, "index.json"), expectedHash);
  return readPublishedDay(output, date)!;
}
