import { describe, expect, it, vi } from "vitest";
import { translateArticle } from "../extension/src/translation";

const context = {
  id: "offline-article",
  mode: "ai",
  retention: "medium",
  ai: {
    baseUrl: "https://api.openai.com/v1",
    model: "fixture-model",
    apiKey: "offline-fixture-only",
  },
} as const;
const body = "Practice explaining the trade-offs in your design. ".repeat(12);
const input = (...texts: string[]) => ({
  title: "Original page title",
  sourceUrl: "https://example.invalid/article",
  blocks: texts.map((markdown, i) => ({ id: `b${i}`, markdown })),
});
const row = (id: string, chinese = `这是第 ${id} 段的译文。`) => ({
  id,
  chinese,
  candidates: [],
});
const reply = (value: unknown) =>
  Response.json({
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(value) } },
    ],
  });
function firstId(init?: RequestInit): string {
  const request = JSON.parse(String(init?.body));
  return JSON.parse(request.messages[1].content).blocks[0].id;
}

describe("GPT-4.1-mini linked paragraph recovery", () => {
  const article = input(
    "Please [read the guide](https://links.invalid/guide) first.",
    "Review [the evidence](https://links.invalid/proof) before running `doNotSend()`.",
    "Keep this paragraph in its original position.",
    "Read [the other article](https://links.invalid/second) today.",
  );
  const code = "⟦PROTECTED_1_2⟧";
  const fixed = row("b1", `先核对证据，再运行${code}。`);
  const other = row("b3", "今天请阅读另一篇文章。");
  function draft(twoBroken: boolean) {
    return [
      row("b0", "请先⟦PROTECTED_0_0⟧阅读指南⟦PROTECTED_0_1⟧。"),
      row("b1", `核对证据⟦PROTECTED_1_1⟧后运行${code}。`),
      row("b2"),
      row(
        "b3",
        `今天阅读⟦PROTECTED_3_0⟧另一篇文章${twoBroken ? "" : "⟦PROTECTED_3_1⟧"}。`,
      ),
    ];
  }
  function simulate(
    first: ReturnType<typeof row>[],
    retry: ReturnType<typeof row>[],
  ) {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ title: "", paragraphs: first }))
      .mockResolvedValueOnce(reply({ title: "", paragraphs: retry }));
    const onPartial = vi.fn();
    const result = translateArticle(
      article,
      { ...context, ai: { ...context.ai, model: "gpt-4.1-mini" }, onPartial },
      fetcher,
    );
    return { fetcher, onPartial, result };
  }

  it.each([[false], [true]])(
    "retries only damaged rows, preserving order and code (two broken: %s)",
    async (twoBroken) => {
      const retry = twoBroken ? [fixed, other] : [fixed];
      const ids = retry.map((p) => p.id);
      const { fetcher, onPartial, result } = simulate(draft(twoBroken), retry);
      const final = await result;
      expect(fetcher).toHaveBeenCalledTimes(2);
      const requests = fetcher.mock.calls.map(([, init]) =>
        JSON.parse(String(init?.body)),
      );
      expect(JSON.stringify(requests)).not.toMatch(/links\.invalid|doNotSend/);
      const [initial, repair] = requests.map(
        (r) => JSON.parse(r.messages[1].content).blocks,
      );
      expect(initial.map((b: { id: string }) => b.id)).toEqual([
        "b0",
        "b1",
        "b2",
        "b3",
      ]);
      expect(initial[1].protectedTokens).toEqual([
        "⟦PROTECTED_1_0⟧",
        "⟦PROTECTED_1_1⟧",
        code,
      ]);
      expect(repair.map((b: { id: string }) => b.id)).toEqual(ids);
      expect(repair[0].sentences[0].text).toBe(
        `Review the evidence before running ${code}.`,
      );
      expect(repair[0].protectedTokens).toEqual([code]);
      if (twoBroken)
        expect(repair[1].sentences[0].text).toBe(
          "Read the other article today.",
        );
      expect(JSON.stringify(repair)).not.toMatch(/PROTECTED_(?:1|3)_[01]/);
      expect(
        requests[1].response_format.json_schema.schema.properties.paragraphs,
      ).toMatchObject({
        minItems: ids.length,
        maxItems: ids.length,
        items: { properties: { id: { enum: ids } } },
      });
      expect(onPartial).toHaveBeenCalledOnce();
      const partial: typeof final = onPartial.mock.calls[0][0];
      for (const snapshot of [partial, final]) {
        expect(snapshot.parallelSourceIds).toEqual(ids);
        const paragraphs = snapshot.version!.paragraphs;
        expect(
          paragraphs.map((p) => ({ id: p.sourceId, markdown: p.original })),
        ).toEqual(article.blocks);
        expect(
          paragraphs.map((p) => p.segments.map((s) => s.text).join("")),
        ).toEqual([
          "请先[阅读指南](https://links.invalid/guide)。",
          "先核对证据，再运行`doNotSend()`。",
          row("b2").chinese,
          twoBroken
            ? other.chinese
            : "今天阅读[另一篇文章](https://links.invalid/second)。",
        ]);
      }
    },
  );

  it.each([
    ["wrong ID", [row("b0", fixed.chinese), other]],
    ["reversed IDs", [other, fixed]],
    ["missing row", [fixed]],
    ["missing code", [row("b1", "先核对证据，再运行。"), other]],
    [
      "new link",
      [row("b1", `查看[证据](https://extra.invalid)，运行${code}。`), other],
    ],
    [
      "invented marker",
      [fixed, row("b3", "今天请阅读⟦PROTECTED_3_0⟧另一篇文章。")],
    ],
  ] as const)(
    "only checkpoints verified rows after an unsafe retry (%s)",
    async (fault, retry) => {
      const { fetcher, onPartial, result } = simulate(draft(true), [...retry]);
      await expect(result).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(firstId(fetcher.mock.calls[1][1])).toBe("b1");
      expect(onPartial).toHaveBeenCalledOnce();
      const saved = onPartial.mock.calls[0][0];
      // Ambiguous IDs reject the entire repair, never the trusted originals.
      const fixedIds =
        fault === "invented marker"
          ? ["b1"]
          : fault === "missing code" || fault === "new link"
            ? ["b3"]
            : [];
      const safeIds = ["b0", "b2", ...fixedIds].sort();
      expect(saved.version.paragraphs).toMatchObject(
        safeIds.map((sourceId) => ({ sourceId })),
      );
      expect(saved.parallelSourceIds ?? []).toEqual(fixedIds);
    },
  );

  it("also requests the sibling whose draft introduced an unsafe link", async () => {
    const first = draft(false);
    first[2] = row("b2", "点击[这里](https://extra.invalid)。");
    const { fetcher, onPartial, result } = simulate(first, [fixed, first[2]]);
    await expect(result).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
    const request = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(JSON.parse(request.messages[1].content).blocks).toMatchObject([
      { id: "b1" },
      { id: "b2" },
    ]);
    expect(onPartial).toHaveBeenCalledOnce();
    expect(onPartial.mock.calls[0][0].version.paragraphs).toMatchObject([
      { sourceId: "b0" },
      { sourceId: "b1" },
      { sourceId: "b3" },
    ]);
  });
});

