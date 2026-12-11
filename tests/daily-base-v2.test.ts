import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DailyModel } from "../scripts/daily-model";
import { generateDailyBaseV2, inspectDailyBaseV2 } from "../scripts/daily-base";
import { planLearningLevels } from "../scripts/daily-plan";
import { ContentRefusalError } from "../src/lib/model-refusal";
import {
  exampleBaseResponseV2 as fixture,
  exampleSourceV2 as source,
} from "./fixtures/daily-base-v2";

let directory: string;
const key = "test-only-private-api-credential";
const journal = () => join(directory, "journal.json");
const readJournal = () => JSON.parse(readFileSync(journal(), "utf8"));
function persist(value: unknown) {
  writeFileSync(journal(), JSON.stringify(value));
}
const replies: unknown[] = [];
const requests: {
  blocks: { paragraphId: string; masked: string }[];
  feedback?: unknown[];
  existing?: unknown[];
}[] = [];
function run(text = source, signal = AbortSignal.timeout(10000)) {
  return generateDailyBaseV2(new DailyModel(directory), "1", text, signal);
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "wordweave-v2-base-"));
  vi.stubEnv("DAILY_DEEPSEEK_API_KEY", key);
  vi.stubEnv("DAILY_DEEPSEEK_MODEL", "fixture-model");
  vi.stubEnv("DAILY_DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const { messages } = JSON.parse(String(init.body));
      requests.push(JSON.parse(messages[1].content));
      const reply = replies.shift();
      if (reply instanceof Response) return reply;
      if (reply === undefined) throw Error("Unexpected model request");
      return Response.json({
        id: "simulated-" + requests.length,
        model: "fixture-model",
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                typeof reply === "string" ? reply : JSON.stringify(reply),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  replies.length = requests.length = 0;
  rmSync(directory, { recursive: true, force: true });
});

it("returns a standalone base with source-bound candidates, skips an advisory shortfall, and reuses the journal", async () => {
  replies.push(fixture);
  const result = await run();
  expect(result.status).toBe("base_ready");
  expect(result.chineseMarkdown).toContain("谁也没能复现");
  expect(result.chineseMarkdown).toContain("如果没有设置日期筛选条件");
  expect(result.chineseMarkdown).toContain("`EXPLAIN`");
  expect(result.chineseMarkdown).toContain(
    "[the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html)",
  );
  expect(result.chineseMarkdown).not.toContain("⟦");
  expect(result.pool.candidates).toHaveLength(17);
  expect(result.rejected).toEqual([]);
  expect(result).not.toHaveProperty("approved");
  const plan = planLearningLevels(result.pool, { baseHash: result.baseHash });
  if (plan.status !== "planned") throw Error(plan.reason);
  expect(plan.plan.baseHash).toBe(result.baseHash);
  expect(plan.plan.levels.high.belowReference).toBe(true);
  expect(JSON.stringify(requests)).not.toMatch(/EXPLAIN|using-explain|https:/);
  expect(await run()).toEqual(result);
  expect(requests).toHaveLength(1);
  expect(readJournal().attempts).toBe(1);
  expect(readFileSync(journal(), "utf8")).not.toContain(key);
});

it("retains the translated paragraphs despite bad entities, invented positions, injected fields and duplicate candidates", async () => {
  const first = fixture.candidates[0];
  const invalid = [
    null,
    { ...first, id: "invented" },
    { ...first, quote: "not in the source" },
    { ...first, occurrenceIndex: undefined },
    { ...first, chineseAnchor: "不存在的锚点" },
    { ...first, sourceSentenceId: "v2_sentence_p0003_0" },
    first,
  ];
  replies.push({
    ...fixture,
    candidates: [...fixture.candidates, ...invalid],
    entities: [
      {},
      {
        paragraphId: first.paragraphId,
        sourceSentenceId: first.sourceSentenceId,
        quote: "imaginary",
        kind: "company",
        occurrenceIndex: 0,
      },
    ],
  });
  const result = await run();
  expect(result.pool.candidates).toHaveLength(fixture.candidates.length);
  expect(result.rejected).toHaveLength(invalid.length + 2);
  expect(JSON.stringify(readJournal().checkpoints)).not.toMatch(
    /invented|不存在的锚点|imaginary/,
  );
  expect(await run()).toEqual(result);
  expect(requests).toHaveLength(1);
});

it("only repairs a damaged paragraph, preserving the rest and never resending the raw link", async () => {
  const bad = structuredClone(fixture);
  bad.paragraphs[4].chinese = "链接损坏。";
  replies.push(bad, {
    paragraphs: [fixture.paragraphs[4]],
    candidates: fixture.candidates, // Includes unrequested paragraphs.
    entities: [],
  });
  const result = await run();
  expect(requests).toHaveLength(2);
  expect(requests[1].blocks.map((b) => b.paragraphId)).toEqual(["p0005"]);
  expect(requests[1].feedback).toHaveLength(1);
  expect(JSON.stringify(requests)).not.toContain("postgresql.org");
  expect(result.pool.candidates).toHaveLength(17);
  expect(result.chineseMarkdown).not.toContain("链接损坏");
  expect(await run()).toEqual(result);
  expect(requests).toHaveLength(2);
});

it("persists only verified paragraphs across a failed repair, then resumes without rebilling valid work", async () => {
  const missing = { ...fixture, paragraphs: fixture.paragraphs.slice(1) };
  replies.push(missing, {
    paragraphs: [fixture.paragraphs[0], fixture.paragraphs[0]],
    candidates: [],
    entities: [],
  });
  await expect(run()).rejects.toThrow("p0001");
  expect(requests).toHaveLength(2);
  expect(JSON.stringify(readJournal().checkpoints)).not.toContain(
    "为什么这么慢",
  );
  replies.push({
    paragraphs: [fixture.paragraphs[0]],
    candidates: [],
    entities: [],
  });
  expect((await run()).status).toBe("base_ready");
  expect(
    requests.slice(1).map((r) => r.blocks.map((b) => b.paragraphId)),
  ).toEqual([["p0001"], ["p0001"]]);
  expect(readJournal().attempts).toBe(3);
});

it("repairs only a corrupt cached translation, and separates model and document revisions in the same budget", async () => {
  replies.push(fixture);
  const first = await run();
  const state = readJournal();
  const baseKey = Object.keys(state.checkpoints).find((k) =>
    k.endsWith(".p0003"),
  )!;
  state.checkpoints[baseKey].paragraph.chinese = "错误的中文。";
  persist(state);
  replies.push({
    paragraphs: [fixture.paragraphs[2]],
    candidates: fixture.candidates.filter((c) => c.paragraphId === "p0003"),
    entities: [],
  });
  expect(await run()).toEqual(first);
  expect(requests[1].blocks.map((b) => b.paragraphId)).toEqual(["p0003"]);
  vi.stubEnv("DAILY_DEEPSEEK_MODEL", "new-fixture-model");
  replies.push(fixture, fixture);
  await run();
  const changed = await run(
    source.replace(
      "During a routine deployment",
      "During a routine deployment in April",
    ),
  );
  expect(changed.baseHash).not.toBe(first.baseHash);
  expect(requests.map((r) => r.blocks.length)).toEqual([6, 1, 6, 6]);
  expect(readJournal().attempts).toBe(4);
});

it("uses exactly one candidate-only supplement and recovers it after restart", async () => {
  const small = { ...fixture, candidates: fixture.candidates.slice(0, 3) };
  replies.push(small, { candidates: fixture.candidates });
  const first = await run();
  expect(first.status).toBe("base_ready");
  expect(first.supplementStatus).toBe("checked");
  expect(first.pool.candidates).toHaveLength(17);
  expect(first.rejected).toHaveLength(3);
  expect(requests[1].existing).toHaveLength(3);
  expect(JSON.stringify(requests[1])).not.toContain("postgresql.org");
  expect(await run()).toEqual(first);
  expect(requests).toHaveLength(2);
});

it.each([{ candidates: [] }, "invalid JSON"])(
  "keeps the complete Chinese base when the optional top-up fails to add vocabulary (%j)",
  async (reply) => {
    replies.push({ ...fixture, candidates: [] }, reply);
    const result = await run();
    expect(result.status).toBe("needs_candidates");
    expect(result.shortage?.availableLearningWords).toBe(0);
    expect(result.chineseMarkdown).toContain("谁也没能复现");
    expect(await run()).toEqual(result);
    expect(requests).toHaveLength(2);
  },
);

it("rejects English clauses disguised as entities but keeps a verified name and excludes only that occurrence", async () => {
  const text =
    "Apple tested the change. No one can reproduce it without permission.";
  const row = {
    paragraphId: "p0001",
    sourceSentenceId: "v2_sentence_p0001_0",
    quote: "Apple",
    occurrenceIndex: 0,
    kind: "brand",
  };
  const reply = {
    paragraphs: [
      {
        paragraphId: row.paragraphId,
        chinese: "Apple 测试了这次改动。没有权限，谁也无法复现这个问题。",
      },
    ],
    candidates: [],
    entities: [
      row,
      {
        ...row,
        sourceSentenceId: "v2_sentence_p0001_1",
        quote: "No one can reproduce it",
      },
    ],
  };
  const result = await inspectDailyBaseV2(text, reply);
  expect(result.pool.source.entities.map((e) => e.surface)).toEqual(["Apple"]);
  expect(result.rejected).toHaveLength(1);
  reply.paragraphs[0].chinese =
    "Apple 测试了改动。No one can reproduce it，除非获得权限。";
  await expect(inspectDailyBaseV2(text, reply)).rejects.toThrow(
    "Translate remaining English",
  );
});

it("recovers from invalid JSON only once, without retrying refusals or authentication failures", async () => {
  replies.push("not JSON", "bad JSON");
  await expect(run()).rejects.toThrow(SyntaxError);
  expect(requests).toHaveLength(2);
  expect(readJournal().checkpoints).toEqual({});
  replies.push(Response.json({ error: { message: key } }, { status: 401 }));
  await expect(run()).rejects.toMatchObject({ kind: "authentication" });
  replies.push(
    Response.json({ choices: [{ finish_reason: "content_filter" }] }),
  );
  await expect(run()).rejects.toBeInstanceOf(ContentRefusalError);
  const refusal = structuredClone(fixture);
  refusal.paragraphs[1].chinese = "抱歉，我无法翻译这段内容。";
  replies.push(refusal);
  await expect(run()).rejects.toBeInstanceOf(ContentRefusalError);
  expect(requests).toHaveLength(5);
  expect(readJournal().attempts).toBe(5);
  expect(JSON.stringify(readJournal())).not.toMatch(
    /我无法翻译|test-only-private-api-credential/,
  );
  const aborted = AbortSignal.abort();
  await expect(run(source, aborted)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(readJournal().attempts).toBe(5);
});

it("does not burn the optional supplement on an authentication failure", async () => {
  replies.push(
    { ...fixture, candidates: [] },
    Response.json({ error: {} }, { status: 401 }),
    { candidates: fixture.candidates },
  );
  await expect(run()).rejects.toMatchObject({ kind: "authentication" });
  const result = await run();
  expect(result.status).toBe("base_ready");
  expect(requests.map((r) => r.existing?.length)).toEqual([undefined, 0, 0]);
  expect(readJournal().attempts).toBe(3);
});

it("does not submit literal-only material for translation or supplementation", async () => {
  const code = "```ts\nconst id = 1;\n```";
  const result = await run(code);
  expect(requests).toEqual([]);
  expect(result.chineseMarkdown).toBe(code);
  expect(result.status).toBe("needs_candidates");
});

it("keeps all valid neighboring proposals if a cached one is corrupt", async () => {
  replies.push(fixture);
  const first = await run();
  const state = readJournal();
  const candidateKey = Object.keys(state.checkpoints).find((k) =>
    k.includes(".p0002.candidates."),
  )!;
  state.checkpoints[candidateKey].candidates[0].id = "invented";
  persist(state);
  const second = await run();
  expect(second.pool.candidates).toHaveLength(first.pool.candidates.length - 1);
  expect(second.baseHash).toBe(first.baseHash);
  expect(second.poolHash).not.toBe(first.poolHash);
  expect(requests).toHaveLength(1);
});

it.each([
  { attempts: -1, inputCharacters: 1 },
  { attempts: 0 },
  { attempts: 0, inputCharacters: -1 },
])(
  "refuses a corrupt spend ledger before any provider call (%j)",
  (counts) => {
    persist({ version: 1, checkpoints: {}, calls: [], ...counts });
    expect(() => new DailyModel(directory)).toThrow("journal");
    expect(requests).toEqual([]);
  },
);
