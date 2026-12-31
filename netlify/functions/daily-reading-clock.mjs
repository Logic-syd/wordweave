import { dispatchDailyClock } from "../../scripts/daily-clock.mjs";

// Netlify Scheduled Functions are not public HTTP endpoints. Only production
// schedules run automatically; previews cannot spend the generation budget.
export default async function dailyReadingClock() {
  try {
    const result = await dispatchDailyClock({
      token: process.env.DAILY_CLOCK_GITHUB_TOKEN || "",
    });
    if (result.status === "unconfigured" && result.decision) {
      console.error(
        JSON.stringify({ event: "daily-reading-clock", ...result }),
      );
      return Response.json(result, { status: 503 });
    }
    console.log(JSON.stringify({ event: "daily-reading-clock", ...result }));
    return Response.json(result, {
      status: result.status === "dispatched" ? 202 : 200,
    });
  } catch (error) {
    const message =
      error instanceof Error &&
      error.message.startsWith("Daily clock dispatch failed:")
        ? error.message
        : "Daily clock dispatch failed.";
    console.error(message);
    return Response.json({ status: "failed", message }, { status: 502 });
  }
}

// UTC candidates for Berlin noon and midnight. The Berlin gate skips
// inactive hours and skips daytime readbacks of tomorrow's private edition.
export const config = { schedule: "0,20,55 10,11,22,23 * * *" };
