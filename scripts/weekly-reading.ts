import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import {
  attributionSchema,
  publicationDay,
} from "../src/lib/daily-publication";
import { englishProseWordCount, parseSource } from "../src/lib/markdown";
import {
  digest,
  queueStart,
  readPlan,
  sections,
  validateSelection,
  type QueuedSource,
  type Section,
} from "./daily-queue";

const pairsPerWeek = 8;
const candidateSchema = attributionSchema.extend({
  markdown: z.string().min(4000).max(200000),
});

// Keep complete blocks. Prefer a section boundary for a long excerpt.
export function selectCandidate(
  value: unknown,
  section: Section,
): QueuedSource {
  const { markdown: raw, ...attribution } = candidateSchema.parse(value);
  const blocks = parseSource(raw);
  let words = 0,
    end = 0,
    boundary = 0;
  for (const block of blocks.slice(0, 55)) {
    if (block.kind === "heading" && words >= 1050) boundary = end;
    words += englishProseWordCount([block]);
    if (words > 1700) break;
    end++;
  }
  if (end < blocks.length && boundary) end = boundary;
  while (end && blocks[end - 1].kind === "heading") end--;
  const markdown = candidateSchema.shape.markdown.max(20000).parse(
    blocks
      .slice(0, end)
      .map((b) => b.original)
      .join("\n\n"),
  );
  return validateSelection(
    {
      attribution,
      markdown,
      sha256: digest(JSON.stringify([attribution, markdown])),
    },
    section,
  );
}

async function* collect(section: Section, used: string[]) {
  const child = spawn(
    "python3",
    [fileURLToPath(new URL("./weekly/collect.py", import.meta.url)), section],
    {
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const result = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  child.stdin.end(JSON.stringify(used));
  try {
    for await (const line of createInterface({ input: child.stdout }))
      yield JSON.parse(line) as unknown;
    if ((await result) !== 0)
      throw new Error(`Weekly ${section} collection failed.`);
  } finally {
    child.kill();
  }
}

export function futureDates(now: Date, count = pairsPerWeek) {
  const today = publicationDay(now);
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now);
  // A late manual run must not change the edition already in preparation.
  const offset = hour === "23" ? 2 : 1;
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(today + "T00:00:00Z") + (offset + i) * 86400000)
      .toISOString()
      .slice(0, 10),
  );
}

export async function refill(feed: string, now: Date, discover = collect) {
  const directory = join(feed, "sources");
  const start = queueStart(feed);
  const urls = new Set<string>(),
    texts = new Set<string>(),
    titles = new Set<string>();
  function remember(source: QueuedSource) {
    const { url, title } = source.attribution;
    const key = title.toLowerCase();
    const hash = digest(source.markdown.replace(/\s+/g, " ").toLowerCase());
    if (urls.has(url) || texts.has(hash) || titles.has(key)) return false;
    urls.add(url);
    texts.add(hash);
    titles.add(key);
    return true;
  }
  // Bind a batch to its Wednesday, so retries finish the same 8 pairs.
  // Existing reserves count towards coverage but never towards new selections.
  const berlinDay = publicationDay(now);
  const wednesday = new Date(berlinDay + "T00:00:00Z");
  const elapsed = (wednesday.getUTCDay() + 4) % 7;
  wednesday.setUTCDate(wednesday.getUTCDate() - elapsed);
  const week = wednesday.toISOString().slice(0, 10);
  const reserved = new Set<string>();
  let already = 0;
  if (start) {
    for (const name of readdirSync(directory)) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
      const plan = readPlan(feed, name.slice(0, 10));
      for (const section of sections) {
        const source = plan[section];
        if (!source || !remember(source))
          throw new Error(
            "Missing or duplicate source in weekly reading history.",
          );
        if (plan.date > berlinDay) validateSelection(source, section);
      }
      if (plan.week === week) already++;
      if (plan.date > berlinDay) reserved.add(plan.date);
    }
  }

  const dates = futureDates(now, reserved.size + pairsPerWeek);
  const free = dates.filter(
    (date) =>
      !reserved.has(date) &&
      !existsSync(join(feed, "editions", date + ".json")),
  );
  const needed = pairsPerWeek - already;
  const history = [...urls];
  const [tech, general] = await Promise.all(
    sections.map(async (section) => {
      const selected: QueuedSource[] = [];
      if (needed <= 0) return selected;
      for await (const value of discover(section, history)) {
        let source;
        try {
          source = selectCandidate(value, section);
        } catch {
          continue;
        }
        if (!remember(source)) continue;
        selected.push(source);
        if (selected.length >= needed) break;
      }
      return selected;
    }),
  );

  const changed = Math.min(tech.length, general.length, free.length);
  const pairs = already + changed;
  const additions = free.slice(0, changed).map((date, i) => ({
    date,
    week,
    tech: tech[i],
    general: general[i],
  }));
  for (const plan of additions) reserved.add(plan.date);
  const firstGap = dates.findIndex((date) => !reserved.has(date));
  const coverage = firstGap < 0 ? dates.length : firstGap;
  // On Thursday or later, dates already consumed are not a shortage.
  const complete = pairs >= pairsPerWeek && coverage >= pairsPerWeek - elapsed;
  if (!start && !complete)
    throw new Error(
      `Weekly reading needs eight pairs before activation. Found ${pairs}.`,
    );
  mkdirSync(directory, { recursive: true });
  const write = (name: string, value: unknown) =>
    writeFileSync(
      join(directory, name + ".json"),
      JSON.stringify(value, null, 2) + "\n",
      { flag: "wx" },
    );
  if (!start) {
    write("index", {
      firstDate: dates[0],
      license: "https://creativecommons.org/licenses/by/4.0/",
      changes:
        "Weavie adapted these excerpts for language learning, omitting non-text elements. Original titles, authors and URLs appear in each date file.",
      openSourceGuides: "https://github.com/github/opensource.guide",
    });
  }
  for (const plan of additions) write(plan.date, plan);
  return { first: dates[0], coverage, changed, pairs, complete };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  refill(process.argv[2] || ".local/daily-feed", new Date())
    .then(({ first, coverage, pairs, complete }) => {
      console.log(
        `[weekly] ${pairs}/${pairsPerWeek} new pairs this week. ${coverage} complete days from ${first}.`,
      );
      if (!complete) process.exitCode = 2;
    })
    .catch((error) => {
      console.error(
        error instanceof Error ? error.message : "Weekly selection failed.",
      );
      process.exitCode = 1;
    });
}
