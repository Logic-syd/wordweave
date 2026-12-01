import { expect, it } from "vitest";
import { needsDailyCardPolicyReview } from "../scripts/daily-review";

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
