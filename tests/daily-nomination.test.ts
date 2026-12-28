import { expect, it } from "vitest";
import { usableNomination } from "../scripts/daily-shared";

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
