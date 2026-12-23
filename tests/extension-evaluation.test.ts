import { beforeAll, describe, expect, it, vi } from "vitest";
import { cases } from "../extension/evaluation/cases";
import { offlineReport, scoredReport } from "../extension/evaluation/report";
import {
  blindData,
  prepareReview,
  demoRun,
  grade,
} from "../extension/evaluation/review";
import { reviewPage } from "../extension/evaluation/review-page";
import {
  collect,
  directions,
  inspect,
  replayTransport,
  runSchema,
  type Run,
} from "../extension/evaluation/run";
import { translateArticle } from "../extension/src/translation";

let left: Run, right: Run;
beforeAll(async () => {
  left = await collect("openai", replayTransport("openai"), "fixture");
  right = await collect("deepseek", replayTransport("deepseek"), "fixture");
});
function review() {
  const plan = prepareReview(demoRun(left), demoRun(right, true));
  return { plan, ...blindData(plan) };
}
function score(id: string, side: string, correct = 0) {
  return {
    id,
    side,
    meaning: "准确",
    structure: true,
    fluency: 3,
    correct,
    hit: correct,
  };
}

describe("L1 regression evidence", () => {
  it("uses the same 18 cases for three adapters and makes no live requests", async () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(18);
    expect(cases.filter((c) => c.target)).toHaveLength(14);
    expect(directions.map((d) => d.samples.length)).toEqual([6, 6, 6]);
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network disabled"));
    const free = await collect("google", replayTransport("google"), "fixture");
    const result = offlineReport([left, right, free]);
    expect(result.errors).toEqual([]);
    expect(result.passed).toBe(true);
    expect(left.requests).toBe(3);
    expect(free.requests).toBe(18);
    expect(free.inputTokens).toBeNull();
    expect(network).not.toHaveBeenCalled();
    expect(JSON.stringify(left)).not.toContain("offline-test-only");
    expect(result.metrics.groups).toHaveLength(9);
    expect(
      result.metrics.groups
        .filter((g) => g.provider === "google")
        .map((g) => g.targets),
    ).toEqual([5, 4, 5]);
  });
  it("reports new misses separately from hard errors without exporting text", async () => {
    const free = await collect("google", replayTransport("google"), "fixture");
    // Make this a reporting test independent of the current lexicon.
    for (const sample of cases.filter(
      (c) => c.target && c.sourceLanguage === "en",
    )) {
      const row = free.rows.find((r) => r.id === sample.id)!;
      const [form, meaning] = sample.target!;
      row.cards = [
        { form, meaning, sentence: sample.source, explanation: "local" },
      ];
    }
    free.rows[0].cards = [];
    free.rows[2].issues = ["missing-row"];
    free.groups[2].requests++;
    const { metrics } = offlineReport([free]);
    expect(metrics.passed).toBe(false);
    expect(metrics.groups[0]).toMatchObject({
      hits: 4,
      missed: ["E1"],
      failed: ["E3"],
    });
    expect(metrics.groups[2].requestError).toBe(true);
    const json = JSON.stringify(metrics);
    for (const row of free.rows) {
      expect(json).not.toContain(row.plain);
      for (const card of row.cards) expect(json).not.toContain(card.sentence);
    }
    expect(json).not.toContain(free.runId);
  });
  it("detects source order, missing paragraphs, misplaced citations and altered links", async () => {
    const { samples } = directions[0];
    const { ai, fetcher } = replayTransport("openai");
    const article = await translateArticle(
      {
        title: "Test",
        sourceUrl: "https://offline.invalid",
        blocks: samples.map((c) => ({ id: c.id, markdown: c.source })),
      },
      { id: "bad", mode: "ai", retention: "medium", ai },
      fetcher,
    );
    const { paragraphs, occurrences } = article.version!;
    [paragraphs[0], paragraphs[1]] = [paragraphs[1], paragraphs[0]];
    occurrences[0].sentence = "A different sentence.";
    paragraphs.pop();
    for (const segment of paragraphs[4].segments)
      if (segment.type === "text")
        segment.text = segment.text.replace("example.org", "example.net");
    const rows = inspect(article, samples, true);
    expect(rows[0].issues).toEqual(
      expect.arrayContaining(["source-order", "card-reference"]),
    );
    expect(rows[4].issues).toContain("draft-changed");
    expect(rows[5]).toMatchObject({ failed: true, issues: ["missing-row"] });
    const result = offlineReport([
      { ...left, rows: [...rows, ...left.rows.slice(6)] },
    ]);
    expect(result.passed).toBe(false);
    expect(result.summary).toContain("漏段");
  });
  it("preserves five accepted translations when one free paragraph fails", async () => {
    const transport = replayTransport("google");
    const mock = transport.fetcher;
    transport.fetcher = async (url, init) => {
      const response = await mock(url, init);
      const q = new URL(String(url)).searchParams.get("q");
      return q === cases[1].source ? Response.json([[[q]]]) : response;
    };
    const run = await collect("google", transport, "live");
    expect(run.rows.filter((r) => r.failed).map((r) => r.id)).toEqual(["E2"]);
    expect(run.rows.filter((r) => !r.failed).flatMap((r) => r.issues)).toEqual(
      [],
    );
  });

  it("counts failed samples and never writes an exception containing credentials", async () => {
    const t = replayTransport("openai");
    t.fetcher = async () => {
      throw new Error("do-not-log-this");
    };
    const run = await collect("openai", t, "live");
    expect(run.rows).toHaveLength(18);
    expect(run.rows.every((r) => r.failed)).toBe(true);
    expect(JSON.stringify(run)).not.toMatch(
      /do-not-log-this|offline-test-only/,
    );
    expect(offlineReport([run]).passed).toBe(false);
  });
  it("rejects mismatched suites, missing and shuffled rows", () => {
    for (const invalid of [
      { ...left, suite: "old" },
      { ...left, rows: left.rows.slice(1) },
      { ...left, rows: left.rows.toReversed() },
    ])
      expect(runSchema.safeParse(invalid).success).toBe(false);
    expect(() => prepareReview(demoRun(left), demoRun(left))).toThrow();
    expect(() =>
      prepareReview(demoRun(left), { ...right, kind: "live" }),
    ).toThrow();
  });
});

