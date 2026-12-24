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

it("restores an untranslated plain block only from the same aligned draft before review", () => {
  const article = seed[0].articles[0];
  const base = generationSchema.parse(article.versions.low.content);
  const polished = structuredClone(base);
  const paragraph = polished.paragraphs.find(
    (p) =>
      p.original &&
      /^[a-z]/i.test(p.original) &&
      p.segments.every((s) => s.type === "text") &&
      p.segments.some((s) => /\p{Script=Han}/u.test(s.text)),
  )!;
  paragraph.segments = [{ type: "text", text: paragraph.original! }];
  const result = chooseDailyDraft(article.sourceText, "low", polished, base);
  expect(result.content.paragraphs).toEqual(base.paragraphs);
  expect(result.usedBase).toBe(false);
  const other = structuredClone(base);
  other.paragraphs.find((p) => p.id === paragraph.id)!.original =
    "different source";
  expect(() =>
    chooseDailyDraft(article.sourceText, "low", polished, other),
  ).toThrow(/real Chinese/);
});

it("restores Chinese lost around identical word cards but never changes a card or a refusal", () => {
  const article = seed[0].articles[0];
  const base = generationSchema.parse(article.versions.low.content);
  const polished = structuredClone(base);
  const index = polished.paragraphs.findIndex(
    (p) =>
      p.segments.some((s) => s.type === "term") &&
      p.segments.some(
        (s) => s.type === "text" && /\p{Script=Han}/u.test(s.text),
      ) &&
      /^[a-z]/i.test(p.original!) &&
      /[a-z]{15}/i.test(p.original!.replace(/\s/g, "")) &&
      !/[<>`\[]/.test(p.original!),
  );
  const p = polished.paragraphs[index];
  p.segments = p.segments.filter((s) => s.type === "term");
  const choose = () =>
    chooseDailyDraft(article.sourceText, "low", polished, base);
  expect(choose().content.paragraphs[index]).toEqual(base.paragraphs[index]);
  p.translationStatus = "refused";
  expect(choose).toThrow();
  delete p.translationStatus;
  p.segments[0].text = "unrelated";
  expect(choose).toThrow();
});
