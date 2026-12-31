import { expect, it } from "vitest";
import { ContentRefusalError } from "../src/lib/model-refusal";
import { ModelRequestError } from "../src/lib/model-errors";
import {
  canRetryStage,
  classifyDailyFailure,
  dailyPolicy,
  dailyOutcome,
  DailyFault,
} from "../scripts/daily-fault";

it.each([
  ["authentication", false, "generation", false],
  ["configuration", false, "generation", false],
  ["quota", false, "generation", false],
  ["rate_limit", false, "generation", false],
  ["unavailable", false, "generation", false],
  ["rate_limit", true, "slot", true],
  ["network", true, "slot", true],
  ["timeout", false, "slot", false],
  ["input_length", false, "slot", false],
  ["output_length", false, "slot", false],
] as const)(
  "Q57 classifies %s (retryable=%s) independently of provider text",
  (kind, retryable, scope, retry) => {
    const error = new ModelRequestError("monkey timeout key", kind, retryable);
    expect(dailyPolicy[classifyDailyFailure(error)].scope).toBe(scope);
    expect(canRetryStage(error, new AbortController().signal)).toBe(retry);
  },
);

it("Q57 isolates refusal but respects a cancelled run and shared faults", () => {
  const controller = new AbortController();
  const error = new ContentRefusalError();
  expect(canRetryStage(error, controller.signal)).toBe(false);
  expect(classifyDailyFailure(error, controller.signal)).toBe("refusal");
  controller.abort();
  expect(classifyDailyFailure(new Error("ok"), controller.signal)).toBe(
    "cancelled",
  );
  for (const code of [
    "journal",
    "persistence",
    "credential",
    "published",
    "delivery",
    "staging",
  ] as const) {
    const fault = new DailyFault(code, "opaque");
    expect(dailyPolicy[classifyDailyFailure(fault)].action).toBe("stop");
    expect(canRetryStage(fault, new AbortController().signal)).toBe(false);
  }
});
it("Q57 separates severity, action and actual delivery count", () => {
  expect(dailyPolicy.approval).toMatchObject({
    level: "P0",
    action: "isolate",
  });
  expect(dailyPolicy["repair-limit"]).toMatchObject({
    level: "P1",
    action: "isolate",
  });
  expect(dailyPolicy["local-repair"]).toMatchObject({
    level: "P2",
    action: "repair-revalidate",
  });
  expect(dailyPolicy["word-band"]).toMatchObject({
    level: "P3",
    action: "record",
  });
  expect(dailyPolicy["scope-only"].level).toBe("normal");
  expect([0, 1, 2].map(dailyOutcome)).toEqual(["empty", "partial", "complete"]);
});
