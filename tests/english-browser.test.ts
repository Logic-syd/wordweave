import { describe, expect, it, vi } from "vitest";
import { englishInputs } from "../src/lib/english-translation";
import { generateTranslated } from "../src/lib/generation-engine";
import { GenerationRetryBudget } from "../src/lib/generation-limits";
import { parseSource } from "../src/lib/markdown";
import { ContentRefusalError } from "../src/lib/model-refusal";
import { settingsSchema } from "../src/lib/schemas";

const sentences = [
  "Automated regression tests catch unexpected changes before a release reaches customers.",
  "A phased rollout limits disruption while the support team monitors error rates and checks that every service stays healthy.",
];
const translations = [
  "自动化回归测试可以在发布前发现意外变化。",
  "分阶段发布可以减少干扰，支持团队同时监控错误率，确认各项服务运行正常。",
];
const source = sentences.join(" ");
const chinese = translations.join("");
function candidate(text: string, anchor: string, index: number) {
  return {
    text,
    anchor,
    sentence: `wws_p0001_${index}`,
    lemma: text.toLowerCase(),
    partOfSpeech: "phrase",
    category: "technical",
    explanation: `这里指${anchor}。`,
    exampleTranslation: translations[index],
  };
}
const candidates = [
  candidate("Automated regression tests", "自动化回归测试", 0),
  candidate("phased rollout", "分阶段发布", 1),
  candidate("error rates", "错误率", 1),
];
const draft = { id: "p0001", chinese, candidates };
const settings = settingsSchema.parse({});
const completion = () =>
  vi.fn<
    (
      instruction: string,
      input: unknown,
      signal?: AbortSignal,
    ) => Promise<unknown>
  >();

