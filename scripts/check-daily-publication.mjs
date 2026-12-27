import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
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
    ids.every((id) => typeof id === "string" && id.trim().length > 0)
  );
}

function hasReviewedVersions(article) {
  const review = article.review?.result;
  return (
    typeof article.sourceText === "string" &&
    article.sourceText.trim().length > 0 &&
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
        paragraphs.every(
          (p) =>
            typeof p?.id === "string" &&
            p.id.length > 0 &&
            p.translationStatus !== "refused" &&
            Array.isArray(p.segments) &&
            p.segments.length > 0 &&
            p.segments.every((s) => typeof s?.text === "string"),
        ) &&
        paragraphs.some((p) =>
          p.segments.some((s) => s.text.trim().length > 0),
        ) &&
        hasReceipt(version.processing)
      );
    })
  );
}

function matchesPublisher(run, date, now) {
  const title = run.display_title ?? run.name ?? "";
  if (
    !title.startsWith("Publish daily reading") ||
    (run.head_branch && run.head_branch !== "main") ||
    (run.event && !["schedule", "workflow_dispatch"].includes(run.event)) ||
    !Number.isSafeInteger(run.id) ||
    run.id < 1 ||
    !Number.isFinite(Date.parse(run.created_at)) ||
    Date.parse(run.created_at) > now.getTime()
  )
    return false;
  return (
    publicationDateForRun({
      runTitle: title,
      createdAt: run.created_at,
      now,
    }) === date
  );
}

/** Only an active publisher for the same edition can explain a pending day.
 * Ignore key-only checks and keep stale runs visible as a failure. */
export function activeDailyGeneration(runs, date, now) {
  return runs.find((run) => {
    if (
      !matchesPublisher(run, date, now) ||
      !["queued", "in_progress", "requested", "pending", "waiting"].includes(
        run.status,
      )
    )
      return false;
    const elapsed =
      now.getTime() - Date.parse(run.run_started_at || run.created_at);
    return elapsed >= 0 && elapsed < 30 * 60_000;
  });
}

async function publicationHistory(request, date, now) {
  const unknown = {
    publisherStatus: "unknown",
    description: "触发记录无法核实。",
  };
  if (![berlinPublicationDate(now), nightlyPublicationDate(now)].includes(date))
    return unknown;
  try {
    // Query the relevant window instead of the full workflow history. Once the
    // repository has >100 total runs, an unfiltered first page proves no gap.
    const since = new Date(Date.parse(date + "T00:00:00Z") - 2 * 86400000)
      .toISOString()
      .slice(0, 10);
    const { workflow_runs: runs, total_count } = await request(
      "actions/workflows/daily-reading.yml/runs?branch=main&per_page=100&created=" +
        encodeURIComponent(">=" + since),
    );
    if (!Array.isArray(runs)) return unknown;
    const active = activeDailyGeneration(runs, date, now);
    const recent =
      active ??
      runs
        .filter((run) => matchesPublisher(run, date, now))
        .sort(
          (a, b) =>
            Date.parse(b.run_started_at || b.created_at) -
            Date.parse(a.run_started_at || a.created_at),
        )[0];
    if (!recent) {
      if (
        total_count !== runs.length ||
        runs.some(
          (run) =>
            typeof run?.display_title !== "string" ||
            !run.display_title.trim() ||
            !Number.isSafeInteger(run.id) ||
            run.id <= 0 ||
            !Number.isFinite(Date.parse(run.created_at)) ||
            Date.parse(run.created_at) > now.getTime(),
        )
      )
        return unknown;
      return {
        publisherStatus: "untriggered",
        description: "截至本次检查未发现目标日期的发布运行。",
      };
    }
    const link = {
      runUrl: `https://github.com/${repository}/actions/runs/${recent.id}`,
    };
    if (active)
      return {
        ...link,
        publisherStatus: "active",
        pending: true,
        description: "发布任务仍在运行或排队。",
      };
    if (recent.status !== "completed")
      return {
        ...link,
        publisherStatus: "stale",
        description: "发布任务已超过正常等待时间。",
      };
    if (recent.conclusion === "success")
      return {
        ...link,
        publisherStatus: "completed",
        description: "发布任务已结束，公开成品尚未齐全。",
      };
    if (recent.conclusion === "cancelled" || recent.conclusion === "skipped")
      return {
        ...link,
        publisherStatus: "cancelled",
        description: "发布任务已取消或跳过。",
      };
    if (
      !["failure", "timed_out", "startup_failure", "action_required"].includes(
        recent.conclusion,
      )
    )
      return unknown;
    return {
      ...link,
      publisherStatus: "failed",
      description: "已触发，最近一次发布运行失败。",
    };
  } catch {
    // An unavailable Actions history cannot erase a verified 1/2 or prove a missed trigger.
    return unknown;
  }
}

// A single bounded retry for read-only observation. Only retry a 429 when
// GitHub explicitly permits a short wait. Never shorten a longer cool-down.
function retryDelay(response) {
  if (!response) return 1000;
  if (
    ![408, 429, 500, 502, 503, 504].includes(response.status) ||
    response.headers.get("x-ratelimit-remaining") === "0"
  )
    return 0;
  const seconds = response.headers.get("retry-after");
  if (seconds !== null)
    return /^[1-5]$/.test(seconds) ? Number(seconds) * 1000 : 0;
  return response.status === 429 ? 0 : 1000;
}

