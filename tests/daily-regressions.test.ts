import { expect, it } from "vitest";
import {
  dailyRegressions,
  regressionFiles,
  verifyDailyRegressions,
} from "../scripts/daily-regressions.mjs";

function report() {
  const testResults = Object.entries(dailyRegressions).map(([file, ids]) => ({
    name: `/offline/tests/${file}.test.ts`,
    status: "passed",
    assertionResults: Object.entries(ids).flatMap(([id, min]) =>
      Array.from({ length: min }, (_, i) => ({
        status: "passed",
        fullName: `${id} fixture ${i}`,
      })),
    ),
  }));
  return { success: true, testResults };
}

it("Q08 refuses a green run with a missing file, reduced variants or skipped incident", () => {
  const valid = report();
  expect(verifyDailyRegressions(valid, regressionFiles)).toBeGreaterThan(0);
  const missing = report();
  missing.testResults.pop();
  expect(() =>
    verifyDailyRegressions(missing, regressionFiles.slice(0, -1)),
  ).toThrow(/missing/);
  const fewer = report();
  const density = fewer.testResults.find((s) =>
    s.name.endsWith("/daily-density-growth.test.ts"),
  )!;
  density.assertionResults.pop();
  expect(() => verifyDailyRegressions(fewer, regressionFiles)).toThrow(/Q02/);
  const skipped = report();
  skipped.testResults[0].assertionResults[0].status = "pending";
  expect(() => verifyDailyRegressions(skipped, regressionFiles)).toThrow(
    /skipped/,
  );
  const wrong = report();
  const clock = wrong.testResults.find((s) =>
    s.name.endsWith("/daily-clock.test.ts"),
  )!;
  clock.assertionResults[0].fullName = "#20 has a different identity";
  expect(() => verifyDailyRegressions(wrong, regressionFiles)).toThrow(/#2 /);
});
