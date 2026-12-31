// Read-only evidence for a Berlin edition. No job logs, journal, Git writes,
// workflow dispatches or model clients. Commit time and read time are distinct.
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  checkDailyPublication,
  publicationReader,
} from "./check-daily-publication.mjs";
import { publicationDateForRun } from "./daily-schedule.mjs";
import { publisherFailurePhase } from "./daily-bugs.mjs";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const instant = z.iso.datetime();
const runs = z.object({
  total_count: z.int().nonnegative(),
  workflow_runs: z.array(
    z.object({
      id: z.int().positive(),
      run_attempt: z.int().positive(),
      head_branch: z.literal("main"),
      head_sha: sha,
      event: z.enum(["schedule", "workflow_dispatch"]),
      display_title: z.string().min(1),
      created_at: instant,
      run_started_at: instant.nullable(),
      status: z.enum([
        "completed",
        "in_progress",
        "queued",
        "requested",
        "waiting",
        "pending",
      ]),
      conclusion: z
        .enum([
          "success",
          "failure",
          "cancelled",
          "skipped",
          "timed_out",
          "startup_failure",
          "action_required",
          "neutral",
          "stale",
        ])
        .nullable(),
    }),
  ),
});
const revisions = z
  .array(
    z.object({
      sha,
      commit: z.object({ committer: z.object({ date: instant }) }),
    }),
  )
  .max(2);

const yesterday = (date) =>
  new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);

// Both supported evening and morning slots are outside the DST change hour.
// Get each slot's own offset: a night spanning a clock change uses two.
export function plannedRuns(date, legacy = false) {
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    timeZoneName: "longOffset",
  });
  const times = legacy
    ? ["23:00", "23:30", "05:17"]
    : ["12:00", "00:00", "05:17"];
  return times.map((time) => {
    const day =
      time === "12:00" || time.startsWith("23") ? yesterday(date) : date;
    const wall = day + "T" + time + ":00";
    const offset = local
      .formatToParts(new Date(wall + "Z"))
      .find((p) => p.type === "timeZoneName").value;
    return { time, plannedAt: wall + offset.slice(3) };
  });
}

async function publishers(date, now, get) {
  let plan = plannedRuns(date);
  const window = yesterday(date) + ".." + date;
  let coverage = "unknown";
  const observed = [];
  try {
    const list = runs.parse(
      await get(
        "actions/workflows/daily-reading.yml/runs?branch=main&per_page=100&created=" +
          window,
      ),
    );
    coverage =
      list.total_count === list.workflow_runs.length ? "complete" : "truncated";
    const related = list.workflow_runs.filter(
      (r) =>
        publicationDateForRun({
          runTitle: r.display_title,
          createdAt: r.created_at,
        }) === date,
    );
    if (
      related.some((r) =>
        r.display_title.includes("nightly (Europe/Berlin)"),
      ) &&
      !related.some(
        (r) =>
          r.display_title.startsWith("Prepare daily reading · ") ||
          r.display_title.startsWith("Publish daily reading · release "),
      )
    )
      plan = plannedRuns(date, true);
    for (const run of list.workflow_runs) {
      const title = run.display_title;
      if (title.startsWith("Check OpenAI access")) continue;
      if (
        !/^(Prepare|Publish) daily reading · /.test(title) ||
        Date.parse(run.created_at) > now.getTime()
      ) {
        coverage = "unknown";
        continue;
      }
      if (
        publicationDateForRun({
          runTitle: title,
          createdAt: run.created_at,
        }) !== date
      )
        continue;
      const slot =
        run.event === "schedule"
          ? plan.find((p) => title.endsWith(" " + p.time))
          : undefined;
      let failedPhase;
      if (
        ["failure", "timed_out", "startup_failure"].includes(run.conclusion)
      ) {
        try {
          const jobs = await get(
            "actions/runs/" + run.id + "/attempts/" + run.run_attempt + "/jobs",
          );
          failedPhase = publisherFailurePhase(
            jobs.jobs.find((job) =>
              ["failure", "timed_out"].includes(job.conclusion),
            ),
          );
        } catch {
          failedPhase = "unknown";
        }
      }
      observed.push({
        id: run.id,
        attempt: run.run_attempt,
        event: run.event,
        code: run.head_sha,
        plannedAt: slot?.plannedAt,
        createdAt: run.created_at,
        startedAt: run.run_started_at,
        delaySeconds: slot
          ? (Date.parse(run.created_at) - Date.parse(slot.plannedAt)) / 1000
          : null,
        queueSeconds:
          run.run_started_at && run.run_attempt === 1
            ? (Date.parse(run.run_started_at) - Date.parse(run.created_at)) /
              1000
            : null,
        status: run.conclusion ?? run.status,
        failedPhase,
      });
    }
  } catch {
    coverage = "unknown";
  }
  observed.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const unknown =
    coverage !== "complete" ||
    observed.some((run) => run.event === "schedule" && !run.plannedAt);
  const slots = plan.map(({ plannedAt }) => ({
    plannedAt,
    state: observed.some((run) => run.plannedAt === plannedAt)
      ? "triggered"
      : Date.parse(plannedAt) > now.getTime()
        ? "not-due"
        : unknown
          ? "unknown"
          : "not-observed",
  }));
  return { window, coverage, slots, observed };
}

