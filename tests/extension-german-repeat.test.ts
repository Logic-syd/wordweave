import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { Segment, termSchema } from "../src/lib/schemas";
import { translateArticle } from "../extension/src/translation";

const source = [
  "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung.",
  "Unser Team überprüft die Anforderungen und verbessert die Zusammenarbeit.",
  "Die Anwendung schützt vertrauliche Informationen und macht Entscheidungen nachvollziehbar.",
];
const translations = {
  "zh-CN": [
    "数据保护和可靠性是安全数据处理的重要前提。",
    "我们团队审核各项要求并改善协作。",
    "该应用保护机密信息，并使决策过程可以追溯。",
  ],
  en: [
    "Data protection and reliability are important prerequisites for secure data processing.",
    "Our team reviews the requirements and improves collaboration.",
    "The application protects confidential information and makes decisions traceable.",
  ],
};
type Target = keyof typeof translations;

function full(target: Target) {
  return translations[target].join(target === "en" ? " " : "");
}

function draft(translation: string) {
  return {
    title: "Learning",
    paragraphs: [{ id: "b0", translation, candidates: [] }],
  };
}

// Reduced reproductions from the two DeepSeek failures.
// Keep the original segment order and meanings, including the dictionary list.
function legacy(target: Target) {
  const zh = target === "zh-CN";
  const terms: z.input<typeof termSchema>[] = [];
  function term(text: string, meaning: string, index = 0): Segment {
    const id = "t" + terms.length;
    const sentence = "wws_b0_" + index;
    terms.push({
      id,
      lemma: text,
      meaning,
      grammar: {},
      partOfSpeech: index === 2 ? "adjective" : "noun",
      category: text === "Voraussetzungen" ? "general" : "technical",
      explanation: zh ? "德语表达" : "German expression",
      example: sentence,
      exampleTranslation: translations[target][index],
    });
    return { type: "term", text, termId: id, meaning, sentence };
  }
  const pieces = zh
    ? [
        "数据保护",
        term("Datenschutz", "数据保护"),
        "和",
        term("Zuverlässigkeit", "可靠性"),
        "是安全",
        term("Datenverarbeitung", "数据处理"),
        "的重要",
        term("Voraussetzungen", "前提、先决条件"),
        "。我们团队审核各项",
        term("Anforderungen", "要求", 1),
        "并改善协作。该应用保护机密信息，并使决策过程",
        term("nachvollziehbar", "可以追溯", 2),
        "。",
      ]
    : [
        translations.en[0] + " ",
        term("Datenschutz", "data protection"),
        " and ",
        term("Zuverlässigkeit", "reliability"),
        " are important ",
        term("Voraussetzungen", "prerequisites"),
        " for secure ",
        term("Datenverarbeitung", "data processing"),
        ". " + translations.en.slice(1).join(" "),
      ];
  const segments = pieces.map((piece) =>
    typeof piece === "string" ? { type: "text", text: piece } : piece,
  );
  return { title: "Learning", terms, paragraphs: [{ id: "b0", segments }] };
}

async function replay(
  targetLanguage: Target,
  first: unknown,
  markdown = source.join(" "),
) {
  const respond = (value: unknown) =>
    new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(value) },
          },
        ],
      }),
      { headers: { "content-type": "application/json" } },
    );
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(respond(first))
    .mockResolvedValueOnce(respond(draft(full(targetLanguage))));
  const article = await translateArticle(
    {
      title: "Deutscher Artikel",
      sourceUrl: "https://example.org/de",
      blocks: [{ id: "b0", markdown }],
    },
    {
      id: "german-replay",
      mode: "ai",
      sourceLanguage: "de",
      targetLanguage,
      retention: targetLanguage === "en" ? "high" : "medium",
      ai: {
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "fixture-only-key",
        model: "fixture-only-model",
      },
    },
    fetcher,
  );
  const segments = article.version!.paragraphs[0].segments;
  const restored = segments
    .map((segment) =>
      segment.type === "term" ? segment.meaning : segment.text,
    )
    .join("");
  return { restored, requests: fetcher.mock.calls.length };
}

describe("German duplicate translation regressions", () => {
  it.each(["zh-CN", "en"] as const)(
    "prevents the legacy %s gloss or mixed sentence from duplicating prose",
    async (target) => {
      const { restored, requests } = await replay(target, legacy(target));
      expect(restored).toBe(full(target));
      expect(requests).toBeLessThanOrEqual(2);
    },
  );

  it("retries an accidentally repeated English sentence", async () => {
    const repeated = [translations.en[0], ...translations.en].join(" ");
    const { restored, requests } = await replay("en", draft(repeated));
    expect(restored).toBe(full("en"));
    expect(requests).toBe(2);
  });

  it("preserves a sentence repeated in the German source", async () => {
    const repeated = [translations.en[0], ...translations.en].join(" ");
    const { restored, requests } = await replay(
      "en",
      draft(repeated),
      [source[0], ...source].join(" "),
    );
    expect(restored).toBe(repeated);
    expect(requests).toBe(1);
  });
});
