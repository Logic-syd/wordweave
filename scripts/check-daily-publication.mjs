import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repository = "Logic-syd/wordweave";
export function berlinPublicationDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"]
    .map((type) => parts.find((p) => p.type === type).value)
    .join("-");
}

/** Read the real public artifact, not the conclusion of a model/check-only job.
 * This checker makes no model requests and never dispatches generation. */
export async function checkDailyPublication({ date, token, fetcher = fetch }) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    throw new Error("Invalid publication date.");
  const content = async (path) => {
    const response = await fetcher(
      `https://api.github.com/repos/${repository}/contents/${path}?ref=daily-content`,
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
        `Could not check the published ${path}: HTTP ${response.status}.`,
      );
    const file = await response.json();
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
  if (!entry)
    return {
      published: false,
      date,
      latest,
      reason: `${date} has not been published. Latest available edition: ${latest}.`,
    };
  const bytes = await content(`editions/${date}.json`);
  if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256)
    throw new Error(
      "Published daily content does not match the manifest checksum.",
    );
  const edition = JSON.parse(bytes.toString("utf8"));
  if (
    edition.date !== date ||
    !Array.isArray(edition.articles) ||
    ![1, 2].includes(edition.articles.length)
  )
    throw new Error(
      "The published edition is incomplete or has a different date.",
    );
  return { published: true, date, articles: edition.articles.length, latest };
}

async function main() {
  const date = process.env.PUBLICATION_DATE || berlinPublicationDate();
  const workflow = process.env.GITHUB_WORKFLOW;
  try {
    const result = await checkDailyPublication({
      date,
      token: process.env.GITHUB_TOKEN,
    });
    const text = result.published
      ? `${date}: ${result.articles} validated articles are available in the public feed.`
      : `每日阅读未更新 / Daily reading not published: ${result.reason}\nInspect: https://github.com/${repository}/actions/workflows/daily-reading.yml`;
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## Daily publication check · ${date}\n\n${text}\n\nNo DeepSeek calls or automatic spending recovery.\n`,
      );
    if (!result.published) {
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