// Each accepted day has either one content commit or a one-to-two append.
// If older history can't be verified, keep the current read and omit timings.
async function publication(date, get, options) {
  const head = sha.parse((await get("commits/daily-content")).sha);
  const read = (ref) => checkDailyPublication({ ...options, date, ref });
  const current = await read(head);
  const result = {
    head,
    checkedAt: new Date().toISOString(),
    state: current.published
      ? "complete"
      : current.partial
        ? "partial"
        : "missing",
    articles: current.articles,
    sha256: current.sha256,
  };
  try {
    const changes = revisions.parse(
      await get(
        "commits?sha=" + head + "&path=editions/" + date + ".json&per_page=3",
      ),
    );
    const commits = [];
    for (const change of changes.reverse()) {
      const snapshot = change.sha === head ? current : await read(change.sha);
      if (
        !snapshot.articles ||
        snapshot.firstArticleHash !== current.firstArticleHash ||
        snapshot.articles <= (commits.at(-1)?.articles ?? 0)
      )
        return { ...result, state: "invalid", history: "invalid" };
      commits.push({
        commit: change.sha,
        committedAt: change.commit.committer.date,
        articles: snapshot.articles,
        sha256: snapshot.sha256,
      });
    }
    if (commits.at(-1)?.sha256 !== current.sha256)
      return { ...result, state: "invalid", history: "invalid" };
    return { ...result, history: "verified", commits };
  } catch {
    return { ...result, history: "unknown" };
  }
}

export async function dailyEvidence({
  date,
  token = "",
  fetcher = fetch,
  now = new Date(),
}) {
  if (!date) throw new Error("Missing date.");
  publicationDateForRun({ requestedDate: date });
  const options = { token, fetcher, now };
  const get = publicationReader(options);
  const workflow = await publishers(date, now, get);
  try {
    return {
      date,
      workflow,
      publication: await publication(date, get, options),
    };
  } catch (error) {
    // Don't report a corrupt edition as zero articles, or a failed API call
    // as a missed schedule. No transport details enter the result.
    const invalid =
      error instanceof Error &&
      /^(Published daily content|The published edition|Invalid (duplicate )?daily index)/.test(
        error.message,
      );
    return {
      date,
      workflow,
      publication: { state: invalid ? "invalid" : "unknown" },
    };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length !== 3) throw new Error("Arguments");
    const result = await dailyEvidence({
      date: process.argv[2],
      token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
    });
    console.log(JSON.stringify(result, null, 2));
    if (
      result.publication.state !== "complete" ||
      result.publication.history !== "verified" ||
      result.workflow.coverage !== "complete" ||
      result.workflow.slots.some((slot) =>
        ["unknown", "not-observed"].includes(slot.state),
      )
    )
      process.exitCode = 2;
  } catch {
    console.error("Expected one valid Berlin publication date (YYYY-MM-DD).");
    process.exitCode = 1;
  }
}
