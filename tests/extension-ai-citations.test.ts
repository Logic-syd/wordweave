import { describe, expect, it, vi } from "vitest";
import {
  translateArticle,
  type TranslationContext,
} from "../extension/src/translation";
import type { Generation } from "../src/lib/schemas";
import { parseSource } from "../src/lib/markdown";
import { citationSources } from "../src/lib/translation-source";
import { resolveAICitations } from "../extension/src/ai-citations";
import recorded from "../extension/tests/fixtures/deepseek-citations.json";
import recordedForms from "../extension/tests/fixtures/deepseek-source-forms.json";

const context: TranslationContext = {
  id: "citation-check",
  mode: "ai",
  retention: "medium",
  ai: {
    provider: "deepseek",
    baseUrl: "https://api.deepseek.com",
    model: "fixture-chat",
    apiKey: "fixture-secret",
  },
};
const input = (...markdown: string[]) => ({
  title: "Article",
  sourceUrl: "https://article.example/reading",
  blocks: markdown.map((text, i) => ({ id: `b${i}`, markdown: text })),
});
const envelope = (value: unknown) =>
  new Response(
    JSON.stringify({
      choices: [
        { finish_reason: "stop", message: { content: JSON.stringify(value) } },
      ],
    }),
    { headers: { "content-type": "application/json" } },
  );
function output(
  form: string,
  sentence: string,
  example = sentence,
): Generation {
  return {
    title: "学习版",
    terms: [
      {
        id: "t1",
        lemma: form,
        partOfSpeech: "phrase",
        meaning: "批判性思维",
        grammar: {
          article: "",
          plural: "",
          infinitive: "",
          currentForm: "",
          note: "",
        },
        explanation: "独立分析并判断信息。",
        example,
        exampleTranslation: "工作流不会取代批判性思维。",
        category: "general",
      },
    ],
    paragraphs: [
      {
        id: "b0",
        segments: [
          { type: "text", text: "工作流不会取代 " },
          {
            type: "term",
            text: form,
            termId: "t1",
            meaning: "批判性思维",
            sentence,
          },
          { type: "text", text: "。" },
        ],
      },
    ],
  };
}
function payload(init: RequestInit | undefined): {
  blocks: {
    id: string;
    text: string;
    sentences: { id: string; text: string }[];
  }[];
  validationFeedback: string;
} {
  return JSON.parse(
    JSON.parse(String(init?.body)).messages.find(
      (message: { role: string }) => message.role === "user",
    ).content,
  );
}