export function publicationReader({ token, fetcher = fetch, pause = wait }) {
  return async (path) => {
    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await fetcher(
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
      } catch {
        // Avoid exposing response bodies, headers or transport errors.
      }
      if (response?.ok) return response.json();
      const delay = attempt === 0 && retryDelay(response);
      if (!delay) {
        const reason = response ? `HTTP ${response.status}` : "network failure";
        throw new Error(`Could not check daily publication: ${reason}.`);
      }
      await pause(delay);
    }
  };
}

/** Read the real public artifact, not the conclusion of a model/check-only job.
 * This checker makes no model requests and never dispatches generation. */
export async function checkDailyPublication({
  date,
  token,
  fetcher = fetch,
  pause = wait,
  now = new Date(),
  ref = "daily-content",
}) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    throw new Error("Invalid publication date.");
  if (ref !== "daily-content" && !/^[a-f0-9]{40}$/.test(ref))
    throw new Error("Invalid content revision.");
  const request = publicationReader({ token, fetcher, pause });
  // Historical commit snapshots cannot be explained by currently active jobs.
  const historyForDate = () =>
    ref === "daily-content"
      ? publicationHistory(request, date, now)
      : {
          publisherStatus: "unknown",
          description: "固定提交快照。",
          pending: false,
        };
  const content = async (path) => {
    const file = await request(`contents/${path}?ref=${ref}`);
    if (file.encoding !== "base64" || typeof file.content !== "string")
      throw new Error(`Missing public file content: ${path}.`);
    return Buffer.from(file.content, "base64");
  };
  const manifest = async () => {
    const index = JSON.parse((await content("index.json")).toString("utf8"));
    if (index.schemaVersion !== 1 || !Array.isArray(index.editions))
      throw new Error("Invalid daily index.");
    const entries = index.editions.filter((item) => item.date === date);
    if (entries.length > 1)
      throw new Error("Invalid duplicate daily index rows.");
    const latest =
      index.editions
        .map((item) => item.date)
        .filter((day) => day <= date)
        .sort()
        .at(-1) ?? "none";
    return { entry: entries[0], latest };
  };
  const { entry, latest } = await manifest();
  if (!entry) {
    const history = await historyForDate();
    return {
      published: false,
      articles: 0,
      date,
      latest,
      ...history,
      reason: history.pending
        ? `${date} is still being prepared by an active publication run; no edition is published yet.`
        : `${date} has not been published. Latest available edition: ${latest}. ${history.description}`,
    };
  }
  const bytes = await content(`editions/${date}.json`);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== entry.sha256) {
    // A one-to-two append may land between these two reads. Require the exact
    // observed bytes in a fresh manifest; never accept an unchanged bad hash.
    const refreshed = await manifest();
    if (refreshed.entry?.sha256 !== checksum)
      throw new Error(
        "Published daily content does not match the manifest checksum.",
      );
  }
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
  // The verifier can compare the first article across two pinned revisions
  // without returning the article text. Either slot can arrive first.
  const firstArticleHash = createHash("sha256")
    .update(JSON.stringify(edition.articles[0]))
    .digest("hex");
  // A single approved article stays readable, but the daily target is two.
  if (edition.articles.length === 1) {
    const history = await historyForDate();
    return {
      ...history,
      published: false,
      partial: true,
      articles: 1,
      firstArticleHash,
      sha256: checksum,
      date,
      latest,
      reason: `${date} 部分发布 (1/2) / Partial publication (1/2). 已上线一篇，${history.pending ? "另一篇正在处理，尚未完成。" : "另一篇尚未发布。"} ${history.description}`,
    };
  }
  if (edition.articles[0].sourceText === edition.articles[1].sourceText)
    throw new Error(
      "The published edition is incomplete or has a different date. Duplicate source text.",
    );
  return {
    published: true,
    date,
    articles: edition.articles.length,
    firstArticleHash,
    latest,
    sha256: checksum,
  };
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
    console.log(`[daily-health] target=${date}`);
    const result = await checkDailyPublication({
      date,
      token: process.env.GITHUB_TOKEN,
    });
    if (result.publisherStatus)
      console.log(`[daily-health] publisher=${result.publisherStatus}`);
    console.log(
      "[daily-health] readback",
      JSON.stringify({
        date,
        articles: result.articles,
        sha256: result.sha256,
        checkedAt: new Date().toISOString(),
      }),
    );
    const text =
      (result.published
        ? `${date} 发布完成 (2/2) / Both articles are available in the public feed.`
        : result.partial
          ? result.reason
          : result.pending
            ? `等待生成 / Waiting for publication: ${result.reason}`
            : `每日阅读未更新 / Daily reading not published: ${result.reason}\nInspect: https://github.com/${repository}/actions/workflows/daily-reading.yml`) +
      (result.runUrl ? `\nRun: ${result.runUrl}` : "");
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## Daily publication check · ${date}\n\n${text}\n\nNo OpenAI calls or automatic spending recovery.\n`,
      );
    if (!result.published && (!result.pending || result.partial)) {
      if (workflow)
        console.error(
          `::${result.pending ? "notice" : "error"} title=${result.partial ? "每日阅读部分发布 (1/2)" : "每日阅读未发布"}::${result.reason}`,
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
