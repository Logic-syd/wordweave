import { describe, expect, it, vi } from "vitest";
import { supportedLanguagePairs } from "../extension/src/languages";
import { translateArticle } from "../extension/src/translation";
import { draftRequest } from "../src/lib/draft-request";
import { draftInputs } from "../src/lib/learning-draft";
import { parseSource } from "../src/lib/markdown";
import { parseModelJson } from "../src/lib/model-reply";

const page = (...texts: string[]) => ({
  title: "Test",
  sourceUrl: "https://offline.invalid/",
  blocks: texts.map((markdown, i) => ({ id: "b" + i, markdown })),
});
const context = {
  id: "cost-test",
  retention: "medium",
  mode: "ai",
  ai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "offline-only-key",
  },
} as const;

for (const pair of supportedLanguagePairs) {
  const de = pair.sourceLanguage === "de";
  const en = pair.targetLanguage === "en";
  const source = de
    ? "Verschlüsselung schützt sensible Daten."
    : "Encryption protects sensitive data.";
  const more = de
    ? "Das Team prüft jedes Update."
    : "The team reviews every update.";
  const target = en
    ? "Encryption protects sensitive data."
    : "加密能够保护敏感数据。";
  const extra = en ? " The team reviews every update." : "团队会检查每次更新。";
  const text = de ? "Verschlüsselung" : "Encryption";
  function reply(multiple = false) {
    const json = JSON.stringify({
      paragraphs: [
        {
          id: "b1",
          [de ? "translation" : "chinese"]: target + (multiple ? extra : ""),
          candidates: [
            {
              text,
              lemma: text,
              anchor: en ? "Encryption" : "加密",
              sentence: "wws_b1_0",
              partOfSpeech: "noun",
              category: "technical",
              explanation: en
                ? "Encoding information for security."
                : "把信息编码以确保安全。",
              exampleTranslation: "",
            },
          ],
        },
      ],
    });
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: { content: "\n```json\n" + json + "\n```\n" },
        },
      ],
    });
  }
  describe(`${pair.sourceLanguage} → ${pair.targetLanguage} request size`, () => {
    it("keeps all source IDs but sends plain prose only once, without local counters", () => {
      const blocks = parseSource(
        [
          source + " " + more,
          "# " + more,
          "**" + text + "** " + more,
          source + "  " + more,
        ].join("\n\n"),
      );
      const inputs = draftInputs(blocks, "medium", pair.sourceLanguage);
      const request = draftRequest(inputs, pair);
      expect(request.blocks).toHaveLength(4);
      expect(request.blocks[0]).not.toHaveProperty("text");
      expect(request.blocks[0].sentences).toEqual([
        { id: "wws_p0001_0", text: source },
        { id: "wws_p0001_1", text: more },
      ]);
      for (const [i, block] of request.blocks.entries()) {
        expect(block.id).toBe(inputs[i].id);
        expect(block.target).toBe(inputs[i].learningDensity.target);
        expect(block).not.toHaveProperty("learningDensity");
        expect(block.text ?? block.sentences.map((s) => s.text).join(" ")).toBe(
          inputs[i].text,
        );
        if (i) expect(block.text).toBe(inputs[i].text);
      }
      expect(request.system).not.toContain("PROTECTED_");
      expect(JSON.stringify(request.blocks).length).toBeLessThan(
        JSON.stringify(inputs).length,
      );
    });

    it.each([false, true])(
      "reuses a verified single-sentence translation only (multiple=%s)",
      async (multiple) => {
        const fetcher = vi.fn<typeof fetch>(async () => reply(multiple));
        const body = multiple ? source + " " + more : source;
        const article = await translateArticle(
          page("`secretMethod()`", body, "2026 / 12 🌍"),
          { ...context, ...pair },
          fetcher,
        );
        expect(fetcher).toHaveBeenCalledOnce();
        const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
        const wire = JSON.parse(request.messages[1].content);
        expect(wire.blocks.map((b: { id: string }) => b.id)).toEqual(["b1"]);
        expect(JSON.stringify(wire).split(source)).toHaveLength(2);
        expect(JSON.stringify(wire)).not.toMatch(
          /secretMethod|2026|validationFeedback/,
        );
        expect(article.version!.paragraphs.map((p) => p.sourceId)).toEqual([
          "b0",
          "b1",
          "b2",
        ]);
        expect(
          article
            .version!.paragraphs[1].segments.map((s) =>
              s.type === "term" ? s.meaning : s.text,
            )
            .join(""),
        ).toBe(target + (multiple ? extra : ""));
        const occurrences = article.version!.occurrences;
        // A rejected multi-sentence model example cannot be copied. Only
        // the German form here has an independent dictionary match.
        if (multiple && !de) expect(occurrences).toEqual([]);
        else {
          expect(occurrences).toHaveLength(1);
          if (multiple)
            expect(occurrences[0].word.explanation).toMatch(/本地术语表|matched locally/);
          expect(occurrences[0]).toMatchObject({
            form: text,
            sentence: source,
            word: { exampleTranslation: target },
          });
        }
      },
    );
  });
}

it("does not discover a model or call a provider for literal-only content", async () => {
  const fetcher = vi.fn<typeof fetch>();
  const input = page(
    "`run()`",
    "2026 / 12 🌍",
    "[42](https://example.invalid)",
    "~~~js\nprivateCode()\n~~~",
  );
  const article = await translateArticle(
    input,
    { ...context, ai: { ...context.ai, model: "" } },
    fetcher,
  );
  expect(fetcher).not.toHaveBeenCalled();
  expect(article.version!.paragraphs.map((p) => p.segments[0].text)).toEqual(
    input.blocks.map((b) => b.markdown),
  );
});

it("accepts exactly one complete JSON fence and never salvages a partial reply", () => {
  expect(parseModelJson(' ```JSON\n{"ok":true}\n``` ')).toEqual({ ok: true });
  for (const s of [
    "prefix ```json\n{}\n```",
    "```json\n{}\n``` suffix",
    "```json\n{}\n```\n```json\n{}\n```",
    "```json\n{\n```",
  ])
    expect(() => parseModelJson(s)).toThrow(SyntaxError);
});

it("does not buy a second response for a plain-text Claude refusal", async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "I cannot help with that request." }],
    }),
  );
  await expect(
    translateArticle(
      page("Encryption protects sensitive data."),
      {
        ...context,
        ai: {
          ...context.ai,
          baseUrl: "https://api.anthropic.com/v1",
          model: "offline",
        },
      },
      fetcher,
    ),
  ).rejects.toThrow("拒绝");
  expect(fetcher).toHaveBeenCalledOnce();
});
