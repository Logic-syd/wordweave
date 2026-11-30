import { describe, expect, it, vi } from "vitest";
import { translateArticle } from "../extension/src/translation";
import { learningWord } from "../extension/src/learning-words";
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

  it("retains aligned expressions inside prose and omits unaligned dictionary definitions", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      google("批判性思维需要好奇心，也需要保持审慎。"),
    );
    const article = await translateArticle(
      input(["Critical thinking requires curiosity and skepticism."]),
      { ...context, retention: "high" },
      fetcher,
    );
    expect(readable(article)).toEqual([
      "批判性思维需要好奇心，也需要保持审慎。",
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

  it("does not exhaust the vocabulary budget in the introduction; low/medium/high work per paragraph", async () => {
    const blocks = Array.from(
      { length: 13 },
      (_, i) =>
        `Part ${i}: Critical thinking requires curiosity and skepticism.`,
    );
    for (const [retention, count] of [
      ["low", 1],
      ["medium", 2],
      ["high", 3],
    ] as [Retention, number][]) {
      const fetcher = vi.fn<typeof fetch>(async () =>
        google("批判性思维需要好奇心和怀疑论。"),
      );
      const article = await translateArticle(
        input(blocks),
        { ...context, retention },
        fetcher,
      );
      expect(fetcher).toHaveBeenCalledTimes(13);
      for (const block of input(blocks).blocks)
        expect(
          article.version!.occurrences.filter((o) => o.sourceId === block.id),
        ).toHaveLength(count);
    }
  });

  it("keeps ambiguous Chinese wording unchanged without adding a separate vocabulary list", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      google("好奇心不是别人的好奇心。"),
    );
    const article = await translateArticle(
      input(["Curiosity belongs to each individual."]),
      { ...context, retention: "low" },
      fetcher,
    );
    expect(article.version!.paragraphs[0].segments).toEqual([
      { type: "text", text: "好奇心不是别人的好奇心。" },
    ]);
    expect(article.version!.paragraphs[0]).not.toHaveProperty(
      "referenceSegments",
    );
    expect(article.version!.occurrences).toEqual([]);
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
      expect(
        article.version!.occurrences.some(
          (o) => o.form === "Critical thinking",
        ),
      ).toBe(true);
      const agent = article.version!.occurrences.find(
        (o) => o.form === "agents",
      );
      if (translation.startsWith("智能体")) {
        expect(agent?.meaning).toBe("智能体");
        expect(agent?.word.meaning).toBe("智能体");
      } else expect(agent).toBeUndefined();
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
    ).toBe("代理商");
    expect(readable(article)).toEqual(["旅行代理商预订了我们的假期。"]);
  });

  it("never extracts learning words from protected code or link labels and does not invent words for basic prose", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const q = new URL(String(url)).searchParams.get("q")!;
      if (q.includes("ZXQWW"))
        return google(q.replace("Read ", "阅读 ").replace(" and ", " 和 "));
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
    expect(article.version!.occurrences).toHaveLength(0);
    expect(
      fetcher.mock.calls.every(
        ([url]) => !String(url).match(/curiosity|skepticism|private/),
      ),
    ).toBe(true);
  });
});

describe("free protection recovery", () => {
  it("discards damaged or repeated markers and translates surrounding prose while restoring exact code and links locally", async () => {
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
      const source =
        'Read [the guide](https://private.example/path?token=secret) and use `setState("keep")` when ready.';
      const article = await translateArticle(input([source]), context, fetcher);
      expect(readable(article)).toEqual([
        '阅读[the guide](https://private.example/path?token=secret)并使用`setState("keep")`，准备好后继续。',
      ]);
      expect(queries.join("\n")).not.toMatch(
        /the guide|private\.example|secret|setState|keep/,
      );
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
