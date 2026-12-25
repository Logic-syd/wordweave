import { describe, expect, it, vi } from "vitest";
import { supportedLanguagePairs } from "../extension/src/languages";
import { AI_PROVIDERS, type AIProvider } from "../extension/src/providers";
import { translateArticle } from "../extension/src/translation";

// Reduced version of the Bayern failure. Only the time lost its link in a
// paragraph with two links. Keep a code span in the same row to guard masking.
const time = "[20:30](https://time.invalid/event)";
const arena = "[Arena](https://venue.invalid/page)";
const code = "⟦PROTECTED_1_4⟧";
const source = {
  de: [
    "Die Saison endet.",
    `Das Spiel um ${time} in der ${arena} hat die Kennung \`hidden()\`.`,
    "Wir wollen gewinnen.",
  ],
  en: [
    "The season ends.",
    `The match at ${time} in the ${arena} has the code \`hidden()\`.`,
    "We want to win.",
  ],
};
const target = {
  "zh-CN": [
    "赛季结束。",
    `比赛于20:30在球场举行，编号为${code}。`,
    "我们想赢。",
  ],
  en: [
    "The season ends.",
    `The match starts at 20:30 in the stadium with code ${code}.`,
    "We want to win.",
  ],
};
const wireField = { en: "chinese", de: "translation" } as const;

function sendDraft(provider: AIProvider, paragraphs: unknown[]) {
  const text = JSON.stringify({ title: "Test", paragraphs });
  return Response.json(
    provider === "anthropic"
      ? { stop_reason: "end_turn", content: [{ type: "text", text }] }
      : { choices: [{ finish_reason: "stop", message: { content: text } }] },
  );
}

for (const pair of supportedLanguagePairs) {
  const { sourceLanguage, targetLanguage } = pair;
  const input = {
    title: "Match",
    sourceUrl: "https://page.invalid/",
    blocks: source[sourceLanguage].map((markdown, i) => ({
      id: "b" + i,
      markdown,
    })),
  };
  const expected = target[targetLanguage];
  const row = (id: string, text: string) => ({
    id,
    [wireField[sourceLanguage]]: text,
    candidates: [],
  });
  const first = (text: string) => [
    row("b0", expected[0]),
    row("b1", text),
    row("b2", expected[2]),
  ];
  const missing = expected[1].replace(
    /球场|stadium/,
    "⟦PROTECTED_1_2⟧$&⟦PROTECTED_1_3⟧",
  );
  function run(
    provider: AIProvider,
    broken = missing,
    repair: unknown[] = [row("b1", expected[1])],
  ) {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sendDraft(provider, first(broken)))
      .mockResolvedValueOnce(sendDraft(provider, repair));
    const onPartial = vi.fn();
    const onDraftStats = vi.fn();
    const result = translateArticle(
      input,
      {
        ...pair,
        mode: "ai",
        retention: "medium",
        id: "draft-links",
        onPartial,
        onDraftStats,
        ai: {
          provider,
          apiKey: "offline-only",
          baseUrl:
            AI_PROVIDERS[provider].baseUrl || "https://custom.invalid/v1",
          model: "offline",
        },
      },
      fetcher,
    );
    const requests = () =>
      fetcher.mock.calls.map(([, init]) => {
        const body = JSON.parse(String(init?.body));
        return JSON.parse(body.messages.at(-1).content);
      });
    return { result, requests, onPartial, onDraftStats };
  }

  describe(`${sourceLanguage} → ${targetLanguage} linked drafts`, () => {
    it.each(Object.keys(AI_PROVIDERS) as AIProvider[])(
      "only retries the damaged paragraph with %s",
      async (provider) => {
        const { result, requests, onPartial, onDraftStats } = run(provider);
        const article = await result;
        expect(onDraftStats).toHaveBeenCalledExactlyOnceWith({
          candidates: 0,
          selected: 0,
          supplemented: 0,
        });
        const calls = requests();
        expect(
          calls.map((r) => r.blocks.map((b: { id: string }) => b.id)),
        ).toEqual([["b0", "b1", "b2"], ["b1"]]);
        expect(calls[1]).toMatchObject({
          ...pair,
          blocks: [{ id: "b1", protectedTokens: [code] }],
        });
        const sent = calls[1].blocks[0].sentences
          .map((s: { text: string }) => s.text)
          .join(" ");
        expect(sent).toContain("20:30");
        expect(sent).toContain("Arena");
        expect(JSON.stringify(calls)).not.toMatch(/\.invalid|hidden\(\)/);
        expect(article.parallelSourceIds).toEqual(["b1"]);
        expect(
          article.version!.paragraphs.map((p) =>
            p.segments.map((s) => s.text).join(""),
          ),
        ).toEqual(expected.map((s) => s.replace(code, "`hidden()`")));
        expect(article.version!.paragraphs.map((p) => p.original)).toEqual(
          source[sourceLanguage],
        );
        expect(onPartial).toHaveBeenCalledOnce();
      },
    );

    it("resends only a row with missing code, keeping both working link pairs inline", async () => {
      const linked = expected[1]
        .replace("20:30", "⟦PROTECTED_1_0⟧20:30⟦PROTECTED_1_1⟧")
        .replace(/球场|stadium/, "⟦PROTECTED_1_2⟧$&⟦PROTECTED_1_3⟧");
      const { result, requests } = run("deepseek", linked.replace(code, ""), [
        row("b1", linked),
      ]);
      const article = await result;
      const calls = requests();
      expect(
        calls.map((r) => r.blocks.map((b: { id: string }) => b.id)),
      ).toEqual([["b0", "b1", "b2"], ["b1"]]);
      expect(calls[1].blocks[0]).toEqual(calls[0].blocks[1]);
      expect(JSON.stringify(calls)).not.toMatch(/\.invalid|hidden\(\)/);
      expect(article.parallelSourceIds ?? []).toEqual([]);
      const rendered = article
        .version!.paragraphs[1].segments.map((s) => s.text)
        .join("");
      expect(rendered).toContain("`hidden()`");
      expect(rendered).toContain("https://time.invalid/event");
      expect(rendered).toContain("https://venue.invalid/page");
    });

    it.each([
      [
        "duplicate",
        "⟦PROTECTED_1_0⟧x⟦PROTECTED_1_0⟧⟦PROTECTED_1_1⟧⟦PROTECTED_1_2⟧y⟦PROTECTED_1_3⟧",
      ],
      [
        "reversed",
        "⟦PROTECTED_1_1⟧x⟦PROTECTED_1_0⟧⟦PROTECTED_1_2⟧y⟦PROTECTED_1_3⟧",
      ],
      [
        "crossed",
        "⟦PROTECTED_1_0⟧x⟦PROTECTED_1_2⟧y⟦PROTECTED_1_1⟧z⟦PROTECTED_1_3⟧",
      ],
      [
        "empty",
        "⟦PROTECTED_1_0⟧ ⟦PROTECTED_1_1⟧⟦PROTECTED_1_2⟧y⟦PROTECTED_1_3⟧",
      ],
    ])("recognizes %s link pairs", async (_, markers) => {
      const { result, requests } = run("openai", markers + expected[1]);
      expect((await result).parallelSourceIds).toEqual(["b1"]);
      expect(requests()[1].blocks).toHaveLength(1);
    });

    it.each([
      ["unrequested ID", row("b0", expected[1])],
      ["lost code", row("b1", expected[1].replace(code, ""))],
      ["forged link", row("b1", expected[1] + "[new](https://new.invalid/)")],
      ["invented marker", row("b1", expected[1] + "⟦PROTECTED_1_0⟧")],
      ["refusal", { ...row("b1", ""), translationStatus: "refused" }],
    ] as const)(
      "never publishes a bad repair or buys a third attempt (%s)",
      async (_, invalid) => {
        const { result, requests, onPartial } = run("openai", missing, [
          invalid,
        ]);
        await expect(result).rejects.toThrow();
        expect(requests()).toHaveLength(2);
        expect(requests()[1].blocks).toHaveLength(1);
        expect(onPartial).toHaveBeenCalledOnce();
        expect(onPartial.mock.calls[0][0].version.paragraphs).toMatchObject([
          { sourceId: "b0", position: 0 },
          { sourceId: "b2", position: 2 },
        ]);
        expect(onPartial.mock.calls[0][0].parallelSourceIds).toBeUndefined();
      },
    );
  });
}

