import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { checkStagedDailyEdition } from "../scripts/daily-delivery";
import { verifyDailyPublication } from "../scripts/daily-verify";
import seed from "../src/content/daily-seed.json";
import { MAX_EDITION_BYTES } from "../src/lib/daily-publication";
import { makeEditionV2 } from "./fixtures/daily-publication-v2";

function serve(edition: { date: string; articles: unknown[] }) {
  const { date } = edition;
  const text = JSON.stringify(edition);
  const expectedSha256 = createHash("sha256").update(text).digest("hex");
  const index = JSON.stringify({
    schemaVersion: 1,
    editions: [{ date, sha256: expectedSha256 }],
  });
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    const bytes = String(url).includes("index.json") ? index : text;
    return Response.json({
      encoding: "base64",
      content: Buffer.from(bytes).toString("base64"),
    });
  });
  return { date, expectedSha256, fetcher, retryDelayMs: 0 };
}

it("rechecks the downloaded V1 edition after a transient GitHub error", async () => {
  const options = serve(seed[0]);
  options.fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await verifyDailyPublication(options)).toMatchObject({
    schemaVersion: 1,
    date: options.date,
  });
  expect(options.fetcher).toHaveBeenCalledTimes(3);
});

it("requires the pushed bytes even when a prior single article still matches the public index", async () => {
  const full = serve(seed[0]);
  const prior = serve({ ...seed[0], articles: seed[0].articles.slice(0, 1) });
  await expect(
    verifyDailyPublication({ ...prior, expectedSha256: full.expectedSha256 }),
  ).rejects.toThrow("does not match the pushed file");
  expect(prior.fetcher).toHaveBeenCalledTimes(6);
  for (const [url, init] of prior.fetcher.mock.calls) {
    expect(String(url)).toContain("/contents/");
    expect(init?.method ?? "GET").toBe("GET");
  }
});

it("fully validates downloaded V2 content even with a matching file checksum", async () => {
  const edition = await makeEditionV2("2026-12-10");
  expect(await verifyDailyPublication(serve(edition))).toMatchObject({
    schemaVersion: 2,
    date: edition.date,
  });
  const broken = structuredClone(edition);
  broken.articles[0].versions.medium.learningWords++;
  const options = serve(broken);
  await expect(verifyDailyPublication(options)).rejects.toThrow(/count/i);
  expect(options.fetcher).toHaveBeenCalledTimes(2);
});

it("rejects staged editions over the reader limit before any git write", () => {
  const directory = mkdtempSync(join(tmpdir(), "wordweave-stage-"));
  const date = seed[0].date;
  try {
    mkdirSync(join(directory, "editions"));
    writeFileSync(
      join(directory, "editions", `${date}.json`),
      Buffer.alloc(MAX_EDITION_BYTES + 1),
    );
    expect(() => checkStagedDailyEdition(directory, date)).toThrow(
      "size limit",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
