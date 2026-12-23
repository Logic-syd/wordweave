import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  berlinPublicationDate,
  activeDailyGeneration,
  checkDailyPublication,
} from "../scripts/check-daily-publication.mjs";

const date = "2026-12-03";
const now = new Date("2026-12-03T13:02:00Z");
const body = JSON.stringify({ date, articles: [{ id: "one" }, { id: "two" }] });
const entry = { date, sha256: createHash("sha256").update(body).digest("hex") };
const file = (text: string) =>
  Response.json({
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
it("does not report yesterday as today's publication or call generation", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(
          JSON.stringify({
            schemaVersion: 1,
            editions: [{ date: "2026-12-01", sha256: "old" }],
          }),
        )
      : Response.json({ workflow_runs: [] }),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher, now }),
  ).toMatchObject({ published: false, date, latest: "2026-12-01" });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]).toEqual([
    "https://api.github.com/repos/Logic-syd/wordweave/contents/index.json?ref=daily-content",
    expect.objectContaining({ redirect: "error", credentials: "omit" }),
  ]);
});

it("keeps a missing edition pending while the same date is genuinely generating", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(JSON.stringify({ schemaVersion: 1, editions: [] }))
      : Response.json({
          workflow_runs: [
            {
              id: 123,
              display_title: `Publish daily reading · ${date}`,
              status: "in_progress",
              created_at: "2026-12-03T12:58:00Z",
            },
          ],
        }),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher, now }),
  ).toMatchObject({
    published: false,
    pending: true,
    date,
    runUrl: "https://github.com/Logic-syd/wordweave/actions/runs/123",
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("checks the upcoming edition at night without treating an active nightly publisher as a missing-edition failure", async () => {
  const now = new Date("2026-12-04T22:20:00Z");
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(
          JSON.stringify({
            schemaVersion: 1,
            editions: [{ date: "2026-12-04", sha256: "old" }],
          }),
        )
      : Response.json({
          workflow_runs: [
            {
              id: 456,
              display_title: "Publish daily reading · nightly (Europe/Berlin)",
              status: "in_progress",
              created_at: "2026-12-04T22:00:00Z",
            },
          ],
        }),
  );
  expect(
    await checkDailyPublication({
      date: "2026-12-05",
      token: "fixture-key",
      fetcher,
      now,
    }),
  ).toMatchObject({
    published: false,
    pending: true,
    date: "2026-12-05",
    latest: "2026-12-04",
  });
  expect(
    activeDailyGeneration(
      [
        {
          id: 456,
          display_title: "Publish daily reading · nightly (Europe/Berlin)",
          status: "in_progress",
          created_at: "2026-12-04T22:00:00Z",
        },
      ],
      "2026-12-04",
      now,
    ),
  ).toBeUndefined();
});

it("does not hide missing editions behind failed, stale, historical or key-only runs", () => {
  const run = {
    id: 123,
    display_title: `Publish daily reading · ${date}`,
    status: "in_progress",
    created_at: "2026-12-03T12:58:00Z",
  };
  for (const bad of [
    { ...run, status: "completed", conclusion: "failure" },
    { ...run, status: "completed", conclusion: "cancelled" },
    { ...run, created_at: "2026-12-03T12:00:00Z" },
    { ...run, display_title: "Publish daily reading · 2026-12-01" },
    { ...run, display_title: "Check DeepSeek access · 2026-12-03" },
  ])
    expect(activeDailyGeneration([bad], date, now)).toBeUndefined();
  expect(
    activeDailyGeneration(
      [
        {
          ...run,
          display_title: "Publish daily reading · today (Europe/Berlin)",
        },
      ],
      date,
      now,
    ),
  ).toEqual(expect.objectContaining({ id: 123 }));
});
it("requires the real edition to match the declared hash and date", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(JSON.stringify({ schemaVersion: 1, editions: [entry] }))
      : file(body),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).toMatchObject({ published: true, date, articles: 2 });
  fetcher.mockImplementation(async (url) =>
    String(url).includes("index.json")
      ? file(JSON.stringify({ schemaVersion: 1, editions: [entry] }))
      : file(body + " "),
  );
  await expect(
    checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).rejects.toThrow("checksum");
});
it("uses the Berlin day across midnight and rejects impossible requested dates", async () => {
  expect(berlinPublicationDate(new Date("2026-12-02T23:30:00Z"))).toBe(date);
  const fetcher = vi.fn();
  await expect(
    checkDailyPublication({ date: "2026-02-31", token: "", fetcher }),
  ).rejects.toThrow("Invalid publication date");
  expect(fetcher).not.toHaveBeenCalled();
});

it("reports a checksum-valid single article as partial until the second arrives", async () => {
  const partial = JSON.stringify({ date, articles: [{ id: "one" }] });
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(
          JSON.stringify({
            schemaVersion: 1,
            editions: [
              {
                date,
                sha256: createHash("sha256").update(partial).digest("hex"),
              },
            ],
          }),
        )
      : file(partial),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher, now }),
  ).toMatchObject({
    published: false,
    partial: true,
    articles: 1,
    date,
    reason: expect.stringContaining("1/2"),
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
