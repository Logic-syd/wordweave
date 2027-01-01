import { hasCompleteGloss } from "../scripts/daily-gloss-guard";
import { termSchema } from "../src/lib/schemas";
import { expect, it } from "vitest";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";
import { supplementCompactDraft } from "../scripts/daily-supplement";
import { phrases } from "./fixtures/daily-phrases";

// The original failure came from a draft with branded English already in
// the prose. One additional aligned phrase can make all three levels viable.
const extra = [
  ["a Web application", "Web 应用"],
  ["all research groups", "所有研究小组"],
  ["informed decisions", "明智的决定"],
  ["potential threats", "潜在的威胁"],
  ["various strategies", "各种策略"],
  ["main advantage", "主要优势"],
  ["indispensable tool", "不可或缺的工具"],
] as const;
function fixture(size: number, names = 0) {
  const pairs = [...phrases.slice(0, size), ...extra];
  const source = pairs
    .map(
      ([text], i) =>
        "The " +
        (i < names ? "Oxford " : "") +
        "analysts considered " +
        text +
        " before submitting their findings for the final report.",
    )
    .join("\n\n");
  const paragraphs = pairs.map(([text, anchor], i) => {
    const id = "p" + String(i + 1).padStart(4, "0");
    const nominated = i < size + 2;
    return {
      id,
      chinese:
        (i < names ? "Oxford " : "") +
        "分析师在提交最终报告的研究结果前考虑了" +
        anchor +
        "。",
      candidates: nominated
        ? [{ text, anchor, sentence: "wws_" + id + "_0", pos: "phrase" }]
        : [],
    };
  });
  return { source, reply: { title: "研究报告", paragraphs } };
}
const enabled = { supplement: true };
it("Q81 recovers a compact plan from paired noun phrases without touching the old draft, nominations or review", () => {
  const { source, reply } = fixture(16, 11);
  const frozen = structuredClone(reply);
  const old = planDailyDraft(source, reply, "compact");
  expect(old.status).toBe("needs_candidates");
  expect(old.baseWords).toBe(12);
  const ready = planDailyDraft(source, reply, "compact", enabled);
  expect(ready.status).toBe("planned");
  if (ready.status !== "planned") return;
  expect(ready.base).toEqual(old.base);
  expect(ready.candidates).toEqual(expect.arrayContaining(old.candidates));
  expect(ready.candidates.map((c) => c.term.grammar.currentForm)).toEqual(
    expect.arrayContaining([
      "Web application",
      "indispensable tool",
      "research groups",
      "informed decisions",
      "potential threats",
      "various strategies",
      "main advantage",
    ]),
  );
  expect(ready).not.toHaveProperty("approved");
  const words = publicationLevels.map((level) => {
    const rendered = renderDailyLevel(source, ready, level);
    for (const [i, p] of rendered.paragraphs.entries()) {
      expect(
        p.segments
          .map((s) => (s.type === "term" ? s.meaning : s.text))
          .join(""),
      ).toBe(reply.paragraphs[i].chinese);
    }
    return validateDailyLearningVersion(rendered, source);
  });
  expect(hasDistinctDailyRetention(words)).toBe(true);
  expect(words).toEqual([32, 42, 55]);
  expect(planDailyDraft(source, reply, "compact", enabled)).toEqual(ready);
  expect(planDailyDraft(source, reply, "compact")).toEqual(old);
  expect(reply).toEqual(frozen);
});
it("Q81 does not churn a viable compact draft", () => {
  const { source, reply } = fixture(20);
  const before = planDailyDraft(source, reply, "compact");
  expect(before.status).toBe("planned");
  expect(planDailyDraft(source, reply, "compact", enabled)).toEqual(before);
});
it("Q81 returns the original shortage if even one required pair is unsupported", () => {
  const { source, reply } = fixture(16, 11);
  reply.paragraphs.at(-1)!.chinese =
    "分析师在提交最终报告的研究结果前考虑了必需品。";
  const old = planDailyDraft(source, reply, "compact");
  expect(old.status).toBe("needs_candidates");
  expect(planDailyDraft(source, reply, "compact", enabled)).toEqual(old);
});
it.each([
  ["various tools and various tools", "各种工具"],
  ["various tools", "各种工具和各种工具"],
  ["various tools", "各种工具箱"],
  ["various tools", "各种方式和其他工具"],
  ["various tools. They saw results", "一份报告。他们使用了各种工具"],
  ["all shapes and sizes", "多种多样", "wws_p0001_0"],
  ["a design framework", "设计框架", "wws_p0999_0"],
])(
  "Q81 declines ambiguous or ungrounded %s / %s",
  (text, anchor, sentence?: string) => {
    const candidates = sentence
      ? [{ text, anchor, pos: "phrase", sentence }]
      : [];
    const source =
      "The analysts considered " +
      text +
      " before submitting their findings for the final report.";
    const reply = {
      title: "研究报告",
      paragraphs: [
        {
          id: "p0001",
          chinese: "分析师在提交最终报告前考虑了" + anchor + "。",
          candidates,
        },
      ],
    };
    expect(supplementCompactDraft(source, reply, [])).toBeUndefined();
  },
);

