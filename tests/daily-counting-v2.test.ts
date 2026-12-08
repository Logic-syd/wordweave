import { expect, it } from "vitest";
import {
  createLearningSourceV2,
  addExcludedEntitiesV2,
  inspectSourceEnglishV2,
  locateQuoteV2,
  countLearningEnglishV2,
  englishTokensV2,
  type LearningSourceV2,
} from "../src/lib/daily-counting";
import { coreSourceV2, proposalFor } from "./fixtures/daily-v2";

function occurrence(source: LearningSourceV2, quote: string, index = 0) {
  const p = proposalFor(source, quote, { occurrenceIndex: index });
  return {
    id: `fixture-${quote}-${index}`,
    conceptId: quote,
    surface: quote,
    sourceRange: locateQuoteV2(source, p),
  };
}

it("counts actual expressions, skipping brand tokens inside them but preserving API and HTTP", async () => {
  const s = await createLearningSourceV2(coreSourceV2);
  expect(
    countLearningEnglishV2(s, [occurrence(s, "query plan")]).learningWords,
  ).toBe(2);
  expect(
    countLearningEnglishV2(s, [occurrence(s, "React state")]).learningWords,
  ).toBe(1);
  expect(
    countLearningEnglishV2(s, [occurrence(s, "PostgreSQL")]),
  ).toMatchObject({
    learningWords: 0,
    uniqueConcepts: 0,
    excludedEntityWords: 1,
  });
  expect(
    countLearningEnglishV2(s, [occurrence(s, "HTTP API")]).learningWords,
  ).toBe(2);
  expect(
    countLearningEnglishV2(s, [occurrence(s, "rate-limiting")]).learningWords,
  ).toBe(1);
  expect(countLearningEnglishV2(s, [occurrence(s, "MB")]).learningWords).toBe(
    0,
  );
});

it("ignores headings, code, links and literal marker text in the source audit", async () => {
  const s = await createLearningSourceV2(
    "# Heading words\n\n`hidden code` [hidden link](https://example.com/path) ⟦EXPR:fake⟧ visible words.\n\n```js\nmore hidden code\n```",
  );
  expect(inspectSourceEnglishV2(s)).toMatchObject({ eligibleWords: 2 });
  expect(() => locateQuoteV2(s, proposalFor(s, "hidden code"))).toThrow(
    "protection",
  );
  expect(() => locateQuoteV2(s, proposalFor(s, "hidden link"))).toThrow(
    "protection",
  );
  expect(() => locateQuoteV2(s, proposalFor(s, "EXPR"))).toThrow("protection");
});

it("supports exact position-based entity declarations without blanket name or uppercase exclusion", async () => {
  const s = await createLearningSourceV2(coreSourceV2);
  const p = proposalFor(s, "Apple");
  const tagged = addExcludedEntitiesV2(s, [
    {
      paragraphId: p.paragraphId,
      sourceSentenceId: p.sourceSentenceId,
      quote: "Apple",
      kind: "brand",
    },
  ]);
  expect(
    countLearningEnglishV2(tagged, [occurrence(tagged, "Apple")]).learningWords,
  ).toBe(0);
  expect(
    countLearningEnglishV2(tagged, [occurrence(tagged, "apple")]).learningWords,
  ).toBe(1);
  expect(() => addExcludedEntitiesV2(s, [{ ...p, kind: "brand" }])).toThrow(); // Extra candidate fields are not an entity contract.
  const http = proposalFor(s, "HTTP");
  expect(() =>
    addExcludedEntitiesV2(s, [
      {
        paragraphId: http.paragraphId,
        sourceSentenceId: http.sourceSentenceId,
        quote: "HTTP",
        kind: "brand",
      },
    ]),
  ).toThrow("acronyms");
  expect(s.entities.some((e) => e.surface === "Apple")).toBe(false);
});

it("rejects sentences mislabeled as entities and source quotes from another paragraph", async () => {
  const s = await createLearningSourceV2(coreSourceV2);
  const p = proposalFor(s, "schema");
  expect(() => locateQuoteV2(s, { ...p, paragraphId: "p9999" })).toThrow(
    "paragraph",
  );
  expect(() =>
    locateQuoteV2(s, { ...p, sourceSentenceId: "v2_sentence_p9999_0" }),
  ).toThrow("sentence");
  expect(() =>
    addExcludedEntitiesV2(s, [
      {
        paragraphId: p.paragraphId,
        sourceSentenceId: p.sourceSentenceId,
        quote: "The schema avoids lock contention and rate-limiting failures.",
        kind: "brand",
      },
    ]),
  ).toThrow("short source names");
});

it("counts repeated actual occurrences separately and rejects overlapping spans, duplicates and fabricated surfaces", async () => {
  const s = await createLearningSourceV2(
    "The state, state, and state remain clear.",
  );
  const first = occurrence(s, "state", 0),
    second = occurrence(s, "state", 1);
  expect(countLearningEnglishV2(s, [first, second])).toMatchObject({
    learningWords: 2,
    uniqueConcepts: 1,
    expressionOccurrences: 2,
  });
  expect(() => countLearningEnglishV2(s, [first, first])).toThrow("Duplicate");
  expect(() =>
    countLearningEnglishV2(s, [first, { ...first, id: "overlap" }]),
  ).toThrow("Overlapping");
  expect(() =>
    countLearningEnglishV2(s, [{ ...first, surface: "fake" }]),
  ).toThrow("source range");
  expect(() =>
    locateQuoteV2(s, { ...proposalFor(s, "state"), quote: "stat" }),
  ).toThrow("whole-word");
  expect(() =>
    countLearningEnglishV2(s, [
      {
        ...first,
        surface: "stat",
        sourceRange: { ...first.sourceRange, end: first.sourceRange.end - 1 },
      },
    ]),
  ).toThrow("splits");
});

it("preserves UTF-16 source positions and source sentences beginning with protected content", async () => {
  const text = "😀 `useState` keeps the schema stable.";
  const s = await createLearningSourceV2(text);
  const o = occurrence(s, "schema");
  expect(o.sourceRange.start).toBe(text.indexOf("schema"));
  expect(s.blocks[0].original).toBe(text);
  const initial = await createLearningSourceV2("`useState` keeps state.");
  expect(initial.blocks[0].sentences[0].text).toBe("`useState` keeps state.");
  expect(initial.blocks[0].sentences[0].masked).toContain("⟦PROTECTED_V2_");
  expect(initial.blocks[0].sentences[0].masked).not.toContain("useState");
});

it("uses one tokenizer for hyphens and apostrophes, not whitespace or card counts", () => {
  expect(
    englishTokensV2("rate-limiting isn't rate‑limiting developer’s code").map(
      (t) => t.text,
    ),
  ).toEqual(["rate-limiting", "isn't", "rate‑limiting", "developer’s", "code"]);
  expect(
    englishTokensV2("café naïve schema—validation").map((t) => t.text),
  ).toEqual(["café", "naïve", "schema", "validation"]);
});

it("accepts quoted words and dash-separated words without splitting hyphenated compounds", async () => {
  const s = await createLearningSourceV2(
    "The 'schema'—validation avoids rate-limiting errors.",
  );
  expect(
    countLearningEnglishV2(s, [
      occurrence(s, "schema"),
      occurrence(s, "validation"),
    ]).learningWords,
  ).toBe(2);
  expect(() => locateQuoteV2(s, proposalFor(s, "rate"))).toThrow("whole-word");
});