describe("long article AI responses", () => {
  it("uses an exact row count for official GPT-4.1 and does not prompt for absent markers", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      reply({ title: "", paragraphs: [row("b0"), row("b1")] }),
    );
    await translateArticle(
      input("# First heading", "Another small paragraph."),
      { ...context, ai: { ...context.ai, model: "gpt-4.1-mini" } },
      fetcher,
    );
    const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(request.store).toBe(false);
    expect(request.messages[0].content).not.toContain("PROTECTED");
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: {
        strict: true,
        schema: {
          additionalProperties: false,
          properties: {
            paragraphs: {
              minItems: 2,
              maxItems: 2,
              items: {
                additionalProperties: false,
                properties: { id: { enum: ["b0", "b1"] } },
              },
            },
          },
        },
      },
    });
  });

  it("keeps the existing DeepSeek and custom JSON contract", async () => {
    for (const baseUrl of [
      "https://api.deepseek.com/v1",
      "https://example.invalid/v1",
    ]) {
      const fetcher = vi.fn<typeof fetch>(async () =>
        reply({ title: "原文", paragraphs: [row("b0")] }),
      );
      await translateArticle(
        input("This is an example."),
        { ...context, ai: { ...context.ai, baseUrl, model: "gpt-4.1-mini" } },
        fetcher,
      );
      expect(
        JSON.parse(String(fetcher.mock.calls[0][1]?.body)).response_format,
      ).toEqual({ type: "json_object" });
    }
  });

  it("rejects invented markers even at the end of otherwise valid prose", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      reply({
        title: "原文",
        paragraphs: [row("b0", "真实译文。⟦PROTECTED_0_0⟧")],
      }),
    );
    const onPartial = vi.fn();
    await expect(
      translateArticle(
        input("A sentence without any code."),
        { ...context, onPartial },
        fetcher,
      ),
    ).rejects.toThrow(/第 1\/1 批.*链接/);
    expect(onPartial).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("restores heading levels and unambiguous top-level rows without another request", async () => {
    const article = input(
      "# Design",
      body,
      "## Practice",
      body,
      "### Notes",
      body,
    );
    const fetcher = vi.fn<typeof fetch>(async (_, init) =>
      firstId(init) === "b0"
        ? reply({
            title: "Model title",
            paragraphs: [row("b0", "设计"), row("b1"), row("b2", "练习")],
          })
        : reply({
            title: "",
            paragraphs: [row("b3")],
            b4: row("b4", "笔记"),
            b5: row("b5"),
          }),
    );
    const result = await translateArticle(article, context, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.title).toBe(article.title);
    const paragraphs = result.version!.paragraphs;
    expect(paragraphs.map((p) => p.sourceId)).toEqual(
      article.blocks.map((b) => b.id),
    );
    expect(
      paragraphs.map((p) => p.segments.map((s) => s.text).join("")),
    ).toEqual([
      "# 设计",
      row("b1").chinese,
      "## 练习",
      row("b3").chinese,
      "### 笔记",
      row("b5").chinese,
    ]);
  });

  it.each([
    ["conflicting IDs", { b1: row("b2"), b2: row("b1") }],
    ["missing row", { b1: row("b1") }],
    ["duplicate row", { b0: row("b0"), b1: row("b1"), b2: row("b2") }],
    [
      "new link",
      { b1: row("b1", "点击[这里](https://extra.invalid)"), b2: row("b2") },
    ],
  ] as const)(
    "rejects an unsafe or ambiguous draft (%s)",
    async (fault, extra) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        reply({ title: "练习", paragraphs: [row("b0")], ...extra }),
      );
      const onPartial = vi.fn();
      const article = input(
        "First example.",
        "Second example.",
        "Third example.",
      );
      await expect(
        translateArticle(article, { ...context, onPartial }, fetcher),
      ).rejects.toThrow();
      if (fault === "new link") {
        expect(onPartial).toHaveBeenCalledOnce();
        expect(onPartial.mock.calls[0][0].version.paragraphs).toMatchObject([
          { sourceId: "b0" },
          { sourceId: "b2" },
        ]);
      } else expect(onPartial).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it("allows one retry per failed concurrent chunk and never resends the healthy chunk", async () => {
    const counts = new Map<string, number>();
    const fetcher = vi.fn<typeof fetch>(async (_, init) => {
      const id = firstId(init);
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (id !== "b2" && counts.get(id) === 1) return reply({ invalid: true });
      return reply({ title: "练习", paragraphs: [row(id)] });
    });
    const long = body.repeat(3);
    const result = await translateArticle(
      input(long, long, long),
      context,
      fetcher,
    );
    expect(Object.fromEntries(counts)).toEqual({ b0: 2, b1: 2, b2: 1 });
    expect(result.version!.paragraphs.map((p) => p.sourceId)).toEqual([
      "b0",
      "b1",
      "b2",
    ]);
  });

  it("does not resend the request when the local onPartial handler fails", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      reply({ title: "练习", paragraphs: [row("b0")] }),
    );
    const onPartial = vi.fn(() => {
      throw new Error("Local storage unavailable");
    });
    await expect(
      translateArticle(input(body), { ...context, onPartial }, fetcher),
    ).rejects.toThrow();
    expect(onPartial).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("does not retry an explicit OpenAI refusal with null content", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: null, refusal: "Declined" },
          },
        ],
      }),
    );
    await expect(
      translateArticle(input(body), context, fetcher),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