it("Q81 rejects a label that would remove the sentence predicate", () => {
  function accepts(
    currentForm: string,
    meaning: string,
    exampleTranslation: string,
  ) {
    const grammar = termSchema.shape.grammar.parse({ currentForm });
    return hasCompleteGloss({ grammar, meaning, exampleTranslation });
  }
  expect(accepts("yearly sets", "按年份分组", "数据按年份分组。")).toBe(false);
  expect(accepts("yearly sets", "年度组别", "数据归入年度组别。")).toBe(true);
  expect(
    accepts("dedicated section", "专设一个章节", "不妨专设一个章节。"),
  ).toBe(false);
  expect(
    accepts("dedicated section", "专门的章节", "不妨设立一个专门的章节。"),
  ).toBe(true);
});
it("Q81 requires matching bilingual names and aligned noun heads", () => {
  const source = [
    "The team tested OrionCloud design framework.",
    "The team checked the capabilities of OrionCloud.",
  ].join("\n\n");
  const paragraphs = [
    {
      id: "p0001",
      chinese: "团队测试了 OrionCloud 设计框架。",
      candidates: [
        {
          sentence: "wws_p0001_0",
          text: "OrionCloud design framework",
          anchor: "OrionCloud 设计框架",
          pos: "phrase",
        },
      ],
    },
    { id: "p0002", chinese: "团队检查了 OrionCloud 的能力。", candidates: [] },
  ];
  const draft = supplementCompactDraft(
    source,
    { title: "报告", paragraphs },
    [],
  );
  expect(draft?.paragraphs.map((p) => p.candidates)).toMatchObject([
    [{ text: "design framework", anchor: "设计框架", pos: "phrase" }],
    [{ text: "capabilities", anchor: "能力", pos: "noun" }],
  ]);
  paragraphs[1].chinese = "团队检查了服务，能力有待提高。";
  expect(
    supplementCompactDraft(source, { title: "报告", paragraphs }, []),
  ).toBeUndefined();
});

it("Q90 fills a remaining shortfall with bounded nouns and verified modifiers", () => {
  const { source, reply } = fixture(13, 11);
  const additions = [
    [
      "We set aside a dedicated budget.",
      "我们留出了专门的预算。",
      "dedicated budget",
    ],
    [
      "Nobody could predict the outcome, even then.",
      "即使当时也没人能预测结果。",
      "outcome",
    ],
    [
      "The guide was written for software, too.",
      "这份指南也适用于软件。",
      "software",
    ],
    ["The team finally reached an audience.", "团队终于有了观众。", "audience"],
    ["We always listen to our readers.", "我们总会倾听读者的意见。", "readers"],
    [
      "For more inspiration, explore the collection.",
      "要获得更多灵感，可以浏览文集。",
      "inspiration",
    ],
  ];
  const lines = [source];
  for (const [text, chinese] of additions) {
    lines.push(text);
    reply.paragraphs.push({
      id: "p" + String(reply.paragraphs.length + 1).padStart(4, "0"),
      chinese,
      candidates: [],
    });
  }
  const original = lines.join("\n\n");
  const before = planDailyDraft(original, reply, "compact");
  expect(before.status).toBe("needs_candidates");
  const after = planDailyDraft(original, reply, "compact", enabled);
  expect(after.status).toBe("planned");
  if (after.status !== "planned") return;
  expect(after.base).toEqual(before.base);
  const high = renderDailyLevel(original, after, "high");
  expect(high.terms.map((t) => t.grammar.currentForm)).toEqual(
    expect.arrayContaining(additions.map((a) => a[2])),
  );
});
it.each([
  ["People want to spread, not wait.", "人们想传播，不想等。"],
  ["We published the audience survey.", "我们发布了观众调查。"],
  ["They finally found an audience.", "他们找到观众，观众鼓掌。"],
])("Q90 rejects ambiguous noun evidence in %s", (source, chinese) => {
  const reply = {
    title: "报告",
    paragraphs: [{ id: "p0001", chinese, candidates: [] }],
  };
  expect(supplementCompactDraft(source, reply, [])).toBeUndefined();
});
