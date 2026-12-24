import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import seed from "../src/content/daily-seed.json";
import {
  berlinPublicationDate,
  activeDailyGeneration,
  checkDailyPublication,
} from "../scripts/check-daily-publication.mjs";

const date = "2026-12-03";
const now = new Date("2026-12-03T13:02:00Z");
const file = (text: string) =>
  Response.json({
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
const [first, second] = seed[0].articles.map((article, i) => ({
  ...article,
  id: `sample-daily-${date}-${i + 1}`,
}));
function feed(articles: unknown[], editionDate = date) {
  const body = JSON.stringify({ ...seed[0], date: editionDate, articles });
  const entry = {
    date,
    sha256: createHash("sha256").update(body).digest("hex"),
  };
  return vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(JSON.stringify({ schemaVersion: 1, editions: [entry] }))
      : file(body),
  );
}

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
it("accepts reviewed historical articles in either order and checks hash and date", async () => {
  const fetcher = feed([second, first]);
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).toMatchObject({ published: true, date, articles: 2 });
  const index = await fetcher("index.json");
  fetcher.mockResolvedValueOnce(index).mockResolvedValueOnce(file("{}"));
  await expect(
    checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).rejects.toThrow("checksum");
  await expect(
    checkDailyPublication({
      date,
      token: "",
      fetcher: feed([first, second], "2026-12-02"),
    }),
  ).rejects.toThrow("different date");
});

it.each([first.id, "sample-daily-2026-12-02-2", `sample-daily-${date}-3`])(
  "rejects a checksum-valid edition with duplicate or wrong ID %s",
  async (id) => {
    const fetcher = feed([first, { ...second, id }]);
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("article ID");
  },
);

it.each(["low", "medium", "high"])(
  "rejects a missing %s version despite a matching hash",
  async (level) => {
    const versions = { ...second.versions, [level]: undefined };
    const fetcher = feed([first, { ...second, versions }]);
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("three levels");
  },
);

it.each([
  { approved: false },
  { issues: ["Unresolved issue"] },
  { fidelity: 3 },
  { naturalness: 3 },
  { learningValue: 3 },
  { fidelity: "5" },
])("rejects a non-passing review %j", async (changes) => {
  const review = {
    ...first.review,
    result: { ...first.review.result, ...changes },
  };
  const fetcher = feed([{ ...first, review }, second]);
  await expect(
    checkDailyPublication({ date, token: "", fetcher }),
  ).rejects.toThrow("passing editorial review");
});

it("requires a review receipt, level receipts and nonempty content", async () => {
  const { review, versions } = second;
  for (const changes of [
    { review: { ...review, processing: undefined } },
    {
      versions: {
        ...versions,
        high: { ...versions.high, processing: { completionIds: [] } },
      },
    },
    {
      versions: {
        ...versions,
        low: { ...versions.low, content: { paragraphs: [] } },
      },
    },
  ]) {
    const fetcher = feed([first, { ...second, ...changes }]);
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("incomplete");
  }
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
  const fetcher = feed([second]);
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
