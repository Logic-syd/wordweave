import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import seed from "../src/content/daily-seed.json";
import { generationSchema } from "../src/lib/schemas";
import { parseSource } from "../src/lib/markdown";
import { learningEnglishWords } from "../src/lib/daily-publication";
import { DailyModel } from "../scripts/daily-model";
import {
  applyDailyRevision,
  planRetentionParagraphs,
  issuesForLevel,
  reviseDailyVersion,
  reviewParagraphIds,
  densityOnlyRepair,
} from "../scripts/daily-revision";

const article = seed[0].articles[0];
const source = article.sourceText;
const blocks = parseSource(source);
const candidate = () =>
  generationSchema.parse(structuredClone(article.versions.medium.content));
function patch() {
  const draft = candidate();
  const paragraph = draft.paragraphs.find(
    (p) =>
      blocks.some(
        (b) =>
          b.id === p.id &&
          b.kind === "paragraph" &&
          !Object.keys(b.protected).length,
      ) && p.segments.some((s) => s.type === "term"),
  )!;
  const term = paragraph.segments.find((s) => s.type === "term")!;
  if (term.type !== "term") throw new Error("Fixture needs a word card.");
  term.meaning += "（语境释义）";
  const definition = draft.terms.find((t) => t.id === term.termId)!;
  definition.meaning = term.meaning;
  return { paragraphs: [paragraph], terms: [definition] };
}
const limits = {
  minimum: 20,
  issues: ["Fix the word-card meaning in medium."],
};
let directory: string;
let serial: number;
beforeEach(() => {
  serial = 0;
  directory = mkdtempSync(join(tmpdir(), "daily-revision-test-"));
  vi.stubEnv("OPENAI_API_KEY", "fixture-revision-key");
  vi.stubEnv("DAILY_OPENAI_MODEL", "fixture-model");
  vi.stubEnv("DAILY_OPENAI_BASE_URL", "https://api.openai.com/v1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});
function completion(value: unknown) {
  return Response.json({
    id: "fixture-revision-response-" + ++serial,
    model: "fixture-model",
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(value) } },
    ],
    usage: { prompt_tokens: 20, completion_tokens: 10 },
  });
}

