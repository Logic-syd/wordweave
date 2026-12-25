import { describe, expect, it } from "vitest";
import { translateArticle } from "../extension/src/translation";

// Three provider batches. The first and last finish before the middle one.
// A count alone cannot detect swapped rows, or an answered row used twice.
const ids = ["intro", "left", "middle", "right", "end"];
const blocks = ids.map((id, i) => ({
  id,
  markdown: `Report ${id} explains how a team evaluates the evidence. `
    .repeat(i === 0 || i === 4 ? 32 : 12)
    .trim(),
}));
const article = {
  title: "Evidence review",
  sourceUrl: "https://example.invalid/review",
  blocks,
};
const expected = ids.map((id) => [id, `独立译文（${id}）。`]);
const row = (id: string) => ({
  id,
  chinese: expected[ids.indexOf(id)][1],
  candidates: [],
});
const wrong = {
  omitted: [row("left"), row("right")],
  duplicate: [row("left"), row("left"), row("right")],
  reordered: [row("middle"), row("left"), row("right")],
  empty: [row("left"), { ...row("middle"), chinese: "" }, row("right")],
  refused: [
    row("left"),
    { ...row("middle"), translationStatus: "refused" },
    row("right"),
  ],
};
type Article = Awaited<ReturnType<typeof translateArticle>>;
const rendered = (result: Article) =>
  result.version!.paragraphs.map((p) => [
    p.sourceId,
    p.segments.map((s) => s.text).join(""),
  ]);

for (const provider of ["openai", "deepseek"] as const) {
  describe(`${provider}: late middle batch`, () => {
    function run(fault: keyof typeof wrong, recovers = false) {
      const requests: string[][] = [];
      const partials: string[][][] = [];
      let release!: () => void;
      const lastVisible = new Promise<void>((resolve) => {
        release = resolve;
      });
      const result = translateArticle(
        article,
        {
          id: "offline",
          mode: "ai",
          retention: "medium",
          ai: {
            provider,
            baseUrl: `https://api.${provider}.com/v1`,
            apiKey: "fixture-only",
            model: provider === "openai" ? "gpt-4.1-mini" : "deepseek-chat",
          },
          onPartial(snapshot) {
            const rows = rendered(snapshot);
            partials.push(rows);
            if (rows.some(([id]) => id === "end")) release();
          },
        },
        async (_, init) => {
          const wire = JSON.parse(String(init?.body));
          const request = JSON.parse(wire.messages[1].content);
          const requested = request.blocks.map((b: { id: string }) => b.id);
          requests.push(requested);
          let paragraphs = requested.map(row);
          if (requested.includes("middle")) {
            await lastVisible;
            if (!recovers || !request.validationFeedback)
              paragraphs =
                fault === "empty" && request.validationFeedback
                  ? [wrong.empty[1]]
                  : wrong[fault];
          }
          return Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({ title: "复习", paragraphs }),
                },
              },
            ],
          });
        },
      );
      return { result, requests, partials };
    }

    it("fills the gap in source order without buying the first or last batch again", async () => {
      const { result, requests, partials } = run("omitted", true);
      expect(rendered(await result)).toEqual(expected);
      expect(partials).toEqual([
        [expected[0]],
        [expected[0], expected[4]],
        expected,
      ]);
      expect(requests).toEqual([
        ["intro"],
        ids.slice(1, 4),
        ["end"],
        ids.slice(1, 4),
      ]);
    });

    it.each(Object.keys(wrong) as (keyof typeof wrong)[])(
      "does not report success or publish invalid rows for %s",
      async (fault) => {
        const { result, requests, partials } = run(fault);
        await expect(result).rejects.toThrow(
          fault === "refused" ? /未能翻译/ : /第 2\/3 批/,
        );
        const checkpoint = fault === "refused" || fault === "empty";
        expect(partials).toEqual([
          [expected[0]],
          [expected[0], expected[4]],
          ...(checkpoint ? [expected.filter((_, i) => i !== 2)] : []),
        ]);
        expect(requests).toEqual([
          ["intro"],
          ids.slice(1, 4),
          ["end"],
          ...(fault === "refused"
            ? []
            : [fault === "empty" ? ["middle"] : ids.slice(1, 4)]),
        ]);
      },
    );
  });
}
