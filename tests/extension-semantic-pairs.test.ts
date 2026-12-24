import { describe, expect, it, vi } from "vitest";
import {
  type LanguagePair,
  supportedLanguagePairs,
} from "../extension/src/languages";
import { translateArticle } from "../extension/src/translation";

const [enZh, deZh, deEn] = supportedLanguagePairs;
const german = "Der Trainer änderte nach zwei Verletzungen die Aufstellung.";

async function replayAI(pair: LanguagePair, source: string, data: object) {
  const content = JSON.stringify({ title: "Test", ...data });
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ choices: [{ message: { content } }] }),
  );
  const article = await translateArticle(
    {
      title: "Test",
      sourceUrl: "https://offline.invalid/",
      blocks: [{ id: "p", markdown: source }],
    },
    {
      ...pair,
      mode: "ai",
      retention: "medium",
      id: "semantic-pairs",
      ai: {
        baseUrl: "https://api.deepseek.com",
        apiKey: "fixture",
        model: "offline",
      },
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledOnce();
  return article.version!;
}

async function replay(
  pair: LanguagePair,
  source: string,
  draft: string,
  text: string,
  ...anchors: string[]
) {
  const candidates = anchors.map((anchor) => ({
    sentence: "wws_p_0",
    text,
    lemma: text,
    anchor,
    category: "general",
    partOfSpeech: "noun",
    explanation: pair.targetLanguage === "en" ? "In context." : "原文表达。",
    exampleTranslation: draft,
  }));
  const field = pair.sourceLanguage === "en" ? "chinese" : "translation";
  const { paragraphs, occurrences } = await replayAI(pair, source, {
    paragraphs: [{ id: "p", [field]: draft, candidates }],
  });
  const segments = paragraphs[0].segments;
  expect(
    segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
  ).toBe(draft);
  // A bad substitution is reversible too. Check the visible text and cards.
  return {
    visible: segments.map((s) => s.text).join(""),
    cards: occurrences.map((o) => [o.form, o.meaning]),
  };
}

describe.each([
  [
    enZh,
    "The pilot checked the engine before departure.",
    "飞行员在出发前检查了发动机。",
    "pilot",
    "飞行员",
    "发动机",
    "engine",
  ],
  [
    deZh,
    german,
    "两次伤病后，教练调整了阵容。",
    "Trainer",
    "教练",
    "阵容",
    "Aufstellung",
  ],
  [
    deEn,
    german,
    "The coach changed the lineup after two injuries.",
    "Trainer",
    "coach",
    "lineup",
    "Aufstellung",
  ],
] as const)(
  "same-sentence alignment %j",
  (pair, source, draft, form, meaning, other, otherForm) => {
    const run = (...anchors: string[]) =>
      replay(pair, source, draft, form, ...anchors);
    const correct = {
      visible: draft.replace(meaning, form),
      cards: [[form, meaning]],
    };

    it("keeps the correct candidate regardless of competing anchor order", async () => {
      expect(await run(meaning)).toEqual(correct);
      expect(await run(other, meaning)).toEqual(correct);
      expect(await run(meaning, other)).toEqual(correct);
    });

    it("never mislabels the other noun, including after local supplementation", async () => {
      const result = await run(other);
      expect([
        { visible: draft, cards: [] },
        correct,
        {
          visible: draft.replace(other, otherForm),
          cards: [[otherForm, other]],
        },
      ]).toContainEqual(result);
    });
  },
);

it("does not require a dictionary entry when the candidate has no conflicting evidence", async () => {
  const result = await replay(
    enZh,
    "The photobioreactor supports algae growth.",
    "光生物反应器支持藻类生长。",
    "photobioreactor",
    "光生物反应器",
  );
  expect(result.cards).toEqual([["photobioreactor", "光生物反应器"]]);
});

it("allows a contextual synonym when there is no competing sense in the same sentence", async () => {
  const result = await replay(
    enZh,
    "The pilot checked the engine before departure.",
    "机师在出发前检查了发动机。",
    "pilot",
    "机师",
  );
  expect(result.cards).toEqual([["pilot", "机师"]]);
});

it.each([
  [
    enZh,
    "The pilot arrived. We checked the engine and left on time.",
    "飞行员到了。我们检查了发动机。我们准时出发。",
    "pilot",
    "发动机",
  ],
  [
    enZh,
    "The pilot checked the engine.",
    "飞行员检查了发动机。",
    "pilot",
    "发动机",
  ],
  [deZh, german, "教练在两次伤病后调整了阵容。", "Trainer", "阵容"],
  [
    deEn,
    german,
    "The coach changed the lineup after two injuries.",
    "Trainer",
    "lineup",
  ],
] as const)(
  "checks legacy mixed segments before selection (%j)",
  async (pair, source, draft, form, meaning) => {
    const [before, after] = draft.split(meaning);
    const ref = "wws_p_0";
    const result = await replayAI(pair, source, {
      terms: [
        {
          id: "c",
          lemma: form,
          category: "technical",
          partOfSpeech: "noun",
          meaning,
          grammar: {},
          explanation: meaning,
          example: ref,
          exampleTranslation: draft,
        },
      ],
      paragraphs: [
        {
          id: "p",
          segments: [
            { type: "text", text: before },
            { type: "term", text: form, termId: "c", sentence: ref, meaning },
            { type: "text", text: after },
          ],
        },
      ],
    });
    expect(result.paragraphs[0].segments).toEqual([
      { type: "text", text: draft },
    ]);
    expect(result.occurrences).toEqual([]);
  },
);

it.each([
  [
    enZh,
    "The pilot checked the engine. We left on time.",
    "飞行员检查了发动机，我们准时出发。",
  ],
  [
    deZh,
    "Der Trainer kommt. Er ändert die Aufstellung.",
    "教练来了并调整了阵容。",
  ],
  [
    deEn,
    "Der Trainer kommt. Er ändert die Aufstellung.",
    "The coach arrives and changes the lineup.",
  ],
] as const)(
  "keeps merged free sentences readable without guessing a placement (%j)",
  async (pair, source, draft) => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json([[[draft, "", null, null]], null, pair.sourceLanguage]),
    );
    const result = await translateArticle(
      {
        title: "Test",
        sourceUrl: "https://offline.invalid/",
        blocks: [{ id: "p", markdown: source }],
      },
      { ...pair, mode: "free", retention: "medium", id: "free" },
      fetcher,
    );
    expect(result.version!.paragraphs[0].segments).toEqual([
      { type: "text", text: draft },
    ]);
    expect(result.version!.occurrences).toEqual([]);
    expect(fetcher).toHaveBeenCalledOnce();
  },
);
