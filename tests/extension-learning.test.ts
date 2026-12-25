import { describe, expect, it, vi } from "vitest";
import { translateArticle } from "../extension/src/translation";
import {
  learningWord,
  professionalWord,
} from "../extension/src/learning-words";
import type { ArticleDetail, Retention } from "../extension/src/protocol";

const google = (value: string) =>
  new Response(JSON.stringify([[[value, "", null, null]], null, "en"]));
const input = (blocks: string[]) => ({
  title: "Learning fixture",
  sourceUrl: "https://example.org/article",
  blocks: blocks.map((markdown, index) => ({ id: `b${index}`, markdown })),
});
const context = {
  id: "learning",
  mode: "free" as const,
  retention: "medium" as const,
};
const readable = (article: ArticleDetail) =>
  article.version!.paragraphs.map((p) =>
    p.segments.map((s) => (s.type === "text" ? s.text : s.meaning)).join(""),
  );

const screenshotSource =
  "Part of the reason it's hard to self-correct for this is that agentic workflows are pleasant. Getting fast, pleasant, often-correct answers is refreshing in a busy day, but that's also why it's easy to relax your vigilance.";

describe("professional terms in Chinese sentences", () => {
  it.each(["low", "medium", "high"] as const)(
    "keeps whole professional terms and useful vocabulary without basic-word padding at %s",
    async (retention) => {
      const chinese =
        "难以自我纠正的部分原因，是代理工作流程用起来很顺手。在忙碌的一天里，快速、顺畅而且往往正确的回答让人耳目一新，但这也容易让你放松警惕。";
      const fetcher = vi.fn<typeof fetch>(async (url) => {
        expect(new URL(String(url)).searchParams.get("q")).toBe(
          screenshotSource,
        );
        return google(chinese);
      });
      const article = await translateArticle(
        input([screenshotSource]),
        { ...context, retention },
        fetcher,
      );
      expect(readable(article)).toEqual([chinese]);
      expect(article.version!.occurrences.map((term) => term.form)).toEqual([
        "agentic workflows",
        "relax your vigilance",
      ]);
      expect(article.version!.occurrences[0].sentence).toBe(
        screenshotSource.split(". ")[0] + ".",
      );
      expect(article.version!.occurrences[0].meaning).toBe("代理工作流程");
      expect(article.version!.occurrences[1].meaning).toBe("放松警惕");
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it("prefers whole AI concepts over nested phrases and handles plural and hyphen variants", async () => {
    const source =
      "Large language models use retrieval augmented generation to answer questions about recent events and fine-tuning to adapt to a particular field of work or study.";
    const chinese =
      "大型语言模型使用检索增强生成来回答有关时事的问题，并通过微调适应特定的工作或学习领域。";
    const article = await translateArticle(
      input([source]),
      { ...context, retention: "high" },
      async () => google(chinese),
    );
    expect(readable(article)).toEqual([chinese]);
    expect(article.version!.occurrences.map((term) => term.form)).toEqual([
      "Large language models",
      "retrieval augmented generation",
      "fine-tuning",
    ]);
  });

  it("keeps connectors in Chinese and never takes a technical word out of an unrelated compound", async () => {
    const source =
      "For example, latency is important. As a result, keep in mind that agent-like and self-correct are hyphenated.";
    const chinese =
      "例如，延迟很重要。因此，请记住类代理和自我纠正是连字符词。";
    const article = await translateArticle(
      input([source]),
      { ...context, retention: "high" },
      async () => google(chinese),
    );
    expect(readable(article)).toEqual([chinese]);
    expect(article.version!.occurrences.map((term) => term.form)).toEqual([
      "latency",
    ]);
  });

  it("supports professional concepts outside software without keeping everyday surrounding words", async () => {
    const source =
      "Opportunity costs and confidence intervals are important for people studying metabolism because they need to decide how to spend a small amount of money on each study.";
    const chinese =
      "机会成本和置信区间对于研究新陈代谢的人来说很重要，因为每项研究都要考虑有限经费的用途。";
    const article = await translateArticle(
      input([source]),
      { ...context, retention: "high" },
      async () => google(chinese),
    );
    expect(readable(article)).toEqual([chinese]);
    expect(article.version!.occurrences.map((term) => term.form)).toEqual([
      "Opportunity costs",
      "confidence intervals",
      "metabolism",
    ]);
  });
});

describe("free contextual vocabulary", () => {
  it("uses general dictionary words, inflections and primary meanings without treating product names as verbs", () => {
    expect(learningWord("curiosities")?.lemma).toBe("curiosity");
    expect(learningWord("curiosities")?.meanings).toContain("好奇心");
    expect(learningWord("soup")?.meanings[0]).toBe("汤");
    expect(learningWord("bowl")?.meanings[0]).toBe("碗");
    expect(learningWord("React")).toBeNull();
    expect(learningWord("this")).toBeNull();
    expect(learningWord("zzmadeupwordzz")).toBeNull();
  });

  it("uses dictionary inflections only for approved professional senses", () => {
    expect(professionalWord("algorithms")?.lemma).toBe("algorithm");
    expect(professionalWord("agents")?.meanings).toEqual([
      "智能体",
      "代理程序",
    ]);
    expect(professionalWord("microservices")?.meanings).toContain("微服务");
    for (const word of [
      "self",
      "relax",
      "pleasant",
      "curiosity",
      "constructor",
      "React",
    ])
      expect(professionalWord(word)).toBeNull();
  });

  it("retains aligned expressions inside prose and omits unaligned dictionary definitions", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      google("即使答案似乎显而易见，批判性思维也需要好奇心和审慎。"),
    );
    const article = await translateArticle(
      input([
        "Critical thinking requires curiosity and skepticism even when the answer seems obvious at first.",
      ]),
      { ...context, retention: "high" },
      fetcher,
    );
    expect(readable(article)).toEqual([
      "即使答案似乎显而易见，批判性思维也需要好奇心和审慎。",
    ]);
    expect(
      article
        .version!.paragraphs[0].segments.filter((s) => s.type === "term")
        .map((s) => s.text),
    ).toEqual(["Critical thinking", "curiosity"]);
    expect(article.version!.paragraphs[0]).not.toHaveProperty(
      "referenceSegments",
    );
    expect(article.version!.occurrences.map((o) => o.form)).toEqual([
      "Critical thinking",
      "curiosity",
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("spreads the reading budget across thirteen short paragraphs without restarting each one", async () => {
    const blocks = Array.from(
      { length: 13 },
      (_, i) =>
        `Part ${i}: Critical thinking reduces cognitive load and confirmation bias.`,
    );
    // Nine source words each. The 117-word text has slots every 35/20/12
    // words. The numbers after Part do not increase the word count.
    for (const [retention, positions] of [
      ["low", [0, 3, 7, 11]],
      ["medium", [0, 2, 4, 6, 8, 11]],
      ["high", [0, 1, 2, 4, 5, 6, 8, 9, 10, 12]],
    ] as [Retention, number[]][]) {
      const fetcher = vi.fn<typeof fetch>(async () =>
        google("批判性思维减少认知负荷和确认偏误。"),
      );
      const article = await translateArticle(
        input(blocks),
        { ...context, retention },
        fetcher,
      );
      expect(fetcher).toHaveBeenCalledTimes(13);
      expect(article.version!.occurrences.map((o) => o.sourceId)).toEqual(
        positions.map((i) => "b" + i),
      );
      expect(readable(article)).toEqual(
        Array(13).fill("批判性思维减少认知负荷和确认偏误。"),
      );
    }
  });

  it("keeps ambiguous Chinese wording unchanged without adding a separate vocabulary list", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      google("认知负荷不同于别人的认知负荷。"),
    );
    const article = await translateArticle(
      input(["Cognitive load differs for each individual."]),
      { ...context, retention: "low" },
      fetcher,
    );
    expect(readable(article)).toEqual(["认知负荷不同于别人的认知负荷。"]);
    expect(article.version!.occurrences.map((o) => o.form)).not.toContain(
      "Cognitive load",
    );
    expect(article.version!.paragraphs[0]).not.toHaveProperty(
      "referenceSegments",
    );
    expect(article.version!.occurrences.map((o) => o.form)).toEqual([
      "differs",
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("matches the translated sense of agents and never appends its unrelated dictionary meaning to a heading", async () => {
    for (const translation of [
      "代理工作时的批判性思维",
      "智能体工作时的批判性思维",
    ]) {
      const fetcher = vi.fn<typeof fetch>(async () => google(translation));
      const article = await translateArticle(
        input(["# Critical thinking when agents do the work"]),
        { ...context, retention: "high" },
        fetcher,
      );
      expect(readable(article)).toEqual(["# " + translation]);
      expect(article.version!.paragraphs[0]).not.toHaveProperty(
        "referenceSegments",
      );
      expect(article.version!.occurrences.map((o) => o.form)).toEqual([
        "Critical thinking",
      ]);
      // Check the ambiguous noun separately. There is only one slot in
      // the original short headline, already used by the full expression.
      const standalone = await translateArticle(
        input(["# When agents do the work"]),
        { ...context, retention: "high" },
        async () => google(translation.replace("的批判性思维", "")),
      );
      const agent = standalone.version!.occurrences.find(
        (o) => o.form === "agents",
      );
      if (translation.startsWith("智能体")) {
        expect(agent?.meaning).toBe("智能体");
        expect(agent?.word.meaning).toBe("智能体");
      } else expect(agent).toBeUndefined();
      expect(JSON.stringify(standalone)).not.toContain("代理商");
      expect(JSON.stringify(article)).not.toContain("代理商");
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    // A technical sense must not replace a different sense actually used in Chinese.
    const article = await translateArticle(
      input(["The travel agent booked our holiday."]),
      context,
      async () => google("旅行代理商预订了我们的假期。"),
    );
    expect(
      article.version!.occurrences.find((o) => o.form === "agent")?.meaning,
    ).toBeUndefined();
    expect(readable(article)).toEqual(["旅行代理商预订了我们的假期。"]);
  });

  it("keeps code and destinations opaque, exposes visible link wording, and does not invent words for basic prose", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const q = new URL(String(url)).searchParams.get("q")!;
      if (q.includes("ZXQWW"))
        return google(
          q
            .replace("Read ", "阅读 ")
            .replace(" and ", " 和 ")
            .replace("skepticism", "怀疑态度"),
        );
      return google("我在这里。你在那里。");
    });
    const article = await translateArticle(
      input([
        "Read `curiosity()` and [skepticism](https://example.org/private).",
        "I am here. You are there.",
      ]),
      context,
      fetcher,
    );
    expect(
      article.version!.occurrences.filter((o) => o.sourceId === "b1"),
    ).toHaveLength(0);
    expect(article.version!.occurrences.map((o) => o.form)).not.toContain(
      "curiosity",
    );
    expect(
      fetcher.mock.calls.some(([url]) => String(url).includes("skepticism")),
    ).toBe(true);
    expect(
      fetcher.mock.calls.every(
        ([url]) => !String(url).match(/curiosity|private/),
      ),
    ).toBe(true);
  });
});

describe("free protection recovery", () => {
  it("discards damaged or repeated markers and translates surrounding prose while restoring exact code locally", async () => {
    for (const repeated of [false, true]) {
      const queries: string[] = [];
      const fetcher = vi.fn<typeof fetch>(async (url) => {
        const q = new URL(String(url)).searchParams.get("q")!;
        queries.push(q);
        if (q.includes("ZXQWW"))
          return google(
            repeated
              ? q + " " + q.match(/ZXQWW\w+QXZ/)![0]
              : "有一个标记不见了",
          );
        const translations: Record<string, string> = {
          "Read ": "阅读",
          " and use ": "并使用",
          " when ready.": "，准备好后继续。",
        };
        expect(q in translations).toBe(true);
        return google(translations[q]);
      });
      const source = 'Read `theGuide()` and use `setState("keep")` when ready.';
      const article = await translateArticle(input([source]), context, fetcher);
      expect(readable(article)).toEqual([
        '阅读`theGuide()`并使用`setState("keep")`，准备好后继续。',
      ]);
      expect(queries.join("\n")).not.toMatch(/theGuide|setState|keep/);
      expect(queries).toHaveLength(4);
    }
  });

  it("one invalid paragraph cannot cancel later paragraphs or publish unvalidated text", async () => {
    const snapshots: ArticleDetail[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const q = new URL(String(url)).searchParams.get("q")!;
      return google(
        q.startsWith("Unsafe")
          ? "中文 [危险链接](https://injected.example)"
          : "这是完整的中文段落。",
      );
    });
    await expect(
      translateArticle(
        input([
          "A valid paragraph comes first.",
          "Unsafe output for this paragraph.",
          "The final paragraph must also be translated.",
        ]),
        {
          ...context,
          onPartial: (article) => {
            snapshots.push(article);
          },
        },
        fetcher,
      ),
    ).rejects.toThrow("1 段未完成");
    expect(
      snapshots.at(-1)!.version!.paragraphs.map((p) => p.sourceId),
    ).toEqual(["b0", "b2"]);
    expect(JSON.stringify(snapshots)).not.toContain("injected.example");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe("free phrase alignment outside the evaluation set", () => {
  it.each([
    [
      "The team can relax their vigilance.",
      "团队可以放松戒备。",
      "relax their vigilance",
      "放松戒备",
    ],
    [
      "The phased rollout includes two regression tests.",
      "分阶段上线包含两项回归测试。",
      "regression tests",
      "回归测试",
    ],
    [
      "It is not safe to deploy yet.",
      "目前还不能安全部署。",
      "safe to deploy",
      "安全部署",
    ],
    [
      "Read the release notes.",
      "请阅读发行说明。",
      "release notes",
      "发行说明",
    ],
    [
      "Review our latest release notes.",
      "查看最新的更新说明。",
      "release notes",
      "更新说明",
    ],
  ])(
    "aligns %s without changing the draft",
    async (source, draft, form, meaning) => {
      const fetcher = vi.fn(async () => google(draft));
      const article = await translateArticle(input([source]), context, fetcher);
      expect(readable(article)).toEqual([draft]);
      expect(article.version!.occurrences).toContainEqual(
        expect.objectContaining({ form, meaning, sentence: source }),
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["The package is safe to ship.", "包裹可以放心寄出。", "safe to ship"],
    [
      "Read the release notes and the changelog.",
      "请阅读发布说明和更新说明。",
      "release notes",
    ],
    ["We should all relax now.", "现在大家应该放松一下。", "relax"],
  ])(
    "skips missing or ambiguous anchors in %s",
    async (source, draft, phrase) => {
      const article = await translateArticle(
        input([source]),
        context,
        async () => google(draft),
      );
      expect(readable(article)).toEqual([draft]);
      expect(article.version!.occurrences.map((t) => t.form)).not.toContain(
        phrase,
      );
    },
  );
});
