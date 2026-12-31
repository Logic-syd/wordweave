import { phrases } from "./fixtures/daily-phrases";
import { expect, it } from "vitest";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import { validateDailySource } from "../scripts/daily-source";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { parseSource } from "../src/lib/markdown";
import type { Generation, Segment } from "../src/lib/schemas";
import { draft, source } from "./fixtures/english-translation-gpt.json";

// The shared sanitized reply uses the browser's block ID b0.
function sharedReply() {
  const row = structuredClone(draft.paragraphs[0]);
  row.id = "p0001";
  row.candidates.forEach(
    (c) => (c.sentence = c.sentence.replace("b0", "p0001")),
  );
  return { title: draft.title, paragraphs: [row] };
}

function fixture(pairs = phrases) {
  const sourceText = pairs
    .map(([text]) => "The team checks " + text + " before every release.")
    .join("\n\n");
  const reply = {
    title: "发布检查",
    paragraphs: parseSource(sourceText).map(({ id }, i) => {
      const [text, anchor] = pairs[i];
      const chinese = "团队在每次发布前都会检查" + anchor + "。";
      return {
        id,
        chinese,
        candidates: [
          {
            anchor,
            text,
            lemma: text,
            category: "technical",
            sentence: "wws_" + id + "_0",
            partOfSpeech: "noun",
            explanation: anchor,
            exampleTranslation: chinese,
          },
        ],
      };
    }),
  };
  return { sourceText, reply };
}

it("Q14 uses the shared draft reply, ignores invented IDs, and leaves Chinese in place when short", () => {
  const reply = sharedReply();
  const row = reply.paragraphs[0];
  const [a, b] = row.candidates;
  row.candidates = [
    a,
    a,
    { ...a, text: "regression", anchor: "回归" },
    { ...a, text: "invented phrase" },
    { ...b, sentence: a.sentence },
    b,
  ];
  Object.assign(a, { id: "forged", words: 1000, approved: true });
  const result = planDailyDraft(source, reply);
  expect(result.status).toBe("needs_candidates");
  expect(result.candidates.map((c) => c.term.example)).toEqual(
    source.split(/(?<=\.) /),
  );
  expect(result.candidates.map((c) => c.words)).toEqual([3, 2]);
  expect(result.candidates.map((c) => c.term.id)).not.toContain("forged");
  expect(result.base.paragraphs[0].segments).toEqual([
    { type: "text", text: row.chinese },
  ]);
  expect(result).not.toHaveProperty("approved");
  expect(result).not.toHaveProperty("levels");
});

it("Q14 rejects missing or refused paragraphs, wrong IDs, and lost protection without changing the source", () => {
  for (const reply of [
    { ...sharedReply(), paragraphs: [] },
    {
      ...sharedReply(),
      paragraphs: [{ ...sharedReply().paragraphs[0], id: "p0002" }],
    },
    {
      ...sharedReply(),
      paragraphs: [
        { ...sharedReply().paragraphs[0], translationStatus: "refused" },
      ],
    },
    {
      ...sharedReply(),
      paragraphs: [{ ...sharedReply().paragraphs[0], chinese: source }],
    },
  ])
    expect(() => planDailyDraft(source, reply)).toThrow();
  expect(() =>
    planDailyDraft(source + " See `CODE`.", sharedReply()),
  ).toThrow();
});

it("Q14 restores protected text, copies literal blocks, excludes headings and never pads the pool with code", () => {
  const input =
    "# Heading\n\nThe team checks `cacheTimeout` now.\n\n```js\nconst flag = 1;\n```";
  const result = planDailyDraft(input, {
    title: "保护",
    paragraphs: [
      { id: "p0001", chinese: "# 标题 Heading", candidates: [] },
      {
        id: "p0002",
        chinese: "团队正在检查 ⟦PROTECTED_1_0⟧。",
        candidates: [],
      },
    ],
  });
  expect(result.base.paragraphs[1].segments[0].text).toBe(
    "团队正在检查 `cacheTimeout`。",
  );
  expect(result.base.paragraphs[2].segments[0].text).toContain("const flag");
  expect(result.baseWords).toBe(1);
  expect(result.candidates).toHaveLength(0);
});

