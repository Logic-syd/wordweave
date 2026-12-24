import { runInNewContext } from "node:vm";
import { beforeAll, expect, it } from "vitest";
import workflow from "../docs/wordweave-gmail.n8n.json";
import { offlineReport } from "../extension/evaluation/report";
import { collect, replayTransport } from "../extension/evaluation/run";

type Summary = ReturnType<typeof offlineReport>["metrics"];
let summary: Summary;
beforeAll(async () => {
  const sources = ["openai", "deepseek", "google"] as const;
  const runs = await Promise.all(
    sources.map((p) => collect(p, replayTransport(p), "fixture")),
  );
  summary = offlineReport(runs).metrics;
});

function input() {
  return {
    repository: "Logic-syd/wordweave",
    runId: "2345",
    attempt: "1",
    result: "success",
    test: false,
    current: structuredClone(summary) as Summary | null,
  };
}

// Run the checked-in n8n Code nodes with an in-memory static store. Never load a provider or mailbox.
function harness() {
  const store = {};
  const code = workflow.nodes.filter((n) => n.type === "n8n-nodes-base.code");
  function run(index: number, variables: Record<string, unknown>) {
    return runInNewContext(
      "(function(){" + code[index].parameters.jsCode + "\n})()[0].json",
      {
        ...variables,
        $getWorkflowStaticData: () => store,
      },
      { timeout: 1000 },
    );
  }
  return {
    decide: (body: ReturnType<typeof input>) =>
      run(0, { $input: { first: () => ({ json: { body } }) } }),
    finish: (decision: unknown) =>
      run(1, { $: () => ({ first: () => ({ json: decision }) }) }),
  };
}

it("keeps the production endpoint authenticated and the recipient outside the payload", () => {
  expect(workflow.active).toBe(false);
  expect(
    workflow.nodes.find((n) => n.type.endsWith(".webhook"))?.parameters,
  ).toMatchObject({
    httpMethod: "POST",
    authentication: "headerAuth",
    responseMode: "lastNode",
  });
  expect(
    workflow.nodes.find((n) => n.type.endsWith(".gmail"))?.parameters,
  ).toMatchObject({ sendTo: "", emailType: "text", operation: "send" });
  const body = input();
  body.repository = "other/repo";
  expect(() => harness().decide(body)).toThrow();
});

it("distinguishes a quiet run, a changed baseline, and an explicit mail test", () => {
  const { decide } = harness();
  const body = input();
  // Set a complete pass so a future vocabulary change cannot turn this test into a release gate.
  for (const g of body.current!.groups) {
    g.missed = [];
    g.hits = g.targets;
  }
  expect(decide(body)).toMatchObject({ notify: false, status: "quiet" });
  expect(decide({ ...body, test: true }).subject).toContain("[测试]");
  body.current!.suite = "1111111111111111";
  expect(decide(body)).toMatchObject({ notify: false, status: "baseline" });
});

it("alerts before L1, after L1 and on failed samples", () => {
  const { decide } = harness();
  const body = { ...input(), result: "failure" };
  expect(decide({ ...body, current: null }).notify).toBe(true);
  expect(decide(body).text).toContain("后续");
  body.current!.groups[1].failed = ["C4"];
  body.current!.passed = false;
  expect(decide(body).text).toContain("C4");
});

it("records delivery after Gmail succeeds and skips only the same run attempt", () => {
  const { decide, finish } = harness();
  const body = input();
  const group = body.current!.groups.find(
    (g) => g.provider === "google" && g.direction === "英译中",
  )!;
  group.missed = ["E2"];
  group.hits = group.targets - 1;
  const decision = decide(body);
  expect(decision.text).toContain("英译中 新漏选 E2");
  expect(decision.text).toContain(
    "https://github.com/Logic-syd/wordweave/actions/runs/2345/attempts/1",
  );
  expect(decide(body).notify).toBe(true);
  expect(finish(decision)).toEqual({ status: "sent" });
  expect(finish(decide(body))).toEqual({ status: "duplicate" });
  expect(decide({ ...body, attempt: "2" }).notify).toBe(true);
});
