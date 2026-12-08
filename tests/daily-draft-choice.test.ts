import { expect, it } from "vitest";
import seed from "../src/content/daily-seed.json";
import { generationSchema } from "../src/lib/schemas";
import { chooseDailyDraft } from "../scripts/daily-draft-choice";
import { validateDailyLearningVersion } from "../src/lib/daily-publication";

it("reuses a structurally valid earlier draft in the low band, removing only unused dictionary cards", () => {
  const a = seed[0].articles[0];
  const base = generationSchema.parse(structuredClone(a.versions.low.content));
  base.terms.push({ ...base.terms[0], id: "unused_candidate" });
  const before = structuredClone(base);
  const polished = generationSchema.parse(
    structuredClone(a.versions.high.content),
  );
  const result = chooseDailyDraft(a.sourceText, "low", polished, base);
  expect(result.usedBase).toBe(true);
  expect(result.content.paragraphs).toEqual(base.paragraphs);
  expect(result.content.terms.some((t) => t.id === "unused_candidate")).toBe(
    false,
  );
  expect(base).toEqual(before);
  expect(
    validateDailyLearningVersion(result.content, a.sourceText),
  ).toBeLessThanOrEqual(90);
});

it("does not recover an earlier draft with a missing source paragraph or damaged protection", () => {
  const a = seed[0].articles[0];
  const base = generationSchema.parse(structuredClone(a.versions.low.content));
  base.paragraphs.pop();
  const polished = generationSchema.parse(
    structuredClone(a.versions.high.content),
  );
  expect(chooseDailyDraft(a.sourceText, "low", polished, base)).toEqual({
    content: polished,
    usedBase: false,
  });
});
