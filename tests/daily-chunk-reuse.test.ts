import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  date,
  syntheticFixture,
  pass,
  response,
} from "./fixtures/daily-recovery";
import { phrases } from "./fixtures/daily-phrases";
import {
  readJournal,
  serializeJournal,
  sha256,
  compactMode,
} from "../scripts/daily-journal";
import { inspectDaily, verifyJournal } from "../scripts/inspect-daily";
import { releasePrepared } from "../scripts/daily-release";
import { runDaily } from "../scripts/prepare-daily";
import { chunkBlocks, parseSource } from "../src/lib/markdown";
import { reuseDailyChunks } from "../scripts/daily-chunk-reuse";

// Synthetic carrier for the Jan 1 incident. The parenthetical is the sole
// source edit, in the fourth of five compact translation requests.
const note = " (Note that this is on a logarithmic scale.)";
const group = (i: number) =>
  [0, 1, 2].map((n) => phrases[(i + n) % phrases.length]);
const original = Array.from(
  { length: 43 },
  (_, i) =>
    "Before releasing infrastructure report " +
    (i + 1) +
    ", engineers checked " +
    group(i)
      .map(([term]) => term)
      .join(", ") +
    " and recorded their observations in the comprehensive publication for the international engineering department to verify independently." +
    (i === 32 ? note : ""),
).join("\n\n");
const updated = original.replace(note, "");
const model = "synthetic-only";
const root = mkdtempSync(join(tmpdir(), "daily-prefix-"));
const f = syntheticFixture(root);
const path = join(f.work, "journal.json");
const network = vi.fn<typeof fetch>();
let serial = 0;
let saved: string;
let nextOutput: string, nextWork: string;
function supply(source: string, start: number, approved: boolean) {
  for (const blocks of chunkBlocks(parseSource(source), 2400).slice(start)) {
    network.mockResolvedValueOnce(
      response(
        {
          title: "合成测试，禁止发布",
          paragraphs: blocks.map(({ id }) => {
            const i = Number(id.slice(1)) - 1;
            return {
              id,
              chinese: `发布第 ${i + 1} 版前，工程师检查了${group(i)
                .map(([, m]) => m)
                .join("、")}，并将观察结果写入最终报告，供团队核查。`,
              candidates: group(i).map(([text, anchor]) => ({
                text,
                anchor,
                pos: "noun",
                sentence: "wws_" + id + "_0",
              })),
            };
          }),
        },
        ++serial,
      ),
    );
  }
  network.mockResolvedValueOnce(
    response(
      approved
        ? pass
        : {
            ...pass,
            approved: false,
            learningValue: 3,
            issues: [
              {
                basis: "source",
                term: null,
                reason: "原文缺图",
                locations: [
                  {
                    kind: "source_missing",
                    field: null,
                    target: "S.p0033",
                    references: ["S.p0034"],
                  },
                ],
              },
            ],
          },
      ++serial,
    ),
  );
}
function update(feed: string, markdown: string, author?: string) {
  const file = join(feed, "sources", date + ".json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  const article = data.tech;
  article.markdown = markdown;
  if (author) article.attribution.author = author;
  article.sha256 = sha256(JSON.stringify([article.attribution, markdown]));
  writeFileSync(file, JSON.stringify(data));
}
function options() {
  return {
    date,
    model,
    slot: "1" as const,
    work: f.work,
    output: f.output,
    nextWork,
    nextOutput,
    expectedDigest: sha256(readFileSync(path, "utf8")),
  };
}
function prepare(work: string, output: string, start = false) {
  return runDaily({
    date,
    work,
    output,
    start,
    prepareOnly: true,
    articleCount: 1,
    reviewProtocol: compactMode,
  });
}
function mocks() {
  vi.stubGlobal(
    "fetch",
    network
      .mockReset()
      .mockRejectedValue(new Error("No unmocked requests allowed")),
  );
  vi.stubEnv("OPENAI_API_KEY", "synthetic-mock-key-no-network");
  vi.stubEnv("DAILY_OPENAI_MODEL", model);
  vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", "synthetic-review");
  vi.stubEnv("DAILY_OPENAI_BASE_URL", "https://api.openai.com/v1");
}
function clear() {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
}
beforeAll(async () => {
  mocks();
  try {
    update(f.output, original);
    supply(original, 0, false);
    await expect(prepare(f.work, f.output, true)).rejects.toThrow(
      "source-review",
    );
    saved = readFileSync(path, "utf8");
  } finally {
    clear();
  }
}, 60000);
afterAll(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => {
  mocks();
  writeFileSync(path, saved);
  const dir = mkdtempSync(join(root, "case-"));
  nextOutput = join(dir, "feed");
  nextWork = join(dir, "work");
  cpSync(f.output, nextOutput, { recursive: true });
  update(nextOutput, updated);
});
afterEach(clear);
it("Q78 reuses only three unchanged compact chunks, retains every charge and demands a fresh review", async () => {
  const prior = readJournal(path).journal;
  expect(reuseDailyChunks(options())).toMatchObject({
    reused: 3,
    remaining: 2,
  });
  expect(network).not.toHaveBeenCalled();
  const next = { date, output: nextOutput, work: nextWork };
  const copy = readJournal(join(nextWork, "journal.json")).journal;
  expect(copy.attempts).toEqual(prior.attempts);
  expect(copy.inputCharacters).toBe(prior.inputCharacters);
  expect(copy.calls).toEqual(
    prior.calls.map((c) => ({ ...c, stage: expect.any(String) })),
  );
  expect(
    Object.keys(copy.checkpoints).filter((k) => k.includes("review")),
  ).toEqual([]);
  expect(inspectDaily(next).articles[0].status).toBe("incomplete");
  expect(releasePrepared(next)).toBe(0);
  supply(updated, 3, true);
  await prepare(nextWork, nextOutput);
  expect(network).toHaveBeenCalledTimes(3);
  expect(inspectDaily(next).articles[0].status).toBe("approved");
  expect(releasePrepared(next)).toBe(1);
  expect(readFileSync(path, "utf8")).toEqual(saved);
  expect(() => reuseDailyChunks(options())).toThrow();
}, 60000);
it("Q78 invalidates the preceding chunk if its next-context excerpt changes", () => {
  update(nextOutput, updated.replace("report 28,", "report 108,"));
  expect(reuseDailyChunks(options())).toMatchObject({ reused: 2 });
  expect(network).not.toHaveBeenCalled();
});
it("Q78 refuses changed authorship, a different model, an identical source, or existing destinations", () => {
  expect(() => reuseDailyChunks({ ...options(), model: "other" })).toThrow();
  expect(() => reuseDailyChunks({ ...options(), nextWork: f.work })).toThrow();
  update(nextOutput, original);
  expect(() => reuseDailyChunks(options())).toThrow();
  update(nextOutput, updated, "Another author");
  expect(() => reuseDailyChunks(options())).toThrow();
  expect(readFileSync(path, "utf8")).toEqual(saved);
  expect(existsSync(nextWork)).toBe(false);
});
it("Q78 refuses damaged or uncertain ledgers and never resets an attempt", () => {
  const j = readJournal(path).journal;
  j.attempts++;
  writeFileSync(path, JSON.stringify(j));
  expect(() => reuseDailyChunks(options())).toThrow();
  writeFileSync(path, serializeJournal(j));
  expect(() => reuseDailyChunks(options())).toThrow();
  expect(existsSync(nextWork)).toBe(false);
});
it("Q78 will not continue the migrated prefix with another model", async () => {
  reuseDailyChunks(options());
  vi.stubEnv("DAILY_OPENAI_MODEL", "changed-after-migration");
  await expect(prepare(nextWork, nextOutput)).rejects.toThrow();
  expect(network).not.toHaveBeenCalled();
});
it("Q78 refuses a stale digest or a retired receipt substituted for a live checkpoint", () => {
  expect(() =>
    reuseDailyChunks({ ...options(), expectedDigest: "0".repeat(64) }),
  ).toThrow();
  expect(existsSync(nextWork)).toBe(false);
  reuseDailyChunks(options());
  const copy = readJournal(join(nextWork, "journal.json")).journal;
  const retired = copy.calls.find((c) => c.stage.startsWith("retired-v1-"))!;
  copy.checkpoints[retired.stage] = true;
  expect(() => verifyJournal(copy, date)).toThrow(/Unsupported/);
  delete copy.checkpoints[retired.stage];
  copy.calls.pop();
  expect(() => verifyJournal(copy, date)).toThrow(/archived/);
});
