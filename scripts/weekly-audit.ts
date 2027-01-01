// Read-only shadow evaluation. Do not write to the feed, call refill, load
// credentials or consume a spare. A risk on a frozen date is evidence only.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { publicationDate } from "../src/lib/daily-publication";
import { englishProseWordCount, parseSource } from "../src/lib/markdown";
import {
  digest,
  publicationSource,
  sections,
  sourceSchema,
  validateSelection,
  type Section,
} from "./daily-queue";
import { figureNoteContext } from "./daily-source-context";
import {
  pairsPerWeek,
  sparePairs,
  selectCandidate,
  weeklyInventory,
} from "./weekly-reading";
import {
  excerptReview,
  translationPreflight,
  placeInOrder,
  selectionHistory,
} from "./weekly-preflight";

const plan = z.object({
  date: publicationDate,
  week: publicationDate.optional(),
  tech: z.unknown().optional(),
  general: z.unknown().optional(),
});
const index = z.object({
  firstDate: publicationDate,
  license: z.literal("https://creativecommons.org/licenses/by/4.0/"),
});
const spare = z.object({
  tech: z.array(z.unknown()),
  general: z.array(z.unknown()),
});
type Row = {
  section: Section;
  date?: string;
  reserve?: number;
  sha256?: string;
  words?: number;
  chunks?: number;
  blocks?: number;
  status: "ok" | "review" | "reject" | "invalid";
  reason?: string;
  possibleReserve?: number;
};
function inspect(
  input: unknown,
  section: Section,
  remember: ReturnType<typeof selectionHistory>["remember"],
): Row {
  const parsed = sourceSchema.safeParse(input);
  if (!parsed.success)
    return {
      section,
      status: "invalid",
      reason: input == null ? "missing" : "fields",
    };
  const source = parsed.data;
  const { attribution, markdown, sha256 } = source;
  const meta = { section, sha256 };
  if (digest(JSON.stringify([attribution, markdown])) !== sha256)
    return { ...meta, status: "invalid", reason: "checksum" };
  try {
    validateSelection(source, section);
  } catch {
    return { ...meta, status: "invalid", reason: "source" };
  }
  const blocks = parseSource(markdown);
  const stats = {
    ...meta,
    words: englishProseWordCount(blocks),
    blocks: blocks.length,
  };
  if (!remember(source))
    return { ...stats, status: "invalid", reason: "duplicate" };
  // Exercise the current new-candidate rules on the exact frozen excerpt.
  // Neither a different excerpt nor a re-issued hash can repair the original.
  try {
    const selected = selectCandidate({ ...attribution, markdown }, section);
    if (selected.sha256 !== sha256)
      return { ...stats, status: "review", reason: "boundary" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const reason = message.startsWith("Incomplete clause")
      ? "fragment"
      : message.startsWith("Missing chart")
        ? "missing-chart"
        : "selection";
    return { ...stats, status: "reject", reason };
  }
  const reason = excerptReview(markdown);
  if (reason) return { ...stats, status: "review", reason };
  try {
    const { chunks } = translationPreflight(source, section);
    return { ...stats, status: "ok", chunks };
  } catch {
    return { ...stats, status: "invalid", reason: "translation-input" };
  }
}

export function auditWeek(feed: string, value: string) {
  const week = publicationDate.parse(value);
  if (new Date(week).getUTCDay() !== 3)
    throw new Error("Expected a Wednesday.");
  const directory = join(feed, "sources");
  const read = (path: string): unknown =>
    JSON.parse(readFileSync(path, "utf8"));
  const { firstDate } = index.parse(read(join(directory, "index.json")));
  const { remember } = selectionHistory();
  const scheduled = new Set<string>();
  const rows: Row[] = [];
  for (const file of readdirSync(directory).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(file)) continue;
    const data = plan.parse(read(join(directory, file)));
    if (
      file !== data.date + ".json" ||
      data.date < firstDate ||
      (data.week && data.date <= data.week)
    )
      throw new Error("Invalid queue date.");
    if (data.tech && data.general) scheduled.add(data.date);
    if (data.week !== week) continue;
    for (const section of sections)
      rows.push({
        ...inspect(data[section], section, remember),
        date: data.date,
      });
  }
  const path = join(directory, "reserves", week + ".json");
  const reserves = existsSync(path)
    ? spare.parse(read(path))
    : { tech: [], general: [] };
  const pairs = rows.length / 2;
  for (const section of sections) {
    const dated = rows.filter((row) => row.section === section);
    const backups = reserves[section].map((item, i) => ({
      ...inspect(item, section, remember),
      reserve: i + 1,
    }));
    rows.push(...backups);
    const choice = placeInOrder(
      [...dated, ...backups].map((row) =>
        row.status === "ok" ? row : undefined,
      ),
      dated.length,
    );
    for (const [i, row] of dated.entries()) {
      const replacement = choice.dated[i]?.reserve;
      if (replacement) row.possibleReserve = replacement;
    }
  }
  const counts = { ok: 0, review: 0, reject: 0, invalid: 0 };
  for (const row of rows) counts[row.status]++;
  // The preceding batch can already cover Thursday. Include those slots in
  // calendar coverage, but don't count them as this week's new selections.
  const start = Math.max(Date.parse(firstDate), Date.parse(week) + 86400000);
  const firstGap = Array.from({ length: pairsPerWeek }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10),
  ).find((day) => !scheduled.has(day));
  const completeInventory =
    !firstGap &&
    counts.invalid === 0 &&
    pairs === pairsPerWeek &&
    sections.every((s) => reserves[s].length === sparePairs);
  return {
    week,
    pairs,
    reserves: rows.length - pairs * 2,
    firstGap,
    completeInventory,
    counts,
    rows,
  };
}

