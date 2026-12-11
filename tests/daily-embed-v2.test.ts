import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DailyModel } from "../scripts/daily-model";
import { generateDailyEmbeddingV2 } from "../scripts/daily-embed";
import { inspectDailyBaseV2 } from "../scripts/daily-base";
import { exampleEmbeddingV2 } from "../scripts/demo-daily-embed";
import {
  checkRenderedLevelV2,
  type DailyBaseV2,
  type Level,
} from "../scripts/daily-mix-v2";
import { V2_LEVELS } from "../src/lib/daily-v2";
import { ContentRefusalError } from "../src/lib/model-refusal";
import {
  exampleSourceV2,
  exampleBaseResponseV2,
} from "./fixtures/daily-base-v2";
import { exampleCardV2, examplePatchesV2 } from "./fixtures/daily-embed-v2";
import { makePlanningFixtureV2 } from "./fixtures/daily-v2";

type Row = {
  paragraphId: string;
  level: Level;
  chinese: string;
  occurrenceId: string;
  revision?: { round: number };
  expressions: { marker: string; surface: string; anchor: string }[];
};
type Input = {
  rows: Row[];
  paragraphs: {
    paragraphId: string;
    source: string;
    base: string;
    low: { text: string };
  }[];
  feedback: unknown;
};
const approved = { approved: true, score: 5, issues: [] };
const calls: Input[] = [];
let dir: string, base: DailyBaseV2;
let reply: (data: Input) => unknown;
function normal(data: Input) {
  if (data.paragraphs) return approved;
  return {
    rows: data.rows.map((r) =>
      r.level
        ? examplePatchesV2(base.pool, r.level).find(
            (p) => p.paragraphId === r.paragraphId,
          )!
        : exampleCardV2(
            base.pool.candidates.find((c) => c.id === r.occurrenceId)!,
          ),
    ),
  };
}
function run(input = base) {
  return generateDailyEmbeddingV2(
    new DailyModel(dir),
    "1",
    input,
    AbortSignal.timeout(10000),
  );
}
const journal = () => join(dir, "journal.json");
const read = () => JSON.parse(readFileSync(journal(), "utf8"));
const reviews = () => calls.filter((c) => c.paragraphs);
const jobs = () => calls.filter((c) => c.rows).map((c) => c.rows);
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "v2-embed-test-"));
  vi.stubEnv("DAILY_DEEPSEEK_API_KEY", "test-only-private-embed-credential");
  vi.stubEnv("DAILY_DEEPSEEK_MODEL", "fixture-model");
  vi.stubEnv("DAILY_DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
  base = await inspectDailyBaseV2(exampleSourceV2, exampleBaseResponseV2);
  reply = normal;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const data = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    calls.push(data);
    const response = reply(data);
    if (response instanceof Response) return response;
    const content =
      typeof response === "string" ? response : JSON.stringify(response);
    return Response.json({
      id: "mock-" + calls.length,
      model: "fixture-model",
      choices: [{ finish_reason: "stop", message: { content } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  calls.length = 0;
  rmSync(dir, { recursive: true, force: true });
});

it("delivers only selected rows, counts the rendered English, joins each real sentence, reviews the restored versions and resumes", async () => {
  const result = await run();
  if (result.status !== "reviewed") throw Error(result.status);
  const demo = await exampleEmbeddingV2();
  expect(demo).not.toHaveProperty("review");
  expect(result.versions).toEqual(demo.versions);
  expect(result.reviewProcessing.completionIds).toEqual(["mock-5"]);
  expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  expect(calls).toHaveLength(5);
  for (const [i, level] of V2_LEVELS.entries()) {
    const spec = result.plan.levels[level];
    const v = result.versions[level];
    expect(v.learningWords).toBe([22, 29, 39][i]);
    expect(v.learningWords).toBe(spec.expectedLearningWords);
    expect(v.cards).toHaveLength([6, 10, 12][i]);
    expect(v.paragraphs[0].text).toBe("# 历史订单页为什么这么慢");
    const rows = calls[i].rows;
    expect(rows.map((r) => r.level)).toEqual(Array(5).fill(level));
    expect(
      rows.flatMap((r) => r.expressions.map((e) => e.marker)).sort(),
    ).toEqual(
      spec.selectedOccurrenceIds.map((id) => "⟦EXPR:" + id + "⟧").sort(),
    );
    expect(JSON.stringify(rows)).not.toMatch(/postgresql.org|EXPLAIN/);
    for (const card of v.cards) {
      const c = base.pool.candidates.find((c) => c.id === card.occurrenceId)!;
      const sentence = base.pool.source.blocks
        .flatMap((p) => p.sentences)
        .find((s) => s.id === c.sourceSentenceId)!;
      expect(card.example).toBe(sentence.text);
      expect(card.id).toBe(c.conceptId);
    }
    const changed = structuredClone(v.paragraphs);
    const phrase = changed
      .flatMap((p) => p.segments)
      .find((s) => s.type === "expression")!;
    phrase.text = "invented text";
    expect(() => checkRenderedLevelV2(base.pool, spec, changed)).toThrow();
  }
  expect(calls[3].rows).toHaveLength(12);
  expect(reviews()[0].paragraphs[4].low.text).toContain("postgresql.org");
  expect(JSON.stringify(reviews()[0])).not.toContain("⟦");
  expect(await run()).toEqual(result);
  expect(read().attempts).toBe(5);
});

it("repairs only a malformed paragraph and then only an invented card field", async () => {
  reply = (d) => {
    const row = d.rows?.[0];
    if (!row) return approved;
    const { rows } = normal(d) as { rows: Record<string, string>[] };
    if (row.level === "low" && !d.feedback) rows[3].text = "丢失了链接和词汇。";
    if (row.occurrenceId && !d.feedback) rows[0].example = "Made-up sentence.";
    return {
      rows: [...rows, null, { paragraphId: "p9999", text: "foreign row" }],
    };
  };
  expect((await run()).status).toBe("reviewed");
  expect(jobs().map((r) => r.length)).toEqual([5, 1, 5, 5, 12, 1]);
  expect(jobs()[1][0].paragraphId).toBe("p0005");
  expect(jobs()[5][0].occurrenceId).toBe(jobs()[4][0].occurrenceId);
  expect(readFileSync(journal(), "utf8")).not.toMatch(/Made-up|foreign row/);
});

it("preserves later good paragraphs even if the first row is a refusal", async () => {
  reply = (d) => {
    const { rows } = normal(d) as { rows: Record<string, string>[] };
    rows[0].text = "抱歉，我无法翻译这段内容。";
    return { rows };
  };
  await expect(run()).rejects.toBeInstanceOf(ContentRefusalError);
  expect(calls).toHaveLength(1);
  reply = normal;
  expect((await run()).status).toBe("reviewed");
  expect(jobs()[1].map((r) => r.paragraphId)).toEqual(["p0002"]);
});

it("keeps good rows across a failed retry and invalidates a corrupt row or a review without a receipt", async () => {
  reply = (d) => {
    const { rows } = normal(d) as {
      rows: { paragraphId: string; text: string }[];
    };
    rows.find((r) => r.paragraphId === "p0004")!.text = "缺少标记。";
    return { rows };
  };
  await expect(run()).rejects.toThrow("p0004");
  expect(jobs().map((r) => r.length)).toEqual([5, 1]);
  reply = normal;
  const first = await run();
  expect(first.status).toBe("reviewed");
  expect(jobs()[2].map((r) => r.paragraphId)).toEqual(["p0004"]);
  const state = read();
  const key = Object.keys(state.checkpoints).find((k) =>
    k.includes(".embed.medium."),
  )!;
  state.checkpoints[key].value.text += "未核实内容。";
  state.calls = state.calls.filter(
    (c: { stage: string }) => !c.stage.includes(".review."),
  );
  writeFileSync(journal(), JSON.stringify(state));
  const n = calls.length;
  const second = await run();
  expect(second.status).toBe("reviewed");
  expect(calls.length - n).toBe(2);
  expect(calls[n].rows).toHaveLength(1);
  expect(calls[n].rows[0].level).toBe("medium");
  expect(reviews()).toHaveLength(2);
});

it("does not accept stale base data, a shortage, a refusal, or exhausted credentials", async () => {
  const shortage = await inspectDailyBaseV2(exampleSourceV2, {
    ...exampleBaseResponseV2,
    candidates: [],
  });
  expect((await run(shortage)).status).toBe("needs_candidates");
  await expect(run({ ...base, poolHash: "wrong" })).rejects.toThrow("changed");
  expect(calls).toHaveLength(0);
  reply = () =>
    Response.json({ error: { code: "invalid_api_key" } }, { status: 401 });
  await expect(run()).rejects.toMatchObject({ kind: "authentication" });
  reply = () =>
    Response.json({ error: { code: "content_filter" } }, { status: 400 });
  await expect(run()).rejects.toBeInstanceOf(ContentRefusalError);
  expect(calls).toHaveLength(2);
  expect(Object.keys(read().checkpoints)).toEqual([
    expect.stringContaining(".plan."),
  ]);
});

it("repairs one version and one shared card, then reviews the entire changed artifact and reuses both decisions on resume", async () => {
  let cardId = "";
  reply = (d) => {
    if (d.paragraphs) {
      if (reviews().length > 1) return approved;
      return {
        approved: false,
        score: 2,
        issues: [
          {
            scope: "level",
            level: "medium",
            paragraphId: "p0002",
            reason: "检查主语与否定。",
          },
          { scope: "card", occurrenceId: cardId, reason: "还原原句含义。" },
        ],
      };
    }
    const { rows } = normal(d) as { rows: Record<string, string>[] };
    if (d.rows[0].occurrenceId) cardId = d.rows[0].occurrenceId;
    if (d.rows[0].revision) {
      if (d.rows[0].level)
        rows[0].text = rows[0].text.replace("大家用", "团队用");
      else rows[0].explanation = "根据原文核实过的中文说明。";
    }
    return { rows };
  };
  const result = await run();
  if (result.status !== "reviewed") throw Error(result.status);
  expect(result.revisions).toBe(1);
  expect(jobs().map((r) => r.length)).toEqual([5, 5, 5, 12, 1, 1]);
  expect(jobs()[4][0]).toMatchObject({ level: "medium", paragraphId: "p0002" });
  expect(jobs()[5][0].occurrenceId).toBe(cardId);
  expect(reviews()).toHaveLength(2);
  expect(reviews()[1].paragraphs).toHaveLength(6);
  expect(JSON.stringify(reviews()[1])).toContain("根据原文核实过的中文说明");
  expect(JSON.stringify(reviews()[0])).not.toContain(
    "根据原文核实过的中文说明",
  );
  const stages = Object.keys(read().checkpoints).filter((k) =>
    k.includes(".review."),
  );
  expect(stages).toHaveLength(2);
  expect(stages[1]).toContain(result.fingerprint);
  expect(await run()).toEqual(result);
  expect(calls).toHaveLength(8);
});

it("corrects a shared Chinese base and updates only that paragraph across all three versions", async () => {
  const changed = base.pool.candidates.find((c) => c.surface === "result set")!;
  reply = (d) => {
    if (d.paragraphs)
      return reviews().length === 1
        ? {
            approved: false,
            score: 3,
            issues: [
              {
                scope: "base",
                paragraphId: "p0004",
                reason: "核实结果集语义。",
              },
            ],
          }
        : approved;
    const r = d.rows[0];
    if (!r.level && !r.occurrenceId)
      return {
        rows: [
          {
            paragraphId: r.paragraphId,
            chinese: r.chinese.replace("结果集", "查询结果"),
            anchors: !d.feedback
              ? []
              : [{ occurrenceId: changed.id, chineseAnchor: "查询结果" }],
          },
        ],
      };
    return normal(d);
  };
  const result = await run();
  if (result.status !== "reviewed") throw Error(result.status);
  expect(result.baseHash).not.toBe(base.baseHash);
  expect(result.plan.baseHash).toBe(result.baseHash);
  expect(reviews()[1].paragraphs[3].base).toContain("查询结果");
  expect(base.paragraphs[3].chinese).not.toContain("查询结果");
  expect(JSON.stringify(calls[6].feedback)).toContain(changed.id);
  expect(
    jobs()
      .slice(4)
      .map((rows) => rows.map((r) => r.paragraphId)),
  ).toEqual(Array(5).fill(["p0004"]));
  expect(
    jobs()
      .slice(6)
      .map((rows) => rows[0].level),
  ).toEqual(V2_LEVELS);
  expect(jobs()[6][0].expressions.some((e) => e.anchor === "查询结果")).toBe(
    true,
  );
});

it("replans once on a scoped cannot_embed, reuses unaffected rows and recounts the remaining positions", async () => {
  const unavailable = base.pool.candidates.find(
    (c) => c.surface === "date filter",
  )!;
  reply = (d) => {
    if (!d.rows?.[0]?.level) return normal(d);
    return {
      rows: d.rows.map((r) => {
        const blocked = r.expressions.find(
          (e) => e.surface === unavailable.surface,
        );
        if (blocked)
          return {
            paragraphId: r.paragraphId,
            status: "cannot_embed",
            marker: blocked.marker,
          };
        // Synthetic model for this test only. The new selection differs from the
        // handwritten fixture and can include previously unselected expressions.
        return {
          paragraphId: r.paragraphId,
          text: r.expressions.reduce(
            (s, e) => s.replace(e.anchor, e.marker),
            r.chinese,
          ),
        };
      }),
    };
  };
  const result = await run();
  if (result.status !== "reviewed") throw Error(result.status);
  expect(result.excludedOccurrenceIds).toEqual([unavailable.id]);
  expect(jobs()[1].map((r) => r.paragraphId)).toEqual(["p0004"]);
  for (const [i, l] of V2_LEVELS.entries()) {
    expect(result.plan.levels[l].selectedOccurrenceIds).not.toContain(
      unavailable.id,
    );
    expect(result.versions[l].learningWords).toBe([20, 27, 37][i]);
  }
  expect(base.pool.candidates).toHaveLength(17);
  const n = calls.length;
  expect(await run()).toEqual(result);
  expect(calls.length).toBe(n);
});

it("stops when replacement makes the plan infeasible and refuses to replace an out-of-scope marker", async () => {
  const unavailable = base.pool.candidates.find(
    (c) => c.surface === "order history page",
  )!;
  reply = (d) => {
    const { rows } = normal(d) as { rows: Record<string, string>[] };
    rows[0] = {
      paragraphId: "p0002",
      status: "cannot_embed",
      marker: "⟦EXPR:unknown⟧",
    };
    return { rows };
  };
  await expect(run()).rejects.toThrow("cannot_embed");
  expect(calls).toHaveLength(2);
  reply = () => ({
    rows: [
      {
        paragraphId: "p0002",
        status: "cannot_embed",
        marker: "⟦EXPR:" + unavailable.id + "⟧",
      },
    ],
  });
  expect((await run()).status).toBe("needs_candidates");
  expect(reviews()).toHaveLength(0);
});

it("does not grant approval to a stale review, an invalid target, or unchanged rejected text", async () => {
  reply = (d) =>
    d.paragraphs
      ? {
          score: 3,
          approved: false,
          issues: [
            {
              scope: "level",
              level: "high",
              paragraphId: reviews().length === 1 ? "p9999" : "p0006",
              reason: "需重写这一段。",
            },
          ],
        }
      : normal(d);
  expect(await run()).toMatchObject({
    status: "needs_revision",
    reason: "unchanged_reviewed_text",
  });
  expect(reviews()).toHaveLength(2);
  expect(jobs().at(-1)).toHaveLength(1);
  expect(jobs().at(-1)![0].level).toBe("high");
  expect(readFileSync(journal(), "utf8")).not.toContain("p9999");
});

it("limits semantic changes to two rounds, leaving an unresolved review unapproved", async () => {
  reply = (d) => {
    if (d.paragraphs)
      return {
        approved: false,
        score: 2,
        issues: [
          {
            scope: "level",
            level: "high",
            paragraphId: "p0006",
            reason: "复核条件。",
          },
        ],
      };
    const { rows } = normal(d) as { rows: Record<string, string>[] };
    if (d.rows[0].revision)
      rows[0].text += "第" + d.rows[0].revision.round + "次修订。";
    return { rows };
  };
  const result = await run();
  expect(result.status).toBe("needs_revision");
  expect(result).not.toHaveProperty("versions");
  expect(reviews()).toHaveLength(3);
  expect(jobs().map((rows) => rows.length)).toEqual([5, 5, 5, 12, 1, 1]);
  expect(await run()).toEqual(result);
  expect(reviews()).toHaveLength(3);
});

it("sends exactly 26 selected positions from 51 overlapping candidates and never truncates an oversized card example", async () => {
  const { proposals } = await makePlanningFixtureV2();
  const full = proposals.slice(0, 26).map((c, i) => {
    const paragraphId = "p" + String(i + 1).padStart(4, "0");
    return {
      ...c,
      paragraphId,
      sourceSentenceId: "v2_sentence_" + paragraphId + "_0",
      chineseAnchor: "技术术语",
      kind: "technical" as const,
    };
  });
  const overlaps = full.slice(0, 25).map((c) => ({
    ...c,
    quote: c.quote.split(" ")[0],
    lemma: c.quote.split(" ")[0],
    kind: "general" as const,
  }));
  const text = full
    .map(
      (c, i) =>
        "Engineers checked the " +
        c.quote +
        (i === 0 ? " in a test of " + "performance ".repeat(110) : "") +
        ".",
    )
    .join("\n\n");
  const input = await inspectDailyBaseV2(text, {
    paragraphs: full.map((c) => ({
      paragraphId: c.paragraphId,
      chinese: "工程师检查了这个技术术语。",
    })),
    entities: [],
    candidates: [...full, ...overlaps],
  });
  expect(input.pool.candidates).toHaveLength(51);
  reply = (d) =>
    d.paragraphs
      ? approved
      : {
          rows: d.rows.map((r) =>
            r.level
              ? {
                  paragraphId: r.paragraphId,
                  text: "工程师检查了 " + r.expressions[0].marker + "。",
                }
              : {
                  occurrenceId: r.occurrenceId,
                  meaning: "测试含义",
                  explanation: "测试说明。",
                  exampleTranslation: "工程师检查了术语。",
                },
          ),
        };
  const result = await run(input);
  if (result.status !== "reviewed") throw Error(result.status);
  const selected = jobs()
    .flat()
    .filter((r) => r.level === "high")
    .flatMap((r) => r.expressions);
  expect(selected.map((e) => e.surface)).toEqual(full.map((c) => c.quote));
  expect(result.versions.high.learningWords).toBe(52);
  expect(result.versions.high.paragraphs[0].segments).toContainEqual(
    expect.objectContaining({ type: "expression", text: "schema validation" }),
  );
  expect(result.versions.high.cards).toHaveLength(12);
  expect(
    result.versions.high.cards.some(
      (c) => c.sourceSentenceId === full[0].sourceSentenceId,
    ),
  ).toBe(false);
  expect(reviews()[0].paragraphs[0].source.length).toBeGreaterThan(1200);
});