describe("AI source citations", () => {
  it("restores a dictionary-confirmed technical phrase's actual plural form", async () => {
    const markdown =
      "React batches state updates to avoid unnecessary re-renders.";
    const fetcher = vi.fn<typeof fetch>(async () =>
      envelope(output("state update", markdown)),
    );
    const article = await translateArticle(input(markdown), context, fetcher);
    expect(article.version!.occurrences[0].form).toBe("state updates");
    expect(article.version!.occurrences[0].sentence).toBe(markdown);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("repairs actual DeepSeek title capitalization and shared agent/agents forms without a retry", async () => {
    const records = recordedForms
      .flatMap((record) => record.blocks)
      .sort((a, b) => a.id.localeCompare(b.id));
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const ids = payload(init).blocks.map((b) => b.id);
      const response = recordedForms.find(
        (record) => record.blocks.map((b) => b.id).join() === ids.join(),
      )!;
      return envelope(structuredClone(response.generation) as Generation);
    });
    const article = await translateArticle(
      { ...input(), blocks: records },
      { ...context, retention: "high" },
      fetcher,
    );
    expect(article.version!.paragraphs).toHaveLength(4);
    const occurrences = article.version!.occurrences;
    // The question mark inside the Chinese aside must not shift later cards.
    expect(
      occurrences.some(
        (item) => item.sourceId === "b3" && item.form === "a second look",
      ),
    ).toBe(true);
    // The title has one slot. Both original forms must still be repaired
    // before selection, even though only the first one can be displayed.
    const title = recordedForms.find((r) => r.blocks[0].id === "b0")!;
    const repaired = resolveAICitations(
      structuredClone(title.generation) as Generation,
      citationSources(article.sourceBlocks, "en"),
    );
    expect(
      repaired.paragraphs[0].segments
        .filter((s) => s.type === "term")
        .map((s) => s.text),
    ).toEqual(["agents", "Critical thinking"]);
    expect(
      occurrences.filter((o) => o.sourceId === "b0").map((o) => o.form),
    ).toEqual(["agents"]);
    expect(
      occurrences.find(
        (item) => item.sourceId === "b2" && item.word.lemma === "agents",
      )!.form,
    ).toBe("agent");
    for (const occurrence of occurrences)
      expect(occurrence.sentence).toContain(occurrence.form);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("uses local sentence references with mixed bold, code and a private link", async () => {
    const markdown =
      "Use `setCount(count + 1)` to request **state updates**, then [read the guide](https://private.example/guide).";
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const { blocks } = payload(init);
      expect(JSON.stringify(blocks)).not.toContain("setCount");
      expect(JSON.stringify(blocks)).not.toContain("https://private.example");
      expect(blocks[0].sentences).toHaveLength(1);
      const ref = blocks[0].sentences[0].id;
      const result = output("state updates", ref);
      result.terms[0].meaning = "状态更新";
      result.paragraphs[0].segments = [
        { type: "text", text: "使用 ⟦PROTECTED_0_0⟧ 提交 " },
        {
          type: "term",
          text: "state updates",
          termId: "t1",
          meaning: "状态更新",
          sentence: ref,
        },
        {
          type: "text",
          text: "，然后 ⟦PROTECTED_0_1⟧阅读指南⟦PROTECTED_0_2⟧。",
        },
      ];
      return envelope(result);
    });
    const article = await translateArticle(input(markdown), context, fetcher);
    const occurrence = article.version!.occurrences[0];
    expect(occurrence.sentence).toBe(
      "Use `setCount(count + 1)` to request state updates, then [read the guide](https://private.example/guide).",
    );
    expect(occurrence.word.example).toBe(occurrence.sentence);
    expect(occurrence.form).toBe("state updates");
    expect(JSON.stringify(article)).not.toContain("wws_");
    expect(JSON.stringify(article.version)).not.toContain("⟦PROTECTED_");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("keeps both OpenAI draft citations in one request when a link starts directly after a period", async () => {
    // The X extractor leaves the space inside the link label. ICU can split
    // the masked source immediately after the opening ⟦ of the first token.
    const first =
      "It's impossible to maintain the full mental model of a large modern codebase";
    const link = "[ The team agrees](<https://private.example/article>)";
    const rest = " that they rebuild understanding on demand when needed";
    const source = first + "\\." + link + rest + "\\.";
    const fetcher = vi.fn<typeof fetch>(async () =>
      envelope({
        title: "维护心智模型",
        paragraphs: [
          {
            id: "b0",
            translationStatus: "translated",
            chinese:
              "对大型现代代码库维持完整的心智模型是不可能的。⟦PROTECTED_0_0⟧团队认同⟦PROTECTED_0_1⟧可以按需重建理解。",
            candidates: [
              {
                text: "mental model",
                anchor: "心智模型",
                sentence: "wws_b0_0",
                lemma: "mental model",
                partOfSpeech: "noun",
                category: "technical",
                explanation: "对系统的内部认知。",
                exampleTranslation:
                  "对大型现代代码库维持完整的心智模型是不可能的。",
              },
              {
                text: "rebuild understanding",
                anchor: "重建理解",
                sentence: "wws_b0_1",
                lemma: "rebuild understanding",
                partOfSpeech: "phrase",
                category: "general",
                explanation: "重新理解某个系统的工作方式。",
                exampleTranslation: "团队认同可以按需重建理解。",
              },
            ],
          },
        ],
      }),
    );
    const article = await translateArticle(
      input(source),
      {
        ...context,
        ai: {
          provider: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4.1-mini",
          apiKey: "fixture-secret",
        },
      },
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledOnce();
    const { blocks } = payload(fetcher.mock.calls[0][1]);
    expect(JSON.stringify(blocks)).not.toContain("private.example");
    expect(blocks[0].sentences).toEqual([
      { id: "wws_b0_0", text: first + "." },
      {
        id: "wws_b0_1",
        text: "⟦PROTECTED_0_0⟧ The team agrees⟦PROTECTED_0_1⟧" + rest + ".",
      },
    ]);
    const occurrences = article.version!.occurrences;
    expect(occurrences.map((o) => [o.form, o.sentence])).toEqual([
      ["mental model", first + "."],
      ["rebuild understanding", link + rest + "."],
    ]);
    for (const o of occurrences) expect(o.word.example).toBe(o.sentence);
    expect(JSON.stringify(article.version)).not.toMatch(/PROTECTED_|wws_/);
  });

  it("keeps a multi-sentence link and the closing marker after its period in one citation", () => {
    const [source] = citationSources(
      parseSource(
        "Check the change.[ Review the evidence. Verify the decision.](https://private.example/guide) Then ask for feedback.",
        { translateLinkLabels: true },
      ),
    );
    expect(source.sentences.map((s) => s.text)).toEqual([
      "Check the change.",
      "⟦PROTECTED_0_0⟧ Review the evidence. Verify the decision.⟦PROTECTED_0_1⟧",
      "Then ask for feedback.",
    ]);
  });

  it("keeps inline code atomic and restarts sentence IDs in the next German paragraph", () => {
    const sources = citationSources(
      parseSource(
        "Der Test läuft.`internal.check()` meldet einen Fehler.\n\nDer zweite Absatz beginnt.[ Das Team](https://private.example/guide) prüft den Bericht. Wir starten später.",
        { translateLinkLabels: true },
      ),
      "de",
    );
    expect(sources.map((source) => source.sentences)).toEqual([
      [
        { id: "wws_p0001_0", text: "Der Test läuft." },
        { id: "wws_p0001_1", text: "⟦PROTECTED_0_0⟧ meldet einen Fehler." },
      ],
      [
        { id: "wws_p0002_0", text: "Der zweite Absatz beginnt." },
        {
          id: "wws_p0002_1",
          text: "⟦PROTECTED_1_0⟧ Das Team⟦PROTECTED_1_1⟧ prüft den Bericht.",
        },
        { id: "wws_p0002_2", text: "Wir starten später." },
      ],
    ]);
  });

  it("repairs only formatting-equivalent legacy quotes without a paid retry", async () => {
    const markdown =
      "Agentic workflows don't replace **critical\u00a0thinking**.";
    const quote = "Agentic workflows don’t replace critical thinking.";
    const fetcher = vi.fn<typeof fetch>(async () =>
      envelope(output("critical thinking", quote)),
    );
    const article = await translateArticle(input(markdown), context, fetcher);
    const occurrence = article.version!.occurrences.find((item) =>
      item.form.startsWith("critical"),
    )!;
    expect(occurrence.form).toBe("critical\u00a0thinking");
    expect(occurrence.sentence).toBe(
      "Agentic workflows don't replace critical\u00a0thinking.",
    );
    expect(occurrence.word.example).toBe(occurrence.sentence);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each(["medium", "high"] as const)(
    "turns an actual DeepSeek all-text response into grounded inline word cards at %s",
    async (retention) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        envelope(structuredClone(recorded.generation) as Generation),
      );
      const article = await translateArticle(
        input(recorded.source),
        { ...context, retention },
        fetcher,
      );
      const forms = article.version!.occurrences.map((item) => item.form);
      expect(forms).toContain("critical thinking");
      expect(forms).toContain("skepticism");
      expect(forms).toContain("agentic workflows");
      expect(forms).toContain("bought into");
      expect(forms).toHaveLength(retention === "medium" ? 5 : 6);
      expect(forms.includes("advocate")).toBe(retention === "high");
      expect(forms).not.toContain("humble");
      expect(forms).not.toContain("info");
      expect(forms).not.toContain("engineers");
      for (const occurrence of article.version!.occurrences) {
        expect(occurrence.sentence).toContain(occurrence.form);
        expect(recorded.source.replace(/\*\*/g, "")).toContain(
          occurrence.sentence,
        );
      }
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      "dropped negation",
      "critical thinking",
      "Agentic workflows replace critical thinking.",
    ],
    [
      "invented phrase",
      "critical reasoning",
      "Agentic workflows don't replace critical thinking.",
    ],
    [
      "singular substituted for source plural",
      "workflow",
      "Agentic workflows don't replace critical thinking.",
    ],
    ["unknown reference", "critical thinking", "wws_b0_99"],
  ])(
    "rejects %s and gives the one retry actionable feedback",
    async (_label, form, quote) => {
      const markdown = "Agentic workflows don't replace critical thinking.";
      const fetcher = vi.fn<typeof fetch>(async () =>
        envelope(output(form, quote)),
      );
      const onPartial = vi.fn();
      await expect(
        translateArticle(input(markdown), { ...context, onPartial }, fetcher),
      ).rejects.toThrow("词卡原句");
      expect(onPartial).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledTimes(2);
      const retry = payload(fetcher.mock.calls[1][1]);
      expect(retry.validationFeedback).toContain("第 1 个 block");
      expect(retry.validationFeedback).toContain("时态和单复数");
      expect(retry.validationFeedback).not.toContain(context.ai!.apiKey);
    },
  );

  it("does not equate the acronym US with the pronoun us", async () => {
    const markdown = "The deployment team asked us to review the design.";
    const fetcher = vi.fn<typeof fetch>(async () =>
      envelope(output("US", markdown)),
    );
    await expect(
      translateArticle(input(markdown), context, fetcher),
    ).rejects.toThrow("词卡原句");
  });

  it("rejects a known sentence ID from another paragraph", async () => {
    const markdown = "Agentic workflows don't replace critical thinking.";
    const second = "Practice critical thinking when reviewing generated code.";
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const { blocks } = payload(init);
      const result = output("critical thinking", blocks[1].sentences[0].id);
      result.paragraphs.push({
        id: "b1",
        segments: [{ type: "text", text: "审查生成的代码时练习批判性思维。" }],
      });
      return envelope(result);
    });
    await expect(
      translateArticle(input(markdown, second), context, fetcher),
    ).rejects.toThrow("其他段落");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("accepts a source-corrected response to the bounded retry", async () => {
    const markdown = "Agentic workflows don't replace critical thinking.";
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const { blocks, validationFeedback } = payload(init);
      return envelope(
        output(
          "critical thinking",
          validationFeedback
            ? blocks[0].sentences[0].id
            : "Agentic workflows replace critical thinking.",
        ),
      );
    });
    const article = await translateArticle(input(markdown), context, fetcher);
    expect(article.version!.occurrences[0].sentence).toBe(markdown);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