it("keeps literal URL labels opaque and aligns the new German card to the retried sentence", async () => {
  const hidden =
    "[https://address.invalid/reference](https://link.invalid/reference)";
  const markdown = `Die [Vorbereitung](https://info.invalid) beginnt heute. Mehr unter ${hidden}.`;
  const token = "⟦PROTECTED_0_2⟧";
  const translation = `准备工作今天开始。详情见${token}。`;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      sendDraft("openai", [{ id: "p", translation, candidates: [] }]),
    )
    .mockResolvedValueOnce(
      sendDraft("openai", [
        {
          id: "p",
          translation,
          candidates: [
            {
              text: "Vorbereitung",
              anchor: "准备工作",
              sentence: "wws_p_0",
              lemma: "Vorbereitung",
              partOfSpeech: "noun",
              category: "general",
              grammar: { article: "die" },
              explanation: "为某件事做准备。",
              exampleTranslation: "准备工作今天开始。",
            },
          ],
        },
      ]),
    );
  const article = await translateArticle(
    {
      title: "Test",
      sourceUrl: "https://page.invalid",
      blocks: [{ id: "p", markdown }],
    },
    {
      id: "opaque-link",
      mode: "ai",
      retention: "medium",
      sourceLanguage: "de",
      targetLanguage: "zh-CN",
      ai: {
        provider: "openai",
        apiKey: "offline-only",
        baseUrl: AI_PROVIDERS.openai.baseUrl,
        model: "offline",
      },
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [, init] of fetcher.mock.calls)
    expect(init?.body).not.toContain(".invalid");
  expect(article.parallelSourceIds).toEqual(["p"]);
  expect(article.version!.occurrences).toMatchObject([
    {
      sourceId: "p",
      form: "Vorbereitung",
      sentence: "Die Vorbereitung beginnt heute.",
      word: { language: "de", grammar: { article: "die" } },
    },
  ]);
  expect(
    article.version!.paragraphs[0].segments.map((s) => s.text).join(""),
  ).toContain(hidden);
});
