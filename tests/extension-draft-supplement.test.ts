import { expect, it, vi } from "vitest";
import { supportedLanguagePairs } from "../extension/src/languages";
import { translateArticle } from "../extension/src/translation";

const [english, chineseFromGerman, englishFromGerman] = supportedLanguagePairs;

async function render(
  markdown: string,
  translation: string,
  pair: (typeof supportedLanguagePairs)[number] = english,
  candidates: unknown[] = [],
) {
  const onDraftStats = vi.fn();
  const field = pair.sourceLanguage === "de" ? "translation" : "chinese";
  const content = JSON.stringify({
    title: "Test",
    paragraphs: [{ id: "p", [field]: translation, candidates }],
  });
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ choices: [{ message: { content } }] }),
  );
  const article = await translateArticle(
    {
      title: "Test",
      sourceUrl: "https://offline.invalid/",
      blocks: [{ id: "p", markdown }],
    },
    {
      ...pair,
      mode: "ai",
      retention: "medium",
      id: "supplement",
      ai: {
        apiKey: "fake-key",
        model: "offline",
        baseUrl: "https://api.deepseek.com",
      },
      onDraftStats,
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledOnce();
  const { paragraphs, occurrences } = article.version!;
  // Replacing every clickable expression by its meaning recovers the draft exactly.
  expect(
    paragraphs[0].segments
      .map((s) => (s.type === "term" ? s.meaning : s.text))
      .join(""),
  ).toBe(translation.replace("⟦PROTECTED_0_0⟧", "`run()`"));
  expect(onDraftStats).toHaveBeenCalledExactlyOnceWith({
    candidates: candidates.length,
    selected: 0,
    supplemented: occurrences.length,
  });
  return occurrences;
}

it("aligns a complete technical phrase in its own sentence, preserving the longest nested translation", async () => {
  const source = "Teams rely on agentic workflows.";
  const target = "团队依赖智能体工作流程。";
  expect(
    await render("The tools have changed. " + source, "工具变了。" + target),
  ).toMatchObject([
    {
      form: "agentic workflows",
      meaning: "智能体工作流程",
      sentence: source,
      word: { exampleTranslation: target },
    },
  ]);
});

it("respects the original density budget even if the dictionary has more matches", async () => {
  expect(
    await render(
      "We use code review and continuous integration.",
      "我们采用代码审查和持续集成。",
    ),
  ).toHaveLength(1);
});

it.each([
  [chineseFromGerman, "加密能够保护敏感数据。", "加密"],
  [englishFromGerman, "Encryption protects sensitive data.", "Encryption"],
] as const)(
  "retains German capitalization and exact target spelling (%j)",
  async (pair, target, meaning) => {
    const source = "Verschlüsselung schützt sensible Daten.";
    expect(await render(source, target, pair)).toMatchObject([
      {
        form: "Verschlüsselung",
        meaning,
        sentence: source,
        word: { exampleTranslation: target },
      },
    ]);
  },
);

it.each([
  ["We need code review.", "我们需要代码审查和代码评审。"],
  ["We need code review.", "我们先做代码审查，再做代码审查。"],
  ["Code review helps. We need code review.", "代码审查有用。我们需要它。"],
  ["Code review helps. We agree.", "我们同意。代码审查有用。"],
  ["Code review helps. We agree.", "我们都认为代码审查有用。"],
  ["We need code review.", "我们需要检查代码。"],
  [
    "We need code review before `run()`.",
    "运行⟦PROTECTED_0_0⟧之前需要代码审查。",
  ],
  ["We need code review.", "我们需要 code review（代码审查）。"],
  ["We want to relax.", "我们想放松一下。"],
])(
  "does not pad, guess, duplicate or alter protected text in %s → %s",
  async (source, target) => {
    expect(await render(source, target)).toEqual([]);
  },
);

it("does not replace a rejected cross-paragraph suggestion with a dictionary guess", async () => {
  expect(
    await render("We need code review.", "我们需要代码审查。", english, [
      {
        text: "code review",
        lemma: "code review",
        partOfSpeech: "phrase",
        sentence: "wws_wrong_0",
        anchor: "代码审查",
        explanation: "查找代码中的问题。",
      },
    ]),
  ).toEqual([]);
});

it("does not insert a German noun inside an English compound", async () => {
  expect(
    await render(
      "Die Verschlüsselung ist wichtig.",
      "Re-encryption is important.",
      englishFromGerman,
    ),
  ).toEqual([]);
});

it("keeps a single card for a phrase repeated in different, exactly paired sentences", async () => {
  const first = "We teach critical thinking.";
  const target = "我们教授批判性思维。";
  const terms = await render(
    first + " We still need critical thinking.",
    target + "我们仍然需要批判性思维。",
  );
  expect(terms).toMatchObject([
    {
      form: "critical thinking",
      sentence: first,
      word: { exampleTranslation: target },
    },
  ]);
});

it("keeps the original and translation of a sentence containing a parenthetical question", async () => {
  const first = "Many (most?) outputs from agentic workflows look correct.";
  const target = "智能体工作流的大量输出（或许是大多数）看起来都正确。";
  const terms = await render(first + " Check them.", target + "请核实。");
  expect(terms).toMatchObject([
    {
      form: "agentic workflows",
      sentence: first,
      word: { exampleTranslation: target },
    },
  ]);
});

it("WW-FORUM-001: rebuilds an async card from the exact sentence when all model candidates fail", async () => {
  const sentence = "The handler should be async, so the caller can await the response.";
  const target = "处理函数应该是异步的，调用方才能等待响应。";
  const cards = await render("We need context. " + sentence, "我们需要上下文。" + target, english, [
    { text: "caller", sentence: "wws_p_1", anchor: "找不到的译词", lemma: "caller",
      partOfSpeech: "noun", category: "technical", explanation: "untrusted", exampleTranslation: target },
  ]);
  expect(cards).toMatchObject([{ form: "async", meaning: "异步", sentence,
    word: { lemma: "async", partOfSpeech: "adjective", exampleTranslation: target } }]);
  expect(JSON.stringify(cards)).not.toContain("untrusted");
});

it.each([
  [english, "We rely on code review.", "我们依靠代码审查。", "code review"],
  [chineseFromGerman, "Verschlüsselung schützt sensible Daten.", "加密能够保护敏感数据。", "Verschlüsselung"],
  [englishFromGerman, "Verschlüsselung schützt sensible Daten.", "Encryption protects sensitive data.", "Verschlüsselung"],
] as const)("WW-FORUM-001: rejected candidates do not block independently verified terms for %j", async (pair, source, translation, form) => {
  const cards = await render(source, translation, pair, [{ text: "unrelated" }]);
  expect(cards.map(c => c.form)).toEqual([form]);
});

it("WW-FORUM-001: a mismatched anchor with no verified alternative never supplies a card", async () => {
  expect(await render("We prefer async updates.", "我们倾向于分批更新。", english,
    [{ text: "async", anchor: "异步" }])).toEqual([]);
  expect(await render("We use asyncio.", "我们用异步框架。", english,
    [{ text: "async", anchor: "异步" }])).toEqual([]);
});

it("recovers the E2 term locally after the proposed span swallows the Chinese verb", async () => {
  const source = "We use an agent in agentic workflows.";
  const target = "我们在代理式工作流中使用代理。";
  const cards = await render(source, target, english, [
    {
      text: "agent in agentic workflows",
      sentence: "wws_p_0",
      anchor: "代理式工作流中使用代理",
      lemma: "agent",
      partOfSpeech: "phrase",
      category: "technical",
      explanation: "自动化流程中的代理模块",
      exampleTranslation: target,
    },
  ]);
  expect(cards).toMatchObject([
    {
      form: "agentic workflows",
      meaning: "代理式工作流",
      sentence: source,
      word: { exampleTranslation: target },
    },
  ]);
});
