import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { WordCard } from "../src/components/word-card";
import type { Word } from "../src/lib/types";

vi.mock("@/lib/sample-storage", () => ({ saveSampleWord: vi.fn() }));
vi.mock("@/lib/browser-api", () => ({ browserFetch: vi.fn() }));
vi.mock("../src/components/interface-language", () => ({
  useLanguage: () => ({ language: "zh" }),
  useUI: () => (key: string) => key,
}));

const word: Word = {
  id: "local-card",
  language: "en",
  lemma: "query plan",
  partOfSpeech: "noun",
  meaning: "查询计划",
  grammar: {
    article: "",
    plural: "",
    infinitive: "",
    currentForm: "query plan",
    note: "",
  },
  explanation: "查询计划",
  example: "Check the query plan.",
  exampleTranslation: "检查查询计划。",
  user: null,
};

function card(explanation: string, contextMeaning?: string) {
  return renderToStaticMarkup(
    createElement(WordCard, {
      word: { ...word, explanation },
      context: contextMeaning
        ? { meaning: contextMeaning, sentence: word.example }
        : undefined,
      onClose: vi.fn(),
      onUpdate: vi.fn(),
    }),
  );
}

it("keeps the compact card's meaning and example without repeating the gloss", () => {
  const html = card("  查询计划  ");
  expect(html).toContain('class="context-meaning">查询计划</p>');
  expect(html).toContain(word.example);
  expect(html).toContain(word.exampleTranslation);
  expect(html).not.toContain("表达说明");
});

it("retains a distinct explanation and compares it to the meaning shown in context", () => {
  expect(card("数据库执行查询的步骤")).toContain("表达说明");
  expect(card(word.meaning, "本次查询的执行方案")).toContain("表达说明");
  expect(card("本次查询的执行方案", "本次查询的执行方案")).not.toContain(
    "表达说明",
  );
});

it.each([
  ["较贫困国家的灾害死亡率往往更高。（", "较贫困国家的灾害死亡率往往更高。"],
  [
    "较贫困国家的灾害死亡率往往更高。（原图采用对数刻度。）",
    "较贫困国家的灾害死亡率往往更高。（原图采用对数刻度。）",
  ],
  ["符号（", "符号（"],
])(
  "Q80 shows only a complete example before a parenthetical note %s",
  (source, expected) => {
    const sample = {
      ...word,
      id: "sample-daily-test",
      exampleTranslation: source,
    };
    const html = renderToStaticMarkup(
      createElement(WordCard, {
        word: sample,
        onClose: vi.fn(),
        onUpdate: vi.fn(),
      }),
    );
    expect(html).toContain('class="example-translation">' + expected + "</p>");
    expect(sample.exampleTranslation).toBe(source);
  },
);
