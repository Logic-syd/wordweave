import { expect, it, vi } from "vitest";
import {
  supportedLanguagePairs,
  type LanguagePair,
} from "../extension/src/languages";
import { indexNotebook } from "../extension/src/notebook-priority";
import { translateArticle } from "../extension/src/translation";

const [enZh, deZh, deEn] = supportedLanguagePairs;
const providers = ["google", "openai", "deepseek"] as const;
const english = "We discussed the trade-off during code review.";
const chinese = "我们在代码审查中讨论了这项权衡。";
const review = { text: "code review", anchor: "代码审查", pos: "phrase" };
const trade = { text: "trade-off", anchor: "权衡", pos: "noun" };
const citation = "wws_p_0";
const savedSentence = "Private notebook example 9442.";
type Sample = {
  source?: string;
  draft?: string;
  pair?: LanguagePair;
  proposals?: (typeof trade & { sentence?: string })[];
  saved?: [string, string];
  offset?: number;
  legacy?: boolean;
};

async function run(
  provider: (typeof providers)[number],
  {
    source = english,
    draft = chinese,
    pair = enZh,
    saved,
    proposals = [review],
    offset = 0,
    legacy = false,
  }: Sample,
) {
  const { sourceLanguage } = pair;
  const priority =
    saved &&
    indexNotebook([
      {
        id: "c".repeat(32),
        language: sourceLanguage,
        lemma: saved[0],
        form: saved[0],
        meaning: saved[1],
        partOfSpeech: "noun",
        sentence: savedSentence,
        savedAt: 123,
      },
    ])[sourceLanguage];
  const content = legacy
    ? {
        title: "Test",
        terms: proposals.map((item, i) => ({
          id: "t" + i,
          lemma: item.text,
          meaning: item.anchor,
          partOfSpeech: item.pos,
          category: "general",
          grammar: {},
          explanation: "本篇释义",
          example: citation,
          exampleTranslation: draft,
        })),
        paragraphs: [
          {
            id: "p",
            original: source,
            segments: draft
              .split(/(代码审查|权衡|数据保护|数据处理)/)
              .filter(Boolean)
              .map((part) => {
                const i = proposals.findIndex((p) => p.anchor === part);
                return i < 0
                  ? { type: "text", text: part }
                  : {
                      type: "term",
                      text: proposals[i].text,
                      termId: "t" + i,
                      meaning: part,
                      sentence: citation,
                    };
              }),
          },
        ],
      }
    : {
        paragraphs: [
          {
            id: "p",
            [sourceLanguage === "de" ? "translation" : "chinese"]: draft,
            candidates: proposals.map((c) => ({ sentence: citation, ...c })),
          },
        ],
      };
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json(
      provider === "google"
        ? [[[draft]]]
        : { choices: [{ message: { content: JSON.stringify(content) } }] },
    ),
  );
  const result = await translateArticle(
    {
      title: "Example",
      sourceUrl: "https://example.invalid/test",
      blocks: [{ id: "p", markdown: source, wordOffset: offset }],
    },
    {
      id: "notebook",
      ...pair,
      mode: provider === "google" ? "free" : "ai",
      retention: "medium",
      notebookPriority: priority,
      ai:
        provider === "google"
          ? undefined
          : {
              apiKey: "offline",
              model: "fixture",
              baseUrl: "https://api." + provider + ".com/v1",
            },
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0];
  const wire = [String(url), init?.body];
  expect(JSON.stringify([wire, result])).not.toContain(savedSentence);
  const { occurrences, paragraphs } = result.version!;
  expect(
    paragraphs[0].segments
      .map((s) => (s.type === "term" ? s.meaning : s.text))
      .join(""),
  ).toBe(draft);
  for (const card of occurrences) expect(source).toContain(card.sentence);
  return { wire, cards: occurrences.map((o) => [o.form, o.meaning]) };
}