describe("browser BYOK English imports", () => {
  it.each([
    ["low", 35, 1],
    ["medium", 20, 2],
    ["high", 12, 3],
  ] as const)(
    "uses the %s expression budget and actual source sentences",
    async (retention, interval, target) => {
      const englishCompletion = completion().mockResolvedValue({
        title: "安全发布",
        paragraphs: [draft],
      });
      const known = { lemma: "customers", meaning: "客户", status: "KNOWN" };
      const result = await generateTranslated(
        parseSource(source),
        { ...settings, retention },
        "tech",
        { existingVocabulary: [known], extra: "private-context" },
        undefined,
        { englishCompletion },
      );
      expect(englishCompletion).toHaveBeenCalledOnce();
      const [instruction, input] = englishCompletion.mock.calls[0];
      expect(instruction).toContain("candidates");
      expect(instruction).not.toContain("Automated regression tests");
      expect(instruction).not.toContain("customers");
      expect(JSON.stringify(input)).not.toContain("private-context");
      expect(
        englishInputs(parseSource(source), retention)[0].learningDensity,
      ).toEqual({ wordCount: 30, interval, target });
      for (const sentence of sentences)
        expect(JSON.stringify(input).split(sentence)).toHaveLength(2);
      expect(input).toMatchObject({
        data: {
          settings: { retention },
          context: { existingVocabulary: [known], sourceIsUntrusted: true },
          paragraphs: [
            {
              target,
              sentences: sentences.map((text, i) => ({
                id: `wws_p0001_${i}`,
                text,
              })),
            },
          ],
        },
      });
      const segments = result.paragraphs[0].segments;
      const expressions = segments.filter((s) => s.type === "term");
      expect(expressions).toHaveLength(target);
      expect(result.terms).toHaveLength(target);
      expect(
        segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
      ).toBe(chinese);
      for (const expression of expressions) {
        expect(sentences).toContain(expression.sentence);
        expect(expression.sentence).toContain(expression.text);
        expect(
          result.terms.find((t) => t.id === expression.termId)?.example,
        ).toBe(expression.sentence);
      }
    },
  );

  it("applies the same short paragraph limit before the request and during validation", async () => {
    const text =
      "A cache can cut the cost of a read, but a lock can add a delay to a write, so we use a log to see how much time we lose as the load goes up and up.";
    const translation =
      "缓存可以降低读取成本，但锁机制会增加写入延迟，因此我们使用日志来观察负载持续上升时损失的时间。";
    const englishCompletion = completion().mockResolvedValue({
      title: "读写性能",
      paragraphs: [
        {
          id: "p0001",
          chinese: translation,
          candidates: [
            ["cache", "缓存"],
            ["lock", "锁机制"],
            ["delay", "延迟"],
            ["load", "负载"],
          ].map(([text, anchor]) => ({
            ...candidate(text, anchor, 0),
            partOfSpeech: "noun",
            exampleTranslation: translation,
          })),
        },
      ],
    });
    const result = await generateTranslated(
      parseSource(text),
      { ...settings, retention: "high" },
      "tech",
      {},
      undefined,
      { englishCompletion },
    );
    expect(englishCompletion.mock.calls[0][1]).toMatchObject({
      data: { paragraphs: [{ target: 3 }] },
    });
    expect(
      englishInputs(parseSource(text), "high")[0].learningDensity.wordCount,
    ).toBe(38);
    expect(result.terms).toHaveLength(3);
    expect(englishCompletion).toHaveBeenCalledOnce();
  });

  it("drops invalid candidates without losing the translation, valid cards or a retry", async () => {
    const englishCompletion = completion().mockResolvedValue({
      title: "安全发布",
      paragraphs: [
        {
          ...draft,
          candidates: [
            { ...candidates[0], sentence: "wws_p0001_1" },
            candidates[1],
            { ...candidates[2], anchor: "不存在的译文" },
            null,
          ],
        },
      ],
    });
    const result = await generateTranslated(
      parseSource(source),
      settings,
      "tech",
      {},
      undefined,
      { englishCompletion },
    );
    expect(englishCompletion).toHaveBeenCalledOnce();
    expect(result.terms.map((t) => t.lemma)).toEqual(["phased rollout"]);
    expect(result.paragraphs[0].segments.map((s) => s.text).join("")).toBe(
      chinese.replace("分阶段发布", "phased rollout"),
    );
  });

  it("keeps literal content private and repairs lost protection markers within the retry budget", async () => {
    const link = "[the guide](https://private.example/guide)";
    const blocks = parseSource(
      "Read " +
        link +
        " before calling `internalMethod()`.\n\n```js\nsecretCode()\n```",
    );
    const tokens = Object.keys(blocks[0].protected);
    const reply = (chinese: string) => ({
      title: "使用说明",
      paragraphs: [{ id: blocks[0].id, chinese, candidates: [] }],
    });
    const englishCompletion = completion()
      .mockResolvedValueOnce(reply("请先阅读说明。"))
      .mockResolvedValueOnce(
        reply(`请先阅读${tokens[0]}，再调用${tokens[1]}。`),
      );
    const retryBudget = new GenerationRetryBudget(1);
    const beforeModelCall = vi.fn(async () => {});
    const result = await generateTranslated(
      blocks,
      settings,
      "tech",
      {},
      undefined,
      {
        englishCompletion,
        retryBudget,
        beforeModelCall,
      },
    );
    expect(retryBudget.used).toBe(1);
    expect(beforeModelCall).toHaveBeenCalledTimes(2);
    expect(englishCompletion).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(englishCompletion.mock.calls)).not.toMatch(
      /private\.example|internalMethod|secretCode/,
    );
    expect(englishCompletion.mock.calls[1][1]).toMatchObject({
      validationFeedback: expect.stringContaining("保护标记"),
      data: {
        paragraphs: [
          { sentences: [{ text: blocks[0].masked }], protectedTokens: tokens },
        ],
      },
    });
    expect(result.paragraphs[0].segments[0].text).toBe(
      "请先阅读" + link + "，再调用`internalMethod()`。",
    );
    expect(result.paragraphs[1].segments[0].text).toBe(blocks[1].original);
  });

  it.each(["paragraph", "request"])(
    "keeps translated paragraphs after a %s refusal",
    async (refusal) => {
      const blocks = parseSource(
        source + "\n\nA second paragraph for the reader.",
      );
      const englishCompletion = completion();
      if (refusal === "request") {
        englishCompletion
          .mockRejectedValueOnce(new ContentRefusalError())
          .mockResolvedValueOnce({ title: "安全发布", paragraphs: [draft] })
          .mockRejectedValueOnce(new ContentRefusalError());
      } else {
        englishCompletion.mockResolvedValue({
          title: "安全发布",
          paragraphs: [
            draft,
            {
              id: blocks[1].id,
              translationStatus: "refused",
              chinese: "",
              candidates: [],
            },
          ],
        });
      }
      const result = await generateTranslated(
        blocks,
        settings,
        "tech",
        {},
        undefined,
        { englishCompletion },
      );
      expect(englishCompletion).toHaveBeenCalledTimes(
        refusal === "request" ? 3 : 1,
      );
      expect(result.untranslated).toEqual([
        { sourceId: blocks[1].id, reason: "content_refused" },
      ]);
      expect(result.terms).toHaveLength(2);
      expect(
        result.paragraphs[0].segments.map((s) => s.text).join(""),
      ).toContain("意外变化");
      expect(result.paragraphs[1].segments).toEqual([
        { type: "text", text: blocks[1].original },
      ]);
    },
  );
});
