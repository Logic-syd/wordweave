import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  berlinPublicationDate,
  nightlyPublicationDate,
  publicationDateForRun,
} from "../scripts/daily-schedule.mjs";

it.each([
  ["2026-12-04T22:00:00Z", "2026-12-05"],
  ["2026-12-04T22:30:00Z", "2026-12-05"],
  ["2026-12-04T23:10:00Z", "2026-12-05"],
  ["2026-12-05T05:30:00Z", "2026-12-05"],
  ["2026-06-15T21:00:00Z", "2026-06-16"],
  ["2026-03-28T22:00:00Z", "2026-03-29"],
  ["2026-03-29T21:00:00Z", "2026-03-30"],
  ["2026-10-24T21:00:00Z", "2026-10-25"],
  ["2026-10-25T22:00:00Z", "2026-10-26"],
  ["2026-12-31T22:00:00Z", "2027-01-01"],
  ["2028-02-28T22:00:00Z", "2028-02-29"],
])(
  "nightly %s prepares %s without skipping a day on delays or clock changes",
  (instant, expected) => {
    expect(nightlyPublicationDate(new Date(instant))).toBe(expected);
  },
);

it("keeps manual blank-date runs on today and explicit historical dates unchanged", () => {
  const now = new Date("2026-12-04T22:20:00Z");
  expect(publicationDateForRun({ eventName: "workflow_dispatch", now })).toBe(
    "2026-12-04",
  );
  expect(
    publicationDateForRun({
      requestedDate: "2026-12-01",
      eventName: "schedule",
      schedule: "0 23 * * *",
      now,
    }),
  ).toBe("2026-12-01");
  expect(() =>
    publicationDateForRun({ requestedDate: "2026-02-31", now }),
  ).toThrow("Invalid publication date");
});

it("evening checks target tomorrow and the morning check targets today", () => {
  const now = new Date("2026-12-04T22:20:00Z");
  expect(
    publicationDateForRun({
      eventName: "schedule",
      schedule: "20 23 * * *",
      now,
    }),
  ).toBe("2026-12-05");
  expect(
    publicationDateForRun({
      eventName: "schedule",
      schedule: "0 7 * * *",
      now,
    }),
  ).toBe("2026-12-04");
  expect(
    publicationDateForRun({
      eventName: "schedule",
      schedule: "55 23 * * *",
      now: new Date("2026-12-04T23:10:00Z"),
    }),
  ).toBe("2026-12-05");
});

it("completion checks retain the publisher's date after midnight and distinguish old schedules", () => {
  const now = new Date("2026-12-05T00:20:00Z");
  expect(
    publicationDateForRun({
      runTitle: "Publish daily reading · nightly (Europe/Berlin)",
      createdAt: "2026-12-04T22:00:00Z",
      now,
    }),
  ).toBe("2026-12-05");
  expect(
    publicationDateForRun({
      runTitle: "Publish daily reading · today (Europe/Berlin)",
      createdAt: "2026-12-04T22:00:00Z",
      now,
    }),
  ).toBe("2026-12-04");
  expect(
    publicationDateForRun({
      runTitle: "Publish daily reading · 2026-12-01",
      createdAt: "2026-12-04T22:00:00Z",
      now,
    }),
  ).toBe("2026-12-01");
  expect(berlinPublicationDate(now)).toBe("2026-12-05");
});

it.each([
  ["nightly (Europe/Berlin) 23:00", "2026-12-25T22:00:05Z"],
  ["nightly (Europe/Berlin) 23:30", "2026-12-26T02:32:21Z"],
  ["today (Europe/Berlin) 05:17", "2026-12-26T10:57:32Z"],
  ["today (Europe/Berlin) 05:17", "2026-12-26T22:01:00Z"],
])(
  "#2 attributes the labelled %s run by creation time even when delayed",
  (label, createdAt) => {
    expect(
      publicationDateForRun({
        runTitle: "Publish daily reading · " + label,
        createdAt,
        now: new Date("2026-12-27T09:30:00Z"),
      }),
    ).toBe("2026-12-26");
  },
);

it.each([
  ["2026-03-28T11:00:00Z", "2026-03-29"],
  ["2026-03-29T10:00:00Z", "2026-03-30"],
  ["2026-10-24T10:00:00Z", "2026-10-25"],
  ["2026-10-25T11:00:00Z", "2026-10-26"],
  ["2026-12-31T23:11:44Z", "2027-01-01"],
])(
  "Q21 pins noon preparation and afternoon readiness to %s even when the runner starts tomorrow",
  (createdAt, date) => {
    const now = new Date(+new Date(createdAt) + 86400000);
    for (const schedule of ["0 12 * * *", "0 15 * * *"])
      expect(
        publicationDateForRun({
          eventName: "schedule",
          schedule,
          createdAt,
          now,
        }),
      ).toBe(date);
    expect(
      publicationDateForRun({
        runTitle: "Prepare daily reading · noon (Europe/Berlin) 12:00",
        createdAt,
        now,
      }),
    ).toBe(date);
    expect(
      publicationDateForRun({
        runTitle: "Publish daily reading · release today (Europe/Berlin) 00:00",
        createdAt: date + "T00:00:00Z",
        now,
      }),
    ).toBe(date);
  },
);

it("Q75 pins the verified pair and starts only new journals on the compact contract", () => {
  const workflow = readFileSync(".github/workflows/daily-reading.yml", "utf8");
  expect(workflow).toMatch(/^ +DAILY_OPENAI_MODEL: gpt-6\.1-sol$/m);
  expect(workflow).toMatch(/^ +DAILY_OPENAI_REVIEW_MODEL: gpt-6\.1-terra$/m);
  expect(workflow.split("--review-protocol")).toHaveLength(2);
  expect(workflow).toContain(
    `if [[ "$LEDGER_MODE" == 'start' ]]; then args+=(--start-new --review-protocol review-v9-compact-v2); fi`,
  );
});
