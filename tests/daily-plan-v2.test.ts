import { expect, it } from "vitest";
import {
  buildCandidatePoolV2,
  planLearningLevels,
  validateExpressionMarkersV2,
} from "../scripts/daily-plan";
import {
  createLearningSourceV2,
  countLearningEnglishV2,
  overlapsV2,
} from "../src/lib/daily-counting";
import { distinctCountsV2 } from "../src/lib/daily-v2";
import {
  coreSourceV2,
  proposalFor,
  makePlanningFixtureV2,
} from "./fixtures/daily-v2";

it("assigns local IDs and costs, rejecting invented fields, connectors, brands and duplicate occurrences", async () => {
  const source = await createLearningSourceV2(
    coreSourceV2 + "\n\nUse schema instead of duplicated state.",
  );
  const valid = proposalFor(source, "schema");
  const pool = await buildCandidatePoolV2(source, [
    valid,
    valid,
    { ...valid, id: "model_id" },
    { ...valid, learningWordCost: 999 },
    proposalFor(source, "instead of"),
    proposalFor(source, "React"),
    { ...valid, quote: "not in source" },
  ]);
  expect(pool.candidates).toHaveLength(1);
  expect(pool.candidates[0]).toMatchObject({
    surface: "schema",
    learningWordCost: 1,
  });
  expect(pool.candidates[0].id).toMatch(/^e_[a-f0-9]{12}_p\d{4}_\d+_\d+$/);
  expect(pool.rejected).toHaveLength(6);
  expect(valid).not.toHaveProperty("id");
});

it("jointly plans non-overlapping nested levels, reports the actual count and stays deterministic", async () => {
  const { source, proposals } = await makePlanningFixtureV2();
  const pool = await buildCandidatePoolV2(source, proposals);
  const before = JSON.stringify(pool);
  const result = planLearningLevels(pool);
  expect(result.status).toBe("planned");
  if (result.status !== "planned") throw Error(result.reason);
  const levels = Object.values(result.plan.levels);
  expect(levels.map((l) => l.expectedLearningWords)).toEqual([46, 60, 80]);
  expect(distinctCountsV2(levels.map((l) => l.expectedLearningWords))).toBe(
    true,
  );
  expect(result.plan.baseHash).toBeNull();
  for (const l of levels) {
    const selected = pool.candidates.filter((c) =>
      l.selectedOccurrenceIds.includes(c.id),
    );
    expect(countLearningEnglishV2(source, selected).learningWords).toBe(
      l.expectedLearningWords,
    );
    expect(
      l.cardOccurrenceIds.every((id) => l.selectedOccurrenceIds.includes(id)),
    ).toBe(true);
    for (let i = 0; i < selected.length; i++)
      expect(
        selected
          .slice(i + 1)
          .some(
            (c) =>
              c.paragraphId === selected[i].paragraphId &&
              overlapsV2(c.sourceRange, selected[i].sourceRange),
          ),
      ).toBe(false);
  }
  expect(
    levels[0].selectedOccurrenceIds.every((id) =>
      levels[1].selectedOccurrenceIds.includes(id),
    ),
  ).toBe(true);
  expect(
    levels[1].selectedOccurrenceIds.every((id) =>
      levels[2].selectedOccurrenceIds.includes(id),
    ),
  ).toBe(true);
  expect(
    planLearningLevels({ ...pool, candidates: [...pool.candidates].reverse() }),
  ).toEqual(result);
  expect(JSON.stringify(pool)).toBe(before);
  expect(result).not.toHaveProperty("approved");
  expect(result).not.toHaveProperty("published");
});

it("keeps full clauses out of low and medium while allowing them at high", async () => {
  const fixture = await makePlanningFixtureV2();
  const clause =
    "A careful engineer should always preserve the original source while checking every returned expression against its exact sentence and recording the final result";
  const source = await createLearningSourceV2(
    fixture.source.blocks.map((b) => b.original).join("\n\n") +
      `\n\n${clause}.`,
  );
  const pool = await buildCandidatePoolV2(source, [
    ...fixture.proposals,
    proposalFor(source, clause, {
      lemma: "source verification",
      kind: "clause",
      syntax: "clause",
    }),
  ]);
  expect(pool.rejected).toEqual([]);
  const result = planLearningLevels(pool);
  if (result.status !== "planned") throw Error(result.reason);
  const id = pool.candidates.find((c) => c.kind === "clause")!.id;
  expect(result.plan.levels.low.selectedOccurrenceIds).not.toContain(id);
  expect(result.plan.levels.medium.selectedOccurrenceIds).not.toContain(id);
  expect(result.plan.levels.high.selectedOccurrenceIds).toContain(id);
});

