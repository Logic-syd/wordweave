import { expect, it } from "vitest";
import { dailyLayout } from "../scripts/daily-layout";
import {
  dailyCitationSources,
  resolveDailyCitations,
} from "../scripts/daily-citations";
import {
  parseSource,
  plainSegments,
  restoreAndValidate,
} from "../src/lib/markdown";
import { generationSchema, type Generation } from "../src/lib/schemas";

const blocks = parseSource(
  "## Performance\n\n- A fast device helps.\n- A slow network hurts.",
);
const { rows, restore } = dailyLayout(blocks);
function example(): Generation {
  return generationSchema.parse({
    title: "性能",
    terms: [
      {
        id: "t1",
        lemma: "fast device",
        partOfSpeech: "phrase",
        meaning: "速度快的设备",
        grammar: {},
        explanation: "形容处理速度",
        example: "A fast device helps.",
        exampleTranslation: "设备快很有帮助。",
      },
    ],
    paragraphs: [
      { id: rows[0].id, segments: [{ type: "text", text: "性能" }] },
      {
        id: rows[1].id,
        segments: [
          { type: "text", text: "使用 " },
          {
            type: "term",
            termId: "t1",
            text: "fast device",
            meaning: "速度快的设备",
            sentence: "daily_sentence_p0002_item1_0",
          },
          { type: "text", text: " 很有帮助。" },
        ],
      },
      {
        id: rows[2].id,
        segments: [{ type: "text", text: "网络慢会拖后腿。" }],
      },
    ],
  });
}
it("keeps list items and citations aligned through translation and editing", () => {
  const data = example();
  const result = restoreAndValidate(
    restore(resolveDailyCitations(data, dailyCitationSources(rows))),
    blocks,
  );
  expect(result.paragraphs.map((p) => plainSegments(p.segments))).toEqual([
    "## 性能",
    "- 使用 fast device 很有帮助。\n- 网络慢会拖后腿。",
  ]);
  expect(
    result.paragraphs[1].segments.find((s) => s.type === "term"),
  ).toMatchObject({ sentence: "A fast device helps." });
  const editing = dailyLayout(blocks, result.paragraphs);
  expect(editing.rows).toEqual(rows);
  const edited = restoreAndValidate(
    editing.restore({ ...result, paragraphs: editing.previous }),
    blocks,
  );
  expect(edited).toEqual(result);
  expect(data.paragraphs[0].segments[0].text).toBe("性能");
});
it("never guesses missing, reordered, empty, refused or multiline items", () => {
  const data = example();
  const [h, a, b] = data.paragraphs;
  for (const paragraphs of [
    [h, a],
    [h, b, a],
    [h, a, a],
    [h, a, b, b],
    [h, a, { ...b, translationStatus: "refused" as const }],
    [h, a, { ...b, segments: [{ type: "text" as const, text: " " }] }],
    [h, a, { ...b, segments: [{ type: "text" as const, text: "一\n- 二" }] }],
  ]) {
    expect(() => restore({ ...data, paragraphs })).toThrow();
  }
  data.paragraphs[1].segments[1] = {
    ...data.paragraphs[1].segments[1],
    type: "term",
    termId: "t1",
    meaning: "速度快的设备",
    sentence: "daily_sentence_p0002_item2_0",
  };
  expect(() => resolveDailyCitations(data, dailyCitationSources(rows))).toThrow(
    /another paragraph/,
  );
});
it("does not flatten nested lists or move protected tokens across items", () => {
  for (const source of [
    "- Outer\n  - Inner",
    "- Read [this](https://example.org)\n- Next",
  ]) {
    const blocks = parseSource(source);
    expect(dailyLayout(blocks).rows).toEqual(blocks);
  }
});
it("reuses a complete example translation for a card-only sentence, never a partial example or gloss", () => {
  const b = parseSource("A fast device helps.");
  const layout = dailyLayout(b);
  const data = example(),
    term = data.paragraphs[1].segments[1];
  data.paragraphs = [
    {
      id: b[0].id,
      segments: [
        {
          ...term,
          type: "term",
          termId: "t1",
          meaning: "设备",
          sentence: b[0].original,
        },
      ],
    },
  ];
  expect(layout.restore(data).paragraphs[0].segments).toEqual([
    { type: "text", text: "设备快很有帮助。" },
  ]);
  data.terms[0].example = "A fast device";
  expect(layout.restore(data)).toEqual(data);
});

it("removes only an exact English heading echoed above a single translated line", () => {
  const echoed = example();
  echoed.paragraphs[0].segments[0].text = "## Performance\n性能";
  const clean = restoreAndValidate(
    restore(resolveDailyCitations(echoed, dailyCitationSources(rows))),
    blocks,
  );
  expect(plainSegments(clean.paragraphs[0].segments)).toBe("## 性能");
  expect(echoed.paragraphs[0].segments[0].text).toBe("## Performance\n性能");
  for (const text of [
    "## Different\n性能",
    "## Performance\n性能\n多余段落",
    "## Performance\n- 性能",
  ]) {
    echoed.paragraphs[0].segments[0].text = text;
    expect(() =>
      restoreAndValidate(
        restore(resolveDailyCitations(echoed, dailyCitationSources(rows))),
        blocks,
      ),
    ).toThrow();
  }
});
