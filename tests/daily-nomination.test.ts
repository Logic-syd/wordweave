import { expect, it, vi } from "vitest";
import type { z } from "zod";
import type { Context } from "../scripts/daily-checkpoints";
import type { DailyModel } from "../scripts/daily-model";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import {
  prepareSharedChunk,
  sharedChunks,
  usableNomination,
} from "../scripts/daily-shared";
import { publicationLevels } from "../src/lib/daily-publication";
import { phrases } from "./fixtures/daily-phrases";

type Candidate = Parameters<typeof usableNomination>[0];
function accepted(
  text: string,
  anchor: string,
  extra: Partial<Candidate> = {},
  chinese = anchor,
  source = text,
) {
  return usableNomination(
    {
      text,
      anchor,
      lemma: text,
      explanation: anchor,
      exampleTranslation: chinese,
      partOfSpeech: "noun",
      category: "general",
      sentence: "wws_p0001_0",
      ...extra,
    },
    chinese,
    source,
  );
}

it.each([
  ["fundamental", "基本权利", "adjective", "哪些权利属于基本权利。"],
  ["subjective", "主观性", "adjective", "专家的判断具有主观性。"],
  ["subjective", "主观性", "noun", "专家的判断具有主观性。"],
  ["arbitrary", "任意性", "noun", "这种选择带有任意性。"],
] as const)(
  "Q29 rejects bare %s tagged %s as a noun substitute (%s)",
  (form, anchor, pos, chinese) => {
    expect(accepted(form, anchor, { partOfSpeech: pos }, chinese)).toBe(false);
  },
);

it("Q29 keeps a source noun denoting a property, and a complete adjective-noun expression", () => {
  expect(accepted("subjectivity", "主观性", {}, "判断具有主观性。")).toBe(true);
  expect(accepted("basic rights", "基本权利")).toBe(true);
});
it("Q29 distinguishes a process from its result", () => {
  expect(accepted("averaging", "平均值", { lemma: "average" })).toBe(false);
  expect(accepted("averaging", "求平均数", { lemma: "average" })).toBe(true);
});
it("Q29 refuses an explanation conflating actors and actions without forcing one global gloss", () => {
  expect(
    accepted("colonial powers", "殖民统治", {
      explanation: "指殖民国家及其统治。",
    }),
  ).toBe(false);
  expect(
    accepted("colonial powers", "殖民宗主国", {
      explanation: "曾对其他地区实行殖民统治的国家。",
    }),
  ).toBe(true);
  expect(
    accepted("trading partners", "贸易伙伴", {
      explanation: "包括企业及其他贸易参与方。",
    }),
  ).toBe(true);
});
it("Q29 does not turn a noun into the predicate when the host verb disappears", () => {
  expect(
    accepted(
      "code changes",
      "修改代码",
      {},
      "开发人员修改代码时。",
      "As developers make code changes.",
    ),
  ).toBe(false);
  expect(
    accepted(
      "code changes",
      "代码改动",
      {},
      "检查代码改动。",
      "Inspect code changes.",
    ),
  ).toBe(true);
});

// Synthetic pairs. Only the marked spans are exchanged, even when the
// English insertion is past the dictionary quota and has no visible card.
it.each([
  [
    "feel ownership",
    "主人翁意识",
    "Staff feel ownership.",
    "员工产生主人翁意识。",
  ],
  ["felt relief", "宽慰", "We felt relief.", "我们感到宽慰。"],
  [
    "community members",
    "社区其他成员",
    "Ask other community members.",
    "请询问社区其他成员。",
  ],
  ["teams", "其余小组", "Inform the other teams.", "请通知其余小组。"],
  [
    "short profiles",
    "简要介绍",
    "We have short profiles of guests.",
    "我们简要介绍了来宾。",
  ],
  [
    "initial estimates",
    "初步估计",
    "The report has initial estimates.",
    "报告初步估计了成本。",
  ],
  ["contribution", "作出贡献", "She made a contribution.", "她作出贡献。"],
  ["decision", "做出决定", "We make a decision.", "我们做出决定。"],
  [
    "open source’s popularity",
    "开源越来越受欢迎",
    "Open source’s popularity grew.",
    "开源越来越受欢迎。",
  ],
  ["demand", "需求日益增长", "Demand is growing.", "需求日益增长。"],
  [
    "clear majorities",
    "明确表示",
    "Two clear majorities said yes.",
    "两组人明确表示同意的均占多数。",
  ],
  [
    "local experts",
    "特别指出",
    "Our local experts noted the delay.",
    "当地专家特别指出延误。",
  ],
  [
    "Japanese translations",
    "日文内容",
    "We did Japanese translations.",
    "我们翻译了日文内容。",
  ],
])(
  "Q39 rejects mismatched scope for %s → %s",
  (text, anchor, source, chinese) => {
    expect(accepted(text, anchor, {}, chinese, source)).toBe(false);
  },
);

