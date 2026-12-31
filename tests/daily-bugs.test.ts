import { expect, it, vi } from "vitest";
import { reportFailure, classify } from "../scripts/daily-bugs.mjs";

const repo = { owner: "Logic-syd", repo: "wordweave" };
const run = {
  path: ".github/workflows/daily-reading.yml",
  head_branch: "main",
  event: "schedule",
  conclusion: "failure",
  run_attempt: 1,
};
const job = {
  id: 123,
  conclusion: "failure",
  steps: [
    { name: "Prepare and validate both articles", conclusion: "failure" },
  ],
};
const log = 'PRIVATE_TEXT\n "terms",\n 10,\n "id"';
function fixture() {
  const issues = {
    listForRepo: vi.fn(),
    listComments: vi.fn(),
    create: vi.fn().mockResolvedValue({ data: { number: 1 } }),
    createComment: vi.fn(),
    update: vi.fn(),
  };
  const actions = {
    getWorkflowRun: vi.fn().mockResolvedValue({ data: run }),
    getWorkflowRunAttempt: vi.fn().mockResolvedValue({ data: run }),
    listJobsForWorkflowRunAttempt: vi
      .fn()
      .mockResolvedValue({ data: { jobs: [job] } }),
    downloadJobLogsForWorkflowRun: vi
      .fn()
      .mockResolvedValue({ data: Buffer.from(log) }),
  };
  const client = {
    rest: { issues, actions },
    paginate: vi.fn().mockResolvedValue([]),
  };
  return { client, actions, issues };
}
it("groups failures by category and never posts raw logs", async () => {
  const { client, issues } = fixture();
  await reportFailure(client, repo, "500", "1");
  const post = issues.create.mock.calls[0][0];
  expect(post.body).toContain("daily-bug:term-id");
  expect(post.body).toContain("runs/500/attempts/1");
  expect(JSON.stringify(post)).not.toContain("PRIVATE_TEXT");
  expect(
    classify(
      { ...run, path: ".github/workflows/daily-reading-health.yml" },
      job,
      "has not been published",
    ),
  ).toBe("publication-missing");
});
it("Q07 reopens a closed regression once and ignores replayed notifications", async () => {
  const { client, issues } = fixture();
  const issue = {
    number: 1,
    state: "closed",
    body: "<!-- daily-bug:term-id -->",
    user: { login: repo.owner },
  };
  client.paginate.mockResolvedValueOnce([issue]);
  await reportFailure(client, repo, "501", "");
  expect(issues.update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "open", issue_number: 1 }),
  );
  expect(issues.create).not.toHaveBeenCalled();
  client.paginate.mockResolvedValueOnce([issue]).mockResolvedValueOnce([
    {
      user: { login: "github-actions[bot]" },
      body: issues.createComment.mock.calls[0][0].body,
    },
  ]);
  await reportFailure(client, repo, "501", "");
  expect(issues.createComment).toHaveBeenCalledTimes(1);
  expect(issues.update).toHaveBeenCalledTimes(1);
});
it("ignores spoofed markers, rejects unrelated runs and handles missing logs", async () => {
  const { client, issues, actions } = fixture();
  actions.getWorkflowRun.mockResolvedValueOnce({
    data: { ...run, head_branch: "other" },
  });
  await expect(reportFailure(client, repo, "1", "")).rejects.toThrow();
  actions.downloadJobLogsForWorkflowRun.mockRejectedValueOnce(
    new Error("no log"),
  );
  client.paginate.mockResolvedValueOnce([
    { body: "<!-- daily-bug:generation -->", user: { login: "visitor" } },
  ]);
  await reportFailure(client, repo, "2", "");
  expect(issues.create).toHaveBeenCalledTimes(1);
});

it("distinguishes partial publication from missing or corrupt editions", () => {
  expect(
    classify(
      { ...run, path: ".github/workflows/daily-reading-health.yml" },
      job,
      "Partial publication (1/2)",
    ),
  ).toBe("publication-partial");
});

