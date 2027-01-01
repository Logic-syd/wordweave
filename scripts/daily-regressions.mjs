import { basename } from "node:path";

// Require *executed* test results, including parameterized variants. R19 is
// the private Dec 26 journal replay and cannot be certified by a mock run.
export const dailyRegressions = {
  "daily-weekly-context": { Q76: 21 },
  "daily-source-notes": { Q77: 9, Q84: 1, Q88: 5 },
  "daily-gloss-guard": { Q82: 19, Q87: 22 },
  "daily-supplement": { Q81: 12, Q90: 4 },
  "daily-embedded-evidence": { Q89: 12 },
  "daily-chunk-reuse": { Q78: 6 },
  "daily-plan": { Q14: 9, Q27: 3 },
  "daily-compact": { Q69: 14, Q70: 1, Q71: 13 },
  "daily-source-audit": { Q15: 13, Q72: 12, Q73: 4, Q85: 1 },
  "daily-alerts": { Q16: 6, Q21: 3 },
  "daily-evidence": { Q18: 8, Q21: 1 },
  "daily-delivery": { Q17: 1 },
  "daily-clock": { "#2": 1, Q21: 1 },
  "daily-schedule": { "#2": 1, Q21: 5, Q75: 1 },
  "daily-health": { "#2": 2, "#11": 2, "#14": 2, Q17: 11, Q58: 5 },
  "daily-bugs": { Q07: 2, Q57: 2 },
  "daily-queue": { "#28": 18 },
  "daily-issues": {
    "#6": 2,
    "#13": 3,
    "#18": 1,
    R01: 1,
    R02: 2,
    R03: 1,
    R04: 1,
    R05: 1,
    R06: 3,
    R07: 2,
    R08: 1,
    R09: 2,
    Q03: 2,
    Q10: 1,
  },
  "daily-bound-patches": { R01: 1, R02: 2, R03: 3, R08: 2, Q22: 1 },
  "daily-orchestration": { R10: 1, R17: 2, R18: 1 },
  "daily-recovery": { R11: 1, R12: 1, R13: 1, R14: 1, R16: 1, R17: 1 },
  "daily-model": { R15: 1, Q57: 1 },
  "daily-fault": { Q57: 12 },
  "daily-start": { R20: 4, "#25": 18, Q21: 1 },
  "daily-split": {
    Q19: 4,
    Q20: 4,
    Q22: 1,
    Q27: 1,
    Q55: 5,
    Q56: 6,
    Q57: 6,
    Q59: 2,
    Q60: 3,
    Q64: 4,
    Q69: 1,
    Q74: 3,
    Q79: 1,
    Q83: 1,
  },
  "daily-scoped-revision": { Q27: 1, Q56: 15, Q59: 6, Q62: 14, Q66: 1 },
  "daily-correction-guard": { Q61: 10, Q65: 2 },
  "daily-group-review": { Q63: 8 },
  "daily-judgment": { Q67: 6, Q68: 2 },
  "daily-review-v9": { Q55: 43 },
  "daily-polish": { Q01: 1 },
  "daily-density-growth": { Q02: 16 },
  "daily-incidents": { Q03: 4, Q04: 2, Q05: 2, Q06: 1, Q09: 2, Q11: 11 },
  "daily-repetition-formats": { Q06: 6 },
  "daily-regressions": { Q08: 1 },
};

export const regressionFiles = Object.keys(dailyRegressions).map(
  (name) => `${name}.test.ts`,
);

export function verifyDailyRegressions(report, requiredFiles) {
  const suites = new Map(
    report.testResults.map((suite) => [basename(suite.name), suite]),
  );
  if (
    !report.success ||
    !requiredFiles.length ||
    suites.size !== report.testResults.length
  )
    throw new Error("Missing, failed or ambiguous daily test run.");
  let total = 0;
  for (const file of new Set([...regressionFiles, ...requiredFiles])) {
    const suite = suites.get(file);
    if (!suite?.assertionResults.length || suite.status !== "passed")
      throw new Error(`Required daily suite missing or incomplete: ${file}`);
    const counts = new Map();
    for (const result of suite.assertionResults) {
      if (result.status !== "passed")
        throw new Error(
          `Daily regression skipped or failed: ${file} ${result.fullName}`,
        );
      for (const id of new Set(
        result.fullName.match(/(?:\b[RQ]\d\d|#\d+)\b/g) ?? [],
      ))
        counts.set(id, (counts.get(id) ?? 0) + 1);
      total++;
    }
    const requirements = dailyRegressions[file.replace(/\.test\.ts$/, "")];
    for (const [id, min] of Object.entries(requirements ?? {})) {
      if ((counts.get(id) ?? 0) < min)
        throw new Error(
          `Permanent regression missing: ${file} ${id} (required ${min}).`,
        );
    }
  }
  return total;
}
