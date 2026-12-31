import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import seed from "../src/content/daily-seed.json";
import { dailyEvidence, plannedRuns } from "../scripts/daily-evidence.mjs";

const date = "2026-12-27";
const now = new Date("2026-12-27T13:00:00Z");
const base = {
  id: 52035511997,
  run_attempt: 1,
  event: "schedule",
  head_branch: "main",
  head_sha: "1".repeat(40),
  display_title: "Publish daily reading · nightly (Europe/Berlin) 23:00",
  created_at: "2026-12-27T01:04:18Z",
  run_started_at: "2026-12-27T01:04:18Z",
  status: "completed",
  conclusion: "failure",
};
const articles = seed[0].articles.map((a, i) => ({
  ...a,
  id: "sample-daily-" + date + "-" + (i + 1),
}));
const older = "a".repeat(40),
  head = "b".repeat(40);
const file = (s: string) =>
  Response.json({
    encoding: "base64",
    content: Buffer.from(s).toString("base64"),
  });
function fixture(
  list: unknown[],
  {
    total = list.length,
    count = 2,
    bad = false,
    changed = false,
    unreadable = false,
    first = 1,
  } = {},
) {
  return vi.fn<typeof fetch>(async (url, init) => {
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.redirect).toBe("error");
    const { hostname, pathname, searchParams } = new URL(String(url));
    expect(hostname).toBe("api.github.com");
    const path = pathname.replace(/^\/repos\/Logic-syd\/wordweave\//, "");
    if (path === "actions/workflows/daily-reading.yml/runs")
      return Response.json({ total_count: total, workflow_runs: list });
    if (path === "actions/runs/52035511997/attempts/1/jobs")
      return Response.json({
        jobs: [
          {
            conclusion: "failure",
            steps: [
              {
                name: "Verify the previous daily ledger before starting or resuming",
                conclusion: "failure",
              },
            ],
          },
        ],
      });
    if (path === "commits/daily-content")
      return unreadable
        ? new Response("PRIVATE_TEXT", { status: 403 })
        : Response.json({ sha: head });
    const history =
      count === 0 ? [] : count === 1 || first === 2 ? [head] : [head, older];
    if (path === "commits")
      return Response.json(
        history.map((sha, i) => ({
          sha,
          commit: {
            committer: {
              date: i ? "2026-12-27T01:00:00Z" : "2026-12-27T02:00:00Z",
            },
          },
        })),
      );
    const ref = searchParams.get("ref");
    if (ref !== head && ref !== older) throw new Error("Unpinned input");
    const rows = structuredClone(articles.slice(0, ref === older ? 1 : count));
    if (ref === older && changed) rows[0].title += " changed";
    const text = JSON.stringify({ ...seed[0], date, articles: rows });
    const sha256 = bad
      ? "c".repeat(64)
      : createHash("sha256").update(text).digest("hex");
    if (path === "contents/index.json")
      return file(
        JSON.stringify({
          schemaVersion: 1,
          editions: count ? [{ date, sha256 }] : [],
        }),
      );
    if (path === "contents/editions/" + date + ".json") return file(text);
    throw new Error("Unexpected request");
  });
}

it("Q18 keeps planned times aligned with the actual Berlin workflow across DST and New Year", () => {
  const workflow = readFileSync(".github/workflows/daily-reading.yml", "utf8");
  const slots = [
    ...workflow.matchAll(
      /- cron: "(\d+) (\d+) \* \* \*"\s+timezone: "Europe\/Berlin"/g,
    ),
  ].map(([, m, h]) => h.padStart(2, "0") + ":" + m.padStart(2, "0"));
  expect(plannedRuns(date).map((p) => p.time)).toEqual(slots);
  expect(plannedRuns("2026-03-29").map((p) => p.plannedAt)).toEqual([
    "2026-03-28T12:00:00+01:00",
    "2026-03-29T00:00:00+01:00",
    "2026-03-29T05:17:00+02:00",
  ]);
  expect(plannedRuns("2026-10-25").map((p) => p.plannedAt.slice(-6))).toEqual([
    "+02:00",
    "+02:00",
    "+01:00",
  ]);
  expect(plannedRuns("2027-01-01")[0].plannedAt).toBe(
    "2026-12-31T12:00:00+01:00",
  );
});

