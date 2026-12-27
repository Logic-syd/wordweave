import { describe, expect, it, vi } from "vitest";
import { translateArticle } from "../extension/src/translation";
import {
  englishInputs,
  parseEnglishReply,
} from "../src/lib/english-translation";
import { generateTranslated } from "../src/lib/generation-engine";
import { parseSource } from "../src/lib/markdown";
import { settingsSchema, type Segment } from "../src/lib/schemas";
import { draft, source } from "./fixtures/english-translation-gpt.json";

// Both wire formats below use the same sanitized GPT-4.1-mini draft.
const context = {
  id: "shared",
  retention: "medium" as const,
  mode: "ai" as const,
  ai: {
    baseUrl: "https://api.openai.com/v1",
    provider: "openai" as const,
    model: "fixture",
    apiKey: "fixture",
  },
};
const input = {
  title: "Article",
  sourceUrl: "https://example.test/article",
  blocks: [{ id: "b0", markdown: source }],
};
const response = (result: unknown) =>
  Response.json({
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(result) } },
    ],
  });
const blocks = [{ ...parseSource(source)[0], id: "b0" }];
const [paragraph] = draft.paragraphs;
const [first, second] = paragraph.candidates;
const prose = (segments: Segment[]) =>
  segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join("");

describe("shared English learning translation", () => {
  it("shares translation rules, glosses and citations across full web and compact extension replies", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      response({
        paragraphs: [
          {
            id: paragraph.id,
            chinese: paragraph.chinese,
            candidates: paragraph.candidates.map(
              ({ sentence, text, anchor, partOfSpeech }) => ({
                sentence,
                text,
                anchor,
                pos: partOfSpeech,
              }),
            ),
          },
        ],
      }),
    );
    const article = await translateArticle(input, context, fetcher);
    const englishCompletion = vi
      .fn<(prompt: string) => Promise<typeof draft>>()
      .mockResolvedValue(draft);
    const web = await generateTranslated(
      blocks,
      settingsSchema.parse({}),
      "tech",
      {},
      undefined,
      { englishCompletion },
    );
    expect(fetcher).toHaveBeenCalledOnce();
    expect(englishCompletion).toHaveBeenCalledOnce();
    const prompt = JSON.parse(String(fetcher.mock.calls[0][1]?.body))
      .messages[0].content;
    const webPrompt = englishCompletion.mock.calls[0][0];
    expect(webPrompt).toContain("exampleTranslation");
    const common = webPrompt.slice(0, webPrompt.indexOf("lemma 填"));
    expect(common).toContain("sentences[].id");
    expect(prompt.startsWith(common)).toBe(true);
    expect(prompt).not.toContain("exampleTranslation");
    expect(prompt).toContain('"pos"');
    const segments = article.version!.paragraphs[0].segments;
    const visible = (ss: Segment[]) =>
      ss.map((s) =>
        s.type === "term" ? [s.text, s.meaning, s.sentence] : s.text,
      );
    expect(visible(segments)).toEqual(visible(web.paragraphs[0].segments));
    expect(prose(segments)).toBe(paragraph.chinese);
    expect(
      segments
        .filter((s) => s.type === "text")
        .map((s) => s.text)
        .join(""),
    ).not.toMatch(/[a-z]/i);
    expect(article.version!.occurrences.map((o) => o.form)).toEqual([
      first.text,
      second.text,
    ]);
    expect(
      article.version!.occurrences.map((o) => o.word.exampleTranslation),
    ).toEqual(web.terms.map((t) => t.exampleTranslation));
  });

  it("skips duplicate, overlapping, invented, wrong-sentence and unaligned candidates without another call", async () => {
    const candidates = [
      first,
      first,
      { ...first, text: "regression", anchor: "回归" },
      { ...second, anchor: "找不到" },
      { ...second, sentence: first.sentence },
      { ...second, text: "rollouts" },
      { ...second, text: "a" },
      second,
    ];
    const fetcher = vi.fn<typeof fetch>(async () =>
      response({ ...draft, paragraphs: [{ ...paragraph, candidates }] }),
    );
    const article = await translateArticle(
      input,
      { ...context, retention: "high" },
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledOnce();
    expect(article.version!.occurrences.map((o) => o.form)).toEqual([
      first.text,
      second.text,
    ]);
    expect(prose(article.version!.paragraphs[0].segments)).toBe(
      paragraph.chinese,
    );
  });

  it("removes a verified gloss echo only once, without stripping product names", () => {
    const chinese =
      "GitHub 用 Automated regression tests（自动化回归测试） 检查变化。phased rollout 分阶段发布可降低风险。";
    const clean = parseEnglishReply(
      { ...draft, paragraphs: [{ ...paragraph, chinese }] },
      blocks,
      "medium",
    );
    const { segments } = clean.paragraphs[0];
    expect(prose(segments)).toBe(
      "GitHub 用 自动化回归测试 检查变化。分阶段发布可降低风险。",
    );
    expect(
      segments.filter((s) => s.type === "term").map((s) => s.text),
    ).toEqual([first.text, second.text]);
  });

  it("preserves the base if anchors are ambiguous, compound fragments or brand names", () => {
    const raw = "React can self-correct after an update to the cache.";
    const chinese = "React 更新缓存后能自我纠正，缓存仍然有效。";
    const candidates = [
      ["React", "更新"],
      ["self", "自我"],
      ["correct", "纠正"],
      ["cache", "缓存"],
    ].map(([text, anchor]) => ({ ...first, text, anchor }));
    const result = parseEnglishReply(
      { ...draft, paragraphs: [{ ...paragraph, chinese, candidates }] },
      [{ ...parseSource(raw)[0], id: "b0" }],
      "high",
    );
    expect(result.terms).toHaveLength(0);
    expect(result.paragraphs[0].segments).toEqual([
      { type: "text", text: chinese },
    ]);
  });

  it("does not count escapes, protected literals or brand names as learning words", () => {
    const [block] = englishInputs(
      parseSource(
        "OpenAI tests a phased rollout with GitHub and `an internal method` in [the guide](https://private.example/path).",
      ),
      "medium",
    );
    expect(block.learningDensity).toEqual({
      wordCount: 7,
      interval: 20,
      target: 1,
    });
    expect(JSON.stringify(block)).not.toMatch(/internal|private|guide/);
  });

  it("preserves a translated link label and hidden code without leaking their destination", async () => {
    const markdown =
      "Use `privateMethod()` to plan a [phased rollout](https://private.example/guide).";
    const chinese =
      "调用⟦PROTECTED_0_0⟧规划⟦PROTECTED_0_1⟧分阶段发布⟦PROTECTED_0_2⟧。";
    const candidate = {
      ...second,
      sentence: first.sentence,
      exampleTranslation: chinese,
    };
    const fetcher = vi.fn<typeof fetch>(async () =>
      response({
        ...draft,
        paragraphs: [{ id: "b0", chinese, candidates: [candidate] }],
      }),
    );
    const article = await translateArticle(
      { ...input, blocks: [{ id: "b0", markdown }] },
      context,
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0][1]?.body)).not.toMatch(
      /privateMethod|private\.example/,
    );
    const version = article.version!;
    expect(version.occurrences.map((o) => [o.form, o.sentence])).toEqual([
      [second.text, markdown],
    ]);
    expect(prose(version.paragraphs[0].segments)).toBe(
      "调用`privateMethod()`规划[分阶段发布](https://private.example/guide)。",
    );
    expect(JSON.stringify(version)).not.toContain("PROTECTED");
  });
});
