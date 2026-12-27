import { beforeAll, describe, expect, it } from "vitest";
import manifest from "../extension/manifest.json";
import { cases } from "../extension/evaluation/cases";
import { gateReport, releaseGate } from "../extension/evaluation/gate";
import { offlineReport } from "../extension/evaluation/report";
import { blindData, prepareReview } from "../extension/evaluation/review";
import {
  collect,
  replayTransport,
  type Run,
} from "../extension/evaluation/run";

// Synthetic ballots for exercising the policy only. No network or measured
// quality claims. None of these test keys or scores leave the process.
const build = { engine: "a".repeat(64), sha256: "b".repeat(64) };
let fixtures: Run[];
beforeAll(async () => {
  fixtures = await Promise.all(
    (["openai", "deepseek", "google"] as const).map((provider) =>
      collect(provider, replayTransport(provider), "fixture"),
    ),
  );
});
function ballot() {
  const receipt = {
    status: "passed",
    version: manifest.version,
    ...build,
    l1: offlineReport(fixtures).metrics,
  };
  const [a, b] = fixtures.map((run) => ({
    ...run,
    kind: "live" as const,
    engine: build.engine,
  }));
  const key = prepareReview(a, b);
  const { batch, items } = blindData(key);
  const scores = items.flatMap((item) =>
    item.variants.map((v, i) => ({
      id: item.id,
      side: i ? "乙" : "甲",
      meaning: "准确",
      structure: true,
      correct: v.cards.length,
      hit: Number(!!item.target),
      fluency: 3,
      note: "private note",
    })),
  );
  const review = { key, scores: { batch, scores } };
  const row = (id: string, version = 0) => {
    const side = key.first.includes(id) === (version === 0) ? "甲" : "乙";
    return scores.find((s) => s.id === id && s.side === side)!;
  };
  const check = () => releaseGate(receipt, build, [review]);
  // Used only when changing the test inputs before the simulated review.
  const bind = () => {
    review.scores.batch = blindData(key).batch;
  };
  return { receipt, review, key, row, check, bind };
}

describe("release evidence", () => {
  it("uses only the current tested archive and the complete 3 × 3 L1 matrix", () => {
    const { receipt, review, check } = ballot();
    expect(check().status).toBe("pass");
    expect(gateReport(check())).toContain("54/54");
    for (const data of [
      null,
      { status: "running" },
      { ...receipt, version: "0" },
      { ...receipt, engine: "c".repeat(64) },
    ])
      expect(releaseGate(data, build, [review]).status).toBe("pending");
    expect(releaseGate({ status: "failed" }, build, []).status).toBe("blocked");
    expect(
      releaseGate(receipt, { ...build, sha256: "f".repeat(64) }, [review])
        .status,
    ).toBe("blocked");
    expect(
      releaseGate(receipt, { engine: build.engine }, [review]).status,
    ).toBe("pending");
    receipt.l1.groups[1] = receipt.l1.groups[0];
    expect(check().status).toBe("pending");
  });
  it("keeps a Google target miss advisory but blocks L1 breakage", () => {
    const { receipt, check } = ballot();
    const group = receipt.l1.groups[6];
    group.missed = ["E1"];
    group.hits--;
    expect(check().status).toBe("pass");
    expect(check().warnings.join()).toContain("E1");
    group.requestError = true;
    expect(check().status).toBe("blocked");
    group.requestError = false;
    group.failed = ["E5"];
    expect(check().status).toBe("blocked");
  });
  it("does not grant approval to demos, partial ballots, summaries, or old engines", () => {
    const { receipt, review, key, check, bind } = ballot();
    expect(releaseGate(receipt, build, []).status).toBe("pending");
    expect(
      releaseGate(receipt, build, [{ key, scores: { passed: true } }]).status,
    ).toBe("pending");
    key.runs[1].engine = undefined;
    bind();
    expect(check().pending.join()).toContain("DeepSeek");
    key.runs[1].engine = build.engine;
    for (const run of key.runs) run.kind = "demo";
    bind();
    expect(check().pending.join()).toContain("演练");
    for (const run of key.runs) run.kind = "live";
    bind();
    review.scores.scores.pop();
    expect(check().status).toBe("pending");
    expect(check().coverage).toEqual([]);
  });
  it("rejects a duplicated run, an invalid side allocation and a mismatched batch", () => {
    const { key, review, check, bind } = ballot();
    review.scores.batch = "wrong";
    expect(check().status).toBe("pending");
    const id = key.first.pop()!;
    bind();
    expect(check().status).toBe("pending");
    key.first.push(id);
    key.runs[1].runId = key.runs[0].runId;
    bind();
    expect(check().status).toBe("pending");
  });
  it("reports a confirmed blocking case even while other answers are missing", () => {
    const { row, review, check } = ballot();
    row("C6").meaning = "严重";
    review.scores.scores = review.scores.scores.filter((s) => s.id !== "E1");
    const decision = check();
    expect(decision.status).toBe("blocked");
    expect(decision.blocked.join()).toContain("C6");
    expect(decision.pending.join()).toContain("E1");
  });
  it("keeps the minimum sample size per group, even when both sides use the same provider", () => {
    const { key, check, bind } = ballot();
    key.runs[1].provider = "openai";
    bind();
    expect(check().status).toBe("pending");
    expect(check().pending.join()).toContain("DeepSeek");
    key.runs[1].provider = "deepseek";
    key.runs[1].requests = 0;
    bind();
    expect(check().status).toBe("pending");
  });
  it("reuses a matching engine across visual updates, excludes old controls and never averages providers", () => {
    const a = ballot(),
      b = ballot();
    a.key.runs[0].version = "1.0.0";
    a.key.runs[1].engine = "c".repeat(64);
    a.bind();
    a.row("C6", 1).meaning = "致命";
    expect(a.check().status).toBe("pending");
    b.key.runs[0].engine = "c".repeat(64);
    b.bind();
    const check = () => releaseGate(a.receipt, build, [a.review, b.review]);
    expect(check().status).toBe("pass");
    b.row("C6", 1).meaning = "严重";
    expect(check().status).toBe("blocked");
    expect(check().blocked.join()).toMatch(/deepseek.*德译中.*C6/);
  });
});