it.each(providers)(
  "%s ranks the same sense even when only the other term was proposed, with an identical request",
  async (provider) => {
    const ordinary = await run(provider, {});
    expect(ordinary.cards).toEqual([[review.text, review.anchor]]);
    const preferred = await run(provider, { saved: ["trade-off", "权衡"] });
    expect(preferred.cards).toEqual([["trade-off", "权衡"]]);
    expect(preferred.wire).toEqual(ordinary.wire);
    expect(await run(provider, { saved: ["trade-off", "其他含义"] })).toEqual(
      ordinary,
    );
    expect(
      (await run(provider, { saved: ["trade-off", "权衡"], offset: 10 })).cards,
    ).toEqual([]);
  },
);

it.each(providers)(
  "%s respects the exact German gloss and current language pair",
  async (provider) => {
    const source =
      "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung.";
    const options = (pair: LanguagePair): Sample => ({
      pair,
      source,
      draft:
        pair === deZh
          ? "数据保护和可靠性是安全数据处理的重要前提。"
          : "Data protection and reliability are important prerequisites for secure data processing.",
      proposals: [
        {
          text: "Datenverarbeitung",
          anchor: pair === deZh ? "数据处理" : "data processing",
          pos: "noun",
        },
      ],
    });
    const regular = await run(provider, options(deZh));
    expect(regular.cards).toEqual([["Datenverarbeitung", "数据处理"]]);
    for (const pair of [deZh, deEn]) {
      const gloss = pair === deZh ? "数据保护" : "Data protection";
      const match = await run(provider, {
        ...options(pair),
        saved: ["Datenschutz", gloss.toLowerCase()],
      });
      expect(match.cards).toEqual([["Datenschutz", gloss]]);
    }
    expect(
      await run(provider, {
        ...options(deZh),
        saved: ["Datenschutz", "privacy"],
      }),
    ).toEqual(regular);
  },
);

it.each(["deepseek", "openai"] as const)(
  "%s prioritizes valid model proposals but does not restore invalid ones",
  async (provider) => {
    const saved: [string, string] = ["trade-off", "权衡"];
    const good = await run(provider, { saved, proposals: [review, trade] });
    expect(good.cards).toEqual([saved]);
    for (const bad of [
      { ...trade, sentence: "wws_other_1" },
      { ...trade, anchor: "取舍" },
    ]) {
      expect(
        (await run(provider, { saved, proposals: [review, bad] })).cards,
      ).toEqual([[review.text, review.anchor]]);
    }
  },
);

it("does not promote a saved component over an aligned phrase", async () => {
  const part = { text: "review", anchor: "审查", pos: "noun" };
  const saved: [string, string] = ["review", "审查"];
  const result = await run("openai", { saved, proposals: [part, review] });
  expect(result.cards).toEqual([[review.text, review.anchor]]);
});

it("never guesses an alignment across sentences or from a forged notebook gloss", async () => {
  const source = "We discussed the trade-off. We use code review.";
  const draft = "我们讨论了方案。代码审查涉及权衡。";
  for (const provider of providers) {
    const sample = {
      source,
      draft,
      proposals: [{ ...review, sentence: "wws_p_1" }],
    };
    expect(
      (await run(provider, { ...sample, saved: ["trade-off", "权衡"] })).cards,
    ).toEqual([[review.text, review.anchor]]);
    expect(
      (await run(provider, { ...sample, saved: ["trade-off", "方案"] })).cards,
    ).toEqual([[review.text, review.anchor]]);
  }
});

it("prefers saved terms when downsampling validated legacy responses", async () => {
  const legacy = { legacy: true, proposals: [review, trade] };
  expect((await run("deepseek", legacy)).cards).toEqual([
    ["code review", "代码审查"],
  ]);
  expect(
    (await run("deepseek", { ...legacy, saved: ["trade-off", "权衡"] })).cards,
  ).toEqual([["trade-off", "权衡"]]);
  const result = await run("deepseek", {
    legacy: true,
    pair: deZh,
    source:
      "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung.",
    draft: "数据保护和可靠性是安全数据处理的重要前提。",
    proposals: [
      { text: "Datenschutz", anchor: "数据保护", pos: "noun" },
      { text: "Datenverarbeitung", anchor: "数据处理", pos: "noun" },
    ],
    saved: ["Datenschutz", "数据保护"],
  });
  expect(result.cards).toEqual([["Datenschutz", "数据保护"]]);
});
