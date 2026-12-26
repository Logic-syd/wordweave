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

// UTC: winter uses 22, summer uses 21. The core skips the other hour and
// always sends an explicit next-morning date to GitHub, including checks.
export const config = { schedule: "0,20,30,55 21,22 * * *" };
