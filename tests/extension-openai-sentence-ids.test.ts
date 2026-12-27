import { describe, expect, it, vi } from "vitest";
import { englishDraftFormat } from "../extension/src/openai-draft-format";
import { translateArticle } from "../extension/src/translation";
import { draftInputs, type DraftInput } from "../src/lib/learning-draft";
import { parseSource } from "../src/lib/markdown";

const inputs = draftInputs(
  parseSource("We test encryption. It works.\n\nWe review the evidence."),
  "medium",
  "en",
);

function candidate(batch: DraftInput[]) {
  return englishDraftFormat(batch).json_schema.schema.properties.paragraphs
    .items.properties.candidates.items;
}

describe("OpenAI English draft sentence references", () => {
  it("requests a citation before a verbatim English surface form and its Chinese equivalent", () => {
    const schema = candidate(inputs);
    const fields = schema.properties;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(Object.keys(fields));
    expect(schema.required).toEqual(["sentence", "text", "anchor", "pos"]);
    expect(fields.sentence.enum).toEqual([
      "wws_p0001_0",
      "wws_p0001_1",
      "wws_p0002_0",
    ]);
    expect(fields.text.description).toMatch(/English/);
    expect(fields.anchor.description).toMatch(/Chinese/);
    expect(fields.pos.enum).toContain("phrase");
    expect(englishDraftFormat(inputs).json_schema.schema.required).toEqual([
      "paragraphs",
    ]);
    const pattern = new RegExp(fields.text.pattern);
    expect(pattern.test("non-blocking I/O")).toBe(false);
    expect(pattern.test("client’s code review")).toBe(true);
    expect(pattern.test("加密")).toBe(false);
    expect(JSON.stringify(schema)).not.toContain("We test encryption");
  });

  it("omits empty and oversized enums without excluding later sentences", () => {
    const format = (count: number, prefix = "wws_p1_") =>
      candidate([
        {
          ...inputs[0],
          sentences: Array.from({ length: count }, (_, i) => ({
            id: prefix + i,
            text: "Example.",
          })),
        },
      ]).properties.sentence;
    expect(format(0)).not.toHaveProperty("enum");
    expect(format(64).enum).toHaveLength(64);
    expect(format(65)).not.toHaveProperty("enum");
    expect(format(32, "x".repeat(40))).not.toHaveProperty("enum");
    expect(JSON.stringify(englishDraftFormat([]))).not.toMatch(
      /"enum":\[\]|"maxItems":null/,
    );
  });

  it("isolates retries and still rejects another paragraph's valid ID locally", async () => {
    const article = {
      title: "Test",
      sourceUrl: "https://example.invalid/",
      blocks: [
        { id: "b0", markdown: "We test encryption." },
        {
          id: "b1",
          markdown: "Review [the evidence](https://links.invalid) first.",
        },
      ],
    };
    const onCandidateRejected = vi.fn();
    const seen: string[][] = [];
    const result = await translateArticle(
      article,
      {
        id: "offline",
        mode: "ai",
        retention: "medium",
        ai: {
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4.1-mini-2025-04-14",
          apiKey: "offline-fixture",
        },
        onCandidateRejected,
      },
      async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const schema =
          body.response_format.json_schema.schema.properties.paragraphs.items
            .properties;
        seen.push(schema.candidates.items.properties.sentence.enum);
        const paragraphs =
          seen.length === 1
            ? [
                {
                  id: "b0",
                  chinese: "我们测试加密。",
                  candidates: [
                    {
                      sentence: "wws_b1_0",
                      text: "encryption",
                      anchor: "加密",
                      lemma: "encryption",
                      partOfSpeech: "noun",
                      category: "technical",
                      explanation: "保护信息的技术。",
                      exampleTranslation: "我们测试加密。",
                    },
                  ],
                },
                {
                  id: "b1",
                  chinese: "请先查看证据⟦PROTECTED_1_1⟧。",
                  candidates: [],
                },
              ]
            : [{ id: "b1", chinese: "请先查看证据。", candidates: [] }];
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({ title: "测试", paragraphs }),
              },
            },
          ],
        });
      },
    );
    expect(seen).toEqual([["wws_b0_0", "wws_b1_0"], ["wws_b1_0"]]);
    expect(onCandidateRejected).toHaveBeenCalledWith("b0", "sentence");
    expect(result.version!.paragraphs).toHaveLength(2);
  });
});
