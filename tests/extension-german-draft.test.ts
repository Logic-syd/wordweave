import { describe, expect, it, vi } from "vitest";
import { draftInputs } from "../src/lib/learning-draft";
import { parseSource } from "../src/lib/markdown";
import { translateArticle } from "../extension/src/translation";
import type { TargetLanguage } from "../extension/src/languages";
import type { Retention } from "../extension/src/protocol";
import type { Segment } from "../src/lib/schemas";

// Reuse the 28-word passage that previously produced a repeated Chinese
// gloss and two English copies of the opening sentence.
const source = [
  "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung.",
  "Unser Team überprüft die Anforderungen und verbessert die Zusammenarbeit.",
  "Die Anwendung schützt vertrauliche Informationen und macht Entscheidungen nachvollziehbar.",
];
const translated = {
  en: [
    "Data protection and reliability are important prerequisites for secure data processing.",
    "Our team reviews the requirements and improves collaboration.",
    "The application protects confidential information and makes decisions traceable.",
  ],
  "zh-CN": [
    "数据保护和可靠性是安全数据处理的重要前提。",
    "我们的团队审查各项要求并改善协作。",
    "该应用保护机密信息，并使决策可追溯。",
  ],
};
const draft = (target: TargetLanguage) => {
  const lines = translated[target];
  const noun = (
    index: number,
    text: string,
    anchor: string,
    article: string,
    plural = "",
    lemma = text,
  ) => ({
    text,
    lemma,
    anchor,
    sentence: `wws_b0_${index}`,
    partOfSpeech: "noun",
    category: "technical",
    grammar: { article, plural },
    explanation: target === "en" ? "A German noun." : "本段中的德语名词。",
    exampleTranslation: lines[index],
  });
  const en = target === "en";
  return {
    id: "b0",
    translation: lines.join(en ? " " : ""),
    candidates: [
      noun(0, "Datenschutz", en ? "Data protection" : "数据保护", "der"),
      noun(0, "Zuverlässigkeit", en ? "reliability" : "可靠性", "die"),
      noun(
        1,
        "Anforderungen",
        en ? "requirements" : "要求",
        "die",
        "Anforderungen",
        "Anforderung",
      ),
      noun(2, "Anwendung", en ? "application" : "应用", "die", "Anwendungen"),
    ],
  };
};
const response = (paragraph: unknown) =>
  Response.json({
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: JSON.stringify({ title: "Test", paragraphs: [paragraph] }),
        },
      },
    ],
  });
const run = (
  targetLanguage: TargetLanguage,
  retention: Retention,
  fetcher: typeof fetch,
  markdown = source.join(" "),
) =>
  translateArticle(
    {
      title: "Test",
      sourceUrl: "https://example.test/de",
      blocks: [{ id: "b0", markdown }],
    },
    {
      id: "german-draft",
      mode: "ai",
      sourceLanguage: "de",
      targetLanguage,
      retention,
      ai: {
        baseUrl: "https://api.deepseek.com/v1",
        model: "fixture",
        apiKey: "fixture-only-key",
      },
    },
    fetcher,
  );
const restore = (segments: Segment[]) =>
  segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join("");

describe.each(["en", "zh-CN"] as const)("German AI draft → %s", (target) => {
  it.each([
    ["low", 1],
    ["medium", 2],
    ["high", 3],
  ] as const)(
    "uses the exact %s budget and reconstructs the complete draft",
    async (retention, count) => {
      const paragraph = draft(target);
      const fetcher = vi.fn<typeof fetch>(async () => response(paragraph));
      const { version } = await run(target, retention, fetcher);
      expect(fetcher).toHaveBeenCalledOnce();
      const { messages } = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
      expect(messages[0].content).toContain("candidates");
      expect(JSON.parse(messages[1].content).blocks[0].target).toBe(count);
      expect(
        draftInputs(parseSource(source.join(" ")), retention, "de")[0]
          .learningDensity,
      ).toMatchObject({
        wordCount: 28,
        target: count,
      });
      expect(restore(version!.paragraphs[0].segments)).toBe(
        paragraph.translation,
      );
      expect(version!.occurrences).toHaveLength(count);
      for (const { form, sentence, word } of version!.occurrences) {
        const expected = paragraph.candidates.find((c) => c.text === form)!;
        expect(source).toContain(sentence);
        expect(sentence).toContain(form);
        expect(word).toMatchObject({
          language: "de",
          lemma: expected.lemma,
          grammar: { ...expected.grammar, currentForm: form },
          example: sentence,
          exampleTranslation: expected.exampleTranslation,
        });
      }
    },
  );

  it("discards compound fragments, wrong citations and ambiguous anchors without rewriting prose", async () => {
    const paragraph = draft(target);
    const [privacy, reliability, requirements, application] =
      paragraph.candidates;
    const translation =
      paragraph.translation +
      (target === "en" ? " More reliability." : "提升可靠性。");
    const candidates = [
      { ...privacy, text: "schutz", lemma: "Schutz" },
      { ...requirements, sentence: privacy.sentence },
      reliability,
      application,
    ];
    const fetcher = vi.fn<typeof fetch>(async () =>
      response({ ...paragraph, translation, candidates }),
    );
    const { version } = await run(target, "high", fetcher);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(version!.occurrences.map((o) => o.form)).toEqual(["Anwendung"]);
    expect(restore(version!.paragraphs[0].segments)).toBe(translation);
  });
});

