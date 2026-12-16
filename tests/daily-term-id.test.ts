import { expect, it } from "vitest";
import { z } from "zod";
import {
  dailyTranslationSchema,
  expandDailyTranslation,
} from "../scripts/daily-translation";

function translate(ids: string[], references: string[]) {
  const value = dailyTranslationSchema.parse({
    title: "评审",
    terms: ids.map((id) => ({
      id,
      lemma: "review",
      partOfSpeech: "verb",
      meaning: "评审",
      explanation: "检查",
      example: "We review.",
      exampleTranslation: "我们评审。",
    })),
    paragraphs: [
      {
        id: "p0001",
        segments: references.map((termId) => ({
          type: "term",
          termId,
          text: "review",
          meaning: "评审",
          sentence: "We review.",
        })),
      },
    ],
  });
  return expandDailyTranslation(value);
}
it("repairs malformed model identifiers and every linked occurrence before merging chunks", () => {
  expect(() => z.toJSONSchema(dailyTranslationSchema)).not.toThrow();
  const ids = ["t1", "has space", "has.space", "词条", "x".repeat(90)];
  const order = [2, 4, 0, 1, 1, 3];
  const result = translate(
    ids,
    order.map((i) => ids[i]),
  );
  const keys = result.terms.map((t) => t.id);
  expect(new Set(keys).size).toBe(ids.length);
  for (const id of keys) expect(id).toMatch(/^[a-zA-Z0-9_-]{1,30}$/);
  expect(
    result.paragraphs[0].segments.map((s) => s.type === "term" && s.termId),
  ).toEqual(order.map((i) => keys[i]));
});
it("never guesses duplicate, blank or missing references, including collisions with a new ID", () => {
  expect(() => translate(["a", "a"], ["a"])).toThrow();
  expect(() => translate([" "], [" "])).toThrow();
  expect(() => translate(["invalid.id"], ["t1"])).toThrow();
});
