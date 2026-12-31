import {
  checklistInstruction,
  checkCoverage,
} from "../scripts/daily-judgment-checklist";
import { groupReviewReply } from "../scripts/daily-review-scope";
import { expect, it } from "vitest";
import { blindInput, judge, measure } from "../scripts/daily-judgment-eval";
import { calibration } from "./fixtures/daily-judgment";

const [future, gloss, , , past, price] = calibration;
const citation = (sample: typeof future) => ({
  id: sample.id,
  originalQuote: sample.original,
  renderedQuote: sample.rendered,
});
const observation = (
  sample: typeof future,
  originalFact: string,
  renderedFact: string,
) => ({
  ...citation(sample),
  originalFact,
  renderedFact,
});
it("Q67 freezes the blinded pairs and changes only the stage label", () => {
  expect(calibration).toHaveLength(18);
  expect(calibration.filter((c) => c.provisional).map((c) => c.id)).toEqual([
    "r02",
    "r06",
    "r10",
  ]);
  for (const arm of ["direct", "facts"] as const) {
    const [first, rows] = blindInput(calibration, arm, "initial");
    const [last, after] = blindInput(calibration, arm, "final");
    expect(first).toEqual(last);
    expect(JSON.parse(rows.content).rows).toEqual(
      JSON.parse(after.content).rows,
    );
    expect(rows.content).not.toMatch(/expected|provisional/);
  }
});
it("Q67 distinguishes an explicit future in the historical high rendition from a real reversal", () => {
  expect(future.rendered).toContain("今后");
  const result = judge([future, past], "facts", [
    observation(past, "future", "past"),
    observation(future, "future", "future"),
  ]);
  expect([...result.values()]).toEqual(["keep", "flag"]);
});
it("Q67 distinguishes the head of a standalone gloss from an implausible agent", () => {
  const result = judge([gloss, price, calibration[3]], "facts", [
    observation(gloss, "noun", "predicate"),
    observation(price, "agent", "amountActs"),
    observation(calibration[3], "agent", "amount"),
  ]);
  expect([...result.values()]).toEqual(["flag", "flag", "keep"]);
});
it("Q67 holds unresolved, cross-category and fabricated evidence", () => {
  for (const item of [
    observation(future, "future", "unknown"),
    observation(future, "noun", "noun"),
    { ...observation(future, "future", "past"), renderedQuote: "此前" },
  ]) {
    expect(judge([future], "facts", [item]).get(future.id)).toBe("unknown");
  }
});
it("Q67 rejects a duplicate, a missing answer, and an unrecognized row", () => {
  const a = observation(future, "future", "future");
  for (const bad of [[a, a], [a], [a, { ...a, id: "other" }]])
    expect(() => judge([future, past], "facts", bad)).toThrow();
});
it("Q67 does not confuse reproducible mistakes, abstentions and stage drift with correctness", () => {
  const answers = (decision: string) =>
    Array.from({ length: 3 }, () => [{ ...citation(future), decision }]);
  const no = answers("flag"),
    yes = answers("keep"),
    unsure = answers("unknown");
  expect(measure([future], "direct", no, no)[0]).toMatchObject({
    aligned: true,
    correct: 0,
    falseAlarm: 6,
  });
  expect(measure([future], "direct", yes, no)[0]).toMatchObject({
    stable: [true, true],
    aligned: false,
    correct: 3,
  });
  expect(measure([future], "direct", unsure, unsure)[0]).toMatchObject({
    aligned: false,
    correct: 0,
    unknown: 6,
  });
  expect(() => measure([future], "direct", yes, no.slice(1))).toThrow();
});

const cards = new Map([["w1", ["M.p0029.c1", "H.p0029.c1"]]]);
const complete = {
  approved: true,
  fidelity: 4,
  naturalness: 4,
  learningValue: 4,
  issues: [],
  coverage: [["w1", "ok", "ok"]],
};
it("Q68 requires one status per independent field and never passes experimental replies into v3", () => {
  expect(checklistInstruction()).toContain('"coverage"');
  expect(checkCoverage(cards, complete)).toEqual([]);
  expect(groupReviewReply.safeParse(complete).success).toBe(false);
  for (const rows of [
    [],
    [...complete.coverage, ...complete.coverage],
    [["w2", "ok", "ok"]],
    [["w1", "ok"]],
  ])
    expect(() =>
      checkCoverage(cards, { ...complete, coverage: rows }),
    ).toThrow();
  expect(
    checkCoverage(cards, { ...complete, coverage: [["w1", "unknown", "ok"]] }),
  ).toHaveLength(2);
});
it("Q68 cross-checks both levels and refuses to transfer an observation from a gloss to an example", () => {
  const spot = (target: string) => ({
    target,
    field: "meaning",
    kind: "card",
    references: ["S.p0029"],
  });
  const issue = {
    basis: "grammar",
    reason: "独立释义可能误教词性",
    term: null,
    locations: [spot("M.p0029.c1")],
  };
  const reply = {
    ...complete,
    approved: false,
    issues: [issue],
    coverage: [["w1", "issue", "ok"]],
  };
  expect(checkCoverage(cards, reply)).toEqual(["H.p0029.c1:meaning"]);
  issue.locations.push(spot("H.p0029.c1"));
  expect(checkCoverage(cards, reply)).toEqual([]);
  expect(
    checkCoverage(cards, { ...reply, coverage: [["w1", "ok", "issue"]] }),
  ).toHaveLength(4);
  issue.locations.push(spot("L.p0029.c1"));
  expect(() => checkCoverage(cards, reply)).toThrow();
});