it("Q18 separates late creation, queue delay and failed phase from publication, omitting access checks and other dates", async () => {
  const fetcher = fixture(
    [
      { ...base, id: 2, display_title: "Publish daily reading · 2026-12-26" },
      { ...base, id: 3, display_title: "Check OpenAI access · 2026-12-27" },
      {
        ...base,
        id: 4,
        display_title: "Publish daily reading · today (Europe/Berlin) 05:17",
        created_at: "2026-12-27T04:17:00Z",
        run_started_at: "2026-12-27T04:17:30Z",
        conclusion: "success",
      },
      base,
    ],
    { count: 0 },
  );
  const result = await dailyEvidence({
    date,
    now,
    fetcher,
    token: "PRIVATE_TEXT",
  });
  expect(result.workflow.observed).toMatchObject([
    {
      delaySeconds: 11058,
      queueSeconds: 0,
      failedPhase: "ledger",
      status: "failure",
      code: base.head_sha,
    },
    { delaySeconds: 0, queueSeconds: 30, status: "success" },
  ]);
  expect(result.workflow.slots.map((s) => s.state)).toEqual([
    "triggered",
    "not-observed",
    "triggered",
  ]);
  expect(result.publication).toMatchObject({
    state: "missing",
    articles: 0,
    history: "verified",
    commits: [],
  });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_TEXT");
});
it("Q18 reads both exact commits before confirming an append and never exposes drafts", async () => {
  const result = await dailyEvidence({ date, now, fetcher: fixture([]) });
  expect(result.publication).toMatchObject({
    head,
    state: "complete",
    articles: 2,
    history: "verified",
    commits: [
      { commit: older, articles: 1 },
      { commit: head, articles: 2 },
    ],
  });
  expect(JSON.stringify(result)).not.toContain(
    articles[0].sourceText.slice(0, 70),
  );
});
it("Q18 cannot verify an append when the first article was replaced", async () => {
  const result = await dailyEvidence({
    date,
    now,
    fetcher: fixture([], { changed: true }),
  });
  expect(result.publication).toMatchObject({
    state: "invalid",
    articles: 2,
    history: "invalid",
  });
  expect(result.publication).not.toHaveProperty("commits");
});
it("Q18 neither a manual run nor a successful run proves an automated trigger or a second article", async () => {
  const fetcher = fixture(
    [
      {
        ...base,
        event: "workflow_dispatch",
        display_title: "Publish daily reading · 2026-12-27",
        conclusion: "success",
      },
    ],
    { count: 1 },
  );
  const result = await dailyEvidence({ date, now, fetcher });
  expect(result.workflow.slots.map((s) => s.state)).toEqual([
    "not-observed",
    "not-observed",
    "not-observed",
  ]);
  expect(result.workflow.observed).toMatchObject([
    { event: "workflow_dispatch", delaySeconds: null },
  ]);
  expect(result.publication).toMatchObject({ state: "partial", articles: 1 });
});
it("Q18 handles two articles in one commit without inventing a first push", async () => {
  const result = await dailyEvidence({
    date,
    now,
    fetcher: fixture([], { first: 2 }),
  });
  expect(result.publication).toMatchObject({
    state: "complete",
    history: "verified",
    commits: [{ commit: head, articles: 2 }],
  });
});
it("Q18 distinguishes not due, missing, incomplete history and invalid content", async () => {
  const early = await dailyEvidence({
    date,
    now: new Date("2026-12-26T22:01:00Z"),
    fetcher: fixture([], { count: 0 }),
  });
  expect(early.workflow.slots.map((s) => s.state)).toEqual([
    "not-observed",
    "not-due",
    "not-due",
  ]);
  const broken = await dailyEvidence({
    date,
    now,
    fetcher: fixture([], { total: 101, bad: true }),
  });
  expect(broken.workflow.slots.map((s) => s.state)).toEqual([
    "unknown",
    "unknown",
    "unknown",
  ]);
  expect(broken.publication).toEqual({ state: "invalid" });
  const missing = await dailyEvidence({
    date,
    now,
    fetcher: fixture([{ id: 0 }], { unreadable: true }),
  });
  expect(missing.workflow.coverage).toBe("unknown");
  expect(missing.publication).toEqual({ state: "unknown" });
});
it("Q18 rejects invalid dates before any request", async () => {
  const fetcher = vi.fn();
  await expect(
    dailyEvidence({ date: "2026-02-31", now, fetcher }),
  ).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

it("Q21 records preparation, release and fallback as separate events for one reading day", async () => {
  const records = [
    [
      "Prepare daily reading · noon (Europe/Berlin) 12:00",
      "2026-12-26T11:02:00Z",
    ],
    [
      "Publish daily reading · release today (Europe/Berlin) 00:00",
      "2026-12-26T23:00:13Z",
    ],
    [
      "Publish daily reading · release today (Europe/Berlin) 05:17",
      "2026-12-27T04:18:00Z",
    ],
  ].map(([display_title, created_at], i) => ({
    ...base,
    display_title,
    created_at,
    run_started_at: created_at,
    id: i + 1,
    conclusion: "success",
  }));
  const result = await dailyEvidence({
    date,
    now,
    fetcher: fixture(records, { count: 0 }),
  });
  expect(result.workflow.observed.map((r) => r.delaySeconds)).toEqual([
    120, 13, 60,
  ]);
  expect(result.workflow.slots.map((s) => s.state)).toEqual([
    "triggered",
    "triggered",
    "triggered",
  ]);
  expect(result.publication.state).toBe("missing");
});
