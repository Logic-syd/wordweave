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
it("reopens a closed regression once and ignores replayed notifications", async () => {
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
  client.paginate
    .mockResolvedValueOnce([issue])
    .mockResolvedValueOnce([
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
