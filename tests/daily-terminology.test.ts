import { expect, it } from "vitest";
import { parseSource } from "../src/lib/markdown";
import { generationSchema } from "../src/lib/schemas";
import { publicationLevels } from "../src/lib/daily-publication";
import {
  rejectedTerms,
  remainingTerms,
  termTargets,
} from "../scripts/daily-terminology";
import { planReviewEdits, checkEdits } from "../scripts/daily-edit-scope";

const english = [
  "## In-ovo sexing",
  "One chamber is different. This is called in-ovo sexing.",
  "Use in-ovo sexed hens. The cost of in-ovo sexing fell.",
  "A different test is done inside the embryo. We improved in-ovo sexing.",
  "- In-ovo sexing works.\n- A different process.",
].join("\n\n");
const blocks = parseSource(english);
const old = "胚胎内性别鉴定";
const heading = "low p0001：“In-ovo sexing”误译为“胚胎内性别鉴定”。";
const definition =
  "low p0002.s2：“胚胎内性别鉴定”错误表述了位置；同一术语在后文也需统一修正。";
function version() {
  const texts = [
    "## " + old,
    "两者有区别。这种方法称为" + old + "。",
    "选用经过" + old + "的母鸡。" + old + "的成本降低了。",
    "另一种检测是在胚胎内性别鉴定。我们改进了蛋内鉴定。",
    "- " + old + "有效。\n- 另一种方法。",
  ];
  const content = generationSchema.parse({
    title: "合成稿",
    paragraphs: blocks.map(({ id }, i) => ({
      id,
      segments: [{ type: "text", text: texts[i] }],
    })),
    terms: [],
  });
  return {
    content,
    processing: {
      provider: "openai" as const,
      model: "synthetic",
      completedAt: "2026-01-01T00:00:00Z",
      completionIds: ["test"],
      inputTokens: 0,
      outputTokens: 0,
    },
  };
}
function fixture() {
  const versions = { low: version(), medium: version(), high: version() };
  const terms = rejectedTerms(blocks, versions, [heading, definition]);
  const fix = () => {
    for (const level of publicationLevels)
      for (const row of versions[level].content.paragraphs) {
        if (row.id !== "p0004")
          row.segments[0].text = row.segments[0].text.replaceAll(
            old,
            level === "low" ? "在蛋内进行的性别鉴定" : "蛋内性别鉴定",
          );
      }
  };
  return { versions, terms, fix };
}

it("Q41 adds aligned sentences and list items to the same scoped request and keeps other senses locked", () => {
  const { versions, terms, fix } = fixture();
  const draft = structuredClone(versions.low.content);
  const extra = termTargets(blocks, draft, "low", terms);
  expect(extra.map((x) => x.split("：")[0])).toEqual([
    "low p0003.s1",
    "low p0003.s2",
    "low p0005.item1",
  ]);
  expect(termTargets(blocks, versions.medium.content, "medium", terms)).toEqual(
    [],
  );
  const edits = planReviewEdits({
    draft,
    sourceText: english,
    level: "low",
    issues: [heading, definition, ...extra],
    parent: "test",
  });
  expect(remainingTerms(blocks, versions, terms)).toHaveLength(15);
  fix();
  expect(remainingTerms(blocks, versions, terms)).toEqual([]);
  expect(() => checkEdits(edits, versions.low.content)).not.toThrow();
  versions.low.content.paragraphs[3].segments[0].text = "未经授权的修改。";
  expect(() => checkEdits(edits, versions.low.content)).toThrow(/locked/);
});

it("Q41 checks the full example translation even when the displayed expression differs", () => {
  const { versions, terms, fix } = fixture();
  fix();
  const draft = versions.high.content;
  const sentence = "The cost of in-ovo sexing fell.";
  draft.paragraphs[2].segments.push({
    type: "term",
    text: "cost",
    termId: "cost1",
    meaning: "费用",
    sentence,
  });
  draft.terms = generationSchema.shape.terms.parse([
    {
      id: "cost1",
      lemma: "cost",
      meaning: "费用",
      partOfSpeech: "noun",
      grammar: {},
      explanation: "花费",
      example: sentence,
      exampleTranslation: old + "的费用下降。",
    },
  ]);
  expect(remainingTerms(blocks, versions, terms)).toEqual([
    expect.stringContaining("[card-sense] high p0003 cost1"),
  ]);
  draft.terms[0].exampleTranslation = "蛋内性别鉴定的费用下降。";
  expect(remainingTerms(blocks, versions, terms)).toEqual([]);
  draft.terms[0].explanation = old + "的费用";
  expect(remainingTerms(blocks, versions, terms)).toHaveLength(1);
});

it.each([
  heading.replace("In-ovo sexing", "another method"),
  heading.replace(old, "另一种旧译"),
  heading.replace("p0001", "p0002.s1"),
  heading.replace("p0001", "p0003"),
  "[card-sense] low p0001 cost1 " + heading,
  heading + "词卡释义错误，全文统一修正。",
])(
  "Q41 cannot grant prose edits from an unverified pair or card-only issue %s",
  (issue) => {
    const { versions } = fixture();
    expect(rejectedTerms(blocks, versions, [issue, definition])).toEqual([]);
  },
);
it("Q41 a rejected translation is a check, not automatic permission for other sentences", () => {
  const { versions } = fixture();
  const terms = rejectedTerms(blocks, versions, [
    heading + "无需全文统一修正。",
  ]);
  expect(termTargets(blocks, versions.low.content, "low", terms)).toEqual([]);
  expect(remainingTerms(blocks, versions, terms)).toHaveLength(15);
});
it("Q41 ambiguous alignment stays blocked without widening repair access", () => {
  const { versions, terms } = fixture();
  versions.low.content.paragraphs[2].segments[0].text = old + "只剩一句。";
  expect(
    termTargets(blocks, versions.low.content, "low", terms).some((x) =>
      x.includes("p0003"),
    ),
  ).toBe(false);
  expect(remainingTerms(blocks, versions, terms)).toContainEqual(
    expect.stringContaining("low p0003.s1"),
  );
});

it.each(["merged", "quoted"])(
  "Q41 keeps evidence from a %s sentence without expanding uncertain edits",
  (mode) => {
    const { versions } = fixture();
    const draft = versions.low.content;
    const merged = mode === "merged";
    if (merged)
      draft.paragraphs[1].segments[0].text = "这种检查称为" + old + "。";
    const issue =
      heading.replace("p0001", merged ? "p0002.s1" : "p0002") +
      "全文统一修正。";
    const plan = planReviewEdits({
      draft,
      sourceText: english,
      level: "low",
      issues: [issue],
      parent: "test",
    });
    expect([...plan.prose.get("p0002")!.indexes]).toEqual([merged ? 0 : 1]);
    const terms = rejectedTerms(blocks, versions, [issue]);
    expect(termTargets(blocks, draft, "low", terms)).toEqual([]);
    draft.paragraphs[1].segments[0].text = "此处已修正。";
    expect(remainingTerms(blocks, versions, terms)).toContainEqual(
      expect.stringContaining("low p0003.s2"),
    );
  },
);
