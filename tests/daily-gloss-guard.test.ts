import { expect, it } from "vitest";
import {
  hasCompleteGloss,
  restoreNounLemma,
} from "../scripts/daily-gloss-guard";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import { publicationLevels } from "../src/lib/daily-publication";
import { termSchema } from "../src/lib/schemas";
import { phrases } from "./fixtures/daily-phrases";

// The two rejected pairs are from the frozen mammal review. The examples
// below are synthetic and also cover other noun heads, domains and locations.
it.each<[string, string, string, boolean]>([
  ["coastal bird species", "滨海鸟类", "这里有五十种滨海鸟类。", false],
  [
    "land mammal species",
    "陆生哺乳动物",
    "记录了 6,500 种陆生哺乳动物。",
    false,
  ],
  ["biomass estimates", "生物量", "需要估算生物量。", false],
  ["Cost Estimate", "成本", "他们估算了成本。", false],
  ["risk assessments", "风险", "收集风险评估结果。", false],
  ["rainfall measurements", "降水量", "更新降水量的测量结果。", false],
  ["sales forecasts", "销售额", "我们要预测销售额。", false],
  ["forest species", "森林物种", "发现两种森林物种。", true],
  ["native species", "原生种", "保护多种原生种。", true],
  ["land mammals", "陆生哺乳动物", "记录了数十种陆生哺乳动物。", true],
  ["biomass estimates", "生物量估计值", "生产生物量估计值。", true],
  ["forecast model", "预测模型", "他们评估了预测模型。", true],
  ["sales forecasts", "销售预报", "上期的销售预报可供参考。", true],
  ["sales forecasts", "销售展望", "先查预测报告，再看销售展望。", true],
  ["data types", "数据", "语言支持 ３ 类数据。", false],
  ["wetland species", "湿地植物", "播种湿地植物有助于保持水土。", true],
  ["data types", "数据类型", "语言支持多种数据类型。", true],
  ["catalogue typesetting", "目录排版", "他画了三种目录排版示意图。", true],
])(
  "Q82 checks the exact head and adjacent span of %s / %s in %s",
  (form, meaning, exampleTranslation, expected) => {
    const grammar = termSchema.shape.grammar.parse({ currentForm: form });
    expect(hasCompleteGloss({ grammar, meaning, exampleTranslation })).toBe(
      expected,
    );
  },
);

it("Q82 preserves the complete base and safe cards in all levels without changing a previous compact replay", () => {
  const cases = [
    [
      "land mammal species",
      "陆生哺乳动物",
      "We counted 6500 land mammal species.",
      "记录了6500种陆生哺乳动物。",
    ],
    [
      "biomass estimates",
      "生物量",
      "Reports cannot provide biomass estimates.",
      "这些报告不能用来估算生物量。",
    ],
    ...phrases.map(([form, meaning]) => [
      form,
      meaning,
      "We checked the " + form + " carefully.",
      "我们认真检查了" + meaning + "。",
    ]),
  ];
  const source = cases.map(([, , text]) => text).join("\n\n");
  const paragraphs = cases.map(([text, anchor, , chinese], i) => {
    const id = "p" + String(i + 1).padStart(4, "0");
    return {
      id,
      chinese,
      candidates: [
        { text, anchor, sentence: "wws_" + id + "_0", pos: "phrase" },
      ],
    };
  });
  const reply = { title: "联合测试", paragraphs };
  const old = planDailyDraft(source, reply, "compact");
  const proposed = planDailyDraft(source, reply, "compact", {
    supplement: true,
  });
  const forms = (draft: typeof old) =>
    draft.candidates.map((c) => c.term.grammar.currentForm);
  expect(forms(old)).toEqual(
    expect.arrayContaining(["land mammal species", "biomass estimates"]),
  );
  expect(proposed.base).toEqual(old.base);
  expect(forms(proposed)).not.toContain("land mammal species");
  expect(forms(proposed)).not.toContain("biomass estimates");
  expect(forms(proposed)).toContain("query plan");
  if (proposed.status !== "planned") throw Error("No nested plan");
  for (const level of publicationLevels) {
    const rendered = renderDailyLevel(source, proposed, level);
    expect(rendered.terms.length).toBeGreaterThanOrEqual(6);
    expect(rendered.paragraphs.slice(0, 2).map((p) => p.segments)).toEqual(
      paragraphs.slice(0, 2).map((p) => [{ type: "text", text: p.chinese }]),
    );
  }
  expect(planDailyDraft(source, reply, "compact")).toEqual(old);
});

