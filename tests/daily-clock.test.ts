import { afterEach, expect, it, vi } from "vitest";
import {
  dailyClockDecision,
  dispatchDailyClock,
} from "../scripts/daily-clock.mjs";
import handler, { config } from "../netlify/functions/daily-reading-clock.mjs";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  ["2026-12-08T11:00:00Z", "2026-12-09", "prepare"],
  ["2026-07-08T10:00:00Z", "2026-07-09", "prepare"],
  ["2026-12-31T23:00:00Z", "2027-01-01", "release"],
  ["2026-03-29T22:20:00Z", "2026-03-30", "verify"],
  ["2026-10-25T23:55:00Z", "2026-10-26", "verify"],
])(
  "keeps Berlin's night and next edition across DST and year changes (%s)",
  (time, date, purpose) => {
    expect(dailyClockDecision(new Date(time))).toMatchObject({ date, purpose });
  },
);

it.each([
  "2026-12-08T21:00:00Z",
  "2026-12-08T22:00:00Z",
  "2026-12-08T22:30:00Z",
  "2026-07-08T21:00:00Z",
  "2026-12-08T11:10:00Z",
  "2026-12-09T08:00:00Z",
])(
  "does not dispatch from the inactive UTC hour or a stale/outside slot (%s)",
  (time) => {
    expect(dailyClockDecision(new Date(time))).toBeNull();
  },
);

it("accepts a bounded cold start and rejects invalid time", () => {
  expect(dailyClockDecision(new Date("2026-12-08T11:04:59Z"))?.purpose).toBe(
    "prepare",
  );
  expect(dailyClockDecision(new Date("2026-12-08T11:05:00Z"))).toBeNull();
  expect(() => dailyClockDecision(new Date("invalid"))).toThrow(
    "Invalid daily clock time",
  );
});

it("sends only a fixed workflow, main and explicit date; never requests additional allowance", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 204 }),
  );
  const result = await dispatchDailyClock({
    now: new Date("2026-12-08T11:00:00Z"),
    token: "fixture-clock-key",
    fetcher,
  });
  expect(result).toMatchObject({
    status: "dispatched",
    date: "2026-12-09",
    purpose: "prepare",
  });
  expect(result).not.toHaveProperty("published");
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(
    "https://api.github.com/repos/Logic-syd/wordweave/actions/workflows/daily-reading.yml/dispatches",
  );
  expect(JSON.parse(String(init.body))).toEqual({
    ref: "main",
    inputs: { date: "2026-12-09", phase: "prepare" },
  });
  expect(init).toMatchObject({
    method: "POST",
    redirect: "error",
    credentials: "omit",
  });
  expect(JSON.stringify(result)).not.toContain("fixture-clock-key");
});

it("uses the read-only health workflow for the same upcoming date", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 204 }),
  );
  await dispatchDailyClock({
    now: new Date("2026-12-08T23:20:00Z"),
    token: "fixture-clock-key",
    fetcher,
  });
  expect(fetcher.mock.calls[0][0]).toContain("daily-reading-health.yml");
});

it("does not make requests without production credentials, outside the window or in dry run", async () => {
  const fetcher = vi.fn();
  const now = new Date("2026-12-08T11:00:00Z");
  expect(await dispatchDailyClock({ now, fetcher })).toMatchObject({
    status: "unconfigured",
  });
  expect(
    await dispatchDailyClock({ now, token: "fixture", fetcher, dryRun: true }),
  ).toMatchObject({ status: "dry_run" });
  expect(
    await dispatchDailyClock({
      now: new Date("2026-12-08T09:00:00Z"),
      token: "fixture",
      fetcher,
    }),
  ).toMatchObject({ status: "outside_window" });
  expect(fetcher).not.toHaveBeenCalled();
});

it("reports failed dispatches without exposing provider bodies or transport details", async () => {
  const now = new Date("2026-12-08T11:00:00Z");
  const response = new Response("private response", { status: 401 });
  const read = vi.spyOn(response, "text");
  await expect(
    dispatchDailyClock({
      now,
      token: "fixture",
      fetcher: async () => response,
    }),
  ).rejects.toThrow("HTTP 401");
  expect(read).not.toHaveBeenCalled();
  await expect(
    dispatchDailyClock({
      now,
      token: "fixture",
      fetcher: async () => {
        throw Error("sensitive transport details");
      },
    }),
  ).rejects.toThrow("network error or timeout");
});

it("deploys a scheduled-only wrapper that remains unconfigured without the Netlify secret", async () => {
  vi.stubEnv("DAILY_CLOCK_GITHUB_TOKEN", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
  expect(config.schedule).toBe("0,20,55 10,11,22,23 * * *");
  const response = await handler();
  expect(await response.json()).toMatchObject({ status: "unconfigured" });
});

it("#2 treats the missing clock credential as an operational failure in a real dispatch window only", async () => {
  vi.useFakeTimers();
  try {
    vi.stubEnv("DAILY_CLOCK_GITHUB_TOKEN", "");
    const network = vi.fn();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", network);
    vi.setSystemTime(new Date("2026-12-25T11:00:00Z"));
    const broken = await handler();
    expect(broken.status).toBe(503);
    expect(await broken.json()).toMatchObject({
      status: "unconfigured",
      decision: { date: "2026-12-26", purpose: "prepare" },
    });
    expect(log).toHaveBeenCalledOnce();
    vi.setSystemTime(new Date("2026-12-25T21:00:00Z"));
    expect((await handler()).status).toBe(200);
    expect(log).toHaveBeenCalledOnce();
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("Q21 dispatches only a release at midnight, never tomorrow's translation", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 204 }),
  );
  await dispatchDailyClock({
    now: new Date("2026-06-30T22:00:12Z"),
    token: "fixture",
    fetcher,
  });
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
    ref: "main",
    inputs: { date: "2026-07-01", phase: "release" },
  });
});