it.each([
  ["ownership", "主人翁意识", "Staff feel ownership.", "员工产生主人翁意识。"],
  [
    "community members",
    "社区成员",
    "Ask other community members.",
    "请询问其他社区成员。",
  ],
  ["other benefits", "其他益处", "List other benefits.", "请列出其他益处。"],
  [
    "short profiles",
    "简要介绍",
    "Read the short profiles.",
    "请阅读这些简要介绍。",
  ],
  ["contribution", "贡献", "She made a contribution.", "她作出了贡献。"],
  [
    "open source’s popularity",
    "开源普及度",
    "Open source’s popularity grew.",
    "开源普及度提高了。",
  ],
  [
    "growing demand",
    "日益增长的需求",
    "Expect growing demand.",
    "预计会有日益增长的需求。",
  ],
  [
    "clear majorities",
    "明显多数",
    "Two clear majorities said yes.",
    "两组中均有明显多数表示同意。",
  ],
  [
    "Japanese translations",
    "日文译本",
    "They did Japanese translations.",
    "他们完成了日文译本。",
  ],
])("Q39 keeps matching scope for %s → %s", (text, anchor, source, chinese) => {
  expect(accepted(text, anchor, {}, chinese, source)).toBe(true);
});

it("Q39 keeps a verb with its object when the two spans both include that verb", () => {
  expect(
    accepted(
      "feel ownership",
      "产生主人翁意识",
      { partOfSpeech: "verb" },
      "员工产生主人翁意识。",
      "Staff feel ownership.",
    ),
  ).toBe(true);
});

it.each([
  ["游览时有简要介绍。我们简要介绍了古迹。", "我们简要介绍了古迹。", false],
  ["我们简要介绍了古迹。游览时有简要介绍。", "游览时有简要介绍。", true],
])(
  "Q39 checks the cited occurrence in %s",
  (chinese, exampleTranslation, expected) => {
    expect(
      accepted(
        "short profiles",
        "简要介绍",
        { exampleTranslation, sentence: "wws_p0001_1" },
        chinese,
        "We have short profiles.",
      ),
    ).toBe(expected);
  },
);

it("Q39 allows a sentence-final particle after a noun", () => {
  expect(
    accepted(
      "warning signs",
      "警告标志",
      {},
      "这里没有警告标志了。",
      "There are no more warning signs.",
    ),
  ).toBe(true);
});

it("Q39 filters fresh input once, keeps Chinese in all levels and preserves saved drafts", async () => {
  const rows = [
    [
      "short profiles",
      "简要介绍",
      "We have short profiles of guests.",
      "我们简要介绍了来宾。",
    ],
    ...phrases.map(([text, anchor]) => [
      text,
      anchor,
      "Check " + text + ".",
      "请检查" + anchor + "。",
    ]),
  ];
  const sourceText = rows.map((r) => r[2]).join("\n\n");
  const context = { slot: "1", source: { sourceText } } as Context;
  const [{ stage, blocks }] = sharedChunks(context);
  const reply = {
    title: "手册",
    paragraphs: blocks.map(({ id }, i) => {
      const [text, anchor, , chinese] = rows[i];
      return {
        id,
        chinese,
        candidates: [
          {
            text,
            anchor,
            lemma: text,
            partOfSpeech: "noun",
            sentence: "wws_" + id + "_0",
            explanation: anchor,
            exampleTranslation: chinese,
            category: "technical",
          },
        ],
      };
    }),
  };
  const request = vi.fn((_stage, schema: z.ZodType) => schema.parse(reply));
  const prepare = (saved?: unknown) =>
    prepareSharedChunk(
      {
        request,
        checkpoint: async (
          _stage: string,
          schema: z.ZodType,
          run: () => Promise<unknown>,
        ) => schema.parse(saved ?? (await run())),
      } as unknown as DailyModel,
      context,
      stage,
      new AbortController().signal,
    );
  const fresh = await prepare();
  expect(fresh.paragraphs[0].candidates).toEqual([]);
  const plan = planDailyDraft(sourceText, fresh);
  if (plan.status !== "planned") throw new Error("Missing levels");
  expect(plan.candidates).toHaveLength(phrases.length);
  for (const level of publicationLevels) {
    const article = renderDailyLevel(sourceText, plan, level);
    expect(article.paragraphs[0].segments).toEqual([
      { type: "text", text: rows[0][3] },
    ]);
  }
  expect(await prepare(reply)).toEqual(reply);
  expect(request).toHaveBeenCalledTimes(1);
});
