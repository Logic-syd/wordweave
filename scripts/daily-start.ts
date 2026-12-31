import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { publicationDate } from "../src/lib/daily-publication";
import { readPublishedDay } from "./daily-checkpoints";
import { readJournal } from "./daily-journal";
import {
  berlinPublicationDate,
  noonPublicationDate,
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

type HistoryOptions = {
  token?: string;
  fetcher?: typeof fetch;
  pause?: (ms: number) => Promise<void>;
};

const jobsSchema = z.object({
  total_count: z.number().int().nonnegative(),
  jobs: z.array(
    z.object({
      steps: z.array(
        z.object({ name: z.string(), conclusion: z.string().nullable() }),
      ),
    }),
  ),
});

// Only fixed GitHub GET endpoints receive the step's ephemeral token. Never
// follow redirects or print headers, response bodies, or transport errors.
function publisherHistory({
  token,
  fetcher = fetch,
  pause = wait,
}: HistoryOptions) {
  async function get(kind: "runs" | "jobs", path: string) {
    for (const delay of [1000, 3000, 0]) {
      let response: Response | undefined;
      try {
        response = await fetcher(workflow + path, {
          redirect: "error",
          credentials: "omit",
          signal: AbortSignal.timeout(15000),
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "Wordweave daily ledger check",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });
      } catch {
        // A transport failure can be retried, but is never evidence that
        // no previous preparation exists.
      }
      if (response?.ok) {
        try {
          return await response.json();
        } catch {
          throw new Error(
            `Invalid publisher history (${kind}). No new budget.`,
          );
        }
      }
      const retry =
        !response ||
        ([408, 500, 502, 503, 504].includes(response.status) &&
          !response.headers.has("retry-after") &&
          response.headers.get("x-ratelimit-remaining") !== "0");
      if (!delay || !retry) {
        const reason = response ? `HTTP ${response.status}` : "network failure";
        throw new Error(
          `Cannot verify prior publisher history (${kind}, ${reason}). No new budget.`,
        );
      }
      await pause(delay);
    }
  }
  return {
    async runs() {
      return runsSchema.parse(
        await get(
          "runs",
          "workflows/daily-reading.yml/runs?branch=main&per_page=100",
        ),
      );
    },
    async preparation(id: number, attempt: number) {
      const data = jobsSchema.parse(
        await get("jobs", `runs/${id}/attempts/${attempt}/jobs`),
      );
      if (data.jobs.length !== data.total_count)
        throw new Error("Incomplete publisher jobs. No new budget.");
      const steps = data.jobs
        .flatMap((j) => j.steps)
        .filter((s) => s.name === "Prepare and validate both articles");
      return steps.length === 1 ? steps[0].conclusion : null;
    },
  };
}

// Include the pre-split dual-purpose jobs. A release-only job cannot
// consume generation budget or supersede a preparation cache.
function mayPrepare(title: string) {
  return (
    title.startsWith("Prepare daily reading · ") ||
    (title.startsWith("Publish daily reading") &&
      !title.startsWith("Publish daily reading · release "))
  );
}

// This probe runs in the separate inspection workflow. It never restores
// a cache, reads a journal, sets a start mode or dispatches the publisher.
export async function inspectPublisherHistory(
  options: HistoryOptions & { date: string },
) {
  const date = publicationDate.parse(options.date);
  const history = publisherHistory(options);
  const { workflow_runs: runs } = await history.runs();
  const latest = runs.find(
    (r) =>
      mayPrepare(r.display_title) &&
      publicationDateForRun({
        runTitle: r.display_title,
        createdAt: r.created_at,
      }) === date,
  );
  if (!latest)
    throw new Error("Cannot locate the requested publisher in recent history.");
  const preparation = await history.preparation(latest.id, latest.run_attempt);
  return { date, runId: latest.id, attempt: latest.run_attempt, preparation };
}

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
  releaseOnly = false,
  ...options
}: HistoryOptions & {
  date: string;
  runId: number;
  attempt: number;
  cacheKey: string;
  hasJournal: boolean;
  articleCount: number;
  now?: Date;
  releaseOnly?: boolean;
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
    (releaseOnly ||
      articleCount ||
      attempt > 1 ||
      ![berlinPublicationDate(now), noonPublicationDate(now)].includes(date))
  )
    throw new Error(
      "Missing daily journal for an existing, retried or historical publication.",
    );

  const history = publisherHistory(options);
  const list = await history.runs();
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
        mayPrepare(r.display_title) &&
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
        mayPrepare(r.display_title) &&
        publicationDateForRun({
          runTitle: r.display_title,
          createdAt: r.created_at,
        }) === date,
    )
  )
    throw new Error(
      "Another publisher may still be updating the daily journal.",
    );
  if (!releaseOnly && attempt > 1)
    prior.push({ id: runId, attempt: attempt - 1, updated: now.toISOString() });
  for (const run of prior.sort((a, b) => b.updated.localeCompare(a.updated))) {
    const expected = `daily-editor-openai-v1-${date}-${run.id}-${run.attempt}`;
    if (cacheKey === expected) return "resume";
    if (
      (await history.preparation(run.id, run.attempt)) !== "skipped" ||
      run.attempt > 1
    )
      throw new Error(
        "Missing or stale daily journal after prior preparation. No new budget.",
      );
  }
  if (hasJournal)
    throw new Error("Restored cache cannot be linked to the prior publisher.");
  return "start";
}

async function main() {
  const date = publicationDate.parse(process.env.PUBLICATION_DATE);
  const token = process.env.GITHUB_TOKEN;
  if (process.argv[2] === "--history-only") {
    console.log(JSON.stringify(await inspectPublisherHistory({ date, token })));
    return;
  }
  if (process.argv.length !== 2)
    throw new Error("Unexpected ledger arguments.");
  const path = `.local/daily-publisher-openai/${date}/journal.json`;
  const hasJournal = existsSync(path);
  const articleCount =
    readPublishedDay(".local/daily-feed", date)?.edition.articles.length ?? 0;
  const mode = await dailyStartMode({
    date,
    token,
    runId: Number(process.env.GITHUB_RUN_ID),
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    cacheKey: process.env.CACHE_KEY ?? "",
    hasJournal,
    articleCount,
    releaseOnly: process.env.RELEASE_ONLY === "true",
  });
  const before = hasJournal ? readJournal(path).journal.attempts : 0;
  appendFileSync(
    process.env.GITHUB_OUTPUT!,
    `mode=${mode}\nbefore=${before}\n`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(
      error instanceof Error && error.name === "Error"
        ? error.message
        : "Ledger verification failed.",
    );
    process.exitCode = 1;
  });
}
