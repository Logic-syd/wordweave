import { expect, it, vi } from "vitest";
import { translateArticle } from "../extension/src/translation";
import { supportedLanguagePairs } from "../extension/src/languages";

const [enZh, deZh, deEn] = supportedLanguagePairs;

async function fromDraft(
  pair: typeof enZh | typeof deZh | typeof deEn,
  source: string,
  translation: string,
  text: string,
  lemma: string,
  anchor: string,
  sentenceIndex = 0,
) {
  const fetcher = vi.fn<typeof fetch>(async () => {
    const content = JSON.stringify({
      title: "Test",
      paragraphs: [
        {
          id: "p",
          [pair.sourceLanguage === "en" ? "chinese" : "translation"]:
            translation,
          candidates: [
            {
              text,
              lemma,
              anchor,
              sentence: "wws_p_" + sentenceIndex,
              partOfSpeech: "noun",
              category: "general",
              grammar: { note: lemma },
              explanation:
                pair.targetLanguage === "en" ? "In context." : "原文表达。",
              exampleTranslation: translation.split(/(?<=。)/u)[sentenceIndex],
            },
          ],
        },
      ],
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const result = await translateArticle(
    {
      title: "Review",
      sourceUrl: "https://offline.invalid/",
      blocks: [{ id: "p", markdown: source }],
    },
    {
      ...pair,
      id: "card",
      mode: "ai",
      retention: "medium",
      ai: {
        apiKey: "fixture",
        baseUrl: "https://api.deepseek.com",
        model: "offline",
      },
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledOnce();
  const { paragraphs, occurrences } = result.version!;
  expect(
    paragraphs[0].segments
      .map((s) => (s.type === "term" ? s.meaning : s.text))
      .join(""),
  ).toBe(translation);
  return occurrences;
}

it.each([
  [
    deZh,
    "Ohne Freigabe darf das Update nicht starten.",
    "未经批准，不得启动更新。",
    "Ohne Freigabe",
    "Freigabe",
    "未经批准",
  ],
  [
    deEn,
    "Ohne Freigabe darf das Update nicht starten.",
    "The update cannot start without approval.",
    "Ohne Freigabe",
    "Freigabe",
    "without approval",
  ],
  [
    deEn,
    "Ohne Freigabe darf das Update nicht starten.",
    "The update cannot start without approval.",
    "Ohne Freigabe",
    "mit Freigabe",
    "without approval",
  ],
  [
    enZh,
    "It is easy to relax your vigilance.",
    "很容易放松警惕。",
    "relax your vigilance",
    "relax",
    "放松警惕",
  ],
  [
    enZh,
    "We use code review and automated testing.",
    "我们采用代码审查和自动化测试。",
    "code review and automated testing",
    "code review",
    "代码审查和自动化测试",
  ],
  [
    enZh,
    "The price increase shocked consumers.",
    "价格上涨让消费者震惊。",
    "price increase",
    "decrease",
    "价格上涨",
  ],
] as const)(
  "keeps the complete phrase with its gloss in %s %s",
  async (pair, source, translated, form, lemma, meaning) => {
    const cards = await fromDraft(
      pair,
      source,
      translated,
      form,
      lemma,
      meaning,
    );
    expect(cards[0]?.word.explanation).toBe(meaning);
    expect(cards[0]?.word.grammar.note).toBeFalsy();
    expect(cards).toMatchObject([
      {
        form,
        meaning,
        sentence: source,
        word: { lemma: form, meaning, partOfSpeech: "phrase" },
      },
    ]);
  },
);

it("does not turn a whole translated sentence into a gloss for part of its source", async () => {
  const cards = await fromDraft(
    enZh,
    "Write down why you rejected an idea. That’s how taste compounds.",
    "写下你否决一个想法的原因。品味就是这样积累起来的。",
    "taste compounds",
    "compound",
    "品味就是这样积累起来的",
    1,
  );
  expect(cards.some((card) => card.meaning === "品味就是这样积累起来的")).toBe(
    false,
  );
});

it.each([
  [
    enZh,
    "It is easy to relax your vigilance.",
    "很容易放松警惕。",
    "relax your vigilance",
    "relax one's vigilance",
    "放松警惕",
  ],
  [
    deEn,
    "Sie hilft dem Patienten.",
    "She helps the patient.",
    "Patienten",
    "Patient",
    "patient",
  ],
  [
    enZh,
    "Teams rely on agentic workflows.",
    "团队依赖智能体工作流。",
    "agentic workflows",
    "agentic workflow",
    "智能体工作流",
  ],
] as const)(
  "preserves an equivalent dictionary form for %s %s",
  async (pair, source, translated, form, lemma, meaning) => {
    expect(
      await fromDraft(pair, source, translated, form, lemma, meaning),
    ).toMatchObject([{ form, meaning, word: { lemma } }]);
  },
);

it.each([
  [enZh, "She went to Berlin.", "她前往柏林。", "went", "go", "前往"],
  [
    deEn,
    "Sie hilft dem Patienten.",
    "She helps the patient.",
    "Patienten",
    "Patient",
    "patient",
  ],
  [
    enZh,
    "Teams rely on agentic workflows.",
    "团队依赖智能体工作流。",
    "agentic workflows",
    "agentic workflow",
    "智能体工作流",
  ],
] as const)(
  "identifies a locally verified dictionary form for %s %s",
  async (pair, source, translated, form, lemma, meaning) => {
    const [card] = await fromDraft(
      pair,
      source,
      translated,
      form,
      lemma,
      meaning,
    );
    expect(card).toMatchObject({ form, verifiedLemma: lemma, meaning });
  },
);

it.each([
  [
    enZh,
    "The price increase shocked consumers.",
    "价格上涨让消费者震惊。",
    "price increase",
    "price decrease",
    "价格上涨",
  ],
  [
    enZh,
    "The pilot checked the engine.",
    "飞行员检查了发动机。",
    "pilot",
    "engine",
    "飞行员",
  ],
  [
    deZh,
    "Der Trainer ändert die Aufstellung.",
    "教练调整了阵容。",
    "Trainer",
    "Spieler",
    "教练",
  ],
] as const)(
  "keeps the occurrence but never endorses an unrelated lemma for %s %s",
  async (pair, source, translated, form, lemma, meaning) => {
    const [card] = await fromDraft(
      pair,
      source,
      translated,
      form,
      lemma,
      meaning,
    );
    expect(card).toMatchObject({ form, meaning });
    expect(card.verifiedLemma).toBeUndefined();
  },
);
