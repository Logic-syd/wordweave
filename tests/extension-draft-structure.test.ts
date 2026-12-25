import { afterEach, describe, expect, it, vi } from "vitest";
import { supportedLanguagePairs } from "../extension/src/languages";
import { translateJobArticle } from "../extension/src/retry-article";
import { translateArticle } from "../extension/src/translation";

const context = {
  id: "forum-numbering",
  mode: "ai",
  retention: "medium",
  ai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "offline-only",
  },
} as const;
const source = (...texts: string[]) => ({
  title: "Forum",
  sourceUrl: "https://news.ycombinator.com/item?id=8863",
  blocks: texts.map((markdown, i) => ({ id: "b" + i, markdown })),
});
const row = (id: string, chinese: string) => ({ id, chinese, candidates: [] });
function reply(...paragraphs: unknown[]) {
  const content = JSON.stringify({ title: "Forum", paragraphs });
  return Response.json({
    choices: [{ finish_reason: "stop", message: { content } }],
  });
}
const ids = (init?: RequestInit) =>
  JSON.parse(JSON.parse(String(init?.body)).messages.at(-1).content).blocks.map(
    (b: { id: string }) => b.id,
  );

afterEach(() => vi.unstubAllGlobals());

describe("WW-FORUM-002 · numbered paragraphs", () => {
  for (const pair of supportedLanguagePairs) {
    it(`restores the literal dot once for ${pair.sourceLanguage} → ${pair.targetLanguage}`, async () => {
      const original =
        pair.sourceLanguage === "en"
          ? "1\\. For Linux users there is another option."
          : "1\\. Für Linux gibt es eine andere Möglichkeit.";
      const text =
        pair.targetLanguage === "en"
          ? "1. There is another option for Linux."
          : "1. Linux 用户还有其他选择。";
      const field = pair.sourceLanguage === "en" ? "chinese" : "translation";
      const fetcher = vi.fn<typeof fetch>(async () =>
        reply({ id: "b0", [field]: text, candidates: [] }),
      );
      const result = await translateArticle(
        source(original),
        { ...context, ...pair },
        fetcher,
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(result.version!.paragraphs[0]).toMatchObject({
        original,
        segments: [{ type: "text", text: text.replace("1.", "1\\.") }],
      });
    });
  }

  it.each([
    ["10\\. One choice.", "10\\. 一个选择。"],
    ["This is version 1.2.", "1.2 版本。"],
    ["1\\. We execute `run()` here.", "1. 运行⟦PROTECTED_0_0⟧。"],
  ])(
    "keeps literal text and protected values in %s",
    async (original, text) => {
      const fetcher = vi.fn<typeof fetch>(async () => reply(row("b0", text)));
      const article = await translateArticle(
        source(original),
        context,
        fetcher,
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(
        article.version!.paragraphs[0].segments.map((s) => s.text).join(""),
      ).toBe(text === "1. 运行⟦PROTECTED_0_0⟧。" ? "1\\. 运行`run()`。" : text);
    },
  );

  it.each([
    ["1\\. The first option is available.", "2. 第二项可用。"],
    ["The first option is available.", "1. 第一项可用。"],
    [
      "1\\. Another option is available.",
      "1. [新的链接](https://extra.invalid/)",
    ],
    ["1\\. The first option is available.", "1. <script>非法</script>"],
  ])(
    "does not accept an unrelated list or new markup (%s → %s)",
    async (original, text) => {
      const fetcher = vi.fn<typeof fetch>(async () => reply(row("b0", text)));
      const onPartial = vi.fn();
      await expect(
        translateArticle(source(original), { ...context, onPartial }, fetcher),
      ).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(onPartial).not.toHaveBeenCalled();
    },
  );

  const input = source(
    "Keep this first sentence.",
    "Choose another option.",
    "Keep this last sentence.",
  );
  const first = row("b0", "保留第一句。"),
    last = row("b2", "保留最后一句。");
  const broken = row("b1", "- 选择另一项。"),
    fixed = row("b1", "选择另一项。");

  it("requests only layout errors and validates the merged draft in order", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(first, broken, row("b2", "# 错误标题")))
      .mockResolvedValueOnce(reply(fixed, last));
    const onPartial = vi.fn();
    const article = await translateArticle(
      input,
      { ...context, onPartial },
      fetcher,
    );
    expect(fetcher.mock.calls.map(([, init]) => ids(init))).toEqual([
      ["b0", "b1", "b2"],
      ["b1", "b2"],
    ]);
    expect(article.version!.paragraphs.map((p) => p.sourceId)).toEqual([
      "b0",
      "b1",
      "b2",
    ]);
    expect(onPartial).toHaveBeenCalledTimes(1);
  });

  it("does not checkpoint an unsafe sibling or a reordered reply", async () => {
    const corrupt = row("b2", "保留[最后一句](https://extra.invalid/)。");
    for (const rows of [
      [first, broken, corrupt],
      [last, broken, first],
    ]) {
      const fetcher = vi.fn<typeof fetch>(async () => reply(...rows));
      const onPartial = vi.fn();
      await expect(
        translateArticle(input, { ...context, onPartial }, fetcher),
      ).rejects.toThrow();
      expect(fetcher).toHaveBeenCalledTimes(2);
      if (rows[0] === first) {
        expect(onPartial).toHaveBeenCalledOnce();
        expect(onPartial.mock.calls[0][0].version.paragraphs).toMatchObject([
          { sourceId: "b0" },
        ]);
      } else expect(onPartial).not.toHaveBeenCalled();
    }
  });

  it("does not buy another translation when the checkpoint cannot be saved", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(first, broken, last))
      .mockResolvedValueOnce(reply(broken));
    const onPartial = vi.fn().mockRejectedValue(new Error("storage full"));
    await expect(
      translateArticle(input, { ...context, onPartial }, fetcher),
    ).rejects.toThrow(/保存/);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onPartial).toHaveBeenCalledTimes(1);
  });

  it("keeps verified siblings after failed repair and only buys the missing row on manual retry", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(first, broken, last))
      .mockResolvedValueOnce(reply(broken))
      .mockResolvedValueOnce(reply(fixed));
    vi.stubGlobal("fetch", fetcher);
    const onPartial = vi.fn();
    const onDraftIssue = vi.fn();
    const job = { ...context, onPartial, onDraftIssue };
    await expect(translateJobArticle(input, job)).rejects.toThrow(/未完成/);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onDraftIssue).toHaveBeenCalledWith("b1", "markdown-structure");
    expect(onPartial).toHaveBeenCalledTimes(1);
    const saved = onPartial.mock.calls[0][0];
    expect(saved.version.paragraphs).toMatchObject([
      { sourceId: "b0", position: 0 },
      { sourceId: "b2", position: 2 },
    ]);
    const result = await translateJobArticle(input, job, saved);
    expect(fetcher.mock.calls.map(([, init]) => ids(init))).toEqual([
      ["b0", "b1", "b2"],
      ["b1"],
      ["b1"],
    ]);
    expect(result.version!.paragraphs.map((p) => p.sourceId)).toEqual([
      "b0",
      "b1",
      "b2",
    ]);
  });
});