const health = { ...run, path: ".github/workflows/daily-reading-health.yml" };
it("Q07 keeps a failed publisher out of the missed-trigger category and never quotes log text", async () => {
  const { client, issues, actions } = fixture();
  actions.getWorkflowRun.mockResolvedValueOnce({ data: health });
  const logs =
    "2026-12-26T13:00:00Z [daily-health] publisher=failed\n2026-12-26 has not been published.\nPRIVATE_TEXT";
  actions.downloadJobLogsForWorkflowRun.mockResolvedValueOnce({
    data: Buffer.from(logs),
  });
  await reportFailure(client, repo, "501", "");
  const post = issues.create.mock.calls[0][0];
  expect(post.body).not.toContain("publication-missing");
  expect(post.body).not.toContain("PRIVATE_TEXT");
  expect(post.body).toContain("已触发");
  expect(
    classify(
      health,
      job,
      "[daily-health] publisher=untriggered\nhas not been published",
    ),
  ).toBe("publication-missing");
  expect(
    classify(
      health,
      job,
      "[daily-health] publisher=unknown\nhas not been published",
    ),
  ).toBe("health");
  expect(classify(health, job, "Invalid duplicate daily index rows.")).toBe(
    "integrity",
  );
  expect(
    classify(
      health,
      job,
      "[daily-health] publisher=completed\nhas not been published",
    ),
  ).toBe("delivery");
  expect(
    classify(run, job, "[daily] article 1: stalled reason=validation-limit"),
  ).toBe("review");
});
it("treats a genuinely active append as provisional and leaves the partial result visible", async () => {
  const { client, actions, issues } = fixture();
  actions.getWorkflowRun.mockResolvedValueOnce({ data: health });
  actions.downloadJobLogsForWorkflowRun.mockResolvedValueOnce({
    data: Buffer.from(
      "[daily-health] publisher=active\nPartial publication (1/2)",
    ),
  });
  await reportFailure(client, repo, "502", "");
  expect(issues.create.mock.calls[0][0].body).toContain("追加中");
  expect(issues.create.mock.calls[0][0].body).toContain("publication-partial");
});

it("Q57 derives incident severity from the same closed policy as preparation", async () => {
  const { client, actions, issues } = fixture();
  const logs = [
    '[daily] decision {"code":"word-band","level":"P3","scope":"slot","action":"record","slot":"1"}',
    '[daily] decision {"code":"repair-limit","level":"P1","scope":"slot","action":"isolate","slot":"1"}',
    '2026-12-30T12:05:01.100Z [daily] decision {"code":"approval","level":"P0","scope":"slot","action":"isolate","slot":"2"}',
  ].join("\n");
  actions.downloadJobLogsForWorkflowRun.mockResolvedValueOnce({
    data: Buffer.from(logs),
  });
  await reportFailure(client, repo, "500", "1");
  const post = issues.create.mock.calls[0][0];
  expect(post.body).toContain("daily-bug:review");
  expect(post.body).toContain("P0 · 隔离单篇 · approval");
  expect(post.body).not.toContain("word-band");
});
it("Q57 ignores forged severity, unknown codes and extra text in logs", async () => {
  const { client, actions, issues } = fixture();
  const logs = [
    '[daily] decision {"code":"word-band","level":"P0","scope":"slot","action":"isolate"}',
    '[daily] decision {"code":"PRIVATE_TEXT","level":"P0","scope":"slot","action":"isolate"}',
    '[daily] decision {"code":"journal","level":"P0","scope":"journal","action":"stop"} PRIVATE_TEXT',
  ].join("\n");
  actions.downloadJobLogsForWorkflowRun.mockResolvedValueOnce({
    data: Buffer.from(logs),
  });
  await reportFailure(client, repo, "500", "1");
  expect(issues.create.mock.calls[0][0].body).not.toMatch(
    /PRIVATE_TEXT|P0|本次处置/,
  );
});
