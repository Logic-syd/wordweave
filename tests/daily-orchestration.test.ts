import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  syntheticFixture,
  change,
  reject,
  pass,
  response,
  date,
} from "./fixtures/daily-recovery";
import {
  validateDailyAppend,
  validateDailyEdition,
  validateDailyLearningVersion,
  publicationLevels,
} from "../src/lib/daily-publication";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";
import { DailyModel } from "../scripts/daily-model";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import { runDaily } from "../scripts/prepare-daily";
import { inspectDaily } from "../scripts/inspect-daily";
import {
  asWorkingJournal,
  readJournal,
  serializeJournal,
  sha256,
} from "../scripts/daily-journal";

let root: string;
let f: ReturnType<typeof syntheticFixture>;
let index: string, edition: string, file: string;
const network = vi.fn<typeof fetch>();
const publish = vi.fn();
function persist() {
  const raw = f.save();
  writeFileSync(file, serializeJournal(asWorkingJournal(raw, date)));
}
function contents(path: string) {
  return readFileSync(path, "utf8");
}
function published() {
  expect(JSON.parse(contents(index)).editions).toEqual([
    { date, sha256: sha256(contents(edition)) },
  ]);
  return validateDailyEdition(JSON.parse(contents(edition)));
}
function current() {
  const { journal } = readJournal(file);
  if (journal.version !== 2) throw Error("No saved progress");
  return journal;
}

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic-mock-key-no-network");
  vi.stubEnv("DAILY_OPENAI_MODEL", "synthetic-test");
  vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", "synthetic-review");
  vi.stubEnv("DAILY_OPENAI_BASE_URL", "https://api.openai.com/v1");
  network
    .mockReset()
    .mockRejectedValue(new Error("No unmocked requests allowed"));
  publish.mockClear();
  vi.stubGlobal("fetch", network);
  root = mkdtempSync(join(tmpdir(), "synthetic-daily-integration-"));
  f = syntheticFixture(root);
  index = join(f.output, "index.json");
  edition = join(f.output, "editions", date + ".json");
  file = join(f.work, "journal.json");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

