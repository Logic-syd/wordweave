import { afterEach, expect, it, vi } from "vitest";
import type { ArticleDetail } from "../extension/src/protocol";
import { translateJobArticle } from "../extension/src/retry-article";
import { translateArticle } from "../extension/src/translation";

const context = {
  id: "partial-draft",
  mode: "ai",
  retention: "medium",
  ai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "offline-only",
  },
} as const;
function reply(paragraphs: unknown[]) {
  return Response.json({
    choices: [
      {
        finish_reason: "stop",
        message: { content: JSON.stringify({ title: "Test", paragraphs }) },
      },
    ],
  });
}
function requestIds(init?: RequestInit): string[] {
  const request = JSON.parse(String(init?.body));
  const { blocks } = JSON.parse(request.messages[1].content);
  return blocks.map((block: { id: string }) => block.id);
}
const page = {
  title: "Report",
  sourceUrl: "https://example.invalid/report",
};
const savedIds = (article: ArticleDetail) =>
  article.version!.paragraphs.map((p) => p.sourceId);

afterEach(() => vi.unstubAllGlobals());

it.each(["openai", "deepseek"])(
  "%s keeps 61 of 64 rows across chunks, then buys only the 3 missing rows",
  async (provider) => {
    const gaps = ["b1", "b23", "b48"];
    const ids = Array.from({ length: 64 }, (_, i) => "b" + i);
    const input = {
      ...page,
      blocks: ids.map((id) => ({
        id,
        markdown:
          "Our team reviews new changes before releasing the application. ".repeat(
            3,
          ) +
          (gaps.includes(id) ? "Run `privateTest()`." : "Check the results."),
      })),
    };
    const snapshots: ArticleDetail[] = [];
    const job = {
      ...context,
      ai: { ...context.ai, baseUrl: `https://api.${provider}.com/v1` },
      onPartial: (article: ArticleDetail) => {
        snapshots.push(article);
      },
    };
    let repaired = false;
    const calls: string[][] = [];
    vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
      const requested = requestIds(init);
      calls.push(requested);
      return reply(
        requested.map((id) => ({
          id,
          chinese:
            "发布应用前，团队会检查新改动。" +
            (gaps.includes(id) && repaired
              ? `请运行⟦PROTECTED_${id.slice(1)}_0⟧。`
              : "请检查结果。"),
          candidates: [],
        })),
      );
    });

    await expect(translateJobArticle(input, job)).rejects.toMatchObject({
      scope: "paragraph",
    });
    const checkpoint = snapshots.at(-1)!;
    expect(savedIds(checkpoint)).toEqual(
      ids.filter((id) => !gaps.includes(id)),
    );
    for (const id of ids) {
      expect(calls.flat().filter((sent) => sent === id)).toHaveLength(
        gaps.includes(id) ? 2 : 1,
      );
    }

    repaired = true;
    calls.length = 0;
    const result = await translateJobArticle(input, job, checkpoint);
    expect(calls.flat()).toEqual(gaps);
    expect(savedIds(result)).toEqual(ids);
    for (const p of result.version!.paragraphs) {
      expect(p.sourceId).toBe(ids[p.position]);
      if (gaps.includes(p.sourceId))
        expect(p.segments[0].text).toContain("`privateTest()`");
    }
  },
);

it("continues queued chunks even if the first one contains only a refused paragraph", async () => {
  const blocks = ["first", "next", "last"].map((id) => ({
    id,
    markdown: "The team reviews each change carefully. ".repeat(52),
  }));
  const partials: ArticleDetail[] = [];
  const calls: string[][] = [];
  await expect(
    translateArticle(
      { ...page, blocks },
      {
        ...context,
        onPartial: (article) => {
          partials.push(article);
        },
      },
      async (_, init) => {
        const ids = requestIds(init);
        calls.push(ids);
        return reply(
          ids.map((id) => ({
            id,
            chinese: "团队会仔细核对每一项更改。",
            translationStatus: id === "first" ? "refused" : "translated",
          })),
        );
      },
    ),
  ).rejects.toMatchObject({ scope: "paragraph" });
  expect(calls).toEqual([["first"], ["next"], ["last"]]);
  expect(savedIds(partials.at(-1)!)).toEqual(["next", "last"]);
});

it.each([401, 429, "unknown schema"] as const)(
  "a request error on the targeted repair pauses reading and keeps only validated rows (%s)",
  async (fault) => {
    const input = {
      ...page,
      blocks: [
        { id: "ok", markdown: "The team checks the changes." },
        { id: "bad", markdown: "Here is an example of a new feature." },
      ],
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        reply([
          { id: "ok", chinese: "团队会检查这些更改。" },
          { id: "bad", chinese: "# 不应添加标题。" },
        ]),
      )
      .mockResolvedValueOnce(
        typeof fault === "number"
          ? Response.json({}, { status: fault })
          : reply([{ id: "bad", unfamiliar: true }]),
      );
    const onPartial = vi.fn();
    await expect(
      translateArticle(input, { ...context, onPartial }, fetcher),
    ).rejects.toMatchObject({ scope: "request" });
    expect(fetcher.mock.calls.map(([, init]) => requestIds(init))).toEqual([
      ["ok", "bad"],
      ["bad"],
    ]);
    expect(onPartial).toHaveBeenCalledOnce();
    expect(savedIds(onPartial.mock.calls[0][0])).toEqual(["ok"]);
  },
);

it("keeps local code and numbers out of the missing AI rows", async () => {
  const blocks = [
    { id: "literal", markdown: "```\nlocalOnly()\n```" },
    { id: "numbers", markdown: "2026 / 12 🌍" },
    { id: "bad", markdown: "Use the new version." },
  ];
  const onPartial = vi.fn();
  const fetcher = vi.fn<typeof fetch>(async () =>
    reply([{ id: "bad", chinese: "", translationStatus: "refused" }]),
  );
  await expect(
    translateArticle({ ...page, blocks }, { ...context, onPartial }, fetcher),
  ).rejects.toMatchObject({ scope: "paragraph" });
  expect(fetcher.mock.calls.map(([, init]) => requestIds(init))).toEqual([
    ["bad"],
  ]);
  expect(onPartial).toHaveBeenCalledOnce();
  const checkpoint: ArticleDetail = onPartial.mock.calls[0][0];
  expect(savedIds(checkpoint)).toEqual(["literal", "numbers"]);
  expect(checkpoint.version!.paragraphs.map((p) => p.segments[0].text)).toEqual(
    blocks.slice(0, 2).map((b) => b.markdown),
  );
});