function expectVerifiedLocalCards(version: NonNullable<Awaited<ReturnType<typeof run>>["version"]>) {
  expect(version.occurrences.map(o => [o.form, o.meaning])).toEqual([
    ["Datenschutz", "Data protection"],
    ["Datenverarbeitung", "data processing"],
  ]);
  for (const card of version.occurrences) {
    expect(card.sentence).toBe(source[0]);
    expect(card.word.exampleTranslation).toBe(translated.en[0]);
    expect(card.word.explanation).toContain("matched locally");
    expect(JSON.stringify(card)).not.toMatch(/[\u3400-\u9fff]/u);
  }
  expect(restore(version.paragraphs[0].segments)).toBe(translated.en.join(" "));
}

it("never replaces part of an English word when independently aligning local terms", async () => {
  const paragraph = draft("en");
  const fetcher = vi.fn<typeof fetch>(async () =>
    response({
      ...paragraph,
      candidates: [{ ...paragraph.candidates[2], anchor: "requirement" }],
    }),
  );
  const { version } = await run("en", "medium", fetcher);
  expect(fetcher).toHaveBeenCalledOnce();
  expectVerifiedLocalCards(version!);
});

it("retries a broken marker once and preserves hidden code and link destinations", async () => {
  const markdown =
    "Wir prüfen `privateMethod()` und die [Anforderungen](https://private.example/path).";
  const translation =
    "We check ⟦PROTECTED_0_0⟧ and the ⟦PROTECTED_0_1⟧requirements⟦PROTECTED_0_2⟧.";
  const candidate = {
    ...draft("en").candidates[2],
    sentence: "wws_b0_0",
    exampleTranslation: translation,
  };
  const paragraph = { id: "b0", translation, candidates: [candidate] };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      response({
        ...paragraph,
        translation: translation.replace("⟦PROTECTED_0_0⟧", ""),
      }),
    )
    .mockResolvedValueOnce(response(paragraph));
  const { version } = await run("en", "medium", fetcher, markdown);
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [, init] of fetcher.mock.calls)
    expect(String(init?.body)).not.toMatch(/privateMethod|private\.example/);
  expect(
    version!.occurrences.map(({ form, sentence }) => [form, sentence]),
  ).toEqual([["Anforderungen", markdown]]);
  expect(restore(version!.paragraphs[0].segments)).toBe(
    "We check `privateMethod()` and the [requirements](https://private.example/path).",
  );
  expect(JSON.stringify(version)).not.toContain("PROTECTED");
});

it("retries an accidental duplicate in the Chinese base without rewriting legitimate repeated terms", async () => {
  const paragraph = draft("zh-CN");
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      response({
        ...paragraph,
        translation: "数据保护" + paragraph.translation,
      }),
    )
    .mockResolvedValueOnce(response(paragraph));
  const { version } = await run("zh-CN", "medium", fetcher);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(restore(version!.paragraphs[0].segments)).toBe(paragraph.translation);
});

it("drops a wrong-language explanation, never replacing the English draft with German or Chinese glosses", async () => {
  const paragraph = draft("en");
  const fetcher = vi.fn<typeof fetch>(async () =>
    response({
      ...paragraph,
      candidates: [
        { ...paragraph.candidates[0], explanation: "必须使用英文。" },
        { ...paragraph.candidates[1], grammar: { note: "不应混入中文" } },
        { ...paragraph.candidates[2], exampleTranslation: "中文例句" },
      ],
    }),
  );
  const { version } = await run("en", "high", fetcher);
  expect(fetcher).toHaveBeenCalledOnce();
  expectVerifiedLocalCards(version!);
});
