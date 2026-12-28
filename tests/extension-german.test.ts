import { describe, expect, it, vi } from "vitest";
import {
  translateArticle,
  type TranslationContext,
} from "../extension/src/translation";
import { translationLanguages } from "../extension/src/languages";
import {
  keepGermanExpression,
  germanWordPattern,
  selectGermanTerms,
  deduplicateGermanGlosses,
} from "../extension/src/german-words";
import type { Segment, Term } from "../src/lib/schemas";
import {
  selectExpressions,
  retentionDensity,
} from "../extension/src/learning-retention";
import { parseSource } from "../src/lib/markdown";

const statement =
  "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung";
const source = statement + ".";
const twoSlotSource =
  statement +
  " bei allen Unternehmen, die täglich sensible Informationen verarbeiten oder an Dritte weitergeben.";
const input = (markdown = source) => ({
  title: "Deutscher Artikel",
  sourceUrl: "https://example.org/de",
  blocks: [{ id: "b0", markdown }],
});
const context = (targetLanguage: "en" | "zh-CN"): TranslationContext => ({
  id: "german-test",
  mode: "free",
  retention: "medium",
  sourceLanguage: "de",
  targetLanguage,
});
const response = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
const translatedTail = {
  en: " are important prerequisites for secure data processing in companies that process or share sensitive information every day.",
  "zh-CN":
    "是安全数据处理的重要前提条件，对所有每天处理或向第三方提供敏感信息的企业都如此。",
};
const translations = {
  en: "Data protection and reliability" + translatedTail.en,
  "zh-CN": "数据保护和可靠性" + translatedTail["zh-CN"],
};
const text = (article: Awaited<ReturnType<typeof translateArticle>>) =>
  article
    .version!.paragraphs.flatMap((p) => p.segments.map((s) => s.text))
    .join("");

