import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  berlinPublicationDate,
  activeDailyGeneration,
  checkDailyPublication,
} from "../scripts/check-daily-publication.mjs";

const date = "2026-12-03";
const now = new Date("2026-12-03T13:02:00Z");
const articles = [{ id: "one" }, { id: "two" }];
const file = (text: string) =>
  Response.json({
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
function manifest(text: string, schemaVersion = 1) {
  const sha256 = createHash("sha256").update(text).digest("hex");
  return file(JSON.stringify({ schemaVersion, editions: [{ date, sha256 }] }));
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

it.each([1, 2])(
  "accepts edition V%i under a V1 manifest and verifies the exact bytes",
  async (schemaVersion) => {
    const body = JSON.stringify({ schemaVersion, date, articles });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(manifest(body))
      .mockResolvedValueOnce(file(body))
      .mockResolvedValueOnce(manifest(body))
      .mockResolvedValueOnce(file(body + " "));
    expect(
      await checkDailyPublication({ date, token: "fixture-key", fetcher }),
    ).toMatchObject({ published: true, date, articles: 2 });
    await expect(
      checkDailyPublication({ date, token: "fixture-key", fetcher }),
    ).rejects.toThrow("checksum");
  },
);

it.each([undefined, "2", 3])(
  "rejects edition schema version %s even with a valid checksum",
  async (schemaVersion) => {
    const body = JSON.stringify({ schemaVersion, date, articles });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(manifest(body))
      .mockResolvedValueOnce(file(body));
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("schema version");
  },
);

it("keeps the index format at V1", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(manifest("{}", 2));
  await expect(
    checkDailyPublication({ date, token: "", fetcher }),
  ).rejects.toThrow("Invalid daily index");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  { date: "2026-12-02", articles },
  { date, articles: [] },
  { date, articles: [...articles, { id: "three" }] },
])(
  "rejects V2 editions with an invalid date or article count ($date, $articles.length)",
  async (edition) => {
    const body = JSON.stringify({ schemaVersion: 2, ...edition });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(manifest(body))
      .mockResolvedValueOnce(file(body));
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("incomplete or has a different date");
  },
);

it("checks a large single-article edition through the fixed GitHub API endpoint", async () => {
  const body = JSON.stringify({
    schemaVersion: 2,
    date,
    articles: [{ id: "one", text: "语境".repeat(180000) }],
  });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(manifest(body))
    .mockResolvedValueOnce(
      Response.json({
        encoding: "none",
        content: "",
        size: Buffer.byteLength(body),
        download_url: "https://example.invalid/edition",
      }),
    )
    .mockResolvedValueOnce(new Response(body));
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).toMatchObject({ published: true, date, articles: 1 });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({
    Accept: "application/vnd.github.object+json",
  });
  expect(fetcher.mock.calls[2]).toEqual([
    `https://api.github.com/repos/Logic-syd/wordweave/contents/editions/${date}.json?ref=daily-content`,
    expect.objectContaining({
      redirect: "error",
      credentials: "omit",
      headers: expect.objectContaining({
        Accept: "application/vnd.github.raw+json",
      }),
    }),
  ]);
});

it.each([1024 * 1024 + 1, 3 * 1024 * 1024 + 1])(
  "rejects an oversized edition even if GitHub reports %i bytes",
  async (size) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(manifest("{}"))
      .mockResolvedValueOnce(Response.json({ encoding: "none", size }))
      .mockResolvedValueOnce(new Response(new Uint8Array(3 * 1024 * 1024 + 1)));
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("size limit");
    expect(fetcher).toHaveBeenCalledTimes(size > 3 * 1024 * 1024 ? 2 : 3);
  },
);

it("uses the Berlin day across midnight and rejects impossible requested dates", async () => {
  expect(berlinPublicationDate(new Date("2026-12-02T23:30:00Z"))).toBe(date);
  const fetcher = vi.fn();
  await expect(
    checkDailyPublication({ date: "2026-02-31", token: "", fetcher }),
  ).rejects.toThrow("Invalid publication date");
  expect(fetcher).not.toHaveBeenCalled();
});