// Reproduce the three surface-form fallbacks from the open-source guide.
// Original examples below are synthetic. Each keeps the frozen form and sense.
const nouns = [
  [
    "draws",
    "吸引力",
    "draw",
    "Its biggest draws are price and speed.",
    "它最大的吸引力在于价格和速度。",
  ],
  [
    "issues",
    "问题",
    "issue",
    "We respond to issues promptly.",
    "我们及时回应问题。",
  ],
  [
    "typos",
    "拼写错误",
    "typo",
    "Please fix the typos first.",
    "请先修正拼写错误。",
  ],
];

it("Q87 restores verified noun lemmas before ranking without changing the source examples or legacy cards", () => {
  const cases = [
    ...nouns,
    ...phrases.map(([form, meaning]) => [
      form,
      meaning,
      form,
      "We checked the " + form + " carefully.",
      "我们认真检查了" + meaning + "。",
    ]),
  ];
  const source = cases.map(([, , , text]) => text).join("\n\n");
  const paragraphs = cases.map(([text, anchor, , , chinese], i) => {
    const id = "p" + String(i + 1).padStart(4, "0");
    const pos = i < nouns.length ? "noun" : "phrase";
    return {
      id,
      chinese,
      candidates: [{ text, anchor, sentence: "wws_" + id + "_0", pos }],
    };
  });
  const reply = { title: "项目维护", paragraphs };
  const old = planDailyDraft(source, reply, "compact");
  const next = planDailyDraft(source, reply, "compact", { supplement: true });
  if (old.status !== "planned" || next.status !== "planned")
    throw Error("Missing nested plan");
  const expected = structuredClone(old);
  for (const [form, meaning, lemma, example, exampleTranslation] of nouns) {
    const c = expected.candidates.find(
      ({ term }) => term.grammar.currentForm === form,
    );
    if (!c) throw Error("Missing card for " + form);
    expect(c.term).toMatchObject({
      lemma: form,
      partOfSpeech: "noun",
      meaning,
      example,
      exampleTranslation,
    });
    c.term.lemma = lemma;
    c.concept = JSON.stringify([lemma, "noun", meaning]);
  }
  expect(next).toEqual(expected);
  for (const level of publicationLevels) {
    const previous = renderDailyLevel(source, old, level);
    for (const card of previous.terms) {
      const match = nouns.find(([form]) => form === card.grammar.currentForm);
      if (match) card.lemma = match[2];
    }
    expect(renderDailyLevel(source, next, level)).toEqual(previous);
  }
  expect(planDailyDraft(source, reply, "compact")).toEqual(old);
});

it.each([
  ["issues", "问题", "verb", "issues"],
  ["issues", "期刊", "noun", "issues"],
  ["draws", "吸引力", "noun", "draw"],
  ["typos", "拼写错误", "noun", "typo"],
  ["news", "新闻", "noun", "news"],
  ["species", "物种", "noun", "species"],
  ["open issues", "问题", "phrase", "open issues"],
])(
  "Q87 leaves unverified and already resolved %s / %s / %s / %s intact",
  (currentForm, meaning, partOfSpeech, lemma) => {
    const term = termSchema.parse({
      id: "verified",
      meaning,
      partOfSpeech,
      lemma,
      grammar: { currentForm },
      explanation: meaning,
      example: "Review the " + currentForm + ".",
      exampleTranslation: "审核" + meaning + "。",
    });
    expect(restoreNounLemma(term)).toBe(term);
  },
);

it.each([
  ["models", "模型", "model"],
  ["Rodents", "啮齿动物", "rodent"],
  ["populations", "种群数量", "population"],
  ["polyfills", "兼容性补丁", "polyfill"],
  ["biofuels", "生物燃料", "biofuel"],
  ["markets", "市场", "market"],
  ["co-products", "联产品", "co-product"],
  ["takeaways", "要点", "takeaway"],
  ["bugs", "缺陷", "bug"],
  ["maintainers", "维护者", "maintainer"],
  ["decisions", "决策", "decision"],
  ["processes", "流程", "process"],
  ["riverbeds", "河床", "riverbed"],
  ["lentils", "小扁豆", "lentil"],
])(
  "Q87 keeps the surface form of %s and records its verified lemma",
  (currentForm, meaning, lemma) => {
    const term = termSchema.parse({
      id: "original",
      partOfSpeech: "noun",
      lemma: currentForm,
      meaning,
      grammar: { currentForm },
      explanation: meaning,
      example: "Review the " + currentForm + ".",
      exampleTranslation: "审核" + meaning + "。",
    });
    expect(restoreNounLemma(term)).toEqual({ ...term, lemma });
  },
);