it("Q14 gives different sense occurrences separate IDs and preserves exact local teaching fields", () => {
  const { sourceText, reply } = fixture([
    ["viewport", "视口"],
    ["viewport size", "视口尺寸"],
  ]);
  reply.paragraphs[1].candidates[0].lemma = "viewport";
  const { candidates } = planDailyDraft(sourceText, reply);
  expect(new Set(candidates.map((c) => c.term.id)).size).toBe(2);
  expect(new Set(candidates.map((c) => c.concept)).size).toBe(2);
  for (const { term } of candidates)
    expect(term.exampleTranslation).toContain(term.meaning);
});

it("Q14 requires six distinct usable cards even with enough words and enough repeated occurrences", () => {
  const { sourceText, reply } = fixture([
    ...phrases.slice(0, 5),
    ...Array(20).fill(phrases[0]),
  ]);
  expect(planDailyDraft(sourceText, reply)).toMatchObject({
    status: "needs_candidates",
    distinctCards: 5,
    availableWords: 50,
  });
});

function verifyPlan(sourceText: string, reply: unknown) {
  const before = structuredClone(reply);
  const result = planDailyDraft(sourceText, reply);
  expect(result).toEqual(planDailyDraft(sourceText, reply));
  expect(reply).toEqual(before);
  expect(result).not.toHaveProperty("approved");
  expect(result).not.toHaveProperty("published");
  if (result.status !== "planned") throw Error("Three plans expected");
  const counts: number[] = [];
  let previous: string[] = [];
  for (const name of publicationLevels) {
    const { ids, cardIds, wordCount } = result.levels[name];
    expect(ids.slice(0, previous.length)).toEqual(previous);
    expect(cardIds.length).toBeGreaterThanOrEqual(6);
    previous = ids;
    // Independent rendering oracle for the plan. No production renderer or model.
    const copy: Generation = structuredClone(result.base);
    for (const paragraph of copy.paragraphs) {
      const text = paragraph.segments[0].text;
      const segments: Segment[] = [];
      let offset = 0;
      for (const item of result.candidates
        .filter(
          (c) => c.paragraphId === paragraph.id && ids.includes(c.term.id),
        )
        .sort((a, b) => a.start - b.start)) {
        const { term, start, end } = item;
        expect(start).toBeGreaterThanOrEqual(offset);
        expect(text.slice(start, end)).toBe(term.meaning);
        segments.push({ type: "text", text: text.slice(offset, start) });
        if (cardIds.includes(term.id)) {
          copy.terms.push(term);
          segments.push({
            type: "term",
            termId: term.id,
            text: term.grammar.currentForm,
            sentence: term.example,
            meaning: term.meaning,
          });
        } else segments.push({ type: "text", text: term.grammar.currentForm });
        offset = end;
      }
      segments.push({ type: "text", text: text.slice(offset) });
      paragraph.segments = segments;
    }
    const counted = validateDailyLearningVersion(copy, sourceText);
    expect(counted).toBe(wordCount);
    counts.push(counted);
  }
  expect(counts[0]).toBeGreaterThanOrEqual(20);
  expect(hasDistinctDailyRetention(counts)).toBe(true);
  return counts;
}

it("Q14 derives nested plans deterministically, cross-checks every count with the current publication validator", () => {
  const { sourceText, reply } = fixture();
  verifyPlan(sourceText, reply);
});

