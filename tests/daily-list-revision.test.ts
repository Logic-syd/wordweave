import { expect, it, vi } from "vitest";
import seed from "../src/content/daily-seed.json";
import {
  generationSchema,
  type Generation,
  type Segment,
} from "../src/lib/schemas";
import { parseSource, plainSegments } from "../src/lib/markdown";
import type { DailyModel } from "../scripts/daily-model";
import {
  reviseDailyVersion,
  verifyRevisionScope,
} from "../scripts/daily-revision";

// Q31 reproduces the Dec 31 Web Vitals findings with synthetic list text.
// A broad request to de-duplicate the source twice dropped the fifth item.
const duplicate = "low p0031 原文连续两条介绍 CrUX Vis，内容大幅重复。";
const repeated =
  "low p0032 译文出现重复的“Lighthouse Lighthouse”，应核对并去重。";
const body = "Lighthouse 可以检测加载速度。";
const row = (id: string, text: string) => ({
  id,
  segments: [{ type: "text" as const, text }] as Segment[],
});
function fixture(issues = [duplicate, repeated]) {
  const article = seed[0].articles[0];
  const draft = generationSchema.parse(article.versions.medium.content);
  const sourceText = [
    article.sourceText,
    "- A network.\n- The first report.\n- A different tool.\n- CrUX Vis history.\n- CrUX Vis details.",
    "1. Code changes affect timing.\n2. Lighthouse Lighthouse measures speed.\n3. See `tools`.",
  ].join("\n\n");
  const [a, b] = parseSource(sourceText).slice(-2);
  draft.paragraphs.push(
    {
      ...row(
        a.id,
        "- 网络。\n- 首份报告。\n- 另一种工具。\n- CrUX Vis 历史。\n- CrUX Vis 详情。",
      ),
      original: a.original,
    },
    {
      ...row(
        b.id,
        "1. 改代码会影响计时。\n2. Lighthouse Lighthouse 可以检测加载速度。\n3. 参见 `tools`。",
      ),
      original: b.original,
    },
  );
  type Request = (
    _stage: string,
    schema: typeof generationSchema,
    _instruction: string,
    _input: {
      editableParagraphIds: string[];
      source: { id: string; text: string; protectedTokens: string[] }[];
      current: { paragraphs: Generation["paragraphs"] };
    },
  ) => unknown;
  const request = vi.fn<Request>((_stage, schema) =>
    schema.parse({ terms: [], paragraphs: [row("p0032.item2", body)] }),
  );
  const checkpoint = async (
    _stage: string,
    _schema: unknown,
    run: () => Promise<unknown>,
  ) => run();
  const model = { request, checkpoint } as unknown as DailyModel;
  const context = {
    sourceText,
    draft,
    issues,
    parent: "a".repeat(20),
    level: "low" as const,
  };
  const limits = { issues, minimum: 20 };
  const run = (paragraphs?: Generation["paragraphs"]) => {
    if (paragraphs)
      request.mockImplementationOnce((_stage, schema) =>
        schema.parse({ terms: [], paragraphs }),
      );
    return reviseDailyVersion(
      model,
      "1",
      context.level,
      sourceText,
      draft,
      limits,
      AbortSignal.timeout(10000),
      undefined,
      context.parent,
    );
  };
  return { request, run, draft, context, limits };
}

