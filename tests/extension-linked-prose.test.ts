import { describe, expect, it, vi } from "vitest";
import { parseSource, restoreAndValidate } from "../src/lib/markdown";
import { translateArticle } from "../extension/src/translation";
import { keepAIExpression } from "../src/lib/english-policy";
import type { Generation } from "../src/lib/schemas";

const source =
  'The National Security Agency (NSA) [said on Wednesday](<https://www.nsa.gov/?source=private> "Original title") that frontier artificial intelligence models had demonstrated an ability to solve difficult math problems.';
const context = {
  id: "linked-prose",
  mode: "free" as const,
  retention: "medium" as const,
};
const input = {
  title: "Authored reporting sentence",
  sourceUrl: "https://example.org/article",
  blocks: [{ id: "b0", markdown: source }],
};
const google = (text: string) =>
  new Response(JSON.stringify([[[text, "", null, null]], null, "en"]));
const generation = (text: string): Generation => ({
  title: "链接正文",
  terms: [],
  paragraphs: [
    { id: "p0001", original: source, segments: [{ type: "text", text }] },
  ],
});
const readable = (article: Awaited<ReturnType<typeof translateArticle>>) =>
  article
    .version!.paragraphs[0].segments.map((s) =>
      s.type === "term" ? s.meaning : s.text,
    )
    .join("");

