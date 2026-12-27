import { expect, it, vi } from "vitest";
import { proseBudget, wordCount } from "../src/lib/learning-density";
import { translateArticle } from "../extension/src/translation";
import type { ArticleInput } from "../extension/src/protocol";

const source = [
  "We use code review and continuous integration for each release.",
  "Our engineers improve performance and reliability across the entire platform.",
  "The database supports encryption and authentication for all new users.",
  "We check security and privacy before deploying any new features.",
];
const zh = [
  "每次发布我们都采用代码审查和持续集成。",
  "我们的工程师提高整个平台的性能和可靠性。",
  "数据库为所有新用户支持加密和身份验证。",
  "我们在部署任何新功能之前检查安全性和隐私。",
];
const pairs = [
  ["continuous integration", "持续集成", "phrase"],
  ["engineers", "工程师", "noun"],
  ["authentication", "身份验证", "noun"],
  ["privacy", "隐私", "noun"],
];
type Block = {
  id: string;
  target: number;
  sentences: { id: string; text: string }[];
};

async function run(
  provider: "google" | "openai" | "deepseek",
  blocks: ArticleInput["blocks"],
  completedSourceIds?: Set<string>,
) {
  const targets: number[] = [];
  const free = provider === "google";
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (free) {
      const q = new URL(String(url)).searchParams.get("q")!;
      return Response.json([
        [[q === source.join(" ") ? zh.join("") : zh[source.indexOf(q)]]],
      ]);
    }
    const { messages } = JSON.parse(String(init?.body));
    const input: Block[] = JSON.parse(messages.at(-1).content).blocks;
    const paragraphs = input.map((block) => {
      targets.push(block.target);
      const indices = block.sentences.map(({ text }) => source.indexOf(text));
      return {
        id: block.id,
        chinese: indices.map((i) => zh[i]).join(""),
        // Offer more than requested to verify local enforcement even at zero.
        candidates: indices.map((i, j) => {
          const [text, anchor, pos] = pairs[i];
          return { text, anchor, pos, sentence: block.sentences[j].id };
        }),
      };
    });
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ paragraphs }) } }],
    });
  });
  const result = await translateArticle(
    { title: "Test", sourceUrl: "https://example.org/", blocks },
    {
      id: "job",
      mode: free ? "free" : "ai",
      retention: "medium",
      completedSourceIds,
      ai: free
        ? undefined
        : {
            baseUrl: "https://api." + provider + ".com/v1",
            apiKey: "test",
            model: "fixture",
          },
    },
    request,
  );
  expect(request).toHaveBeenCalledTimes(
    free ? result.version!.paragraphs.length : 1,
  );
  const plain = result
    .version!.paragraphs.map((p) =>
      p.segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
    )
    .join("");
  return { targets, plain, cards: result.version!.occurrences };
}

it.each(["google", "openai", "deepseek"] as const)(
  "%s keeps a 40-word sample at two slots regardless of breaks, viewport order or retry",
  async (provider) => {
    const rows = source.map((markdown, i) => ({ id: "b" + i, markdown }));
    const together = await run(provider, [
      { id: "b0", markdown: source.join(" ") },
    ]);
    const split = await run(provider, rows);
    for (const result of [together, split]) {
      expect(result.plain).toBe(zh.join(""));
      expect(result.cards).toHaveLength(2);
      for (const card of result.cards)
        expect(card.sentence).toContain(card.form);
    }
    expect(split.cards.map((c) => c.sourceId)).toEqual(["b0", "b2"]);
    if (provider !== "google") {
      expect(together.targets).toEqual([2]);
      expect(split.targets).toEqual([1, 0, 1, 0]);
    }
    const middle = await run(
      provider,
      [1, 2].map((i) => ({ ...rows[i], wordOffset: i * 10 })),
    );
    const repair = await run(provider, rows, new Set(["b0", "b3"]));
    for (const result of [middle, repair]) {
      expect(result.plain).toBe(zh[1] + zh[2]);
      expect(result.cards.map((c) => c.sourceId)).toEqual(["b2"]);
      if (provider !== "google") expect(result.targets).toEqual([0, 1]);
    }
  },
);

it.each([
  ["low", 3],
  ["medium", 5],
  ["high", 9],
] as const)(
  "%s does not round up again at each short German paragraph",
  (retention, expected) => {
    const sentence =
      "Die Ärztin erklärt ausführlich die Datenschutzregeln für ihre neuen Patienten.";
    const prose = sentence + " React ⟦PROTECTED_1_2⟧ 200";
    expect(wordCount(prose)).toBe(10);
    const total = Array.from(
      { length: 10 },
      (_, i) => proseBudget(prose, retention, i * 10).target,
    ).reduce((a, b) => a + b, 0);
    expect(total).toBe(expected);
    expect(proseBudget(prose.repeat(10), retention).target).toBe(expected);
  },
);