it("Q14 plans a full-length source with 200 occurrences and cross-checks all three target counts", () => {
  // Exercise the real weekly word/block constraints and multiple anchors per
  // block. Repeated occurrences are eligible, but cannot pad distinct cards.
  const groups = Array.from({ length: 50 }, (_, index) =>
    Array.from({ length: 4 }, (_, n) => phrases[(index + n) % phrases.length]),
  );
  const sourceText = groups
    .map(
      (group, i) =>
        `Before releasing version ${i + 1}, the engineers checked ${group.map(([term]) => term).join(", ")} and recorded their observations in the final report.`,
    )
    .join("\n\n");
  validateDailySource(sourceText);
  const paragraphs = parseSource(sourceText).map(({ id }, i) => {
    const group = groups[i];
    const chinese = `发布第 ${i + 1} 版前，工程师检查了${group.map(([, meaning]) => meaning).join("、")}，并将观察结果写入最终报告。`;
    return {
      id,
      chinese,
      candidates: group.map(([text, anchor]) => ({
        text,
        anchor,
        lemma: text,
        explanation: anchor,
        category: "technical",
        partOfSpeech: "noun",
        sentence: `wws_${id}_0`,
        exampleTranslation: chinese,
      })),
    };
  });
  expect(verifyPlan(sourceText, { title: "发布报告", paragraphs })).toEqual([
    60, 170, 400,
  ]);
});

it("Q14 makes 20/26/34 feasible, and reports a shortage when the 30% separation is impossible", () => {
  const { sourceText, reply } = fixture(phrases.slice(0, 17));
  const result = planDailyDraft(sourceText, reply);
  if (result.status !== "planned") throw Error("Boundary plan expected");
  expect(publicationLevels.map((k) => result.levels[k].wordCount)).toEqual([
    20, 26, 34,
  ]);
  const short = fixture(phrases.slice(0, 16));
  expect(planDailyDraft(short.sourceText, short.reply)).toMatchObject({
    status: "needs_candidates",
    availableWords: 32,
    distinctCards: 16,
  });
});

it("Q14 binds a repeated phrase to distinct source positions and changes IDs with the source", () => {
  const pairs = [phrases[0], phrases[0]];
  const { sourceText, reply } = fixture(pairs);
  const a = planDailyDraft(sourceText, reply);
  const b = planDailyDraft(sourceText.replace("release", "deployment"), reply);
  expect(a.candidates.map((c) => c.paragraphId)).toEqual(["p0001", "p0002"]);
  expect(new Set(a.candidates.map((c) => c.term.id)).size).toBe(2);
  expect(a.sourceHash).not.toEqual(b.sourceHash);
  const ids = new Set(a.candidates.map((c) => c.term.id));
  expect(b.candidates.some((c) => ids.has(c.term.id))).toBe(false);
});

// The planner counts each replacement separately. Check the actual reader
// string too: a card boundary can hide a missing space from the word counter.
it.each(["", " ", "，再"])(
  "Q27 preserves reader word boundaries across cards and plain text with gap %j",
  (gap) => {
    const { sourceText, reply } = fixture([...phrases, ...phrases]);
    const rows = sourceText.split("\n\n");
    for (const [i, row] of reply.paragraphs.entries()) {
      const [pair] = row.candidates;
      rows[i] =
        `We concentrate on the first two tasks and check ${pair.text} before the next release.`;
      row.chinese = `我们主要关注${gap}前两项任务，并在发布前检查${pair.anchor}。`;
      const candidate = (text: string, anchor: string) => ({
        ...pair,
        text,
        anchor,
        lemma: text,
        explanation: anchor,
        exampleTranslation: row.chinese,
      });
      row.candidates = [
        candidate("concentrate on", "主要关注"),
        candidate("the first two", "前两项"),
        candidate(pair.text, pair.anchor),
      ];
    }
    const source = rows.join("\n\n");
    const plan = planDailyDraft(source, reply);
    if (plan.status !== "planned") throw Error("Expected three levels");
    for (const level of publicationLevels) {
      const rendered = renderDailyLevel(source, plan, level);
      expect(validateDailyLearningVersion(rendered, source)).toBe(
        plan.levels[level].wordCount,
      );
      for (const row of rendered.paragraphs) {
        const text = row.segments.map((s) => s.text).join("");
        expect(text).not.toContain("onthe");
        if (level === "high")
          expect(text).toContain(
            "concentrate on" + (gap || " ") + "the first two",
          );
      }
    }
    const invalid = structuredClone(plan);
    invalid.levels.high.wordCount--;
    expect(() => renderDailyLevel(source, invalid, "high")).toThrow(
      /differs from its verified plan/,
    );
  },
);