it("does not double-select an expression and its overlapping subword", async () => {
  const { source, proposals } = await makePlanningFixtureV2();
  const pool = await buildCandidatePoolV2(source, [
    ...proposals,
    proposalFor(source, "plan"),
  ]);
  const result = planLearningLevels(pool);
  expect(result.status).toBe("planned");
  if (result.status !== "planned") throw Error(result.reason);
  const full = pool.candidates.find((c) => c.surface === "query plan")!,
    part = pool.candidates.find((c) => c.surface === "plan")!;
  for (const l of Object.values(result.plan.levels))
    expect(
      l.selectedOccurrenceIds.includes(full.id) &&
        l.selectedOccurrenceIds.includes(part.id),
    ).toBe(false);
});

it("prefers a new work concept over repeating a technical word to fill the whole budget", async () => {
  const { source, proposals } = await makePlanningFixtureV2();
  const extended = await createLearningSourceV2(
    source.blocks.map((b) => b.original).join("\n\n") +
      "\n\nschema schema schema schema schema schema schema schema.",
  );
  const repeated = Array.from({ length: 8 }, (_, occurrenceIndex) =>
    proposalFor(extended, "schema", {
      paragraphId: extended.blocks.at(-1)!.id,
      occurrenceIndex,
      lemma: "schema",
      meaningZh: "结构",
    }),
  );
  // Use fresh sentence IDs of the same original blocks; no model is involved.
  const pool = await buildCandidatePoolV2(extended, [
    ...proposals,
    ...repeated,
  ]);
  expect(pool.rejected).toEqual([]);
  expect(pool.candidates.filter((c) => c.lemma === "schema")).toHaveLength(8);
  const result = planLearningLevels(pool);
  expect(result.status).toBe("planned");
  if (result.status !== "planned") throw Error(result.reason);
  const low = result.plan.levels.low.selectedOccurrenceIds.map((id) =>
    pool.candidates.find((c) => c.id === id)!,
  );
  expect(low.filter((c) => c.lemma === "schema").length).toBeLessThan(8);
});

it("returns an explicit shortage without inventing vocabulary or pretending an article is ready", async () => {
  const s = await createLearningSourceV2("The schema supports a query plan.");
  const pool = await buildCandidatePoolV2(s, [
    proposalFor(s, "schema"),
    proposalFor(s, "query plan"),
  ]);
  expect(planLearningLevels(pool)).toMatchObject({
    status: "needs_candidates",
    availableLearningWords: 3,
  });
  expect(pool.candidates).toHaveLength(2);
});

it("refuses tampered candidate cost and provenance before planning", async () => {
  const { source, proposals } = await makePlanningFixtureV2();
  const pool = await buildCandidatePoolV2(source, proposals);
  const changed = structuredClone(pool);
  changed.candidates[0].learningWordCost = 200;
  expect(() => planLearningLevels(changed)).toThrow("word cost");
  const moved = structuredClone(pool);
  moved.candidates[0].paragraphId = "p9999";
  expect(() => planLearningLevels(moved)).toThrow("provenance");
});

it("validates exact selected markers and rejects unknown, duplicate, missing, malformed and cross-paragraph outputs", async () => {
  const { source, proposals } = await makePlanningFixtureV2();
  const pool = await buildCandidatePoolV2(source, proposals);
  const a = pool.candidates[0],
    b = pool.candidates.find((c) => c.paragraphId !== a.paragraphId)!;
  const marker = (id: string) => `⟦EXPR:${id}⟧`;
  const patch = {
    paragraphId: a.paragraphId,
    text: `中文 ${marker(a.id)} 内容。`,
  };
  expect(validateExpressionMarkersV2(pool, [a.id], [patch])).toEqual({
    markersValid: true,
    expressionOccurrences: 1,
  });
  expect(() =>
    validateExpressionMarkersV2(
      pool,
      [a.id],
      [{ ...patch, text: patch.text + marker("unknown") }],
    ),
  ).toThrow("unselected");
  expect(() =>
    validateExpressionMarkersV2(
      pool,
      [a.id],
      [{ ...patch, text: patch.text + marker(a.id) }],
    ),
  ).toThrow("Duplicate expression");
  expect(() =>
    validateExpressionMarkersV2(pool, [a.id], [{ ...patch, text: "中文" }]),
  ).toThrow("Missing");
  expect(() =>
    validateExpressionMarkersV2(
      pool,
      [a.id],
      [{ ...patch, text: patch.text + "⟦EXPR broken⟧" }],
    ),
  ).toThrow("Malformed");
  expect(() =>
    validateExpressionMarkersV2(
      pool,
      [a.id, b.id],
      [
        { ...patch, text: patch.text + marker(b.id) },
        { paragraphId: b.paragraphId, text: "中文" },
      ],
    ),
  ).toThrow("another paragraph");
  expect(() =>
    validateExpressionMarkersV2(
      pool,
      [a.id],
      [{ ...patch, paragraphId: "p9999" }],
    ),
  ).toThrow("paragraph");
  expect(() => validateExpressionMarkersV2(pool, ["unknown"], [])).toThrow(
    "Unknown planned",
  );
});
