import { expect, it } from "vitest";
import { termChecks } from "../scripts/daily-terminology";
import {
  correctionChecks,
  correctionRemaining,
} from "../scripts/daily-correction-guard";
import {
  reviewTargets,
  resolveReview,
  groupReviewReply,
  type Candidate,
} from "../scripts/daily-review-scope";
import { parseSource } from "../src/lib/markdown";
import { generationSchema } from "../src/lib/schemas";
import { pass } from "./fixtures/daily-recovery";

function candidate(lines: [string, string][]) {
  const source = lines.map(([s]) => s).join("\n\n");
  function version() {
    return {
      content: generationSchema.parse({
        title: "回归样本",
        terms: [],
        paragraphs: parseSource(source).map(({ id, original }, i) => ({
          id,
          original,
          segments: [{ type: "text", text: lines[i][1] }],
        })),
      }),
    };
  }
  return {
    source,
    before: { low: version(), medium: version(), high: version() },
  };
}
const levels = ["L", "M", "H"];
function location(target: string, field: string | null = null) {
  return {
    target,
    field,
    kind: field ? "card" : "fidelity",
    references: ["S.p0001"],
  };
}

const wrong = "工头检查了报告。";
function demo() {
  const quote = "The engineers checked the report.";
  return candidate([
    [quote, wrong],
    [quote, wrong],
    ["The foremen checked the report.", wrong],
    ["The engineers arrived and the foremen checked the report.", wrong],
    [quote, "工头监督了工作。"],
  ]);
}
function first(source: string, before: Candidate, after: Candidate, n = 3) {
  const targets = reviewTargets(source, before);
  const review = resolveReview(
    targets,
    {
      ...pass,
      approved: false,
      issues: levels.slice(0, n).map((l) => ({
        ...location(l + ".p0001.s1"),
        reason: "不要从理由、无关英文或引用猜测术语。",
      })),
    },
    { versions: before, sourceTitle: "Test" },
  );
  return correctionChecks(source, before, after, review.scope, []);
}
function replaceFirst(draft: Candidate, value: string) {
  for (const { content } of Object.values(draft))
    content.paragraphs[0].segments[0].text = value;
}

it("Q61 holds repeated old wording after corroborated edits, never another English context or Chinese usage", () => {
  const { source, before } = demo();
  const after = structuredClone(before);
  replaceFirst(after, "工程师检查了报告。");
  const checks = first(source, before, after);
  expect(correctionRemaining(after, checks)).toEqual(
    levels.map((l) => ({ target: l + ".p0002", field: "text", count: 1 })),
  );
  for (const { content } of Object.values(after))
    content.paragraphs[1].segments[0].text = "工程师检查了报告。";
  expect(correctionRemaining(after, checks)).toEqual([]);
  expect(before.low.content.paragraphs[0].segments[0].text).toBe(wrong);
});

it("Q61 does not generalize a single stylistic rewrite supplied without evidence", () => {
  const { source, before } = demo();
  const after = structuredClone(before);
  after.low.content.paragraphs[0].segments[0].text = "工头核对了报告。";
  expect(first(source, before, after, 1)).toEqual([]);
});

it.each([
  ["本年减少 25%。", "本年减少 20%。"],
  ["他们会读取数据。", "他们今后会读取数据。"],
  ["他今天会来。", "今天他会来。"],
  ["这是团队的结论。", "这是团队的结论！"],
])("Q61 avoids generalizing a non-lexical edit from %s", (text, rev) => {
  const { source, before } = demo();
  replaceFirst(before, text);
  const after = structuredClone(before);
  replaceFirst(after, rev);
  expect(first(source, before, after)).toEqual([]);
});

it("Q61 retains explicit English anchors and exceptions even if a separate rule has the same rejected string", () => {
  const { source, before } = demo();
  const after = structuredClone(before);
  replaceFirst(after, "工程师检查了报告。");
  const scope = resolveReview(
    reviewTargets(source, before),
    {
      ...pass,
      approved: false,
      issues: levels.map((l) => ({
        ...location(l + ".p0001.s1"),
        reason: "角色错误。",
      })),
    },
    { versions: before, sourceTitle: "Test" },
  ).scope;
  const rule = {
    english: "engineers",
    rejected: "工头",
    preferred: "工程师",
    otherSenses: [],
  };
  expect(correctionChecks(source, before, after, scope, [rule])).toEqual([]);
  const other = { ...rule, english: "foremen" };
  expect(correctionChecks(source, before, after, scope, [other])).toHaveLength(
    1,
  );
});

it("Q61 compares card meanings against the exact expression and quotation, not an identical expression in another sense", () => {
  const { source, before } = candidate([
    ["The bank accepts deposits.", "存款。"],
    ["They met on a river bank.", "看见。"],
  ]);
  for (const { content } of Object.values(before)) {
    content.paragraphs.forEach((p, i) => {
      const termId = "t" + i;
      p.segments.push({
        type: "term",
        termId,
        text: "bank",
        meaning: "河岸",
        sentence: p.original!,
      });
      content.terms.push({
        id: termId,
        lemma: "bank",
        partOfSpeech: "noun",
        meaning: "河岸",
        explanation: "卡片说明。",
        example: p.original!,
        exampleTranslation: "例句。",
        grammar: {
          currentForm: "bank",
          article: "",
          plural: "",
          infinitive: "",
          note: "",
        },
        category: "general",
      });
    });
  }
  const after = structuredClone(before);
  after.low.content.terms[0].meaning = "银行";
  const segment = after.low.content.paragraphs[0].segments[1];
  if (segment.type === "term") segment.meaning = "银行";
  const scope = resolveReview(
    reviewTargets(source, before),
    {
      ...pass,
      approved: false,
      issues: [
        {
          ...location("L.p0001.c1", "meaning"),
          reason: "在存款语境中应为机构。",
        },
      ],
    },
    { versions: before, sourceTitle: "Test" },
  ).scope;
  expect(
    correctionRemaining(
      after,
      correctionChecks(source, before, after, scope, []),
    ),
  ).toEqual(
    ["M", "H"].map((l) => ({
      target: l + ".p0001.c1",
      field: "meaning",
      count: 1,
    })),
  );
});

