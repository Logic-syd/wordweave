import { expect, it } from "vitest";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { parseSource } from "../src/lib/markdown";
import { phrases } from "./fixtures/daily-phrases";

type Row = [string, string, string[][]];
function assemble(rows: Row[]) {
  const source = rows.map(([text]) => text).join("\n\n");
  const paragraphs = parseSource(source).map(({ id }, index) => {
    const [, chinese, terms] = rows[index];
    return {
      id,
      chinese,
      candidates: terms.map(([text, anchor]) => ({
        text,
        anchor,
        lemma: text,
        partOfSpeech: "noun",
        category: "technical",
        explanation: anchor,
        exampleTranslation: chinese,
        sentence: "wws_" + id + "_0",
      })),
    };
  });
  const plan = planDailyDraft(source, { title: "发布检查", paragraphs });
  if (plan.status !== "planned") throw Error("Expected three levels");
  return publicationLevels.map((level) => {
    const rendered = renderDailyLevel(source, plan, level);
    expect(validateDailyLearningVersion(rendered, source)).toBe(
      plan.levels[level].wordCount,
    );
    return rendered.paragraphs.map((p) =>
      p.segments.map((s) => s.text).join(""),
    );
  });
}

const controls = Array.from({ length: 40 }, (_, i): Row => {
  const group = Array.from(
    { length: 3 },
    (_, j) => phrases[(i + j) % phrases.length],
  );
  return [
    "Before releasing report " +
      (i + 1) +
      ", the engineers checked " +
      group.map(([en]) => en).join(", ") +
      " and recorded their observations in the final report for the entire testing team to verify.",
    "发布第 " +
      (i + 1) +
      " 版前，工程师检查了" +
      group.map(([, zh]) => zh).join("、") +
      "，并将观察结果写入最终报告，供团队核查。",
    group,
  ];
});

it("Q26 preserves modifiers in all levels and still teaches a correctly scoped phrase", () => {
  const text =
    "The team completed independent safety checks before releasing the updated application.";
  const chinese = "发布更新后的应用之前，团队完成了独立的安全检查。";
  for (const anchor of ["独立的安全检查", "安全检查"]) {
    const rendered = assemble([
      [text, chinese, [["safety checks", anchor]]],
      ...controls,
    ]);
    expect(rendered.every((rows) => rows[0].includes("独立的"))).toBe(true);
    expect(rendered.at(-1)![0]).toBe(
      anchor === "安全检查"
        ? chinese.replace(anchor, "safety checks")
        : chinese,
    );
  }
});

it("Q26 leaves incomplete prepositional phrases, qualifiers and quantities in Chinese", () => {
  const rows: Row[] = [
    [
      "The release requires help from several departments.",
      "发布需要多个部门提供帮助。",
      [["requires help from", "需要多个部门提供帮助"]],
    ],
    [
      "Two changes are happening right now.",
      "目前有两项变化正在发生。",
      [["happening right now", "两项变化正在发生"]],
    ],
    [
      "We grouped files by the data they contain.",
      "我们根据文件包含的数据对文件分类。",
      [["grouped files by the data", "根据文件包含的数据对文件分类"]],
    ],
    [
      "Check baseline training and inference resource requirements.",
      "检查训练和推理所需的基准资源。",
      [
        [
          "training and inference resource requirements",
          "训练和推理所需的基准资源",
        ],
      ],
    ],
  ];
  for (const result of assemble([...rows, ...controls]))
    expect(result.slice(0, rows.length)).toEqual(rows.map(([, zh]) => zh));
});

it.each(["", "，再"])(
  "Q27 keeps adjacent terms and uncarded expressions separate with delimiter %j",
  (delimiter) => {
    const rows: Row[] = Array.from({ length: 40 }, (_, i) => {
      const pair = phrases[i % phrases.length];
      return [
        "In test " +
          (i + 1) +
          ", engineers improve reliability and reduce latency after checking the " +
          pair[0] +
          " before the next release of the online learning application.",
        "在第 " +
          (i + 1) +
          " 次测试中，工程师检查" +
          pair[1] +
          "后，提升可靠性" +
          delimiter +
          "降低延迟，以便在线学习应用发布下个版本。",
        [
          ["improve reliability", "提升可靠性"],
          ["reduce latency", "降低延迟"],
          pair,
        ],
      ];
    });
    const levels = assemble(rows);
    for (const result of levels)
      expect(result.join("")).not.toContain("reliabilityreduce");
    expect(
      levels
        .at(-1)!
        .every((row) =>
          row.includes(
            "improve reliability" + (delimiter || " ") + "reduce latency",
          ),
        ),
    ).toBe(true);
  },
);
