import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  berlinPublicationDate,
  checkDailyPublication,
} from "../scripts/check-daily-publication.mjs";

const date = "2026-12-03";
const body = JSON.stringify({ date, articles: [{ id: "one" }, { id: "two" }] });
const entry = { date, sha256: createHash("sha256").update(body).digest("hex") };
const file = (text: string) =>
  Response.json({
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
it("does not report yesterday as today's publication or call generation", async () => {
  const fetcher = vi.fn(async () =>
    file(
      JSON.stringify({
        schemaVersion: 1,
        editions: [{ date: "2026-12-01", sha256: "old" }],
      }),
    ),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).toMatchObject({ published: false, date, latest: "2026-12-01" });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]).toEqual([
    "https://api.github.com/repos/Logic-syd/wordweave/contents/index.json?ref=daily-content",
    expect.objectContaining({ redirect: "error", credentials: "omit" }),
  ]);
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