describe("bounded daily editorial revisions", () => {
  it("allows for residual English on a density retry without crossing the floor", () => {
    const counts = [26, 16, 16, 16, 14, 13, 12, 11, 10, 10, 10, 10, 9, 6];
    const markdown = counts.map(() => "word ".repeat(50).trim()).join("\n\n");
    const draft = candidate();
    draft.paragraphs = parseSource(markdown).map((b, i) => ({
      ...draft.paragraphs[0],
      id: b.id,
      segments: [{ type: "text", text: "word ".repeat(counts[i]) }],
    }));
    expect(learningEnglishWords(draft, markdown)).toBe(179);
    function plannedCut(feedback?: string, floor = 20) {
      return planRetentionParagraphs(
        markdown,
        draft,
        -79,
        true,
        179 - floor,
        feedback,
      ).reduce(
        (n, p) =>
          n +
          ("maximumEnglishWords" in p
            ? p.currentEnglishWords - p.maximumEnglishWords
            : 0),
        0,
      );
    }
    expect(plannedCut()).toBe(87);
    expect(plannedCut("Invalid structured output")).toBe(87);
    expect(
      plannedCut("The revised 115 English words must be within 20–100."),
    ).toBe(102);
    expect(
      plannedCut("The revised 115 English words must be within 90–100.", 90),
    ).toBe(89);
  });

  it("expands the 137-word retry beyond four paragraphs only for matching limits", () => {
    // Synthetic tail. The four observed cuts left 108 words (137 - 29).
    const counts = [11, 12, 11, 12, ...Array(9).fill(10), 1];
    const markdown = counts.map(() => "word ".repeat(50).trim()).join("\n\n");
    const draft = candidate();
    draft.paragraphs = parseSource(markdown).map((b, i) => ({
      ...draft.paragraphs[0],
      id: b.id,
      segments: [{ type: "text", text: "word ".repeat(counts[i]) }],
    }));
    expect(learningEnglishWords(draft, markdown)).toBe(137);
    const retry = (floor: number) =>
      planRetentionParagraphs(
        markdown,
        draft,
        -37,
        true,
        117,
        `The revised 108 English words must be within ${floor}–100. Changed paragraph counts: p0002:11→6`,
      );
    expect(retry(30)).toHaveLength(4);
    expect(retry(20)).toHaveLength(5);
    expect(retry(20)[4]).toMatchObject({ maximumEnglishWords: 7 });
  });

  it("can expand a saturated eight-paragraph cut on a matching low retry", () => {
    // Observed top eight total 133 words. Synthetic tail supplies the other 98.
    const counts = [15, 15, 20, 14, 12, 15, 29, 13, ...Array(9).fill(10), 8];
    const markdown = counts.map(() => "word ".repeat(50).trim()).join("\n\n");
    const draft = candidate();
    draft.paragraphs = parseSource(markdown).map((b, i) => ({
      ...draft.paragraphs[0],
      id: b.id,
      segments: [{ type: "text", text: "word ".repeat(counts[i]) }],
    }));
    expect(learningEnglishWords(draft, markdown)).toBe(231);
    const plan = (feedback?: string) =>
      planRetentionParagraphs(markdown, draft, -131, true, 211, feedback);
    expect(plan()).toHaveLength(8);
    expect(
      plan("The revised 116 English words must be within 30–100."),
    ).toHaveLength(8);
    const retry = plan("The revised 116 English words must be within 20–100.");
    expect(retry).toHaveLength(11);
    expect(retry[10]).toMatchObject({ maximumEnglishWords: 2 });
    expect(
      plan("The revised 220 English words must be within 20–100."),
    ).toHaveLength(12);
  });

  it("plans the 176 → 100 word repair without relying on eight partial rewrites", () => {
    const counts = [
      6, 11, 13, 21, 6, 13, 9, 9, 21, 5, 5, 6, 5, 9, 12, 6, 2, 7, 8, 2,
    ];
    const markdown = counts.map(() => "word ".repeat(50).trim()).join("\n\n");
    const draft = candidate();
    draft.paragraphs = parseSource(markdown).map((b, i) => ({
      ...draft.paragraphs[0],
      id: b.id,
      segments: [{ type: "text", text: "word ".repeat(counts[i]) }],
    }));
    expect(learningEnglishWords(draft, markdown)).toBe(176);
    const plan = planRetentionParagraphs(markdown, draft, -76, true, 156);
    expect(
      plan.map((p) =>
        "maximumEnglishWords" in p ? p.maximumEnglishWords : undefined,
      ),
    ).toEqual([0, 0, 0, 0, 0, 7]);
    const tight = planRetentionParagraphs(markdown, draft, -76, true, 76);
    expect(
      tight.reduce(
        (n, p) =>
          n +
          ("maximumEnglishWords" in p
            ? p.currentEnglishWords - p.maximumEnglishWords
            : 0),
        0,
      ),
    ).toBe(76);
  });

  it("can reduce excessive English in planned prose without touching protected content", async () => {
    const draft = candidate();
    const count = learningEnglishWords(draft, source);
    const fetcher = vi.fn(async (_url, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      const data = JSON.parse(request.messages[1].content);
      expect(data.retentionPlan.removedWordsNeeded).toBe(1);
      expect(data.retentionPlan.additionalWordsNeeded).toBe(0);
      expect(data.retentionPlan.paragraphs.length).toBeGreaterThan(0);
      expect(
        data.retentionPlan.paragraphs.some(
          (p: { currentEnglishWords: number; maximumEnglishWords: number }) =>
            p.maximumEnglishWords < p.currentEnglishWords,
        ),
      ).toBe(true);
      const paragraph = structuredClone(
        data.current.paragraphs.find((p: { segments: { type: string }[] }) =>
          p.segments.some((s) => s.type === "term"),
        ),
      );
      const index = paragraph.segments.findIndex(
        (s: { type: string }) => s.type === "term",
      );
      paragraph.segments[index] = {
        type: "text",
        text: paragraph.segments[index].meaning,
      };
      return completion({ terms: [], paragraphs: [paragraph] });
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await reviseDailyVersion(
      new DailyModel(directory),
      "1",
      "low",
      source,
      draft,
      {
        minimum: 20,
        maximum: count - 1,
        issues: ["Reduce excessive English"],
        densityOnly: true,
      },
      AbortSignal.timeout(5000),
    );
    expect(learningEnglishWords(result, source)).toBeLessThan(count);
    for (const block of blocks.filter((b) => Object.keys(b.protected).length))
      expect(result.paragraphs.find((p) => p.id === block.id)).toEqual(
        draft.paragraphs.find((p) => p.id === block.id),
      );
  });
  it("keeps high's density repair local when the blocking review issues only name medium", () => {
    expect(densityOnlyRepair([], true, false, 5)).toBe(true);
    expect(
      densityOnlyRepair(["high has an actual meaning error"], true, false, 5),
    ).toBe(false);
    expect(densityOnlyRepair([], true, false, 0)).toBe(false);
    expect(densityOnlyRepair([], false, true, 0)).toBe(false);
  });
  it("resolves named review paragraphs and rejects invented or literal-content targets", () => {
    const id = patch().paragraphs[0].id;
    expect(reviewParagraphIds([`${id} medium：否定错误`], blocks)).toEqual(
      new Set([id]),
    );
    expect(reviewParagraphIds(["全篇中文不自然"], blocks)).toBeUndefined();
    expect(() => reviewParagraphIds(["p9999 high：否定错误"], blocks)).toThrow(
      "unknown or non-prose",
    );
    const withCode = parseSource(source + "\n\n```js\nconst value = 42;\n```");
    expect(() =>
      reviewParagraphIds([`${withCode.at(-1)!.id} high`], withCode),
    ).toThrow("non-prose");
  });
  it("sends only a named semantic paragraph and its cards, keeping unrelated prose unchanged", async () => {
    const draft = candidate(),
      change = patch(),
      id = change.paragraphs[0].id;
    const fetcher = vi.fn(async (_url, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      const data = JSON.parse(request.messages[1].content);
      expect(data.editableParagraphIds).toEqual([id]);
      expect(data.source.map((b: { id: string }) => b.id)).toEqual([id]);
      expect(data.current.paragraphs.map((b: { id: string }) => b.id)).toEqual([
        id,
      ]);
      const related = new Set(
        draft.paragraphs
          .find((p) => p.id === id)!
          .segments.flatMap((s) => (s.type === "term" ? [s.termId] : [])),
      );
      expect(
        data.current.terms.every((t: { id: string }) => related.has(t.id)),
      ).toBe(true);
      expect(request.messages[0].content).toContain("双重否定");
      expect(request.messages[0].content).toContain("明确区分原文说法和译注");
      return completion(change);
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await reviseDailyVersion(
      new DailyModel(directory),
      "2",
      "medium",
      source,
      draft,
      { ...limits, issues: [`${id} medium：修正否定与中文句式`] },
      AbortSignal.timeout(5000),
    );
    for (const paragraph of draft.paragraphs)
      if (paragraph.id !== id)
        expect(result.paragraphs.find((p) => p.id === paragraph.id)).toEqual(
          paragraph,
        );
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("repairs only the named levels, while shared issues apply to each level", () => {
    const issues = ["p0019（high 档）释义遗漏", "p0028（medium 档）否定遗漏"];
    expect(issuesForLevel(issues, "low")).toEqual([]);
    expect(issuesForLevel(issues, "medium")).toEqual([issues[1]]);
    expect(issuesForLevel(issues, "high")).toEqual([issues[0]]);
    expect(issuesForLevel(["所有档位都缺少否定"], "low")).toHaveLength(1);
  });
  it("updates the specified paragraph and card while preserving the source and other paragraphs", () => {
    const draft = candidate();
    const before = JSON.stringify(draft);
    const change = patch();
    const result = applyDailyRevision(source, draft, change, limits);
    expect(JSON.stringify(draft)).toBe(before);
    expect(result.paragraphs.map((p) => p.original)).toEqual(
      draft.paragraphs.map((p) => p.original),
    );
    expect(result.terms.find((t) => t.id === change.terms[0].id)?.meaning).toBe(
      change.terms[0].meaning,
    );
    for (const paragraph of draft.paragraphs)
      if (paragraph.id !== change.paragraphs[0].id)
        expect(result.paragraphs.find((p) => p.id === paragraph.id)).toEqual(
          paragraph,
        );
  });
  it("rejects missing, duplicate, code, or damaged protected paragraphs", () => {
    const draft = candidate();
    const change = patch();
    expect(() =>
      applyDailyRevision(
        source,
        draft,
        { ...change, paragraphs: [{ ...change.paragraphs[0], id: "missing" }] },
        limits,
      ),
    ).toThrow("existing prose");
    expect(() =>
      applyDailyRevision(
        source,
        draft,
        { ...change, paragraphs: [change.paragraphs[0], change.paragraphs[0]] },
        limits,
      ),
    ).toThrow("distinct");
    const withCode = source + "\n\n```js\nconst value = 42;\n```";
    const code = parseSource(withCode).at(-1)!;
    expect(() =>
      applyDailyRevision(
        withCode,
        draft,
        {
          terms: [],
          paragraphs: [
            { id: code.id, segments: [{ type: "text", text: "changed" }] },
          ],
        },
        limits,
      ),
    ).toThrow("existing prose");
    const protectedBlock = blocks.find((b) => Object.keys(b.protected).length)!;
    expect(() =>
      applyDailyRevision(
        source,
        draft,
        {
          terms: [],
          paragraphs: [
            {
              id: protectedBlock.id,
              segments: [{ type: "text", text: "丢失保护内容" }],
            },
          ],
        },
        limits,
      ),
    ).toThrow();
  });
  it("keeps protected paragraphs untouched when a density-only response echoes unsolicited damaged text", () => {
    const draft = candidate();
    const change = patch();
    const protectedBlock = blocks.find((b) => Object.keys(b.protected).length)!;
    const unexpected = {
      id: protectedBlock.id,
      segments: [{ type: "text" as const, text: "丢失保护内容" }],
    };
    const result = applyDailyRevision(
      source,
      draft,
      { ...change, paragraphs: [...change.paragraphs, unexpected] },
      limits,
      new Set(change.paragraphs.map((p) => p.id)),
    );
    expect(result.paragraphs.find((p) => p.id === protectedBlock.id)).toEqual(
      draft.paragraphs.find((p) => p.id === protectedBlock.id),
    );
    const unsafe = structuredClone(change);
    unsafe.paragraphs[0].segments.push({
      type: "text",
      text: " [新增](https://injected.example)",
    });
    expect(() =>
      applyDailyRevision(
        source,
        draft,
        unsafe,
        limits,
        new Set(change.paragraphs.map((p) => p.id)),
      ),
    ).toThrow();
  });
  it("sends only planned unprotected prose for a density-only repair, preserving saved receipts and other content", async () => {
    const draft = candidate();
    const currentWords = learningEnglishWords(draft, source);
    const fetcher = vi.fn(async (_url, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      const data = JSON.parse(request.messages[1].content);
      const ids = data.retentionPlan.paragraphs.map(
        (p: { id: string }) => p.id,
      );
      expect(ids.length).toBeGreaterThan(1);
      expect(data.source.map((b: { id: string }) => b.id)).toEqual(
        expect.arrayContaining(ids),
      );
      expect(data.source).toHaveLength(ids.length);
      for (const paragraph of data.source) {
        expect(paragraph.protectedTokens).toEqual([]);
        expect(
          Object.keys(blocks.find((b) => b.id === paragraph.id)!.protected),
        ).toHaveLength(0);
      }
      expect(data.current.paragraphs.map((p: { id: string }) => p.id)).toEqual(
        data.source.map((b: { id: string }) => b.id),
      );
      expect(request.messages[0].content).toContain("纯英文密度修订");
      expect(request.messages[0].content).toContain("保留所有译注");
      const paragraph = structuredClone(
        draft.paragraphs.find((p) => p.id === ids[0])!,
      );
      // The fixture changes no words: it must fail the full-article minimum,
      // without checkpointing or spending more than its single model attempt.
      return completion({ terms: [], paragraphs: [paragraph] });
    });
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await expect(
      reviseDailyVersion(
        model,
        "1",
        "high",
        source,
        draft,
        {
          minimum: currentWords + 25,
          issues: ["英文保留量不足"],
          densityOnly: true,
        },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toThrow("English words");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(model.statistics().requests).toBe(1);
    expect(
      JSON.parse(readFileSync(join(directory, "journal.json"), "utf8"))
        .checkpoints,
    ).toEqual({});
  });
  it("rejects invented word-card quotes and insufficient retention", () => {
    const change = patch();
    const word = change.paragraphs[0].segments.find((s) => s.type === "term")!;
    if (word.type === "term")
      word.sentence = "This sentence was never in the original article.";
    expect(() =>
      applyDailyRevision(source, candidate(), change, limits),
    ).toThrow("original sentence");
    expect(() =>
      applyDailyRevision(source, candidate(), patch(), {
        ...limits,
        minimum: learningEnglishWords(candidate(), source) + 100,
      }),
    ).toThrow("English words");
  });
  it("rejects appending the entire original paragraph to pad English retention", () => {
    const change = patch();
    const paragraph = change.paragraphs[0];
    paragraph.segments.push({ type: "text", text: " " + paragraph.original });
    expect(() =>
      applyDailyRevision(source, candidate(), change, limits),
    ).toThrow("copies its entire English source");
  });
  it("reuses a validated revision but rechecks a changed draft", async () => {
    const fetcher = vi.fn(async () => completion(patch()));
    vi.stubGlobal("fetch", fetcher);
    let model = new DailyModel(directory);
    const run = (draft = candidate()) =>
      reviseDailyVersion(
        model,
        "1",
        "medium",
        source,
        draft,
        limits,
        AbortSignal.timeout(5000),
      );
    await run();
    model = new DailyModel(directory);
    await run();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const changed = candidate();
    changed.title += " updated";
    await run(changed);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(model.statistics().requests).toBe(2);
  });
  it("sends the global English shortfall even when review only names one local sentence", async () => {
    const draft = candidate();
    const currentWords = learningEnglishWords(draft, source);
    const fetcher = vi.fn(async () => completion(patch()));
    vi.stubGlobal("fetch", fetcher);
    await expect(
      reviseDailyVersion(
        new DailyModel(directory),
        "2",
        "high",
        source,
        draft,
        {
          minimum: currentWords + 63,
          issues: ["high p0025: remove the duplicate translation."],
        },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toThrow("English words");
    const request = JSON.parse(
      (fetcher.mock.calls as unknown as [string, RequestInit][])[0][1]
        .body as string,
    );
    const data = JSON.parse(request.messages[1].content);
    expect(data.retentionPlan).toMatchObject({
      currentWords,
      minimum: currentWords + 63,
      additionalWordsNeeded: 63,
    });
    const plan = data.retentionPlan.paragraphs as {
      id: string;
      currentEnglishWords: number;
      minimumEnglishWords: number;
    }[];
    expect(plan.length).toBeGreaterThan(1);
    expect(plan.length).toBeLessThanOrEqual(8);
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length);
    expect(
      plan.reduce(
        (sum, p) => sum + p.minimumEnglishWords - p.currentEnglishWords,
        0,
      ),
    ).toBeGreaterThanOrEqual(63);
    for (const paragraph of plan) {
      expect(blocks.find((b) => b.id === paragraph.id)?.kind).not.toBe(
        "heading",
      );
      expect(paragraph.minimumEnglishWords).toBeGreaterThan(
        paragraph.currentEnglishWords,
      );
    }
    expect(data.issues).toEqual([
      "high p0025: remove the duplicate translation.",
    ]);
    expect(request.messages[0].content).toContain(
      "独立于 issues 中局部句子问题",
    );
    expect(request.messages[0].content).toContain("普通 type=text");
  });
  it("does not checkpoint invalid repairs or reset their request count", async () => {
    const change = patch();
    change.paragraphs[0].id = "unknown";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => completion(change)),
    );
    const model = new DailyModel(directory);
    await expect(
      reviseDailyVersion(
        model,
        "1",
        "medium",
        source,
        candidate(),
        limits,
        AbortSignal.timeout(5000),
      ),
    ).rejects.toThrow("existing prose");
    const journal = JSON.parse(
      readFileSync(join(directory, "journal.json"), "utf8"),
    );
    expect(journal.checkpoints).toEqual({});
    expect(journal.attempts).toBe(1);
  });
});

it("recovers whole paragraphs when a density-only cut would drop below six cards, never for a meaning repair", () => {
  const draft = candidate();
  const patch = {
    terms: [],
    paragraphs: draft.paragraphs
      .filter((p) => p.segments.some((s) => s.type === "term"))
      .map((p) => ({
        ...p,
        segments: p.segments.map((s) =>
          s.type === "term" ? { type: "text" as const, text: s.meaning } : s,
        ),
      })),
  };
  const count = learningEnglishWords(draft, source);
  const revision = {
    issues: ["Reduce English"],
    minimum: 1,
    maximum: count - 1,
  };
  expect(() => applyDailyRevision(source, draft, patch, revision)).toThrow(
    /at least six/,
  );
  const fixed = applyDailyRevision(source, draft, patch, {
    ...revision,
    densityOnly: true,
  });
  expect(fixed.terms.length).toBeGreaterThanOrEqual(6);
  expect(fixed.terms.length).toBeLessThan(draft.terms.length);
  expect(learningEnglishWords(fixed, source)).toBeLessThan(count);
  expect(() =>
    applyDailyRevision(source, draft, patch, {
      ...revision,
      densityOnly: true,
      maximum: 1,
    }),
  ).toThrow(/must be within/);
});
