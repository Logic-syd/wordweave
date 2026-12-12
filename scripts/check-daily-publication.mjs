import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  berlinPublicationDate,
  nightlyPublicationDate,
  publicationDateForRun,
} from "./daily-schedule.mjs";
export { berlinPublicationDate } from "./daily-schedule.mjs";

const repository = "Logic-syd/wordweave";
// Match the reader's limits without installing application dependencies in CI.
const maxEditionBytes = 3 * 1024 * 1024;
const maxIndexBytes = 512000;

/** A missing edition is pending while its own bounded publisher is active.
 * Key-only checks, another date, finished jobs and stale runs cannot suppress
 * a genuine missing-edition alert. */
export function activeDailyGeneration(runs, date, now) {
  return runs.find((run) => {
    const title = run.display_title ?? run.name ?? "";
    if (!title.startsWith("Publish daily reading")) return false;
    if (
      !["queued", "in_progress", "requested", "pending", "waiting"].includes(
        run.status,
      )
    )
      return false;
    const created = new Date(run.created_at);
    if (!Number.isFinite(created.getTime())) return false;
    const target = publicationDateForRun({
      runTitle: title,
      createdAt: run.created_at,
      now,
    });
    const elapsed =
      now.getTime() - Date.parse(run.run_started_at || run.created_at);
    return target === date && elapsed >= 0 && elapsed < 30 * 60_000;
  });
}

function githubRequest(token, fetcher) {
  return async (path, mediaType = "application/vnd.github+json") => {
    const response = await fetcher(
      `https://api.github.com/repos/${repository}/${path}`,
      {
        headers: {
          Accept: mediaType,
          "User-Agent": "Wordweave publication monitor",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!response.ok)
      throw new Error(
        `Could not check daily publication: HTTP ${response.status}.`,
      );
    return response;
  };
}

/** Download and verify the exact bytes for both the publisher and monitor.
 * The publisher additionally validates the full edition with installed dependencies. */
export async function downloadDailyPublication({
  date,
  token,
  fetcher = fetch,
}) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    throw new Error("Invalid publication date.");
  const request = githubRequest(token, fetcher);
  const content = async (path, maximum) => {
    const endpoint = `contents/${path}?ref=daily-content`;
    const metadata = await request(
      endpoint,
      "application/vnd.github.object+json",
    );
    const file = await metadata.json();
    if (file.size > maximum)
      throw new Error("Published file exceeds the reader's size limit.");
    if (file.encoding === "base64" && typeof file.content === "string") {
      const bytes = Buffer.from(file.content, "base64");
      if (bytes.length > maximum)
        throw new Error("Published file exceeds the reader's size limit.");
      return bytes;
    }
    // Above 1 MiB GitHub omits inline content. Keep the token on the same
    // fixed API endpoint, never a download_url supplied by the response.
    if (
      file.encoding !== "none" ||
      !Number.isSafeInteger(file.size) ||
      file.size <= 0
    )
      throw new Error(`Missing public file content: ${path}.`);
    const { body } = await request(endpoint, "application/vnd.github.raw+json");
    if (!body) throw new Error(`Missing public file content: ${path}.`);
    const chunks = [];
    let size = 0;
    for await (const chunk of body) {
      size += chunk.length;
      if (size > maximum)
        throw new Error("Published file exceeds the reader's size limit.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const index = JSON.parse(
    decoder.decode(await content("index.json", maxIndexBytes)),
  );
  if (index.schemaVersion !== 1 || !Array.isArray(index.editions))
    throw new Error("Invalid daily index.");
  const entry = index.editions.find((entry) => entry.date === date);
  if (!entry) return { index, edition: null, sha256: null };
  const bytes = await content(`editions/${date}.json`, maxEditionBytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== entry.sha256)
    throw new Error(
      "Published daily content does not match the manifest checksum.",
    );
  const edition = JSON.parse(decoder.decode(bytes));
  if (![1, 2].includes(edition?.schemaVersion))
    throw new Error("Invalid daily edition schema version.");
  if (
    edition.date !== date ||
    !Array.isArray(edition.articles) ||
    ![1, 2].includes(edition.articles.length)
  )
    throw new Error(
      "The published edition is incomplete or has a different date.",
    );
  return { index, edition, sha256 };
}

/** Read the real public artifact, not the conclusion of a model/check-only job.
 * This checker makes no model requests and never dispatches generation. */
export async function checkDailyPublication({
  date,
  token,
  fetcher = fetch,
  now = new Date(),
}) {
  const { index, edition } = await downloadDailyPublication({
    date,
    token,
    fetcher,
  });
  const latest =
    index.editions
      .map((entry) => entry.date)
      .filter((day) => day <= date)
      .sort()
      .at(-1) ?? "none";
  if (!edition) {
    if (
      [berlinPublicationDate(now), nightlyPublicationDate(now)].includes(date)
    ) {
      const request = githubRequest(token, fetcher);
      const runList = await request(
        "actions/workflows/daily-reading.yml/runs?per_page=20",
      );
      const runs = await runList.json();
      if (!Array.isArray(runs.workflow_runs))
        throw new Error("Invalid daily publisher run list.");
      const active = activeDailyGeneration(runs.workflow_runs, date, now);
      if (active)
        return {
          published: false,
          pending: true,
          date,
          latest,
          runUrl: `https://github.com/${repository}/actions/runs/${active.id}`,
          reason: `${date} is still being prepared by an active publication run; no edition is published yet.`,
        };
    }
    return {
      published: false,
      date,
      latest,
      reason: `${date} has not been published. Latest available edition: ${latest}.`,
    };
  }
  return { published: true, date, articles: edition.articles.length, latest };
}

async function main() {
  const workflow = process.env.GITHUB_WORKFLOW;
  try {
    const date = publicationDateForRun({
      requestedDate: process.env.PUBLICATION_DATE,
      runTitle: process.env.PUBLISHER_RUN_TITLE,
      createdAt: process.env.PUBLISHER_RUN_CREATED_AT,
      eventName: process.env.GITHUB_EVENT_NAME,
      schedule: process.env.SCHEDULE_CRON,
    });
    const result = await checkDailyPublication({
      date,
      token: process.env.GITHUB_TOKEN,
    });
    const text = result.published
      ? `${date}: ${result.articles} validated articles are available in the public feed.`
      : result.pending
        ? `等待生成 / Waiting for publication: ${result.reason}\nRun: ${result.runUrl}`
        : `每日阅读未更新 / Daily reading not published: ${result.reason}\nInspect: https://github.com/${repository}/actions/workflows/daily-reading.yml`;
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## Daily publication check · ${date}\n\n${text}\n\nNo DeepSeek calls or automatic spending recovery.\n`,
      );
    if (!result.published && !result.pending) {
      if (workflow)
        console.error(`::error title=每日阅读未发布::${result.reason}`);
      process.exitCode = 1;
    }
  } catch (error) {
    // Transport errors may contain private request details; report only our
    // fixed error descriptions, never response bodies or credential headers.
    const message =
      error instanceof Error &&
      /^(Invalid|Missing|Could not|Published|The published)/.test(error.message)
        ? error.message
        : "Could not verify today's public edition. Check the publication workflow.";
    console.error(message);
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
