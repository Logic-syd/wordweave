import { describe, expect, it, vi } from "vitest";
import { parseSource, restoreAndValidate } from "../src/lib/markdown";
import { translateArticle } from "../extension/src/translation";
import { keepAIExpression } from "../extension/src/retention-policy";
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
      expect(block.text).toContain("said on Wednesday");
      expect(JSON.stringify(payload)).not.toMatch(
        /nsa\.gov|private|Original title/,
      );
      const [open, close] = block.text.match(/⟦PROTECTED_\d+_\d+⟧/g);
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

  it("renames link pairs per paragraph and never publishes a paragraph with damaged markers", async () => {
    const delivered: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      const q = new URL(String(url)).searchParams.get("q")!;
      if (q.startsWith("Broken")) return google("链接标记已经丢失。");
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
    ).rejects.toThrow(/1 段未完成.*链接边界/);
    expect(delivered).toEqual(["b1"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
