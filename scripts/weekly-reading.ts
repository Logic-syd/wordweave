import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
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
  sourceSchema,
  validateSelection,
  type QueuedSource,
  type Section,
} from "./daily-queue";
import { editWeekly, type Pool } from "./weekly-editor";
import {
  bindRanking,
  excerptReview,
  selectionHistory,
} from "./weekly-preflight";

export const pairsPerWeek = 8;
export const sparePairs = 2;
const reserveSchema = z.object({
  tech: z.array(sourceSchema).length(sparePairs),
  general: z.array(sourceSchema).length(sparePairs),
});
const candidateSchema = attributionSchema.extend({
  markdown: z.string().min(4000).max(200000),
});

// #28. Apply this only to new, sized excerpts. A locked source must remain
// readable for its original journal, attribution and publication checksum.
function checkExcerptContext(markdown: string) {
  // A list item can end with a period and still have no main predicate.
  // Deliberately narrow: a further verb after the requirement is valid.
  const concession =
    /\b(?:while|although|even though|whereas) [^.,;!?]{1,180}, $/i;
  const requirement =
    /\b(?:(?:other|special|some|certain|specific|particular) )?(?:use cases|scenarios|situations) (?:that|which) (?:require|need|demand) (?:(?:strict|stricter|strong|stronger|additional|extra) )?(?:slas?|guarantees|support|security|coverage)[.!?](?= |$)/gi;
  const walkthrough =
    /\b(?:let['’]s|let us|we (?:can|will)) (?:also )?(?:add (?:the )?data for (?:the )?(?:other|remaining|another)|(?:go through|examine|look at) (?:it|the data|these results) step by step)\b/i;
  const trend =
    /\b(?:the|these|those) (?:lines?|curves?) (?:all )?(?:slope|slant|trend)s? (?:up|down)(?:wards?)?\b/i;
  let readingData = false;
  for (const block of markdown.split("\n\n")) {
    const text = block.replace(/\s+/g, " ");
    for (const item of text.matchAll(requirement))
      if (concession.test(text.slice(0, item.index)))
        throw new Error("Incomplete clause in weekly source excerpt.");

    // Figures and captions are omitted. Look for an instruction to work
    // through data followed by unnamed trend lines in the same section.
    if (/^#{1,6} /.test(text)) readingData = false;
    if (/\b(?:data|figures|results)\b/i.test(text) && walkthrough.test(text))
      readingData = true;
    if (readingData && trend.test(text))
      throw new Error("Missing chart for a weekly source walkthrough.");
  }
}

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
  checkExcerptContext(markdown);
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
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  const child = spawn(
    "python3",
    [fileURLToPath(new URL("./weekly/collect.py", import.meta.url)), section],
    {
      env,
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

export async function refill(
  feed: string,
  now: Date,
  discover = collect,
  editor = editWeekly,
  reviewSummary?: string,
) {
  const directory = join(feed, "sources");
  const start = queueStart(feed);
  const { urls, remember } = selectionHistory();
  // Bind a batch to its Wednesday, so retries finish the same 8 pairs.
  // Existing reserves count towards coverage but never towards new selections.
  const berlinDay = publicationDay(now);
  const wednesday = new Date(berlinDay + "T00:00:00Z");
  const elapsed = (wednesday.getUTCDay() + 4) % 7;
  wednesday.setUTCDate(wednesday.getUTCDate() - elapsed);
  const week = wednesday.toISOString().slice(0, 10);
  const reserved = new Set<string>();
  const backups = join(directory, "reserves");
  let hasReserves = false;
  const recentTitles: string[] = [];
  let already = 0;
  if (start) {
    for (const name of readdirSync(directory).sort()) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
      const plan = readPlan(feed, name.slice(0, 10));
      for (const section of sections) {
        const source = plan[section];
        if (!source || !remember(source))
          throw new Error(
            "Missing or duplicate source in weekly reading history.",
          );
        if (plan.date > berlinDay) validateSelection(source, section);
        recentTitles.push(source.attribution.title);
      }
      if (plan.week === week) already++;
      if (plan.date > berlinDay) reserved.add(plan.date);
    }
  }

  if (existsSync(backups)) {
    for (const name of readdirSync(backups)) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
      const saved = reserveSchema.parse(
        JSON.parse(readFileSync(join(backups, name), "utf8")),
      );
      for (const section of sections)
        for (const source of saved[section]) {
          if (!remember(source)) throw new Error("Duplicate weekly reserve.");
          if (name === week + ".json") validateSelection(source, section);
        }
      if (name === week + ".json") hasReserves = true;
    }
  }
  const dates = futureDates(now, reserved.size + pairsPerWeek);
  const free = dates.filter(
    (date) =>
      !reserved.has(date) &&
      !existsSync(join(feed, "editions", date + ".json")),
  );
  const needed = Math.max(0, pairsPerWeek - already);
  const target = needed + (hasReserves ? 0 : sparePairs);
  const history = [...urls];
  const [techPool, generalPool] = await Promise.all(
    sections.map(async (section) => {
      const selected: QueuedSource[] = [];
      if (!target) return selected;
      for await (const value of discover(section, history)) {
        let source;
        try {
          source = selectCandidate(value, section);
        } catch {
          continue;
        }
        const cue = excerptReview(source.markdown);
        if (cue) {
          // All fields are fixed values or validated by the source schema.
          const item = [
            section,
            cue,
            source.attribution.url,
            source.sha256,
          ].join(" ");
          console.warn("[weekly] review", item);
          if (reviewSummary)
            appendFileSync(reviewSummary, `- 待人工复核，未入选 · ${item}\n`);
          continue;
        }
        if (!remember(source)) continue;
        selected.push(source);
        if (selected.length >= 2 * target) break;
      }
      return selected;
    }),
  );

  const pool: Pool = { tech: techPool, general: generalPool };
  const available = Math.min(techPool.length, generalPool.length);
  // No paid call for an impossible first activation or an incomplete
  // reserve-only refill. Active feeds can still benefit from a partial week.
  const minimum = !start ? needed : needed ? 1 : sparePairs;
  if (target)
    console.log(
      `[weekly] ${techPool.length} tech, ${generalPool.length} general candidates.`,
    );
  const bindTech = bindRanking(techPool),
    bindGeneral = bindRanking(generalPool);
  const ranked =
    available >= minimum
      ? await editor(pool, {
          week,
          regular: needed,
          count: Math.min(target, available),
          recentTitles: recentTitles.slice(-28),
        })
      : { tech: [], general: [] };
  const tech = bindTech(ranked.tech, needed),
    general = bindGeneral(ranked.general, needed);
  const changed = Math.min(needed, tech.length, general.length, free.length);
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
  const ready = pairs >= pairsPerWeek && coverage >= pairsPerWeek - elapsed;
  if (!start && !ready)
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
  // These are undated replacements for editorial use. A nightly retry never
  // substitutes them for an existing edition or an in-progress article.
  if (
    !hasReserves &&
    ready &&
    Math.min(tech.length, general.length) >= target
  ) {
    const reserve = reserveSchema.parse({
      tech: tech.slice(needed),
      general: general.slice(needed),
    });
    mkdirSync(backups, { recursive: true });
    write(join("reserves", week), reserve);
    hasReserves = true;
  }
  return {
    first: dates[0],
    coverage,
    changed,
    pairs,
    reserves: hasReserves ? sparePairs : 0,
    complete: ready && hasReserves,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  refill(
    process.argv[2] || ".local/daily-feed",
    new Date(),
    collect,
    editWeekly,
    process.env.GITHUB_STEP_SUMMARY,
  )
    .then(({ first, coverage, pairs, reserves, complete }) => {
      console.log(
        `[weekly] ${pairs}/${pairsPerWeek} new pairs this week, ${reserves}/2 extra pairs. ${coverage} complete days from ${first}.`,
      );
      if (!complete) process.exitCode = 2;
    })
    .catch((error) => {
      console.error(
        error instanceof Error
          ? error.message.replaceAll(
              process.env.OPENAI_API_KEY || "REDACTED",
              "[redacted]",
            )
          : "Weekly selection failed.",
      );
      process.exitCode = 1;
    });
}
