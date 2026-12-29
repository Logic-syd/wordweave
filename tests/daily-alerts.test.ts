import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { reportFailure } from "../scripts/daily-bugs.mjs";

const repo = { owner: "Logic-syd", repo: "wordweave" };
const bot = { login: "github-actions[bot]" };
const nightly = {
  head_branch: "main",
  event: "schedule",
  conclusion: "failure",
  run_attempt: 1,
  path: ".github/workflows/daily-reading.yml",
  created_at: "2026-12-26T22:04:00Z",
  display_title: "Publish daily reading · nightly (Europe/Berlin) 23:00",
};
const morning = {
  ...nightly,
  created_at: "2026-12-27T11:08:25Z",
  display_title: "Publish daily reading · today (Europe/Berlin) 05:17",
};
const health = {
  ...morning,
  path: ".github/workflows/daily-reading-health.yml",
  display_title: "Check daily reading publication",
};

type Item = {
  state?: string;
  number?: number;
  user: { login: string };
  body: string;
};
function tracker() {
  const tickets: Item[] = [],
    notes: Item[] = [];
  const issues = {
    listForRepo: vi.fn(),
    listComments: vi.fn(),
    create: vi.fn(async ({ body }: { body: string }) => {
      const row = {
        body,
        user: bot,
        number: tickets.length + 1,
        state: "open",
      };
      tickets.push(row);
      return { data: row };
    }),
    createComment: vi.fn(async ({ body }: { body: string }) =>
      notes.push({ body, user: bot }),
    ),
    update: vi.fn(async () => {
      tickets[0].state = "open";
    }),
  };
  async function report(
    id: number,
    run = nightly,
    log = "editorial repair limit",
    step = "Prepare and validate both articles",
  ) {
    const actions = {
      getWorkflowRun: async () => ({ data: run }),
      listJobsForWorkflowRunAttempt: async () => ({
        data: {
          jobs: [
            {
              id,
              conclusion: "failure",
              steps: [{ name: step, conclusion: "failure" }],
            },
          ],
        },
      }),
      downloadJobLogsForWorkflowRun: async () => ({ data: Buffer.from(log) }),
    };
    await reportFailure(
      {
        rest: { actions, issues },
        paginate: async (fn: unknown) =>
          fn === issues.listForRepo ? tickets : notes,
      },
      repo,
      String(id),
      "",
    );
  }
  return { tickets, notes, report, issues };
}
const partial = (status: string) =>
  "2026-12-27T02:01:36.1234567Z [daily-health] target=2026-12-27\n[daily-health] publisher=" +
  status +
  "\nPartial publication (1/2)\nPRIVATE_TEXT";

it("Q16 uses only the emitted publication result when Actions echoes the entire report script", async () => {
  const { tickets, report } = tracker();
  const step = "Report the actual publication date and usage";
  const workflow = readFileSync(".github/workflows/daily-reading.yml", "utf8");
  const echo = workflow.slice(workflow.indexOf(step));
  // The runner prints every alternative, even when nothing was confirmed.
  const status = (prefix: string) => {
    const line = echo.split("\n").find((s) => s.includes("'" + prefix))!;
    return "2026-12-27T02:01:36.1234567Z " + line.split("'")[1];
  };
  const missing = status("本次未确认发布");
  const one = status("部分发布 (1/2)");
  await report(50, morning, echo + "\n" + missing, step);
  expect(tickets[0].body).toContain("daily-bug:delivery");
  await report(51, morning, echo + "\n" + one, step);
  expect(tickets[1].body).toContain("daily-bug:publication-partial");
  const ambiguous = tracker();
  await ambiguous.report(52, morning, echo + "\n" + one + "\n" + missing, step);
  expect(ambiguous.tickets[0].body).toContain("daily-bug:delivery");
  expect(JSON.stringify(tickets)).not.toContain("ARTICLES_AVAILABLE");
});

it("Q16 groups three different publisher IDs by Berlin edition across midnight and records the next day", async () => {
  const { tickets, notes, report } = tracker();
  await report(1);
  await report(2, {
    ...nightly,
    display_title: "Publish daily reading · nightly (Europe/Berlin) 23:30",
    created_at: "2026-12-27T01:47:21Z",
  });
  await report(3, morning);
  expect(tickets).toHaveLength(1);
  expect(notes).toHaveLength(0);
  expect(tickets[0].body).toContain("2026-12-27");
  await report(4, { ...morning, created_at: "2026-12-28T07:01:00Z" });
  await report(5, { ...morning, created_at: "2026-12-28T08:01:00Z" });
  expect(notes).toHaveLength(1);
  expect(notes[0].body).toContain("2026-12-28");
});

it("Q16 records changes in partial publication status including a real return to a previous state", async () => {
  const { tickets, notes, report } = tracker();
  for (const [i, status] of [
    "active",
    "active",
    "failed",
    "failed",
    "active",
  ].entries())
    await report(i + 10, health, partial(status));
  expect(tickets).toHaveLength(1);
  expect(notes).toHaveLength(2);
  expect(notes[0].body).toContain("最近一次运行失败");
  expect(notes[1].body).toContain("追加中");
  expect(JSON.stringify([...tickets, ...notes])).not.toContain("PRIVATE_TEXT");
  await report(12, health, partial("failed"));
  expect(notes).toHaveLength(2);
});

