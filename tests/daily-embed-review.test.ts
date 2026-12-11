import { expect, it } from "vitest";
import { z } from "zod";
import {
  reviewInputV2,
  reviewResponseV2Schema,
  validateReviewV2,
  type ReviewV2,
} from "../scripts/daily-embed-review";
import { createLearningSourceV2 } from "../src/lib/daily-counting";
import { termSchema } from "../src/lib/schemas";

async function fixture() {
  const original = "No one can reproduce the error in React with `retry()`.";
  const code = "```js\nretry();\n```";
  const source = await createLearningSourceV2(original + "\n\n" + code);
  const base = [
    {
      paragraphId: "p0001",
      text: "没人能在 React 中用 `retry()` 复现这个错误。",
    },
    { paragraphId: "p0002", text: code },
  ];
  const occurrenceId = "e_123456789abc_p0001_11_20";
  const sourceSentenceId = source.blocks[0].sentences[0].id;
  const card = {
    ...termSchema.parse({
      id: "c1",
      lemma: "reproduce",
      partOfSpeech: "verb",
      grammar: {},
      meaning: "复现",
      explanation: "指重现同样的错误或故障条件。",
      example: original,
      exampleTranslation: base[0].text,
    }),
    occurrenceId,
    sourceSentenceId,
  };
  type Version = Parameters<typeof reviewInputV2>[2]["low"];
  const low: Version = {
    paragraphs: [
      {
        paragraphId: "p0001",
        text: "没人能在 React 中用 `retry()` reproduce 这个错误。",
        segments: [
          { type: "text", text: "没人能在 React 中用 `retry()` " },
          {
            type: "term",
            text: "reproduce",
            occurrenceId,
            sourceSentenceId,
            conceptId: "c1",
            meaningZh: "复现",
            sourceRange: { paragraphId: "p0001", start: 11, end: 20 },
          },
          { type: "text", text: " 这个错误。" },
        ],
      },
      { ...base[1], segments: [{ type: "text", text: code }] },
    ],
    cards: [card],
  };
  const versions = {
    low,
    medium: structuredClone(low),
    high: structuredClone(low),
  };
  return { source, base, versions, occurrenceId };
}

it("reviews every restored source, base, final paragraph and word card, sharing only identical values", async () => {
  const { source, base, versions, occurrenceId } = await fixture();
  versions.high.cards[0].exampleTranslation = "每个人都能复现这个错误。";
  const input = reviewInputV2(source, base, versions);
  expect(input.paragraphs).toHaveLength(2);
  for (const [i, row] of input.paragraphs.entries()) {
    expect(row.source).toBe(source.blocks[i].original);
    expect(row.base).toBe(base[i].text);
    expect(row.low).toMatchObject({ text: versions.low.paragraphs[i].text });
    expect(row.medium).toEqual({ sameAs: "low" });
    expect(row.high).toEqual({ sameAs: "low" });
  }
  expect(input.paragraphs[0].entities[0]).toMatchObject({
    surface: "React",
    kind: "brand",
  });
  expect(input.cards.low[0]).toMatchObject(versions.low.cards[0]);
  expect(input.cards.medium).toEqual([{ occurrenceId, sameAs: "low" }]);
  expect(input.cards.high[0]).toMatchObject(versions.high.cards[0]);
  expect(JSON.stringify(input)).not.toContain("⟦PROTECTED");
});

it("preserves differences in word card status and the end of long translations", async () => {
  const { source, base, versions } = await fixture();
  const term = versions.medium.paragraphs[0].segments[1];
  if (term.type === "text") throw Error("Missing fixture term");
  term.type = "expression";
  versions.medium.cards = [];
  const high = versions.high.paragraphs[0];
  const tail = "测试".repeat(3000) + "最后一个条件。";
  high.text += tail;
  high.segments.push({ type: "text", text: tail });
  const input = reviewInputV2(source, base, versions);
  expect(input.paragraphs[0].medium).toMatchObject({
    expressions: [{ type: "expression", meaningZh: "复现" }],
  });
  expect(input.paragraphs[0].high).toMatchObject({ text: high.text });
  expect(input.cards.medium).toEqual([]);
});

it("does not submit missing paragraphs or stale text for review", async () => {
  const { source, base, versions } = await fixture();
  expect(() => reviewInputV2(source, base.slice(1), versions)).toThrow(
    "complete",
  );
  versions.high.paragraphs.reverse();
  expect(() => reviewInputV2(source, base, versions)).toThrow("order");
  versions.high.paragraphs.reverse();
  versions.low.paragraphs[0].text = "另一个版本。";
  expect(() => reviewInputV2(source, base, versions)).toThrow("segments");
});

it("requires a coherent decision and strict issue fields in the model and journal contract", () => {
  expect(z.toJSONSchema(reviewResponseV2Schema)).toMatchObject({
    type: "object",
  });
  const issue = { scope: "base", paragraphId: "p0001", reason: "遗漏否定" };
  const valid = { approved: true, score: 4, issues: [] };
  expect(reviewResponseV2Schema.parse(valid)).toEqual(valid);
  for (const response of [
    { ...valid, score: 3.9 },
    { ...valid, score: 6 },
    { ...valid, issues: [issue] },
    { ...valid, approved: false },
    { ...valid, approved: false, score: -1, issues: [issue] },
    ...[
      { ...issue, reason: " " },
      { ...issue, level: "high" },
      { ...issue, scope: "level" },
      { ...issue, scope: "level", level: "invalid" },
      { ...issue, scope: "card" },
    ].map((item) => ({ approved: false, score: 2, issues: [item] })),
  ])
    expect(reviewResponseV2Schema.safeParse(response).success).toBe(false);
});

it("ties issues to actual paragraphs and selected cards, including levels shared by reference", async () => {
  const { source, base, versions, occurrenceId } = await fixture();
  const input = reviewInputV2(source, base, versions);
  const review: ReviewV2 = {
    approved: false,
    score: 3,
    issues: [
      { scope: "source", paragraphId: "p0001", reason: "原文有技术错误" },
      { scope: "base", paragraphId: "p0001", reason: "遗漏否定" },
      {
        scope: "level",
        level: "medium",
        paragraphId: "p0001",
        reason: "搭配不自然",
      },
      { scope: "card", occurrenceId, reason: "例句翻译不准确" },
    ],
  };
  expect(validateReviewV2(input, review)).toEqual(review);
  for (const issue of review.issues) {
    const invalid =
      issue.scope === "card"
        ? { ...issue, occurrenceId: "e_123456789abc_p0001_50_55" }
        : { ...issue, paragraphId: "p9999" };
    expect(() =>
      validateReviewV2(input, { ...review, issues: [invalid] }),
    ).toThrow("Unknown");
  }
});
