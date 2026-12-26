import { expect, it } from "vitest";
import seed from "../src/content/daily-seed.json";
import { generationSchema } from "../src/lib/schemas";
import type { DailyArticle } from "../src/lib/daily-publication";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import { restoreApprovedDailyVersions } from "../scripts/daily-resume";

function fixture() {
  const article = structuredClone(seed[0].articles[0]) as DailyArticle;
  for (const level of ["low", "medium", "high"] as const)
    article.versions[level].content = generationSchema.parse(
      article.versions[level].content,
    );
  const stage = `1.review-v4-${dailyVersionsFingerprint(article.sourceText, article.versions)}`;
  const checkpoints: Record<string, unknown> = Object.fromEntries(
    ["low", "medium", "high"].map((level) => [
      `1.${level}.polish-v1`,
      article.versions[level as "low"].content,
    ]),
  );
  checkpoints[stage] = {
    approved: true,
    fidelity: 4,
    naturalness: 4,
    learningValue: 4,
    issues: [],
  };
  return { article, stage, checkpoints };
}
it("recovers an exact approved triple rather than the newest unapproved draft", () => {
  const { article, stage, checkpoints } = fixture();
  const newer = structuredClone(article.versions.low.content);
  newer.title += " changed";
  checkpoints["1.low.revision-v4-abcdef"] = newer;
  const result = restoreApprovedDailyVersions(
    article.sourceText,
    "1",
    checkpoints,
  )!;
  expect(result.review.stage).toBe(stage);
  expect(result.contents.low.content).toEqual(article.versions.low.content);
  expect(result.contents.low.stage).toBe("1.low.polish");
});
it("does not borrow an approval for changed text, source, rejected reviews or identical retention levels", () => {
  const { article, stage, checkpoints } = fixture();
  const changed = structuredClone(checkpoints);
  (changed["1.low.polish-v1"] as { title: string }).title += " changed";
  expect(
    restoreApprovedDailyVersions(article.sourceText, "1", changed),
  ).toBeUndefined();
  expect(
    restoreApprovedDailyVersions(
      article.sourceText + "\n\nAnother source paragraph.",
      "1",
      checkpoints,
    ),
  ).toBeUndefined();
  const rejected = structuredClone(checkpoints);
  rejected[stage] = {
    approved: false,
    fidelity: 5,
    naturalness: 5,
    learningValue: 5,
    issues: ["a real error"],
  };
  expect(
    restoreApprovedDailyVersions(article.sourceText, "1", rejected),
  ).toBeUndefined();
  const same = structuredClone(article.versions);
  same.low = same.medium;
  same.high = same.medium;
  const equal: Record<string, unknown> = Object.fromEntries(
    ["low", "medium", "high"].map((level) => [
      `1.${level}.polish-v1`,
      same.medium.content,
    ]),
  );
  equal[`1.review-v4-${dailyVersionsFingerprint(article.sourceText, same)}`] = {
    approved: true,
    fidelity: 5,
    naturalness: 5,
    learningValue: 5,
    issues: [],
  };
  expect(
    restoreApprovedDailyVersions(article.sourceText, "1", equal),
  ).toBeUndefined();
});

it("R14 requires a full-card verdict for a v6 revision and replay for a local edit", () => {
  const { article, stage, checkpoints } = fixture();
  checkpoints["1.medium.revision-v6-" + "a".repeat(20)] =
    checkpoints["1.medium.polish-v1"];
  delete checkpoints["1.medium.polish-v1"];
  const restore = () =>
    restoreApprovedDailyVersions(article.sourceText, "1", checkpoints);
  expect(restore()).toBeUndefined();
  checkpoints[stage.replace("v4", "v7")] = checkpoints[stage];
  delete checkpoints[stage];
  expect(restore()?.review.version).toBe(7);
  checkpoints["1.medium.local-v1-" + "a".repeat(20)] =
    article.versions.medium.content;
  expect(restore()).toBeUndefined();
});
