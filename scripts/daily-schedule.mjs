import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function berlinPublicationDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"]
    .map((type) => parts.find((part) => part.type === type).value)
    .join("-");
}

/** Prepare the coming morning's edition. A 23:00/23:30 run delayed past
 * midnight must keep that edition's date, rather than skipping another day. */
export function nightlyPublicationDate(now = new Date()) {
  return editionAfterSlot(now, 23);
}

export function noonPublicationDate(now = new Date()) {
  return editionAfterSlot(now, 12);
}

function editionAfterSlot(now, startHour) {
  const day = berlinPublicationDate(now);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  if (hour < startHour) return day;
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function publicationDateForRun({
  requestedDate = "",
  eventName = "",
  schedule = "",
  runTitle = "",
  createdAt = "",
  now = new Date(),
} = {}) {
  const explicit =
    requestedDate || runTitle.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (explicit) {
    const parsed = new Date(`${explicit}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(explicit) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== explicit
    )
      throw new Error("Invalid publication date.");
    return explicit;
  }
  const anchor = createdAt ? new Date(createdAt) : now;
  if (!Number.isFinite(anchor.getTime()))
    throw new Error("Invalid workflow creation date.");
  if (
    runTitle.includes("noon (Europe/Berlin)") ||
    (eventName === "schedule" &&
      ["0 12 * * *", "0 15 * * *"].includes(schedule))
  )
    return noonPublicationDate(anchor);
  const nightly =
    runTitle.includes("nightly (Europe/Berlin)") ||
    (eventName === "schedule" && /^\S+ 23 \* \* \*$/.test(schedule));
  return nightly
    ? nightlyPublicationDate(anchor)
    : berlinPublicationDate(anchor);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const date = publicationDateForRun({
    requestedDate: process.env.REQUESTED_DATE,
    eventName: process.env.GITHUB_EVENT_NAME,
    schedule: process.env.SCHEDULE_CRON,
    createdAt: process.env.RUN_CREATED_AT,
    runTitle: process.env.RUN_TITLE,
  });
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `value=${date}\n`);
  console.log(`[daily-health] target=${date}`);
}
