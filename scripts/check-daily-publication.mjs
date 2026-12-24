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

// This workflow runs without installing the publisher's Markdown or schema
// dependencies. Check the same approval thresholds and require real artifacts
// for all three levels, including historical editions from the old provider.
function hasReceipt(processing) {
  const ids = processing?.completionIds;
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.every((id) => typeof id === "string" && id.length > 0)
  );
}

function hasReviewedVersions(article) {
  const review = article.review?.result;
  return (
    review?.approved === true &&
    Array.isArray(review.issues) &&
    review.issues.length === 0 &&
    [review.fidelity, review.naturalness, review.learningValue].every(
      (score) => Number.isFinite(score) && score >= 4 && score <= 5,
    ) &&
    hasReceipt(article.review.processing) &&
    ["low", "medium", "high"].every((level) => {
      const version = article.versions?.[level];
      const paragraphs = version?.content?.paragraphs;
      return (
        Array.isArray(paragraphs) &&
        paragraphs.length > 0 &&
        hasReceipt(version.processing)
      );
    })
  );
}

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

/** Read the real public artifact, not the conclusion of a model/check-only job.
 * This checker makes no model requests and never dispatches generation. */
export async function checkDailyPublication({
  date,
  token,
  fetcher = fetch,
  now = new Date(),
}) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    throw new Error("Invalid publication date.");
  const request = async (path) => {
    const response = await fetcher(
      `https://api.github.com/repos/${repository}/${path}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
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
    return response.json();
  };
  const content = async (path) => {
    const file = await request(`contents/${path}?ref=daily-content`);
    if (file.encoding !== "base64" || typeof file.content !== "string")
      throw new Error(`Missing public file content: ${path}.`);
    return Buffer.from(file.content, "base64");
  };
  const index = JSON.parse((await content("index.json")).toString("utf8"));
  if (index.schemaVersion !== 1 || !Array.isArray(index.editions))
    throw new Error("Invalid daily index.");
  const entry = index.editions.find((entry) => entry.date === date);
  const latest =
    index.editions
      .map((entry) => entry.date)
      .filter((day) => day <= date)
      .sort()
      .at(-1) ?? "none";
  if (!entry) {
    if (
      [berlinPublicationDate(now), nightlyPublicationDate(now)].includes(date)
    ) {
      const runs = await request(
        "actions/workflows/daily-reading.yml/runs?per_page=20",
      );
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
  const bytes = await content(`editions/${date}.json`);
  if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256)
    throw new Error(
      "Published daily content does not match the manifest checksum.",
    );
  const edition = JSON.parse(bytes.toString("utf8"));
  if (
    edition?.date !== date ||
    !Array.isArray(edition.articles) ||
    ![1, 2].includes(edition.articles.length)
  )
    throw new Error(
      "The published edition is incomplete or has a different date.",
    );
  // Either slot can publish first. A second copy of it cannot complete the day.
  const remaining = new Set(
    [1, 2].map((slot) => `sample-daily-${date}-${slot}`),
  );
  for (const article of edition.articles) {
    if (!remaining.delete(article?.id))
      throw new Error(
        "The published edition is incomplete or has a different date. Invalid or duplicate article ID.",
      );
    if (!hasReviewedVersions(article))
      throw new Error(
        "The published edition is incomplete or has a different date. Expected three levels and a passing editorial review.",
      );
  }
  // A single approved article stays readable, but the daily target is two.
  if (edition.articles.length === 1)
    return {
      published: false,
      partial: true,
      articles: 1,
      date,
      latest,
      reason: `${date} 部分发布 (1/2) / Partial publication (1/2). 已上线一篇，另一篇尚未发布。`,
    };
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
      ? `${date} 发布完成 (2/2) / Both articles are available in the public feed.`
      : result.partial
        ? result.reason
        : result.pending
          ? `等待生成 / Waiting for publication: ${result.reason}\nRun: ${result.runUrl}`
          : `每日阅读未更新 / Daily reading not published: ${result.reason}\nInspect: https://github.com/${repository}/actions/workflows/daily-reading.yml`;
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## Daily publication check · ${date}\n\n${text}\n\nNo OpenAI calls or automatic spending recovery.\n`,
      );
    if (!result.published && !result.pending) {
      if (workflow)
        console.error(
          `::error title=${result.partial ? "每日阅读部分发布 (1/2)" : "每日阅读未发布"}::${result.reason}`,
        );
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
