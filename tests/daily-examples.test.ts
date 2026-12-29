import { expect, it } from "vitest";
import { linkedExamples, refreshExamples } from "../scripts/daily-examples";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import { parseSource } from "../src/lib/markdown";
import { phrases } from "./fixtures/daily-phrases";

// Short, synthetic versions of the three corrections missed by real reviews.
// Build the actual shared plan so anchors, plain forms and card IDs are real.
const pypi = "PyPI 是包管理器，Express.js 是框架。";
const gas = "植物性食物的温室气体排放一概更低。";
const cheese = "奶酪排放较高，豆腐排放低于鸡肉。";
function fixture(plain = false, list = false) {
  const rows: [string, string, [string, string][]][] = [
    [
      "PyPI is a package manager and Express.js is a framework.",
      pypi,
      [
        ["package manager", "包管理器"],
        ["framework", "框架"],
      ],
    ],
    [
      "Emissions of greenhouse gases from plant-based foods are always lower.",
      gas,
      [
        ["plant-based foods", "植物性食物"],
        ["greenhouse gases", "温室气体"],
      ],
    ],
    [
      "Emissions from cheese are higher and those from tofu are lower than from chicken.",
      cheese,
      [["cheese", "奶酪"]],
    ],
    ...[...phrases, ...phrases].map(
      ([text, anchor]): [string, string, [string, string][]] => [
        "The team checks " + text + " before every release.",
        "团队在每次发布前都会检查" + anchor + "。",
        [[text, anchor]],
      ],
    ),
  ];
  if (list) {
    const [english, chinese] = rows[0];
    rows[0][0] = "- " + english + "\n- " + english;
    rows[0][1] = "- " + chinese + "\n- 另一个译法采用工具和开发平台。";
  }
  const source = rows.map(([english]) => english).join("\n\n");
  const blocks = parseSource(source);
  const plan = planDailyDraft(source, {
    title: "核对资料",
    paragraphs: blocks.map(({ id }, i) => {
      const [, chinese, pairs] = rows[i];
      return {
        id,
        chinese,
        candidates: pairs.map(([text, anchor]) => ({
          text,
          anchor,
          lemma: text,
          category: "technical",
          sentence: "wws_" + id + "_0",
          partOfSpeech: "noun",
          explanation: anchor,
          exampleTranslation: list && i === 0 ? pypi : chinese,
        })),
      };
    }),
  });
  if (plan.status !== "planned") throw Error("missing plan");
  if (plain) {
    const plainIds = plan.candidates
      .filter((c) =>
        ["framework", "plant-based foods"].includes(c.term.grammar.currentForm),
      )
      .map((c) => c.term.id);
    plan.levels.high.cardIds = plan.levels.high.cardIds.filter(
      (id) => !plainIds.includes(id),
    );
  }
  const before = renderDailyLevel(source, plan, "high");
  const after = structuredClone(before);
  const changes = () => linkedExamples(blocks, plan, "high", before, after);
  return { before, after, changes };
}

it.each([false, true])(
  "Q42 propagates the PyPI correction to each linked example, plain framework=%s",
  (plain) => {
    const { before, after, changes } = fixture(plain);
    const row = after.paragraphs[0];
    row.segments[0].text = "PyPI 实为软件包索引，原文误称其为";
    const updates = changes();
    expect(updates).toHaveLength(plain ? 1 : 2);
    const repaired = refreshExamples(after, updates)!;
    for (const { id } of updates) {
      expect(repaired.terms.find((t) => t.id === id)).toEqual({
        ...before.terms.find((t) => t.id === id),
        exampleTranslation:
          "PyPI 实为软件包索引，原文误称其为包管理器，Express.js 是框架。",
      });
    }
    expect(repaired.paragraphs).toEqual(after.paragraphs);
    expect(after.terms).toEqual(before.terms);
  },
);

it("Q42 restores plain forms and keeps the qualification on the greenhouse gases card", () => {
  const { after, changes } = fixture(true);
  after.paragraphs[1].segments.at(-1)!.text =
    "排放通常更低，但排放范围有重叠。";
  expect(changes()).toMatchObject([
    {
      old: gas,
      replacement: "植物性食物的温室气体排放通常更低，但排放范围有重叠。",
    },
  ]);
});

it("Q42 keeps the numeric comparison with the cheese example and ignores whitespace-only edits", () => {
  const { after, changes } = fixture();
  after.terms.find((t) => t.exampleTranslation === cheese)!.exampleTranslation =
    "奶酪 排放较高，豆腐排放低于鸡肉。";
  after.paragraphs[2].segments.at(-1)!.text =
    "排放较高，豆腐（3.5）高于鸡肉（2.4）。";
  expect(changes()).toMatchObject([
    { old: cheese, replacement: "奶酪排放较高，豆腐（3.5）高于鸡肉（2.4）。" },
  ]);
});

it("Q42 preserves independent examples and explicitly corrected card translations", () => {
  const { before, after, changes } = fixture();
  after.paragraphs[0].segments[0].text = "原文声称 PyPI 是";
  before.terms[0].exampleTranslation = after.terms[0].exampleTranslation =
    "这是另行编写的例句。";
  after.terms[1].exampleTranslation =
    "原文误称 PyPI 是包管理器，Express.js 是框架。";
  expect(changes()).toEqual([]);
});

it("Q42 leaves a simultaneous change of gloss scope to full review", () => {
  const { after, changes } = fixture();
  const segments = after.paragraphs[0].segments;
  const tag = segments.find(
    (s) => s.type === "term" && s.text === "package manager",
  );
  if (tag?.type !== "term") throw Error("missing card");
  tag.meaning = after.terms.find((t) => t.id === tag.termId)!.meaning =
    "管理器";
  segments[0].text = "PyPI 是包的";
  expect(changes()).toEqual([]);
  segments[0].text = "PyPI 实为索引，原文误称其为包的";
  expect(changes().map((c) => c.replacement)).toEqual(
    Array(2).fill("PyPI 实为索引，原文误称其为包的管理器，Express.js 是框架。"),
  );
});

it("Q42 accepts an exact Chinese anchor restored in place of a plain form", () => {
  const { after, changes } = fixture(true);
  const tail = after.paragraphs[0].segments.at(-1)!;
  tail.text = tail.text.replace("framework", "框架");
  after.paragraphs[0].segments[0].text = "原文误称 PyPI 是";
  expect(changes()).toMatchObject([
    { old: pypi, replacement: "原文误称 PyPI 是包管理器，Express.js 是框架。" },
  ]);
});

it("Q42 keeps list markers and a repeated English quotation outside the corrected example", () => {
  const { after, changes } = fixture(false, true);
  after.paragraphs[0].segments[0].text = "- 原文误称 PyPI 是";
  expect(changes().map((c) => c.replacement)).toEqual(
    Array(2).fill("原文误称 PyPI 是包管理器，Express.js 是框架。"),
  );
});

it.each(["PyPI 是索引。原文误称其为", "另一个 framework 认为 PyPI 是"])(
  "Q42 refuses ambiguous sentence boundaries or duplicate plain anchors in %s",
  (text) => {
    const { after, changes } = fixture(true);
    after.paragraphs[0].segments[0].text = text;
    const updates = changes();
    expect(updates).toMatchObject([{ old: pypi, replacement: undefined }]);
    expect(refreshExamples(after, updates)).toBeUndefined();
  },
);