describe("sentence translation includes link wording", () => {
  it("keeps reporting verbs and weekday frames in Chinese while retaining useful vocabulary", () => {
    for (const form of [
      "said",
      "said on Wednesday",
      "Wednesday",
      "on Friday",
      "reported yesterday",
    ]) {
      expect(
        keepAIExpression(
          form,
          `The agency ${form} that the models had demonstrated an ability to solve problems.`,
        ),
      ).toBe(false);
    }
    expect(
      keepAIExpression(
        "demonstrated",
        "The models had demonstrated an ability to solve problems.",
      ),
    ).toBe(true);
  });
  it("keeps the web app's default link protection while exposing labels only on opt-in", () => {
    const regular = parseSource(source)[0];
    expect(regular.masked).not.toContain("said on Wednesday");
    const block = parseSource(source, { translateLinkLabels: true })[0];
    expect(block.masked).toContain("said on Wednesday");
    expect(block.masked).not.toMatch(/nsa\.gov|private|Original title/);
    expect(block.linkBoundaries).toHaveLength(1);
    const result = restoreAndValidate(
      generation(block.masked.replace("said on Wednesday", "周三表示")),
      [block],
    );
    expect(result.paragraphs[0].segments[0].text).toContain(
      '[周三表示](<https://www.nsa.gov/?source=private> "Original title")',
    );
  });

  it("keeps code and images inside links unchanged while permitting translated labels and emphasis", () => {
    const original =
      'Read [the **guide** for `setCount()`](<https://example.org/guide> "Keep me") and [![icon](https://example.org/icon.png)](https://example.org/home).';
    const block = parseSource(original, { translateLinkLabels: true })[0];
    expect(block.masked).not.toContain("setCount");
    const text = block.masked
      .replace("Read ", "阅读 ")
      .replace("the **guide** for ", "**指南**及 ")
      .replace(" and ", " 和 ");
    const restored = restoreAndValidate(generation(text), [block]).paragraphs[0]
      .segments[0].text;
    expect(restored).toContain(
      '[**指南**及 `setCount()`](<https://example.org/guide> "Keep me")',
    );
    expect(restored).toContain(
      "[![icon](https://example.org/icon.png)](https://example.org/home)",
    );
    for (const extra of [
      " [new](https://attacker.example)",
      " ![new](https://attacker.example)",
      " <script>x()</script>",
      " `newCode()`",
    ]) {
      expect(() =>
        restoreAndValidate(generation(text + extra), [block]),
      ).toThrow();
    }
  });

  it("rejects missing, duplicate, reversed or crossing link boundaries instead of associating wording with another URL", () => {
    const block = parseSource(
      "Read [one](https://one.example) and [two](https://two.example).",
      { translateLinkLabels: true },
    )[0];
    const [a, b] = block.linkBoundaries!;
    for (const invalid of [
      block.masked.replace(a.close, ""),
      block.masked + a.open,
      `${a.close}一${a.open}${b.open}二${b.close}`,
      `${a.open}一${b.open}二${a.close}${b.close}`,
    ]) {
      expect(() => restoreAndValidate(generation(invalid), [block])).toThrow(
        /标记/,
      );
    }
    expect(() =>
      restoreAndValidate(
        generation(`${a.open}${a.close}${b.open}二${b.close}`),
        [block],
      ),
    ).toThrow();
  });

  it("translates the reporting phrase with its whole sentence in one free request and restores the exact destination", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const q = new URL(String(url)).searchParams.get("q")!;
      expect(q).toMatch(/\bsaid on Wednesday\b/);
      expect(q).not.toMatch(/nsa\.gov|private|Original title/);
      const markers = q.match(/ZXQWW\w+QXZ/g)!;
      return google(
        `美国国家安全局（NSA）${markers[0]}周三表示${markers[1]}，前沿人工智能模型已经证明能够解决困难的数学问题。`,
      );
    });
    const article = await translateArticle(input, context, fetcher);
    expect(readable(article)).toBe(
      '美国国家安全局（NSA）[周三表示](<https://www.nsa.gov/?source=private> "Original title")，前沿人工智能模型已经证明能够解决困难的数学问题。',
    );
    expect(article.version!.occurrences.map((o) => o.form)).not.toContain(
      "said on Wednesday",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("uses the same visible wording and local URL restoration for AI, with source references and no extra calls", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      const payload = JSON.parse(request.messages[1].content);
      const block = payload.blocks[0];
      expect(block.sentences[0].text).toContain("said on Wednesday");
      expect(JSON.stringify(payload)).not.toMatch(
        /nsa\.gov|private|Original title/,
      );
      const [open, close] =
        block.sentences[0].text.match(/⟦PROTECTED_\d+_\d+⟧/g);
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  title: "报道",
                  terms: [],
                  paragraphs: [
                    {
                      id: block.id,
                      segments: [
                        {
                          type: "text",
                          text: `美国国家安全局（NSA）${open}周三表示${close}，前沿人工智能模型已经证明能够解决困难的数学问题。`,
                        },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        }),
      );
    });
    const article = await translateArticle(
      input,
      {
        ...context,
        mode: "ai",
        ai: {
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "fixture-key",
          model: "fixture-model",
        },
      },
      fetcher,
    );
    expect(readable(article)).toContain(
      '[周三表示](<https://www.nsa.gov/?source=private> "Original title")',
    );
    expect(readable(article)).not.toContain("said on Wednesday");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each(["lost", "duplicated", "reversed", "crossed", "empty"])(
    "retries only the affected sentence when link markers are %s, retaining both original anchors",
    async (damage) => {
      const markdown = source.replace(
        "math problems",
        "[math problems](https://other.invalid/private)",
      );
      const healthy = "The next paragraph translates normally.";
      const calls: string[] = [];
      const snapshots: Awaited<ReturnType<typeof translateArticle>>[] = [];
      const fetcher = vi.fn<typeof fetch>(async (url) => {
        const q = new URL(String(url)).searchParams.get("q")!;
        calls.push(q);
        if (q === healthy) return google("下一段正常翻译。");
        if (!q.includes("ZXQWW"))
          return google(
            "美国国家安全局周三表示，前沿人工智能模型能解决困难的数学问题。",
          );
        const [a, b, c, d] = q.match(/ZXQWW\w+QXZ/g)!;
        const broken = {
          lost: a,
          duplicated: a + "一" + b + c + "二" + d + a,
          reversed: b + "一" + a + c + "二" + d,
          crossed: a + "一" + c + "二" + b + "三" + d,
          empty: a + b + c + "二" + d,
        };
        return google("不得展示" + broken[damage as keyof typeof broken]);
      });
      const article = await translateArticle(
        {
          ...input,
          blocks: [
            { id: "b0", markdown },
            { id: "b1", markdown: healthy },
          ],
        },
        {
          ...context,
          onPartial: (a) => {
            snapshots.push(a);
          },
        },
        fetcher,
      );
      expect(calls).toHaveLength(3);
      expect(calls.filter((q) => q === healthy)).toHaveLength(1);
      expect(calls).toContain(
        "The National Security Agency (NSA) said on Wednesday that frontier artificial intelligence models had demonstrated an ability to solve difficult math problems.",
      );
      expect(calls.join(" ")).not.toMatch(
        /nsa\.gov|other\.invalid|private|Original title/,
      );
      expect(snapshots).toHaveLength(2);
      expect(article.version!.paragraphs).toHaveLength(2);
      for (const result of [...snapshots, article]) {
        const p = result.version!.paragraphs.find(
          (item) => item.sourceId === "b0",
        );
        if (!p) continue;
        expect(result.parallelSourceIds).toEqual(["b0"]);
        expect(p.original).toBe(markdown);
        expect(readable(result)).toContain("周三表示");
        expect(readable(result)).not.toMatch(
          /不得展示|PROTECTED|ZXQWW|https|said on Wednesday/,
        );
      }
    },
  );

  it("keeps all non-link protections on the second request and fails closed if code is missing again", async () => {
    const markdown =
      'Read [the guide for `secret()`](<https://private.invalid> "hidden") before you continue.';
    const calls: string[] = [];
    const onPartial = vi.fn();
    await expect(
      translateArticle(
        { ...input, blocks: [{ id: "b0", markdown }] },
        { ...context, onPartial },
        async (url) => {
          calls.push(new URL(String(url)).searchParams.get("q")!);
          return google("代码标记也损坏了。");
        },
      ),
    ).rejects.toThrow(/1 段未完成.*保护标记/);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatch(
      /^Read the guide for ZXQWW\w+QXZ before you continue\.$/,
    );
    expect(calls.join(" ")).not.toMatch(/private|secret|hidden/);
    expect(onPartial).not.toHaveBeenCalled();
  });

  it("keeps a visible release URL opaque even when its marker gets lost on BetterDisplay", async () => {
    const url =
      "https://github.com/waydabber/BetterDisplay/releases/tag/v3.5.6";
    const link = `[${url.replaceAll(".", "\\.")}](<${url}>)`;
    const markdown = `Does 3.5.6b from ${link} work with macOS 27 Golden Gate?`;
    const calls: string[] = [];
    const article = await translateArticle(
      { ...input, blocks: [{ id: "b0", markdown }] },
      context,
      async (request) => {
        const q = new URL(String(request)).searchParams.get("q")!;
        calls.push(q);
        if (q.includes("ZXQWW")) return google("受损的返回值");
        return google(
          q.startsWith("Does") ? "来自" : "的版本是否支持 macOS 27？",
        );
      },
    );
    expect(calls.join(" ")).not.toMatch(/github|waydabber|releases/);
    expect(calls).toHaveLength(3);
    expect(readable(article)).toBe(`来自${link}的版本是否支持 macOS 27？`);
    expect(article.parallelSourceIds).toBeUndefined();
  });

  it("keeps translating later paragraphs if a fallback would expose an automatic link", async () => {
    const blocks = [
      { id: "b0", markdown: "See www[.example](https://other.invalid).org for more useful details." },
      { id: "b1", markdown: "The following paragraph should still be translated." },
      { id: "b2", markdown: "The final paragraph should also be translated." },
    ];
    const queries: string[] = [];
    const onPartial = vi.fn();
    await expect(
      translateArticle(
        { ...input, blocks },
        { ...context, onPartial },
        async (request) => {
          queries.push(new URL(String(request)).searchParams.get("q")!);
          return google("此处为译文，链接边界已丢失。");
        },
      ),
    ).rejects.toMatchObject({ scope: "paragraph" });
    expect(queries).toHaveLength(3);
    expect(queries.join(" ")).not.toContain("other.invalid");
    expect(
      onPartial.mock.lastCall?.[0].version.paragraphs.map(
        (row: { sourceId: string }) => row.sourceId,
      ),
    ).toEqual(["b1", "b2"]);
  });

  it("finishes 64 body paragraphs with three damaged links and only three extra requests", async () => {
    const linked = [0, 27, 63];
    const blocks = Array.from({ length: 64 }, (_, i) => ({
      id: `b${i}`,
      markdown: `Paragraph ${i} discusses ${linked.includes(i) ? "[critical thinking](https://example.org/private)" : "critical thinking"} at work.`,
    }));
    const queries: string[] = [];
    const progress: number[] = [];
    const article = await translateArticle(
      { ...input, blocks },
      { ...context, onProgress: ({ completed }) => progress.push(completed) },
      async (request) => {
        const query = new URL(String(request)).searchParams.get("q")!;
        queries.push(query);
        return google(
          query.includes("ZXQWW")
            ? "丢失链接"
            : "这一段讨论工作中的批判性思维。",
        );
      },
    );
    expect(queries).toHaveLength(67);
    expect(queries.filter((q) => q.includes("ZXQWW"))).toHaveLength(3);
    expect(new Set(queries.filter((q) => !q.includes("ZXQWW"))).size).toBe(64);
    expect(article.parallelSourceIds?.sort()).toEqual(
      linked.map((i) => `b${i}`),
    );
    expect(article.version!.paragraphs.map((p) => p.original)).toEqual(
      blocks.map((block) => block.markdown),
    );
    expect(progress).toEqual(Array.from({ length: 65 }, (_, i) => i));
  });

  it("uses the chosen German-to-English pair for both requests", async () => {
    const calls: URL[] = [];
    const markdown =
      "Bitte lesen Sie [diesen Artikel](https://private.invalid) über den Datenschutz.";
    const article = await translateArticle(
      { ...input, blocks: [{ id: "b0", markdown }] },
      { ...context, sourceLanguage: "de", targetLanguage: "en" },
      async (url) => {
        calls.push(new URL(String(url)));
        return google(
          calls.length === 1
            ? "Broken markers"
            : "Please read this article about data protection.",
        );
      },
    );
    expect(
      calls.map((url) => [
        url.searchParams.get("sl"),
        url.searchParams.get("tl"),
      ]),
    ).toEqual([
      ["de", "en"],
      ["de", "en"],
    ]);
    expect(calls[1].searchParams.get("q")).toBe(
      "Bitte lesen Sie diesen Artikel über den Datenschutz.",
    );
    expect(article.parallelSourceIds).toEqual(["b0"]);
    expect(readable(article)).toContain("Please read");
  });

  it("renames link pairs per paragraph and never publishes a forged link on retry", async () => {
    const delivered: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const q = new URL(String(url)).searchParams.get("q")!;
      if (q.startsWith("Broken"))
        return google(
          q.includes("ZXQWW")
            ? "链接标记已经丢失。"
            : "新增[危险链接](https://attacker.example)。",
        );
      const [open, close] = q.match(/ZXQWW\w+QXZ/g)!;
      return google(`请${open}阅读指南${close}。`);
    });
    await expect(
      translateArticle(
        {
          ...input,
          blocks: [
            {
              id: "b0",
              markdown:
                "Broken [reporting phrase](https://example.org/broken).",
            },
            {
              id: "b1",
              markdown: "Please [read the guide](https://example.org/guide).",
            },
          ],
        },
        {
          ...context,
          onPartial: (article) => {
            delivered.push(
              ...article.version!.paragraphs.map((p) => p.sourceId),
            );
          },
        },
        fetcher,
      ),
    ).rejects.toThrow(/1 段未完成.*链接/);
    expect(delivered).toEqual(["b1"]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
