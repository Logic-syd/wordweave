import { expect, it } from "vitest";
import {
  candidateProposalV2Schema,
  distinctCountsV2,
  learningPlanV2Schema,
} from "../src/lib/daily-v2";
import { createLearningSourceV2 } from "../src/lib/daily-counting";
import { proposalFor } from "./fixtures/daily-v2";
import { makePlanningFixtureV2 } from "./fixtures/daily-v2";
import {
  buildCandidatePoolV2,
  planLearningLevels,
} from "../scripts/daily-plan";

it("uses the same 30% integer contract without the historic 65-word contradiction", () => {
  expect(distinctCountsV2([69, 98, 128])).toBe(true);
  expect(distinctCountsV2([69, 89, 128])).toBe(false);
  for (const invalid of [
    [20, 20, 20],
    [0, 30, 50],
    [NaN, 30, 50],
    [20.1, 30, 50],
    [20, 30],
    [20, 30, 50, 100],
  ])
    expect(distinctCountsV2(invalid)).toBe(false);
});

it("requires valid model proposals without permitting model-assigned cost or IDs", async () => {
  const s = await createLearningSourceV2("The schema is stable.");
  const p = proposalFor(s, "schema");
  expect(candidateProposalV2Schema.parse(p)).toEqual(p);
  expect(
    candidateProposalV2Schema.safeParse({ ...p, id: "invented" }).success,
  ).toBe(false);
  expect(
    candidateProposalV2Schema.safeParse({ ...p, learningWordCost: 100 })
      .success,
  ).toBe(false);
  expect(
    candidateProposalV2Schema.safeParse({ ...p, chineseAnchor: "" }).success,
  ).toBe(false);
});

it("does not confuse incomplete plans with public editions or approvals", () => {
  expect(
    learningPlanV2Schema.safeParse({ schemaVersion: 2, approved: true })
      .success,
  ).toBe(false);
});

it("validates plan relationships as well as individual JSON fields", async () => {
  const { source, proposals } = await makePlanningFixtureV2();
  const result = planLearningLevels(
    await buildCandidatePoolV2(source, proposals),
  );
  if (result.status !== "planned") throw Error(result.reason);
  expect(learningPlanV2Schema.safeParse(result.plan).success).toBe(true);
  const wrongLevel = structuredClone(result.plan);
  wrongLevel.levels.low.level = "high";
  const duplicate = structuredClone(result.plan);
  duplicate.levels.low.selectedOccurrenceIds.push(
    duplicate.levels.low.selectedOccurrenceIds[0],
  );
  const unknownCard = structuredClone(result.plan);
  unknownCard.levels.low.cardOccurrenceIds[0] = "e_000000000000_p9999_0_4";
  const wrongGap = structuredClone(result.plan);
  wrongGap.levels.high.expectedLearningWords =
    wrongGap.levels.medium.expectedLearningWords;
  const notNested = structuredClone(result.plan);
  const removed = notNested.levels.high.selectedOccurrenceIds.shift();
  notNested.levels.high.cardOccurrenceIds =
    notNested.levels.high.cardOccurrenceIds.filter((id) => id !== removed);
  notNested.levels.high.uniqueConcepts--;
  notNested.levels.high.expectedLearningWords -= 2;
  // Nested selection is a planner preference, not another publication gate.
  expect(learningPlanV2Schema.safeParse(notNested).success).toBe(true);
  const wrongFlag = structuredClone(result.plan);
  wrongFlag.levels.low.aboveReference = !wrongFlag.levels.low.aboveReference;
  for (const invalid of [
    wrongLevel,
    duplicate,
    unknownCard,
    wrongGap,
    wrongFlag,
  ])
    expect(learningPlanV2Schema.safeParse(invalid).success).toBe(false);
});
