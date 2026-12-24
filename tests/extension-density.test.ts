import { describe, expect, it, vi } from "vitest";
import { englishInputs } from "../src/lib/english-translation";
import { parseSource } from "../src/lib/markdown";
import { translateArticle } from "../extension/src/translation";
import type { ArticleDetail, Retention } from "../extension/src/protocol";
import fixture from "../extension/tests/fixtures/density-paragraph.json";

const input = (source = fixture.source) => ({
  title: "Density regression",
  sourceUrl: "https://example.org/density",
  blocks: [{ id: "p0", markdown: source }],
});
const context = {
  id: "density",
  mode: "free" as const,
  retention: "medium" as const,
};
const google = (text: string) =>
  new Response(JSON.stringify([[[text, "", null, null]], null, "en"]));
const chinese = (article: ArticleDetail) =>
  article
    .version!.paragraphs[0].segments.map((s) =>
      s.type === "term" ? s.meaning : s.text,
    )
    .join("");

describe("distributed English retention", () => {
  it.each([
    ["low", 4],
    ["medium", 6],
    ["high", 10],
  ] as [Retention, number][])(
    "mixes English throughout the user's 113-word paragraph at %s without more provider calls",
    async (retention, count) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        google(fixture.translation),
      );
      const article = await translateArticle(
        input(),
        { ...context, retention },
        fetcher,
      );
      const terms = article.version!.occurrences;
      expect(terms).toHaveLength(count);
      expect(chinese(article)).toBe(fixture.translation);
      expect(terms.map((t) => t.form)).not.toEqual(
        expect.arrayContaining(["self", "relax", "However"]),
      );
      const positions = terms.map((t) => fixture.source.indexOf(t.form));
      expect(Math.min(...positions)).toBeLessThan(fixture.source.length / 4);
      expect(Math.max(...positions)).toBeGreaterThan(
        (fixture.source.length * 3) / 4,
      );
      if (retention === "medium") {
        // Check the reading experience, not just a total: no large all-Chinese gap.
        const wordPositions = positions.map(
          (p) => fixture.source.slice(0, p).trim().split(/\s+/).length,
        );
        const boundaries = [0, ...wordPositions.sort((a, b) => a - b), 113];
        expect(
          Math.max(...boundaries.slice(1).map((p, i) => p - boundaries[i])),
        ).toBeLessThanOrEqual(30);
        expect(terms.map((t) => t.form)).toEqual(
          expect.arrayContaining(["delegated", "invest", "reasoning"]),
        );
      }
      for (const term of terms) {
        expect(fixture.source).toContain(term.sentence);
        expect(term.sentence).toContain(term.form);
      }
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the same density in later long paragraphs, with no article-wide two-term cap", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      google(fixture.translation),
    );
    const article = await translateArticle(
      {
        ...input(),
        blocks: [
          { id: "p0", markdown: fixture.source },
          { id: "p1", markdown: fixture.source },
        ],
      },
      context,
      fetcher,
    );
    for (const id of ["p0", "p1"])
      expect(
        article.version!.occurrences.filter((t) => t.sourceId === id),
      ).toHaveLength(6);
    // Identical source text is translated once, while each paragraph gets its
    // own full set of inline occurrences.
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "tops up sparse AI output locally while preserving its existing terms (%s)",
    async (hasTerm) => {
      const sentence =
        "I didn't have time to manually review all the reviews, so I delegated the decision to an AI.";
      const term = {
        id: "delegate",
        lemma: "delegate",
        partOfSpeech: "verb",
        meaning: "委托",
        grammar: {
          article: "",
          plural: "",
          infinitive: "",
          currentForm: "",
          note: "",
        },
        explanation: "将决策任务交给 AI。",
        example: sentence,
        exampleTranslation:
          "我没有时间手动审查所有评论，因此将决定委托给人工智能。",
        category: "general",
      };
      const [before, after] = fixture.translation.split("委托");
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        const payload = JSON.parse(
          request.messages.find((m: { role: string }) => m.role === "user")
            .content,
        );
        expect(payload.blocks[0].target).toBe(6);
        expect(
          englishInputs(parseSource(fixture.source), "medium")[0]
            .learningDensity,
        ).toEqual({
          wordCount: 113,
          interval: 20,
          target: 6,
        });
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    title: "均匀混排",
                    terms: hasTerm ? [term] : [],
                    paragraphs: [
                      {
                        id: "p0",
                        segments: hasTerm
                          ? [
                              { type: "text", text: before },
                              {
                                type: "term",
                                text: "delegated",
                                termId: "delegate",
                                meaning: "委托",
                                sentence,
                              },
                              { type: "text", text: after },
                            ]
                          : [{ type: "text", text: fixture.translation }],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        );
      });
      const article = await translateArticle(
        input(),
        {
          ...context,
          mode: "ai",
          ai: {
            provider: "openai",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "fixture-key",
            model: "fixture-model",
          },
        },
        fetcher,
      );
      expect(article.version!.occurrences).toHaveLength(6);
      expect(chinese(article)).toBe(fixture.translation);
      if (hasTerm) {
        const retained = article.version!.occurrences.find(
          (o) => o.form === "delegated",
        )!;
        expect(retained.word.explanation).toBe(term.explanation);
        expect(retained.sentence).toBe(sentence);
      }
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it("supplements professional terms with useful vocabulary in a nontechnical paragraph", async () => {
    const source =
      "Before the journey, we compared insurance policies and checked the itinerary carefully. Our reservation included transport from the airport, but a delayed flight meant we had to arrange an alternative. We contacted the company, explained the circumstances and asked for compensation. The staff reviewed the evidence, accepted responsibility and offered a reasonable solution. Keeping accurate records helped us resolve the dispute without unnecessary stress or additional expense.";
    const translation =
      "出发前，我们比较了保险条款，并仔细检查了行程。我们的预订包括机场交通，但航班延误意味着我们必须安排一个替代方案。我们联系了公司，解释了情况，并要求赔偿。工作人员审查了证据，承担了责任，并提供了一个合理的解决方案。保留准确的记录帮助我们解决了争议，避免了不必要的压力或额外的费用。";
    const fetcher = vi.fn<typeof fetch>(async () => google(translation));
    const article = await translateArticle(input(source), context, fetcher);
    expect(chinese(article)).toBe(translation);
    expect(article.version!.occurrences.length).toBeGreaterThanOrEqual(4);
    const positions = article.version!.occurrences.map((t) =>
      source.indexOf(t.form),
    );
    expect(Math.min(...positions)).toBeLessThan(source.length / 3);
    expect(Math.max(...positions)).toBeGreaterThan((source.length * 2) / 3);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
