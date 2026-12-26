// Q06. Permanent punctuation regressions. No live calls. Duplicate examples only ask for
// a review cue, never automatic deletion or publication rejection.
import { afterEach, beforeEach, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { eight, syntheticFixture } from "./fixtures/daily-recovery";
import { assertNoDailySourceCopy } from "../scripts/daily-overlap";
import { dailyReviewInput } from "../scripts/daily-review";
import { validateDailyLearningVersion } from "../src/lib/daily-publication";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "weavie-review-check-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function probe(sentence: string) {
  const article = syntheticFixture(root).article("2");
  article.failedChain();
  const versions = structuredClone(article.versions);
  const draft = versions.high.content;
  const source = article.source.markdown;
  for (const id of eight) {
    const row = draft.paragraphs.find((p) => p.id === id)!;
    const tail = row.segments.at(-1)!;
    expect(tail.type).toBe("text");
    tail.text = sentence;
  }
  validateDailyLearningVersion(draft, source);
  expect(() => assertNoDailySourceCopy(draft, source)).not.toThrow();
  return dailyReviewInput(source, versions)
    .repetitionChecks.filter(
      (r) => r.level === "high" && eight.includes(r.paragraphId),
    )
    .map((r) => r.paragraphId);
}

const zh = "团队会核对屏幕真实宽度和高度";
const en = "Teams check the actual screen width and height";
it.each([
  ["period", zh + "。" + en + "."],
  ["fullwidth parentheses", zh + "（" + en + "）。"],
  ["ASCII parentheses", zh + " (" + en + ")."],
  [
    "source phrase in parentheses",
    "团队会核对实际宽度和高度（teams check the actual width and height）。",
  ],
])("Q06 provides a review cue for a known duplicate with %s", (_, text) => {
  expect(probe(text)).toEqual(eight);
});

it.each([
  ["integrated phrase", "团队会核对 the actual width and height。"],
  ["short glossary headword", "这里的视口尺寸（viewport size）会随屏幕变化。"],
])("Q06 does not mark a known legitimate %s as repetition", (_, text) => {
  expect(probe(text)).toEqual([]);
});
