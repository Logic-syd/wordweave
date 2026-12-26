import { appendFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { publicationDate } from "../src/lib/daily-publication";
import { readPublishedDay } from "./daily-checkpoints";
import { readJournal } from "./daily-journal";
import {
  berlinPublicationDate,
  nightlyPublicationDate,
  publicationDateForRun,
} from "./daily-schedule.mjs";

const runsSchema = z.object({
  total_count: z.number().int().nonnegative(),
  workflow_runs: z.array(
    z.object({
      id: z.number().int().positive(),
      run_attempt: z.number().int().positive(),
      status: z.string(),
      created_at: z.iso.datetime(),
      updated_at: z.iso.datetime(),
      display_title: z.string(),
    }),
  ),
});
const workflow = "https://api.github.com/repos/Logic-syd/wordweave/actions/";

// A cache miss is not evidence that no money has been spent. GitHub serializes
// this workflow, so require the cache of the last attempt to reach preparation.
// No repository writes, model credentials or extra token permissions.
export async function dailyStartMode({
  date,
  runId,
  attempt,
  cacheKey,
  hasJournal,
  articleCount,
  now = new Date(),
  fetcher = fetch,
}: {
  date: string;
  runId: number;
  attempt: number;
  cacheKey: string;
  hasJournal: boolean;
  articleCount: number;
  now?: Date;
  fetcher?: typeof fetch;
}) {
  publicationDate.parse(date);
  if (articleCount === 2) return "complete";
  if (
    !Number.isSafeInteger(runId) ||
    runId < 1 ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1
  )
    throw new Error("Missing publisher run identity.");
  if (
    hasJournal !== !!cacheKey ||
    (cacheKey && !cacheKey.startsWith(`daily-editor-openai-v1-${date}-`))
  )
    throw new Error("Journal and restored cache identity disagree.");
  if (
    !hasJournal &&
    (articleCount ||
      attempt > 1 ||
      ![berlinPublicationDate(now), nightlyPublicationDate(now)].includes(date))
  )
    throw new Error(
      "Missing daily journal for an existing, retried or historical publication.",
    );

  const get = async (path: string) => {
    const response = await fetcher(workflow + path, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Wordweave daily ledger check",
      },
    });
    if (!response.ok)
      throw new Error("Cannot verify prior publisher history. No new budget.");
    return response.json();
  };
  const list = runsSchema.parse(
    await get("workflows/daily-reading.yml/runs?branch=main&per_page=100"),
  );
  const runs = list.workflow_runs;
  if (
    !runs.some((r) => r.id === runId && r.run_attempt === attempt) ||
    (runs.length < list.total_count &&
      !runs.some(
        (r) =>
          Date.parse(r.created_at) <
          Date.parse(date + "T00:00:00Z") - 3 * 86400000,
      ))
  )
    throw new Error("Incomplete publisher history. No new budget.");
  const prior = runs
    .filter(
      (r) =>
        r.id !== runId &&
        r.status === "completed" &&
        r.display_title.startsWith("Publish daily reading") &&
        publicationDateForRun({
          runTitle: r.display_title,
          createdAt: r.created_at,
        }) === date,
    )
    .map((r) => ({ id: r.id, attempt: r.run_attempt, updated: r.updated_at }));
  // If a previous publisher has not reached a terminal state in the
  // history yet, an absent cache is insufficient evidence of a first run.
  if (
    runs.some(
      (r) =>
        r.id !== runId &&
        r.status === "in_progress" &&
        r.display_title.startsWith("Publish daily reading") &&
        publicationDateForRun({
          runTitle: r.display_title,
          createdAt: r.created_at,
        }) === date,
    )
  )
    throw new Error(
      "Another publisher may still be updating the daily journal.",
    );
  if (attempt > 1)
    prior.push({ id: runId, attempt: attempt - 1, updated: now.toISOString() });
  for (const run of prior.sort((a, b) => b.updated.localeCompare(a.updated))) {
    const expected = `daily-editor-openai-v1-${date}-${run.id}-${run.attempt}`;
    if (cacheKey === expected) return "resume";
    const data = z
      .object({
        jobs: z.array(
          z.object({
            steps: z.array(
              z.object({ name: z.string(), conclusion: z.string().nullable() }),
            ),
          }),
        ),
      })
      .parse(await get(`runs/${run.id}/attempts/${run.attempt}/jobs`));
    const step = data.jobs
      .flatMap((j) => j.steps)
      .find((s) => s.name === "Prepare and validate both articles");
    if (step?.conclusion !== "skipped" || run.attempt > 1)
      throw new Error(
        "Missing or stale daily journal after prior preparation. No new budget.",
      );
  }
  if (hasJournal)
    throw new Error("Restored cache cannot be linked to the prior publisher.");
  return "start";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const date = publicationDate.parse(process.env.PUBLICATION_DATE);
  const path = `.local/daily-publisher-openai/${date}/journal.json`;
  const hasJournal = existsSync(path);
  const articleCount =
    readPublishedDay(".local/daily-feed", date)?.edition.articles.length ?? 0;
  dailyStartMode({
    date,
    runId: Number(process.env.GITHUB_RUN_ID),
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    cacheKey: process.env.CACHE_KEY ?? "",
    hasJournal,
    articleCount,
  })
    .then((mode) => {
      const before = hasJournal ? readJournal(path).journal.attempts : 0;
      appendFileSync(
        process.env.GITHUB_OUTPUT!,
        `mode=${mode}\nbefore=${before}\n`,
      );
    })
    .catch((error) => {
      console.error(
        error instanceof Error ? error.message : "Ledger verification failed.",
      );
      process.exitCode = 1;
    });
}
