import { pathToFileURL } from "node:url";
import { nightlyPublicationDate } from "./daily-schedule.mjs";

const slots = [
  { minute: 0, workflow: "daily-reading.yml", purpose: "prepare" },
  { minute: 20, workflow: "daily-reading-health.yml", purpose: "verify" },
  { minute: 30, workflow: "daily-reading.yml", purpose: "resume" },
  { minute: 55, workflow: "daily-reading-health.yml", purpose: "verify" },
];

/** Netlify's clock is UTC. Two candidate hours plus this Berlin gate keep
 * 23:00 local through DST. Never accept dates or workflows from a web request. */
export function dailyClockDecision(now = new Date()) {
  if (!Number.isFinite(now.getTime()))
    throw new Error("Invalid daily clock time.");
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const part = (kind) => Number(parts.find((p) => p.type === kind).value);
  if (part("hour") !== 23) return null;
  const minutes = part("minute") + part("second") / 60;
  // Allow a short cold start; do not turn an hours-late invocation into a
  // publication for a different day. The next slot/native fallback can retry.
  const slot = slots.find((s) => minutes >= s.minute && minutes < s.minute + 5);
  return slot ? { ...slot, date: nightlyPublicationDate(now) } : null;
}

/** Only starts the existing workflow. A 204 acknowledges dispatch, not a
 * successful publication. Existing jobs enforce locks, budgets and reviews. */
export async function dispatchDailyClock({
  now = new Date(),
  token = "",
  fetcher = fetch,
  dryRun = false,
} = {}) {
  const decision = dailyClockDecision(now);
  if (dryRun) return { status: "dry_run", decision };
  if (!token.trim()) return { status: "unconfigured", decision };
  if (!decision) return { status: "outside_window" };
  let response;
  try {
    response = await fetcher(
      `https://api.github.com/repos/Logic-syd/wordweave/actions/workflows/${decision.workflow}/dispatches`,
      {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(8000),
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
          "User-Agent": "Wordweave-independent-daily-clock",
        },
        body: JSON.stringify({ ref: "main", inputs: { date: decision.date } }),
      },
    );
  } catch {
    // Transport errors can contain private headers; do not log the original.
    throw new Error("Daily clock dispatch failed: network error or timeout.");
  }
  if (response.status !== 204)
    throw new Error(`Daily clock dispatch failed: HTTP ${response.status}.`);
  return { status: "dispatched", ...decision };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const index = process.argv.indexOf("--at");
  const result = await dispatchDailyClock({
    now: index < 0 ? new Date() : new Date(process.argv[index + 1]),
    token:
      process.env.DAILY_CLOCK_GITHUB_TOKEN ||
      process.env.WORDWEAVE_GITHUB_TOKEN ||
      "",
    // Read-only by default, even with credentials in the environment.
    dryRun: !process.argv.includes("--dispatch"),
  });
  console.log(JSON.stringify(result));
  if (result.status === "unconfigured") process.exitCode = 1;
}
