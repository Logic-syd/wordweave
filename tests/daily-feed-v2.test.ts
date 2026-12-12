import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import seed from "../src/content/daily-seed.json";
import { loadDailyEdition, loadPublishedSample } from "../src/lib/daily-feed";
import { DAILY_FEED } from "../src/lib/daily-publication";
import { getPublishedSample } from "../src/lib/published-catalog";
import { makeEditionV2 } from "./fixtures/daily-publication-v2";

function serve(date: string, value: unknown, badHash = false) {
  const text = JSON.stringify(value);
  const sha256 = badHash
    ? "0".repeat(64)
    : createHash("sha256").update(text).digest("hex");
  const fetch = vi.fn(async (url: string) => {
    if (url === `${DAILY_FEED}/index.json`)
      return Response.json({ schemaVersion: 1, editions: [{ date, sha256 }] });
    if (url === `${DAILY_FEED}/editions/${date}.json`)
      return new Response(text);
    throw new Error("Unexpected URL");
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("daily feed without browser storage", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("indexedDB", undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses a V1 manifest for V2 and opens the permanent URL from memory", async () => {
    const date = "2026-12-10";
    const edition = await makeEditionV2(date);
    const fetch = serve(date, edition);
    expect(await loadDailyEdition(date)).toMatchObject({
      schemaVersion: 2,
      date,
    });
    const { id } = edition.articles[0];
    expect((await loadPublishedSample(id)).publication?.date).toBe(date);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("rejects integrity failures, wrong-date payloads and unknown versions before registration", async () => {
    const date = "2026-12-04";
    const edition = await makeEditionV2(date);
    const fallback = { schemaVersion: 1, date: seed[0].date };
    serve(date, edition, true);
    expect(await loadDailyEdition(date)).toMatchObject(fallback);
    serve("2026-12-05", edition);
    expect(await loadDailyEdition("2026-12-05")).toMatchObject(fallback);
    serve(date, { ...edition, schemaVersion: 3 });
    expect(await loadDailyEdition(date)).toMatchObject(fallback);
    expect(getPublishedSample(edition.articles[0].id)).toBeNull();
  });

  it("does not fetch an issue before its publication date", async () => {
    const fetch = serve("2026-12-11", {});
    expect((await loadDailyEdition("2026-12-01"))?.date).toBe(seed[0].date);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