it("Q16 a new failure reopens a closed issue even on the same day and a replay stays quiet", async () => {
  const { tickets, notes, report, issues } = tracker();
  await report(21);
  tickets[0].state = "closed";
  await report(21);
  expect(issues.update).not.toHaveBeenCalled();
  await report(22);
  await report(23);
  expect(issues.update).toHaveBeenCalledOnce();
  expect(notes).toHaveLength(1);
});

it("Q16 a different failure phase, an untrusted marker or the same ID with a longer attempt must not hide an incident", async () => {
  const { tickets, notes, report } = tracker();
  await report(31, morning, "", "Run npm ci");
  await report(
    32,
    morning,
    "",
    "Verify the previous daily ledger before starting or resuming",
  );
  expect(notes).toHaveLength(1);
  notes[0].user = { login: "other" };
  await report(
    33,
    morning,
    "",
    "Verify the previous daily ledger before starting or resuming",
  );
  expect(notes).toHaveLength(2);
  await report(34, morning, "budget exhausted");
  expect(tickets).toHaveLength(2);
  tickets[0].state = "closed";
  await report(31, { ...morning, run_attempt: 10 }, "", "Run npm ci");
  expect(tickets[0].state).toBe("open");
});

it("Q16 conflicting or invalid log dates cannot suppress separate alerts or leak arbitrary text", async () => {
  const { tickets, notes, report } = tracker();
  await report(40, health, partial("failed"));
  await report(
    41,
    health,
    partial("failed") + "\n[daily-health] target=2026-12-27",
  );
  await report(
    42,
    health,
    partial("failed").replace("target=2026-12-27", "target=2026-02-31"),
  );
  await report(
    43,
    health,
    partial("failed").replace("target=2026-12-27", "target=PRIVATE_TEXT"),
  );
  expect(tickets).toHaveLength(1);
  expect(notes).toHaveLength(3);
  expect(JSON.stringify(notes)).not.toContain("PRIVATE_TEXT");
});

it("Q21 warns before publication on a noon review failure or a missed preparation without leaking the log", async () => {
  const { tickets, notes, report } = tracker();
  const noon = {
    ...nightly,
    display_title: "Prepare daily reading · noon (Europe/Berlin) 12:00",
    created_at: "2026-12-26T11:08:59Z",
  };
  await report(60, noon);
  await report(61, {
    ...noon,
    event: "workflow_dispatch",
    display_title: "Prepare daily reading · 2026-12-27",
  });
  expect(tickets[0].body).toContain("daily-incident:2026-12-27:review");
  expect(tickets[0].body).toContain("次日预制预警");
  expect(notes).toHaveLength(0);
  for (const id of [62, 63])
    await report(
      id,
      health,
      "[daily-health] target=2026-12-28\nPRIVATE_TEXT",
      "Verify prepared articles before midnight",
    );
  expect(tickets[1].body).toContain(
    "daily-incident:2026-12-28:preparation-incomplete",
  );
  expect(tickets[1].body).not.toContain("PRIVATE_TEXT");
  expect(notes).toHaveLength(0);
});

it("Q21 separates noon from release, requires a read-only readiness check and rejects 1/2 as complete", () => {
  const workflow = readFileSync(".github/workflows/daily-reading.yml", "utf8");
  const [prepare, release] = workflow.split("\n  release:");
  // YAML preserves a newline after an indented continuation in a folded
  // scalar. The ledger recognizes the literal single-line " · release " prefix.
  expect(prepare.split("\non:")[0]).toContain("}} · ${{");
  expect(prepare).toContain("--prepare-only");
  expect(prepare).not.toMatch(/--publish|contents: write/);
  expect(prepare).toContain("persist-credentials: false");
  expect(release).not.toMatch(/OPENAI|daily:generate|cache\/save/);
  expect(release).toContain("daily-release.ts --publish");
  expect(release).toContain("if (articleCount !== 2) process.exitCode = 1");
  const health = readFileSync(
    ".github/workflows/daily-reading-health.yml",
    "utf8",
  );
  expect(health).toContain('cron: "0 15 * * *"');
  expect(health).toContain("daily-release.ts --verify");
  expect(health).not.toMatch(/daily:generate|--publish|OPENAI/);
  expect(health).toContain(
    "startsWith(github.event.workflow_run.display_title, 'Publish daily reading')",
  );
});

it("Q21 files the actual 1/2 release as partial even when the release step exits nonzero", async () => {
  const t = tracker();
  await t.report(
    81,
    {
      ...morning,
      display_title:
        "Publish daily reading · release today (Europe/Berlin) 00:00",
    },
    "[daily] available 1/2 for 2026-12-27",
    "Release prepared articles after Berlin midnight",
  );
  expect(t.tickets[0].body).toContain(
    "daily-incident:2026-12-27:publication-partial",
  );
});