it("Q31 locks all five entries when the reviewer cannot identify one and sends only the other list’s named entry", async () => {
  const { request, run, draft, context, limits } = fixture();
  const updated = await run();
  expect(request).toHaveBeenCalledOnce();
  const input = request.mock.calls[0][3];
  expect(input.editableParagraphIds).toEqual(["p0032.item2"]);
  expect(input.source).toMatchObject([
    { id: "p0032.item2", text: "Lighthouse Lighthouse measures speed." },
  ]);
  expect(input.current.paragraphs).toEqual([
    row("p0032.item2", "Lighthouse Lighthouse 可以检测加载速度。"),
  ]);
  expect(updated.paragraphs.slice(0, -1)).toEqual(
    draft.paragraphs.slice(0, -1),
  );
  expect(plainSegments(updated.paragraphs.at(-1)!.segments)).toBe(
    "1. 改代码会影响计时。\n2. " + body + "\n3. 参见 `tools`。",
  );
  verifyRevisionScope(
    context,
    limits,
    generationSchema.parse(updated),
    undefined,
  );
});
it("Q31 stops before the request for an ambiguous list-only finding", async () => {
  const { request, run } = fixture([duplicate]);
  await expect(run()).rejects.toThrow(/list item/i);
  expect(request).not.toHaveBeenCalled();
});
it.each(
  [
    [row("p0031", "- 网络。\n- 首份报告。\n- 另一种工具。\n- CrUX Vis 历史。")],
    [row("p0032.item1", body)],
    [row("p0032.item2", body), row("p0032.item2", body)],
    [row("p0032.item2", "- " + body)],
    [row("p0032.item2", body + "\n- 额外添加。")],
    [row("p0032.item2", " ")],
    [row("p0032.item2", "篡改 ⟦PROTECTED_31_0⟧")],
    [{ ...row("p0032.item2", body), translationStatus: "refused" as const }],
  ].map((paragraphs) => ({ paragraphs })),
)(
  "Q31 refuses out-of-scope, repeated, malformed or destructive list patches %#",
  async ({ paragraphs }) => {
    const { run, draft } = fixture();
    const original = structuredClone(draft);
    await expect(run(paragraphs)).rejects.toThrow();
    expect(draft).toEqual(original);
  },
);

it("Q31 reassembles two item edits by ID in source order without borrowing their protected tokens", async () => {
  const { request, run } = fixture([
    "low p0032.item2 修订名称",
    "low p0032.item3 修改语序",
  ]);
  const updated = await run([
    row("p0032.item3", "另见 ⟦PROTECTED_31_0⟧。"),
    row("p0032.item2", body),
  ]);
  expect(request.mock.calls[0][3].source.map((s) => s.protectedTokens)).toEqual(
    [[], ["⟦PROTECTED_31_0⟧"]],
  );
  expect(plainSegments(updated.paragraphs.at(-1)!.segments)).toBe(
    "1. 改代码会影响计时。\n2. " + body + "\n3. 另见 `tools`。",
  );
});

it("Q31 preserves a citation and rejects an item-local patch citing a different list item", async () => {
  const { request, run, draft } = fixture([
    "low p0032.item1 第一个词卡语序需要修正",
    "low p0032.item2 修改品牌名",
  ]);
  const term = {
    ...draft.terms[0],
    id: "d_code",
    lemma: "Code changes",
    meaning: "代码更改",
    example: "Code changes affect timing.",
  };
  draft.terms.push(term);
  const card = {
    type: "term" as const,
    termId: term.id,
    meaning: term.meaning,
    sentence: term.example,
    text: term.lemma,
  };
  draft.paragraphs.at(-1)!.segments = [
    { type: "text", text: "1. " },
    card,
    {
      type: "text",
      text: "影响计时。\n2. Lighthouse Lighthouse 可以检测加载速度。\n3. 参见 `tools`。",
    },
  ];
  const patch = (sentence: string) => [
    {
      id: "p0032.item1",
      segments: [
        { ...card, sentence },
        { type: "text" as const, text: "会影响计时。" },
      ],
    },
  ];
  await expect(run(patch("daily_sentence_p0032.item2_0"))).rejects.toThrow(
    /another paragraph/,
  );
  const result = await run(patch("daily_sentence_p0032.item1_0"));
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.paragraphs.at(-1)!.segments).toContainEqual(card);
  expect(result.terms).toEqual(draft.terms);
});

it("Q31 does not choose between two entries containing the same quoted phrase", async () => {
  const { request, run } = fixture(["low p0031 “CrUX Vis” 需要复核"]);
  await expect(run()).rejects.toThrow(/list item/i);
  expect(request).not.toHaveBeenCalled();
});
