import { expect, it } from "vitest";
import { planDailyDraft, renderDailyLevel } from "../scripts/daily-plan";
import { localDensityRefill } from "../scripts/daily-refill";
import type { Versions } from "../scripts/daily-candidate";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { parseSource } from "../src/lib/markdown";
import { phrases } from "./fixtures/daily-phrases";

// The Dec 31 general draft reached 61/101/129 after semantic edits. Every
// nominated phrase was already in high, so the 3-word deficit wasn't a
// license to undo the edits or duplicate an English expression.
const qualifier = "工程师记录了最新结果。";
const sentence = "The engineers documented the latest results.";
function fixture(extra = true) {
  const rows = Array.from(
    { length: 57 },
    (_, i) => phrases[i % phrases.length],
  );
  const source = rows
    .map(
      ([term], i) =>
        (i < 18 ? "Atlas " : "") +
        "team checks " +
        term +
        " before every release." +
        (extra && i === 47 ? " " + sentence : ""),
    )
    .join("\n\n");
  const paragraphs = parseSource(source).map(({ id }, i) => {
    const [text, anchor] = rows[i];
    const host =
      (i < 18 ? "Atlas " : "") + "团队每次发布前都检查" + anchor + "。";
    return {
      id,
      chinese: host + (extra && i === 47 ? qualifier : ""),
      candidates: [
        {
          text,
          anchor,
          lemma: text,
          partOfSpeech: "noun",
          category: "technical",
          explanation: anchor,
          exampleTranslation: host,
          sentence: "wws_" + id + "_0",
        },
      ],
    };
  });
  const plan = planDailyDraft(source, { title: "发布检查", paragraphs });
  if (plan.status !== "planned") throw Error("Expected three levels");
  const versions = {} as Versions;
  for (const level of publicationLevels) {
    versions[level] = {
      content: renderDailyLevel(source, plan, level),
      processing: {
        provider: "openai",
        model: "test",
        completedAt: "2026-12-28T00:00:00Z",
        completionIds: ["fixture"],
        inputTokens: 1,
        outputTokens: 1,
      },
    };
    if (level !== "high") {
      const first = versions[level].content.paragraphs[0].segments[0];
      first.text = first.text.replace("团队", "team ");
    }
  }
  for (const p of versions.high.content.paragraphs.slice(0, 3))
    p.segments[0].text = p.segments[0].text.replace("Atlas ", "阿特拉斯");
  expect(
    publicationLevels.map((l) =>
      validateDailyLearningVersion(versions[l].content, source),
    ),
  ).toEqual([61, 101, 129]);
  return { source, plan, versions };
}

it("Q33 uses only a verified sentence in high when every lexical candidate is exhausted", () => {
  const { source, plan, versions } = fixture();
  const before = versions.high.content;
  const repaired = localDensityRefill(source, plan, versions, "high", [
    "p0015",
    "p0053",
  ]);
  expect(repaired).toBeDefined();
  expect(validateDailyLearningVersion(repaired!, source)).toBe(135);
  expect(repaired!.terms).toEqual(before.terms);
  const paragraph = repaired!.paragraphs[47].segments
    .map((s) => s.text)
    .join("");
  expect(paragraph).toContain(sentence);
  expect(paragraph).not.toContain(qualifier);
  expect(repaired!.paragraphs.slice(0, 47)).toEqual(
    before.paragraphs.slice(0, 47),
  );
  expect(repaired!.paragraphs.slice(48)).toEqual(before.paragraphs.slice(48));
});

it("Q33 refuses a flagged, source-mismatched or already edited sentence and never pads the high version", () => {
  const { source, plan, versions } = fixture();
  expect(
    localDensityRefill(source, plan, versions, "high", ["p0048"]),
  ).toBeUndefined();
  expect(
    localDensityRefill(source + "!", plan, versions, "high", []),
  ).toBeUndefined();
  const p = versions.high.content.paragraphs[47];
  p.segments[0].text = "据报道，" + p.segments[0].text;
  expect(
    localDensityRefill(source, plan, versions, "high", []),
  ).toBeUndefined();
});

it("Q33 prefers the smallest sufficient set of verified phrases to replacing a sentence", () => {
  const { source, plan, versions } = fixture();
  const old = plan.levels.high;
  const ids = old.ids.slice(0, -2);
  const holding = {
    ...plan,
    levels: {
      ...plan.levels,
      high: { ...old, ids, wordCount: old.wordCount - 4 },
    },
  };
  versions.high.content = renderDailyLevel(source, holding, "high");
  const initial = versions.high.content;
  expect(validateDailyLearningVersion(initial, source)).toBe(128);
  const repaired = localDensityRefill(source, holding, versions, "high", []);
  expect(repaired).toBeDefined();
  expect(validateDailyLearningVersion(repaired!, source)).toBe(132);
  expect(repaired!.terms).toEqual(initial.terms);
  expect(repaired!.paragraphs[47]).toEqual(initial.paragraphs[47]);
  expect(repaired).toEqual(renderDailyLevel(source, plan, "high"));
  expect(
    localDensityRefill(source, holding, versions, "medium", []),
  ).toBeUndefined();
});

it("Q33 never falls back to copying an unaligned source when no safe candidates remain", () => {
  const { source, plan, versions } = fixture(false);
  expect(
    localDensityRefill(source, plan, versions, "high", []),
  ).toBeUndefined();
});

it("Q33 only grows medium if a verified phrase preserves both neighboring gaps", () => {
  const { source, plan, versions } = fixture();
  for (const p of versions.low.content.paragraphs.slice(1, 18))
    p.segments[0].text = p.segments[0].text.replace("团队", "team ");
  expect(validateDailyLearningVersion(versions.low.content, source)).toBe(78);
  const old = versions.medium.content;
  // 78/101/129 cannot be fixed by touching medium alone.
  expect(
    localDensityRefill(source, plan, versions, "medium", []),
  ).toBeUndefined();
  versions.high.content = renderDailyLevel(source, plan, "high");
  for (const p of versions.high.content.paragraphs.slice(0, 2))
    p.segments[0].text = p.segments[0].text.replace("团队", "team ");
  expect(validateDailyLearningVersion(versions.high.content, source)).toBe(134);
  const repaired = localDensityRefill(source, plan, versions, "medium", [
    "p0042",
  ]);
  expect(repaired).toBeDefined();
  expect(validateDailyLearningVersion(repaired!, source)).toBe(103);
  expect(repaired!.terms).toEqual(old.terms);
  expect(repaired!.paragraphs[41]).toEqual(old.paragraphs[41]);
  expect(
    repaired!.paragraphs.filter(
      (p, i) => JSON.stringify(p) !== JSON.stringify(old.paragraphs[i]),
    ),
  ).toHaveLength(1);
  expect(validateDailyLearningVersion(old, source)).toBe(101);
});