describe("German translation with source-grounded learning terms", () => {
  it("caps excessive AI terms across the paragraph and removes exact duplicated Chinese glosses", () => {
    const forms = [
      "Datenschutz",
      "Zuverlässigkeit",
      "Voraussetzungen",
      "Anforderungen",
      "Zusammenarbeit",
      "vertrauliche",
      "nachvollziehbar",
    ];
    const original =
      "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung. Unser Team überprüft die Anforderungen und verbessert die Zusammenarbeit. Die Anwendung schützt vertrauliche Informationen und macht Entscheidungen nachvollziehbar.";
    const segments: Segment[] = forms.map((form, i) => ({
      type: "term",
      text: form,
      termId: `t${i}`,
      meaning: "语境义",
      sentence: original,
    }));
    const terms = forms.map((lemma, i) => ({
      id: `t${i}`,
      lemma,
      category: i < 3 ? "technical" : "general",
    })) as Term[];
    const selected = selectGermanTerms(segments, original, terms, 3);
    expect(selected.size).toBe(3);
    expect(
      [...selected].some((s) =>
        ["vertrauliche", "nachvollziehbar"].includes(s.text),
      ),
    ).toBe(true);
    expect(
      [...selected].some((s) =>
        ["Datenschutz", "Zuverlässigkeit", "Voraussetzungen"].includes(s.text),
      ),
    ).toBe(true);
    const term: Segment = {
      type: "term",
      text: "Datenschutz",
      termId: "t1",
      meaning: "数据保护",
      sentence: original,
    };
    expect(
      deduplicateGermanGlosses([
        { type: "text", text: "需要数据保护" },
        term,
      ])[0].text,
    ).toBe("需要");
    expect(
      deduplicateGermanGlosses([{ type: "text", text: "信息保护" }, term])[0]
        .text,
    ).toBe("信息保护");
  });
  it("preserves legacy English defaults and rejects unsupported language pairs", () => {
    expect(translationLanguages()).toEqual({
      sourceLanguage: "en",
      targetLanguage: "zh-CN",
    });
    expect(() =>
      translationLanguages({ sourceLanguage: "en", targetLanguage: "en" }),
    ).toThrow();
    expect(() =>
      translationLanguages({ sourceLanguage: "fr" as "de" }),
    ).toThrow();
  });
  it.each(["en", "zh-CN"] as const)(
    "free German → %s sends correct codes and retains German in translated sentence structure",
    async (target) => {
      const fetcher = vi.fn<typeof fetch>(async (url) => {
        const request = new URL(String(url));
        expect(request.origin).toBe("https://translate.googleapis.com");
        expect(request.searchParams.get("sl")).toBe("de");
        expect(request.searchParams.get("tl")).toBe(target);
        return response([[[translations[target]]]]);
      });
      const article = await translateArticle(
        input(twoSlotSource),
        context(target),
        fetcher,
      );
      expect(article.language).toBe("de");
      expect(article.version!.occurrences).toHaveLength(2);
      expect(text(article)).toContain("Datenschutz");
      expect(text(article)).toContain("Datenverarbeitung");
      expect(text(article)).toContain(
        target === "en" ? "are important" : "重要",
      );
      for (const occurrence of article.version!.occurrences) {
        expect(occurrence.word.language).toBe("de");
        expect(twoSlotSource).toContain(occurrence.form);
        expect(occurrence.sentence).toBe(twoSlotSource);
      }
      expect(fetcher).toHaveBeenCalledTimes(1); // No per-word network lookups.
    },
  );
  it.each(["en", "zh-CN"] as const)(
    "rejects an untranslated German result for %s",
    async (target) => {
      await expect(
        translateArticle(input(), context(target), async () =>
          response([[[source]]]),
        ),
      ).rejects.toThrow("未完成");
    },
  );
  it("prefers a longer aligned German compound over another equally ranked word for a single slot", async () => {
    const article = await translateArticle(
      input("Die Datenverarbeitung erfordert einen guten Datenschutz bei jeder Anfrage."),
      context("zh-CN"),
      async () => response([[["每次请求的数据处理都需要良好的数据保护。"]]]),
    );
    expect(article.version!.occurrences.map((o) => o.form)).toEqual([
      "Datenverarbeitung",
    ]);
  });
  it("counts umlauts and ß as whole words and never keeps compound fragments or auxiliary words", () => {
    expect(
      [
        ...["Größenänderung heißt zuverlässig."]
          .join("")
          .matchAll(germanWordPattern),
      ].map((m) => m[0]),
    ).toEqual(["Größenänderung", "heißt", "zuverlässig"]);
    expect(keepGermanExpression("ist", "Es ist zuverlässig.")).toBe(false);
    expect(keepGermanExpression("und", source)).toBe(false);
    expect(keepGermanExpression("Daten", "Datenschutz ist wichtig.")).toBe(
      false,
    );
    expect(keepGermanExpression("Zuverlässigkeit", source)).toBe(true);
    const block = parseSource(source)[0];
    expect(
      retentionDensity(block, "medium").wordCount,
    ).toBe(10);
    expect(
      selectExpressions(block, { sourceLanguage: "de" }).map((c) => c.text),
    ).toContain("Voraussetzungen");
  });
  it("does not align an English meaning inside a larger word", async () => {
    const article = await translateArticle(
      input(
        "Die Frist ist eine wichtige Voraussetzung für diese neue Vereinbarung.",
      ),
      context("en"),
      async () =>
        response([
          [
            [
              "A deadlinekeeper is an important precondition for this new agreement.",
            ],
          ],
        ]),
    );
    expect(article.version!.occurrences.some((o) => o.form === "Frist")).toBe(
      false,
    );
    expect(text(article)).toContain("deadlinekeeper");
  });
  it("preserves code and exact link destinations in German → English", async () => {
    const original =
      "Datenschutz und [Zuverlässigkeit](https://example.org/geheim?key=private) sind wichtig für `const geheim = true`.";
    const article = await translateArticle(
      input(original),
      context("en"),
      async (url) => {
        const query = new URL(String(url)).searchParams.get("q")!;
        expect(query).not.toContain("key=private");
        expect(query).not.toContain("const geheim");
        const output = query
          .replace("Datenschutz", "Data protection")
          .replace("Zuverlässigkeit", "reliability")
          .replace(" und ", " and ")
          .replace(" sind wichtig für ", " are important for ");
        return response([[[output]]]);
      },
    );
    expect(text(article)).toContain("https://example.org/geheim?key=private");
    expect(text(article)).toContain("`const geheim = true`");
  });
  it.each(["en", "zh-CN"] as const)(
    "AI German → %s uses German citations and target-language meanings",
    async (target) => {
      const c: TranslationContext = {
        ...context(target),
        mode: "ai",
        ai: {
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "fixture-only-key",
          model: "fixture-only-model",
        },
      };
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        expect(request.messages[0].content).toContain("德语");
        const data = JSON.parse(request.messages[1].content);
        expect(data.sourceLanguage).toBe("de");
        expect(data.targetLanguage).toBe(target);
        const sentence = data.blocks[0].sentences[0].id;
        const forms = ["Datenschutz", "Zuverlässigkeit"];
        const meanings =
          target === "en"
            ? ["data protection", "reliability"]
            : ["数据保护", "可靠性"];
        const terms = forms.map((form, i) => ({
          id: `t${i}`,
          lemma: form,
          partOfSpeech: "noun",
          meaning: meanings[i],
          grammar: {},
          explanation:
            target === "en"
              ? "A useful German term in this context."
              : "本段中的德语表达。",
          example: sentence,
          exampleTranslation: translations[target],
          category: "technical",
        }));
        return response({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  title: "Learning",
                  terms,
                  paragraphs: [
                    {
                      id: "b0",
                      segments: [
                        {
                          type: "term",
                          text: forms[0],
                          termId: "t0",
                          meaning: meanings[0],
                          sentence,
                        },
                        {
                          type: "text",
                          text: target === "en" ? " and " : "和",
                        },
                        {
                          type: "term",
                          text: forms[1],
                          termId: "t1",
                          meaning: meanings[1],
                          sentence,
                        },
                        {
                          type: "text",
                          text: translatedTail[target],
                        },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        });
      });
      const article = await translateArticle(input(twoSlotSource), c, fetcher);
      expect(article.language).toBe("de");
      expect(
        article.version!.occurrences.map((o) => [
          o.form,
          o.meaning,
          o.sentence,
        ]),
      ).toEqual([
        [
          "Datenschutz",
          target === "en" ? "data protection" : "数据保护",
          twoSlotSource,
        ],
        [
          "Zuverlässigkeit",
          target === "en" ? "reliability" : "可靠性",
          twoSlotSource,
        ],
      ]);
      expect(text(article)).toContain(
        target === "en" ? "are important" : "重要",
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
});
