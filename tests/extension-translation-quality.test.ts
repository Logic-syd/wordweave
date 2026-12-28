import { expect, it, vi } from "vitest";
import { cases, fixtureReply } from "../extension/evaluation/cases";
import { supportedLanguagePairs } from "../extension/src/languages";
import { AI_PROVIDERS } from "../extension/src/providers";
import { translateArticle } from "../extension/src/translation";

type Block = Parameters<typeof fixtureReply>[0];

for (const pair of supportedLanguagePairs) {
  const { sourceLanguage, targetLanguage } = pair;
  const samples = cases.filter(
    (c) =>
      c.sourceLanguage === sourceLanguage &&
      c.targetLanguage === targetLanguage,
  );
  const blocks = samples.map(({ id, source }) => ({
    id,
    markdown: source,
    wordOffset: 0,
  }));
  it.each(["openai", "deepseek"] as const)(
    `${sourceLanguage} → ${targetLanguage} preserves translations, exact cards and citations (%s offline)`,
    async (provider) => {
      const fetcher = vi.fn<typeof fetch>(async (_, init) => {
        const { messages } = JSON.parse(String(init?.body));
        const { blocks }: { blocks: Block[] } = JSON.parse(
          messages.at(-1).content,
        );
        const paragraphs = blocks.map((b) =>
          fixtureReply(
            b,
            samples.find((item) => item.id === b.id)!,
          ),
        );
        const content = JSON.stringify({ title: "Test", paragraphs });
        return Response.json({
          choices: [{ finish_reason: "stop", message: { content } }],
        });
      });
      const article = await translateArticle(
        { title: "Test", sourceUrl: "https://page.invalid/", blocks },
        {
          ...pair,
          id: "offline-run",
          mode: "ai",
          retention: "medium",
          ai: {
            provider,
            baseUrl: AI_PROVIDERS[provider].baseUrl,
            model: provider === "openai" ? "gpt-4.1-mini" : "deepseek-flash",
            apiKey: "dummy-test-key",
          },
        },
        fetcher,
      );
      const version = article.version!;
      expect(fetcher).toHaveBeenCalledOnce();
      expect(fetcher.mock.calls[0][1]?.body).not.toMatch(
        /example\.org|npm test|git status|fetch\(\)/,
      );
      expect(version.paragraphs.map((p) => p.sourceId)).toEqual(
        blocks.map((b) => b.id),
      );
      for (const [
        i,
        { id, source, translation, target },
      ] of samples.entries()) {
        const { original, segments } = version.paragraphs[i];
        expect(original, id).toBe(source);
        expect(
          segments
            .map((s) => (s.type === "term" ? s.meaning : s.text))
            .join(""),
          id,
        ).toBe(translation);
        const cards = version.occurrences.filter((c) => c.sourceId === id);
        const terms = segments.filter((s) => s.type === "term");
        expect(cards, id).toHaveLength(target ? 1 : 0);
        expect(terms, id).toHaveLength(cards.length);
        if (!target) continue;
        const [form, meaning, lemma = form] = target;
        expect(cards[0], id).toMatchObject({
          form,
          meaning,
          sentence: source,
          word: {
            language: sourceLanguage,
            lemma,
            example: source,
            exampleTranslation: translation,
          },
        });
        expect(terms[0], id).toMatchObject({
          text: form,
          meaning,
          occurrenceId: cards[0].id,
        });
      }
    },
  );
}