function grouped(
  source: string,
  before: Candidate,
  after: Candidate,
  original: string,
  rendered: string,
) {
  const review = groupReviewReply.parse({
    ...pass,
    approved: false,
    issues: [
      {
        basis: "meaning",
        reason: "对照义项。",
        contrast: { original, rendered },
        term: null,
        locations: levels.map((l) => location(l + ".p0001.s1")),
      },
    ],
  });
  const scope = resolveReview(reviewTargets(source, before), review, {
    versions: before,
    sourceTitle: "Test",
    grouped: true,
  }).scope;
  expect(scope).toHaveLength(3);
  return correctionChecks(source, before, after, scope, [], review.issues);
}

it("Q61 #38 tracks the complete quoted term after a short replacement, including a common suffix and a different sentence pattern", () => {
  const { source, before } = candidate([
    ["The hatchery uses in-ovo sexing.", "孵化场采用了胚胎内性别鉴定。"],
    [
      "Adoption of in-ovo sexing is growing. Its cost is falling.",
      "胚胎内性别鉴定越来越普遍。胚胎内性别鉴定的成本在下降。",
    ],
    ["It lacks in-ovo sexingtools.", "胚胎内性别鉴定。"],
    ["The embryo develops.", "胚胎在发育。"],
  ]);
  const after = structuredClone(before);
  replaceFirst(after, "孵化场采用了蛋内性别鉴定。");
  const checks = grouped(
    source,
    before,
    after,
    "in-ovo sexing",
    "胚胎内性别鉴定",
  );
  expect(correctionRemaining(after, checks)).toEqual(
    levels.flatMap((l) =>
      [1, 2].map((s) => ({
        target: l + ".p0002.s" + s,
        field: "text",
        count: 1,
      })),
    ),
  );
  for (const { content } of Object.values(after))
    content.paragraphs[1].segments[0].text =
      "蛋内性别鉴定越来越普遍。蛋内性别鉴定的成本在下降。";
  expect(correctionRemaining(after, checks)).toEqual([]);
});

it("Q61 does not promote a generic time qualifier to an article-wide term", () => {
  const { source, before } = candidate([
    ["Moving forward, they will change.", "今后他们会改变。"],
    ["Moving forward is hard.", "今后仍有难题。"],
  ]);
  const after = structuredClone(before);
  replaceFirst(after, "往后他们会改变。");
  const checks = grouped(source, before, after, "Moving forward", "今后");
  expect(correctionRemaining(after, checks)).toEqual([]);
});

it.each(["grammar", "term"])(
  "Q65 distinguishes a standalone card form from an explicit semantic objection without silently overriding either (%s)",
  (basis) => {
    const original = "The average hen lays over a hundred eggs a year.";
    const chinese = "母鸡平均每年产蛋超过一百枚。";
    const { source, before } = candidate([[original, chinese]]);
    const { content } = before.high;
    const rejected = "母鸡平均",
      preferred = "处于平均水平的母鸡";
    const english = "average hen";
    content.paragraphs[0].segments = [
      {
        type: "term",
        termId: "t1",
        text: english,
        meaning: rejected,
        sentence: original,
      },
      { type: "text", text: "每年产蛋超过一百枚。" },
    ];
    content.terms.push({
      id: "t1",
      lemma: english,
      partOfSpeech: "phrase",
      category: "general",
      meaning: rejected,
      explanation: "指有代表性的母鸡。",
      example: original,
      exampleTranslation: chinese,
      grammar: {
        currentForm: english,
        article: "",
        plural: "",
        infinitive: "",
        note: "",
      },
    });
    const context = { versions: before, sourceTitle: "Test", grouped: true };
    const raw = groupReviewReply.parse({
      ...pass,
      approved: false,
      issues: [
        {
          basis,
          reason: "单独释义需要完整的名词短语。",
          term:
            basis === "term"
              ? { english, preferred, rejected, otherSenses: [] }
              : null,
          locations: [location("H.p0001.c1", "meaning")],
        },
      ],
    });
    const { scope, expanded } = resolveReview(
      reviewTargets(source, before),
      raw,
      context,
    );
    expect(scope.map((x) => x.target)).toEqual(["H.p0001.c1"]);
    const after = structuredClone(before);
    after.high.content.terms[0].meaning = preferred;
    Object.assign(after.high.content.paragraphs[0].segments[0], {
      meaning: preferred,
    });
    const rules = expanded.terminology ?? [];
    const checks = correctionChecks(
      source,
      before,
      after,
      scope,
      rules,
      raw.issues,
    );
    const remaining = termChecks(
      { ...context, versions: after },
      rules,
      reviewTargets(source, after),
    ).flatMap((c) => c.remaining);
    expect(
      [...remaining, ...correctionRemaining(after, checks)].map((r) => [
        r.target,
        r.field,
      ]),
    ).toEqual(
      basis === "grammar"
        ? []
        : [
            ["L.p0001.s1", "text"],
            ["M.p0001.s1", "text"],
            ["H.p0001.c1", "exampleTranslation"],
          ],
    );
    expect(after.high.content.terms[0].exampleTranslation).toBe(chinese);
  },
);
