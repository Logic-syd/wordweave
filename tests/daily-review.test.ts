import { expect, it } from "vitest";
import {
  dailyReviewInput,
  needsDailyCardPolicyReview,
} from "../scripts/daily-review";
import seed from "../src/content/daily-seed.json";
import {
  publicationLevels,
  type DailyArticle,
} from "../src/lib/daily-publication";
import { parseSource } from "../src/lib/markdown";

it("marks legacy missing-card rejections for a fresh review without approving them", () => {
  const review = {
    approved: false,
    fidelity: 4,
    naturalness: 4,
    learningValue: 4,
    issues: [
      "high 档 p0025 的 announce a dialog 未嵌入词卡，该英文表达无释义。",
    ],
  };
  const before = structuredClone(review);
  expect(needsDailyCardPolicyReview(review)).toBe(true);
  expect(review).toEqual(before);
  expect(review.approved).toBe(false);
  expect(
    needsDailyCardPolicyReview({ ...review, approved: true, issues: [] }),
  ).toBe(false);
  expect(
    needsDailyCardPolicyReview({
      ...review,
      issues: ["medium 档 p0025 词卡遗漏否定，改变原文含义。"],
    }),
  ).toBe(false);
});

it("reviews restored source literals and every version without dropping text or meanings", () => {
  const article = structuredClone(seed[0].articles[0]) as DailyArticle;
  article.sourceText +=
    "\n\nThe `requestAnimationFrame` call waits for the next frame.";
  const extra = parseSource(article.sourceText).at(-1)!;
  for (const level of publicationLevels) {
    article.versions[level].content.paragraphs.push({
      id: extra.id,
      original: extra.original,
      segments: [
        { type: "text", text: "`requestAnimationFrame` 调用等待下一帧。" },
      ],
    });
  }
  const payload = dailyReviewInput(article.sourceText, article.versions);
  const blocks = parseSource(article.sourceText).filter(
    (b) => b.kind !== "code",
  );
  expect(payload.paragraphs.map((p) => p.id)).toEqual(blocks.map((p) => p.id));
  for (const [index, row] of payload.paragraphs.entries()) {
    expect(row.source).toBe(blocks[index].original);
    for (const level of publicationLevels) {
      const entries = row as unknown as Record<
        string,
        { sameAs?: string; text?: string; cards?: string[][] }
      >;
      let rendered = entries[level];
      if (rendered.sameAs) rendered = entries[rendered.sameAs];
      const paragraph = article.versions[level].content.paragraphs.find(
        (p) => p.id === row.id,
      )!;
      expect(rendered.text).toBe(
        paragraph.segments.map((s) => s.text).join(""),
      );
      expect(rendered.cards?.map((card) => card.slice(0, 2))).toEqual(
        paragraph.segments.flatMap((s) =>
          s.type === "term" ? [[s.text, s.meaning]] : [],
        ),
      );
    }
  }
  expect(JSON.stringify(payload)).not.toContain("⟦PROTECTED_");
  expect(payload.paragraphs.some((p) => p.source.includes("`"))).toBe(true);
});

it("shares exact duplicates while keeping differing inline or card meanings visible", () => {
  const article = structuredClone(seed[0].articles[0]) as DailyArticle;
  article.versions.medium = structuredClone(article.versions.low);
  article.versions.high = structuredClone(article.versions.low);
  const before = dailyReviewInput(article.sourceText, article.versions);
  for (const row of before.paragraphs) {
    expect(row).toMatchObject({
      medium: { sameAs: "low" },
      high: { sameAs: "low" },
    });
  }
  const term = article.versions.high.content.terms[0];
  term.meaning += "（补充解释）";
  const changed = dailyReviewInput(article.sourceText, article.versions);
  const rowsWithTerm = article.versions.high.content.paragraphs.filter((p) =>
    p.segments.some((s) => s.type === "term" && s.termId === term.id),
  );
  for (const paragraph of rowsWithTerm) {
    const row = changed.paragraphs.find(
      (p) => p.id === paragraph.id,
    ) as unknown as { high: { cards: string[][] } };
    expect(row.high.cards.some((card) => card[2] === term.meaning)).toBe(true);
  }
});