describe(
  "synthetic orchestration, temporary files only",
  { timeout: 60000 },
  () => {
    it("permits a verified first start with a synthetic feed, three polished levels and one independent review", async () => {
      const a = f.article("1");
      const chunks = Object.entries(f.journal.checkpoints)
        .filter(([k]) => k.includes(".validated-"))
        .map(([, v]) => v);
      const replies = [
        ...chunks,
        ...(["medium", "low", "high"] as const).map((level) => ({
          paragraphs: a.versions[level].content.paragraphs,
        })),
        pass,
      ];
      for (const [index, reply] of replies.entries())
        network.mockResolvedValueOnce(response(reply, index + 1));
      vi.stubEnv("LLM_CHUNK_CONCURRENCY", "1");
      vi.stubEnv("LLM_MAX_REFUSAL_CALLS", "0");
      class LocalModel extends DailyModel {
        override async checkAccess(): Promise<void> {
          throw Error("The offline core must not check credentials");
        }
      }
      await runDaily({
        ...f,
        articleCount: 1,
        start: true,
        Model: LocalModel,
        publish,
      });
      const written = published().articles[0];
      const ledger = current();
      expect(ledger.date).toBe(date);
      expect(ledger.attempts).toBe(replies.length);
      expect(written.review.result).toEqual(pass);
      expect(ledger.calls.at(-1)?.stage).toBe(
        "1.review-v7-" +
          dailyVersionsFingerprint(written.sourceText, written.versions),
      );
      expect(ledger.calls.filter((c) => c.stage === "1.medium")).toHaveLength(
        chunks.length,
      );
      expect(network).toHaveBeenCalledTimes(replies.length);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(inspectDaily(f).articles[0]).toMatchObject({
        status: "published",
      });
    });

    it("R17 preserves a verified partial edition through the other article's failure and retry", async () => {
      const first = f.article("1");
      first.review(pass);
      f.article("2").failedChain();
      persist();
      for (let i = 0; i < 2; i++) {
        const before = i
          ? { index: contents(index), edition: contents(edition) }
          : undefined;
        await expect(runDaily({ ...f, publish })).rejects.toThrow(
          /1\/2 approved/,
        );
        const ready = published();
        expect(ready.articles.map((a) => a.id)).toEqual([
          `sample-daily-${date}-1`,
        ]);
        expect(ready.articles[0].attribution).toEqual(first.source.attribution);
        expect(ready.articles[0].review.result).toEqual(pass);
        if (before)
          expect({
            index: contents(index),
            edition: contents(edition),
          }).toEqual(before);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(network).not.toHaveBeenCalled();
      }
      const original = contents(index);
      writeFileSync(edition, contents(edition) + " ");
      await expect(runDaily({ ...f, publish })).rejects.toThrow(/checksum/);
      expect(contents(index)).toBe(original);
      expect(publish).toHaveBeenCalledTimes(1);
    });

    it("R17 appends a separately approved article once, preserving IDs, publication time and exact first article", async () => {
      f.article("1").review(pass);
      f.article("2").review(pass);
      persist();
      await runDaily({ ...f, articleCount: 1, publish });
      const before = published();
      expect(before.articles).toHaveLength(1);
      await runDaily({ ...f, publish });
      const complete = validateDailyAppend(before, published());
      expect(complete.articles).toHaveLength(2);
      expect(complete.publishedAt).toBe(before.publishedAt);
      expect(complete.articles[0]).toEqual(before.articles[0]);
      const hash = sha256(contents(edition));
      await runDaily({ ...f, publish });
      expect(sha256(contents(edition))).toBe(hash);
      expect(publish).toHaveBeenCalledTimes(2);
      expect(network).not.toHaveBeenCalled();
    });

    it("R18 resumes the last candidate and requires a distinct, exact, passing verdict after applying a mock patch", async () => {
      const a = f.article("1");
      const prior = a.fingerprint(),
        failed = a.review(reject("medium p0009 合成问题"));
      const replacement = change(
        a.versions.medium.content,
        8,
        "修改后的合成测试。",
      );
      persist();
      const before = current();
      const original = contents(index);
      network
        .mockResolvedValueOnce(
          response({ paragraphs: [replacement.paragraphs[8]], terms: [] }, 1),
        )
        .mockImplementationOnce(async (_url, init) => {
          expect(existsSync(edition)).toBe(false);
          expect(contents(index)).toBe(original);
          const body = JSON.parse(String(init?.body));
          expect(body.model).toBe("synthetic-review");
          expect(body.messages[1].content).toContain("修改后的合成测试");
          expect(current().progress[1]).toMatchObject({
            status: "pending-review",
            lastReviewFingerprint: prior,
            requiresIndependentReview: true,
          });
          return response(pass, 2);
        });
      await runDaily({ ...f, articleCount: 1, publish });
      const result = published().articles[0];
      const after = current();
      const final = dailyVersionsFingerprint(
        result.sourceText,
        result.versions,
      );
      expect(final).not.toBe(prior);
      expect(result.versions.low.content).toEqual(a.versions.low.content);
      expect(result.versions.high.content).toEqual(a.versions.high.content);
      expect(result.review.processing.completionIds).toEqual([
        "synthetic-new-2",
      ]);
      expect(result.review.result).toEqual(pass);
      expect(result.versions.medium.processing.completionIds).toEqual([
        "synthetic-new-1",
      ]);
      expect(after.checkpoints[failed]).toEqual(before.checkpoints[failed]);
      expect(after.checkpoints["1.review-v7-" + final]).toEqual(pass);
      expect(after.attempts).toBe(before.attempts + 2);
      expect(after.calls.slice(0, -2)).toEqual(before.calls);
      expect(after.progress[1]).toMatchObject({
        status: "approved",
        candidateFingerprint: final,
        reviewFingerprint: final,
        revisions: [
          {
            parent: prior,
            fingerprint: final,
            contract: "revision-v6",
            level: "medium",
            receiptIds: ["synthetic-new-1"],
          },
        ],
      });
      expect(
        hasDistinctDailyRetention(
          publicationLevels.map((level) =>
            validateDailyLearningVersion(
              result.versions[level].content,
              result.sourceText,
            ),
          ),
        ),
      ).toBe(true);
      expect(network).toHaveBeenCalledTimes(2);
      expect(publish).toHaveBeenCalledTimes(1);
    });

    it("resumes a revision interrupted before independent review with exactly one mock review", async () => {
      const a = f.article("1");
      const issue = "high p0009 合成问题";
      a.review(reject(issue), 6);
      a.revise("high", issue, change(a.versions.high.content, 8, "末稿。"), 5);
      persist();
      const old = current();
      const review = vi.spyOn(DailyModel.prototype, "review");
      const request = vi.spyOn(DailyModel.prototype, "request");
      network.mockResolvedValueOnce(response(pass));
      await runDaily({ ...f, articleCount: 1, publish });
      expect(review).toHaveBeenCalledTimes(1);
      expect(review.mock.calls[0][0]).toBe("1.review-v7-" + a.fingerprint());
      expect(request).not.toHaveBeenCalled();
      expect(current().attempts).toBe(old.attempts + 1);
      expect(published().articles[0].versions.high.content).toEqual(
        a.versions.high.content,
      );
      expect(network).toHaveBeenCalledTimes(1);
    });

    it.each(["identical", "filtered"] as const)(
      "R10 stops a %s patch and never buys a second repair or another review",
      async (kind) => {
        const a = f.article("1");
        a.review(reject("medium p0009 合成问题"));
        persist();
        const before = current(),
          initialIndex = contents(index);
        network.mockResolvedValueOnce(
          response({
            paragraphs: [
              a.versions.medium.content.paragraphs[
                kind === "identical" ? 8 : 9
              ],
            ],
            terms: [],
          }),
        );
        for (let count = 0; count < 2; count++) {
          await expect(
            runDaily({ ...f, articleCount: 1, publish }),
          ).rejects.toThrow(/stalled.*unchanged/);
          expect(current().progress[1]).toMatchObject({
            status: "stalled",
            stalledReason: "unchanged",
            candidateFingerprint: a.fingerprint(),
          });
          expect(current().attempts).toBe(before.attempts + 1);
          expect(contents(index)).toBe(initialIndex);
          expect(existsSync(edition)).toBe(false);
          expect(network).toHaveBeenCalledTimes(1);
          expect(publish).not.toHaveBeenCalled();
        }
      },
    );

    it("ends a repeated mock rejection after one revision and retains the blocking review", async () => {
      const a = f.article("1");
      const outcome = reject("medium p0009 同一问题");
      a.review(outcome);
      const replacement = change(
        a.versions.medium.content,
        8,
        "发生改变但未解决。",
      );
      persist();
      network
        .mockResolvedValueOnce(
          response({ paragraphs: [replacement.paragraphs[8]], terms: [] }, 1),
        )
        .mockResolvedValueOnce(response(outcome, 2));
      await expect(
        runDaily({ ...f, articleCount: 1, publish }),
      ).rejects.toThrow(/repeated-issue/);
      const status = inspectDaily(f).articles[0];
      expect(status).toMatchObject({
        status: "stalled",
        stalledReason: "repeated-issue",
        reviews: [
          { result: outcome },
          { result: outcome, receiptId: "synthetic-new-2" },
        ],
      });
      expect(network).toHaveBeenCalledTimes(2);
      expect(publish).not.toHaveBeenCalled();
    });
    it("reassembles the final validated chunks after a crash without translating or downloading anything", async () => {
      f.article("1");
      const saved = f.journal.checkpoints;
      const base = saved["1.medium"];
      for (const k of Object.keys(saved))
        if (
          !k.includes(".validated-") &&
          !k.endsWith(".chunk-size") &&
          !k.endsWith(".source")
        )
          delete saved[k];
      f.journal.calls = f.journal.calls.filter((c) => c.stage === "1.medium");
      persist();
      const before = current();
      const request = vi
        .spyOn(DailyModel.prototype, "request")
        .mockRejectedValue(new Error("synthetic stop after reassembly"));
      await expect(
        runDaily({ ...f, articleCount: 1, publish }),
      ).rejects.toThrow(/synthetic stop/);
      expect(new Set(request.mock.calls.map(([stage]) => stage))).toEqual(
        new Set(["1.medium.polish"]),
      );
      expect(current().checkpoints["1.medium"]).toEqual(base);
      expect(current().calls).toEqual(before.calls);
      expect(current().attempts).toBe(before.attempts);
      for (const key of Object.keys(saved))
        expect(current().checkpoints[key]).toEqual(saved[key]);
      expect(network).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it("does not start a zero ledger by default, or even explicitly when a partial edition exists", async () => {
      await expect(runDaily({ ...f, publish })).rejects.toThrow(
        /Missing daily journal/,
      );
      expect(existsSync(file)).toBe(false);
      f.article("1").review(pass);
      persist();
      await runDaily({ ...f, articleCount: 1, publish });
      const before = contents(edition);
      const empty = join(root, "different-work-dir");
      await expect(
        runDaily({ ...f, work: empty, start: true, publish }),
      ).rejects.toThrow(/Missing daily journal/);
      expect(existsSync(empty)).toBe(false);
      expect(contents(edition)).toBe(before);
      expect(network).not.toHaveBeenCalled();
    });

    it("stops a previously published receipt from being attached to changed content", async () => {
      f.article("1").review(pass);
      persist();
      await runDaily({ ...f, articleCount: 1, publish });
      const old = published();
      const changed = structuredClone(old);
      changed.articles[0].versions.high.content.terms[0].explanation += " 后改";
      const bytes = JSON.stringify(changed);
      writeFileSync(edition, bytes);
      writeFileSync(
        index,
        JSON.stringify({
          schemaVersion: 1,
          editions: [{ date, sha256: sha256(bytes) }],
        }),
      );
      await expect(runDaily({ ...f, publish })).rejects.toThrow(
        /differs from the saved approval/,
      );
      expect(contents(edition)).toBe(bytes);
      expect(network).not.toHaveBeenCalled();
      expect(publish).toHaveBeenCalledTimes(1);
    });
  },
);
