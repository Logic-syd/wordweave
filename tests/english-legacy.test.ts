import { describe, expect, it, vi } from "vitest";
import { translateArticle } from "../extension/src/translation";
import type { Generation, Segment, Term } from "../src/lib/schemas";
import type { ArticleDetail } from "../src/lib/types";

// Reconstructed from a GPT article saved before English output cleanup.
// The old article stored resolved sentences and occurrence-specific meanings.
const testsSentence =
  "Automated regression tests help engineers catch unexpected changes before a new release reaches users.";
const rolloutSentence =
  "A phased rollout limits the impact of a problem and gives the team time to respond.";
const regressionTests: Term = {
  id: "t1",
  lemma: "automated regression tests",
  partOfSpeech: "noun",
  meaning: "自动化回归测试，用于检查软件更新后的潜在缺陷",
  grammar: {
    article: "",
    plural: "automated regression tests",
    infinitive: "",
    currentForm: "automated regression tests",
    note: "",
  },
  explanation: "指通过自动化手段执行的回归测试，能有效发现新版本中的意外变化。",
  example: testsSentence,
  exampleTranslation:
    "自动化回归测试帮助工程师在新版本发布给用户之前发现意外变化。",
  category: "technical",
};
const rollout: Term = {
  id: "t2",
  lemma: "phased rollout",
  partOfSpeech: "noun",
  meaning: "分阶段发布，逐步向用户推出新版本的策略",
  grammar: {
    article: "a",
    plural: "phased rollouts",
    infinitive: "",
    currentForm: "phased rollout",
    note: "",
  },
  explanation: "将新版本逐步推送给部分用户，从而限制问题影响并争取响应时间。",
  example: rolloutSentence,
  exampleTranslation: "分阶段发布限制了问题的影响，并给团队留出了响应时间。",
  category: "technical",
};
const testsSegment = {
  type: "term",
  termId: regressionTests.id,
  text: "Automated regression tests",
  meaning: "自动化回归测试",
  sentence: testsSentence,
} as const;
const rolloutSegment = {
  type: "term",
  termId: rollout.id,
  text: "phased rollout",
  meaning: "分阶段发布",
  sentence: rolloutSentence,
} as const;

async function replay(markdown: string, terms: Term[], segments: Segment[]) {
  const generation: Generation = {
    title: "Release safety",
    terms,
    paragraphs: [{ id: "b0", segments }],
  };
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify(generation) },
        },
      ],
    }),
  );
  const partials: ArticleDetail[] = [];
  const article = await translateArticle(
    {
      title: generation.title,
      sourceUrl: "https://article.example/reading",
      blocks: [{ id: "b0", markdown }],
    },
    {
      id: "legacy-english",
      mode: "ai",
      sourceLanguage: "en",
      targetLanguage: "zh-CN",
      retention: "medium",
      ai: {
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "fixture-only",
        model: "fixture-gpt",
      },
      onPartial: (partial) => {
        partials.push(structuredClone(partial));
      },
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledOnce();
  expect(partials).toHaveLength(1);
  return [partials[0], article].map((result) => result.version!);
}

describe("legacy English AI translation", () => {
  it("shows each GPT phrase once with its short gloss in both progressive and final output", async () => {
    const versions = await replay(
      `${testsSentence} ${rolloutSentence}`,
      [regressionTests, rollout],
      [
        { ...testsSegment, meaning: regressionTests.meaning },
        {
          type: "text",
          text: " 自动化回归测试帮助工程师在新版本发布给最终用户之前发现意外的 changes 变化。",
        },
        testsSegment,
        { type: "text", text: "而 a " },
        { ...rolloutSegment, meaning: rollout.meaning },
        {
          type: "text",
          text: " 分阶段发布则能够限制问题的 impact 影响，并给予团队宝贵的时间去 respond 反应。",
        },
        rolloutSegment,
      ],
    );
    for (const { paragraphs, occurrences } of versions) {
      const { segments } = paragraphs[0];
      const terms = segments.filter((s) => s.type === "term");
      const prose = segments
        .filter((s) => s.type === "text")
        .map((s) => s.text)
        .join("");
      const expected = [
        ["Automated regression tests", "自动化回归测试"],
        ["phased rollout", "分阶段发布"],
      ];
      expect(terms.map((s) => [s.text, s.meaning])).toEqual(expected);
      expect(occurrences.map((o) => [o.form, o.meaning])).toEqual(expected);
      expect(prose).not.toMatch(/[A-Za-z]|自动化回归测试|分阶段发布/);
      const text = segments.map((s) => s.text).join("");
      expect(text).toMatch(/Automated regression tests\s*帮助工程师/);
      expect(text).toMatch(/phased rollout\s*(?:则能够限制问题|限制了问题)/);
      expect(text).toContain("影响");
      expect(text).toContain("团队");
    }
  });

  it("retains two legitimate occurrences of one expression in different sentences", async () => {
    const second = "A phased rollout gives engineers time to verify the fix.";
    const versions = await replay(
      `${rolloutSentence} ${second}`,
      [rollout],
      [
        rolloutSegment,
        { type: "text", text: "能减轻问题造成的影响，为团队争取响应时间。" },
        { ...rolloutSegment, sentence: second },
        { type: "text", text: "还让工程师有时间检查修复结果。" },
      ],
    );
    for (const { occurrences } of versions) {
      expect(occurrences.map((o) => [o.form, o.sentence])).toEqual([
        ["phased rollout", rolloutSentence],
        ["phased rollout", second],
      ]);
    }
  });

  it("keeps product capitalization, inline code and the link around the term", async () => {
    const link = "[phased rollout](https://example.test/impact?a=respond)";
    const ref = "wws_b0_0";
    const versions = await replay(
      `OpenAI uses GitHub to review \`changes\` on iOS before a ${link}.`,
      [{ ...rollout, example: ref }],
      [
        {
          type: "text",
          text: "OpenAI 使用 GitHub 检查 iOS 上的 ⟦PROTECTED_0_0⟧，然后进行⟦PROTECTED_0_1⟧",
        },
        { ...rolloutSegment, sentence: ref },
        { type: "text", text: "⟦PROTECTED_0_2⟧。" },
      ],
    );
    for (const { paragraphs, occurrences } of versions) {
      const text = paragraphs[0].segments.map((s) => s.text).join("");
      expect(text).toContain("OpenAI 使用 GitHub 检查 iOS 上的 `changes`");
      expect(text).toContain(link);
      expect(text).not.toContain("⟦PROTECTED_");
      expect(occurrences.map((o) => o.form)).toContain("phased rollout");
    }
  });
});