// Calendar coverage is distinct from inventory. Follow the publisher's date
// and slot reads across selection batches. Never fill gaps from a reserve.
export function auditReadingWindow(feed: string, first: string) {
  const start = Date.parse(publicationDate.parse(first));
  const { remember } = selectionHistory();
  const rows: (Row & { scaleNotes?: string[] })[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const date = new Date(start + offset * 86400000).toISOString().slice(0, 10);
    for (const section of sections) {
      const path = join(feed, "sources", date + ".json");
      if (!existsSync(path)) {
        rows.push({ date, section, status: "invalid", reason: "missing" });
        continue;
      }
      try {
        const source = publicationSource(feed, date, section);
        const row = { ...inspect(source, section, remember), date };
        if (!source || row.status !== "ok") {
          rows.push(row);
          continue;
        }
        const { scaleNotes } = figureNoteContext(
          parseSource(source.markdown),
        ).data;
        rows.push({ ...row, scaleNotes });
      } catch {
        rows.push({ date, section, status: "invalid", reason: "input" });
      }
    }
  }
  return { first, ready: rows.filter((r) => r.status === "ok").length, rows };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length === 5 && process.argv[3] === "--from") {
      const result = auditReadingWindow(process.argv[2], process.argv[4]);
      console.log(JSON.stringify(result, null, 2));
      if (result.ready !== result.rows.length) process.exitCode = 2;
    } else {
      if (process.argv.length !== 4) throw new Error("Arguments");
      const feed = process.argv[2];
      const week =
        process.argv[3] === "--current"
          ? weeklyInventory(feed, new Date()).week
          : process.argv[3];
      const result = auditWeek(feed, week);
      console.log(JSON.stringify(result, null, 2));
      if (!result.completeInventory || result.counts.ok !== result.rows.length)
        process.exitCode = 2;
    }
  } catch {
    console.error(
      "Cannot audit this snapshot. Expected a readable feed and a Wednesday, --current or --from YYYY-MM-DD.",
    );
    process.exitCode = 1;
  }
}