describe("L2 release rules, per provider and direction", () => {
  it.each([
    ["C6", { meaning: "严重" }],
    ["G6", { meaning: "致命" }],
    ["E1", { fluency: 1 }],
    ["E5", { structure: false }],
    ["G1", { correct: 0, hit: 0 }],
  ] as const)("blocks a single hard error at %s", (id, change) => {
    const { row, check } = ballot();
    Object.assign(row(id), change);
    expect(check().status).toBe("blocked");
    expect(gateReport(check())).toContain(id);
  });
  it("does not let a good ballot override a live structural failure", () => {
    const { key, bind, check } = ballot();
    key.runs[0].rows[0].issues = ["card-reference"];
    bind();
    expect(check().blocked.join()).toContain("E1");
  });
  it("allows 4 accurate and 2 minor in 6, but not a third minor error", () => {
    const { row, check } = ballot();
    row("E3").meaning = row("E2").meaning = "轻微";
    row("G1").meaning = "轻微";
    expect(check().status).toBe("pass");
    row("E6").meaning = "轻微";
    expect(check().status).toBe("blocked");
  });
  it("permits 2.5/3 exactly but not less, with useful redacted diagnostics", () => {
    const { row, check } = ballot();
    for (const id of ["E1", "E2", "E3"]) row(id).fluency = 2;
    expect(check().status).toBe("pass");
    expect(gateReport(check())).toContain("E1");
    expect(JSON.stringify(check())).not.toContain("private note");
    expect(gateReport(check())).not.toContain(cases[0].source);
    row("E4").fluency = 2;
    expect(check().status).toBe("blocked");
  });
  it("separates missing targets, other good cards and zero displayed cards", () => {
    const { key, bind, row, check } = ballot();
    row("E1").hit = row("E2").hit = 0;
    expect(check().status).toBe("pass"); // 3/5
    row("E4").hit = 0;
    expect(check().status).toBe("blocked");
    row("E4").hit = 1;
    for (const [i, id] of ["E1", "E2"].entries()) {
      key.runs[0].rows[i].cards = [];
      row(id).correct = 0;
      bind();
      expect(check().status).toBe(i === 0 ? "pass" : "blocked");
    }
    expect(check().blocked.join()).toContain("无词卡");
  });
  it("uses the four German to Chinese targets and gives zero-card groups no free pass", () => {
    const { key, row, bind, check } = ballot();
    row("C1").hit = 0;
    expect(check().status).toBe("pass");
    row("C2").hit = 0;
    expect(check().blocked.join()).toContain("2/4");
    for (const r of key.runs[0].rows.filter((r) => r.id.startsWith("C"))) {
      r.cards = [];
      Object.assign(row(r.id), { hit: 0, correct: 0 });
    }
    bind();
    const decision = check();
    expect(decision.status).toBe("blocked");
    expect(decision.blocked.join()).toContain("0/4");
    expect(gateReport(decision)).not.toMatch(/undefined|Infinity|NaN/);
  });
});
