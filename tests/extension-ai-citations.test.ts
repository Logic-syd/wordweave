import { describe, expect, it, vi } from "vitest";
import {
  translateArticle,
  type TranslationContext,
} from "../extension/src/translation";
import type { Generation } from "../src/lib/schemas";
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
const envelope = (value: Generation) =>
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
      context,
      fetcher,
    );
    expect(article.version!.paragraphs).toHaveLength(4);
    const occurrences = article.version!.occurrences;
    expect(
      occurrences.find(
        (item) =>
          item.sourceId === "b0" &&
          item.form.toLowerCase() === "critical thinking",
      )!.form,
    ).toBe("Critical thinking");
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

  it("turns an actual DeepSeek all-text response into grounded inline word cards", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      envelope(structuredClone(recorded.generation) as Generation),
    );
    const article = await translateArticle(
      input(recorded.source),
      context,
      fetcher,
    );
    const forms = article.version!.occurrences.map((item) => item.form);
    expect(forms).toContain("critical thinking");
    expect(forms).toContain("skepticism");
    expect(forms).toContain("agentic workflows");
    expect(forms).toContain("bought into");
    expect(forms).toContain("advocate");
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
  });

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