describe("L2 blind scoring", () => {
  it("balances sides per language, hides identities, and escapes provider output", () => {
    const { items, batch, plan, demo } = review();
    plan.runs[0].rows[0].cards[0].explanation = "免费翻译 · 测试释义";
    const anonymous = JSON.stringify(blindData(plan).items);
    expect(anonymous).not.toContain("免费翻译");
    expect(anonymous).toContain("测试释义");
    for (const { samples } of directions)
      expect(samples.filter((s) => plan.first.includes(s.id))).toHaveLength(3);
    expect(new Set(items.map((i) => i.id)).size).toBe(18);
    items[0].variants[0].text =
      "</template><script>alert('untrusted')</script>";
    const page = reviewPage(batch, items, demo);
    expect(page).not.toMatch(/openai|deepseek|gpt-4|<script>alert|runId/i);
    expect(page).toContain("&lt;/template&gt;");
    expect(page).toContain("演练数据");
  });
  it("returns no percentages for unpaired assessments or zero denominators", () => {
    const { plan, batch } = review();
    const res = grade(plan, {
      batch,
      scores: [score("E1", "甲", 1), score("E3", "甲"), score("E3", "乙")],
    });
    expect(res.paired).toBe(1);
    expect(res.versions[0].byDirection[0]).toMatchObject({
      paired: 1,
      accuracy: 1,
      precision: null,
      recall: null,
    });
    expect(res.versions[0].byDirection[1]).toMatchObject({
      paired: 0,
      accuracy: null,
      fluency: null,
    });
    expect(scoredReport(res)).not.toMatch(/NaN|Infinity|undefined/);
  });
  it("maps randomized sides back to input versions and keeps omissions in recall", () => {
    const { plan, batch } = review();
    const original = plan.first.includes("C2") ? "甲" : "乙";
    const scores = [
      score("C2", original, 1),
      {
        ...score("C2", original === "甲" ? "乙" : "甲"),
        meaning: "严重",
        fluency: 2,
      },
    ];
    const res = grade(JSON.parse(JSON.stringify(plan)), { batch, scores });
    expect(res.versions[0].byDirection[1]).toMatchObject({
      paired: 1,
      precision: 1,
      recall: 1,
      fluency: 3,
    });
    expect(res.versions[1].byDirection[1]).toMatchObject({
      paired: 1,
      precision: null,
      recall: 0,
      zeroShown: 1,
      major: 1,
      investigate: ["C2"],
    });
  });
  it("does not allow made-up good grades for absent translations", () => {
    const bad = demoRun(left);
    Object.assign(bad.rows[0], {
      text: "",
      plain: "",
      cards: [],
      failed: true,
      issues: ["batch-error"],
    });
    const plan = prepareReview(bad, demoRun(right));
    const { batch } = blindData(plan);
    const side = plan.first.includes("E1") ? "甲" : "乙";
    const missing = score("E1", side);
    expect(() => grade(plan, { batch, scores: [missing] })).toThrow();
    const result = grade(plan, {
      batch,
      scores: [
        { ...missing, meaning: "致命", structure: false, fluency: 1 },
        score("E1", side === "甲" ? "乙" : "甲", 1),
      ],
    });
    expect(result.versions[0].byDirection[0]).toMatchObject({
      failed: 1,
      critical: 1,
      structuralFailures: 1,
      recall: 0,
      fluency: null,
    });
  });
  it("rejects cross-batch files, duplicates, unknown IDs, impossible card counts and fake hits", () => {
    const { plan, batch } = review();
    const entry = score("E1", "乙", 1);
    expect(() => grade(plan, { batch: "wrong", scores: [] })).toThrow();
    for (const scores of [
      [entry, entry],
      [{ ...entry, id: "Z0" }],
      [{ ...entry, correct: 2 }],
      [{ ...entry, correct: 0 }],
      [{ ...entry, fluency: 4 }],
      [score("E3", "甲", 1)],
      [{ ...entry, note: "x".repeat(501) }],
    ])
      expect(() => grade(plan, { batch, scores })).toThrow();
  });
});
