import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  syntheticFixture,
  reject,
  pass,
  eight,
  cardIssue,
  change,
  date,
} from "./fixtures/daily-recovery";
import { locateIssues } from "../scripts/daily-candidate";
import { editorialReviewSchema } from "../src/lib/daily-publication";
import { DailyModel } from "../scripts/daily-model";
import { inspectDaily, migrateDailyCopy } from "../scripts/inspect-daily";
import { runDaily } from "../scripts/prepare-daily";
import { replayDaily, planTargetedRepair } from "../scripts/daily-replay";
import { sourceForReplay } from "../scripts/daily-checkpoints";
import { readJournal, sha256 } from "../scripts/daily-journal";

let root: string;
let f: ReturnType<typeof syntheticFixture>;
const network = vi.fn(() => {
  throw Error("Unexpected network access in recovery");
});
function snapshot(path: string) {
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => [
      join(e.parentPath, e.name),
      sha256(readFileSync(join(e.parentPath, e.name), "utf8")),
    ])
    .sort();
}
beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", undefined);
  vi.stubGlobal("fetch", network);
  network.mockClear();
  root = mkdtempSync(join(tmpdir(), "synthetic-daily-recovery-"));
  f = syntheticFixture(root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
  expect(network).not.toHaveBeenCalled();
});
function migrate() {
  const target = join(root, "working");
  migrateDailyCopy(f, target, readJournal(join(f.work, "journal.json")).digest);
  return { ...f, work: target };
}

describe("synthetic recovery acceptance", { timeout: 60000 }, () => {
  it("R12/R16 retains the last reviewed candidates and all 31 attempts on two independent runner restores", async () => {
    const fingerprints = [
      f.article("1").failedChain(),
      f.article("2").failedChain(),
    ];
    const original = f.save(31);
    // Checkpoint insertion order conveys no parentage.
    original.checkpoints = Object.fromEntries(
      Object.entries(original.checkpoints).reverse(),
    );
    f.save(31);
    const before = snapshot(root);
    const access = vi.spyOn(DailyModel.prototype, "checkAccess");
    const request = vi.spyOn(DailyModel.prototype, "request");
    const review = vi.spyOn(DailyModel.prototype, "review");
    const checkpoint = vi.spyOn(DailyModel.prototype, "checkpoint");
    const publish = vi.fn();
    const inspected = inspectDaily(f);
    expect(snapshot(root)).toEqual(before);
    expect(inspected.budget).toMatchObject({
      attempts: 31,
      receiptCount: 31,
      inputCharacters: 562744,
      remainingAttempts: 19,
      authorizedRequests: 0,
      addedAttempts: 0,
    });
    expect(inspected.articles).toMatchObject(
      fingerprints.map((candidateFingerprint) => ({
        candidateFingerprint,
        reviewFingerprint: candidateFingerprint,
        status: "stalled",
        stalledReason: "repair-limit",
        round: 2,
        requiresIndependentReview: true,
      })),
    );
    expect(inspected.targets).toMatchObject([
      {
        slot: "1",
        level: "medium",
        keepLevels: ["low", "high"],
        parent: fingerprints[0],
        requiresNewReview: true,
      },
      {
        slot: "2",
        level: "high",
        keepLevels: ["low", "medium"],
        parent: fingerprints[1],
        requiresNewReview: true,
      },
    ]);
    expect(inspected.articles[0]).toMatchObject({
      unresolved: [
        {
          issue: cardIssue,
          levels: ["medium"],
          paragraphIds: ["p0023"],
          cards: [
            {
              level: "medium",
              text: "viewport size",
              termId: "c1_t1",
              segmentIndex: 0,
            },
          ],
        },
      ],
    });
    expect(inspected.articles[1]).toMatchObject({
      unresolved: [{ levels: ["high"], paragraphIds: eight, cards: [] }],
    });
    const working = migrate();
    expect(process.env.OPENAI_API_KEY).toBeUndefined();
    vi.stubEnv("OPENAI_API_KEY", "synthetic-unused-key");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    let source = working.work;
    for (const run of [1, 2]) {
      const work = join(root, "runner-" + run);
      mkdirSync(work);
      const prior = readFileSync(join(source, "journal.json"));
      writeFileSync(join(work, "journal.json"), prior);
      await expect(runDaily({ ...working, work, publish })).rejects.toThrow(
        /stalled/,
      );
      const file = join(work, "journal.json");
      expect(readFileSync(file)).toEqual(prior);
      const { journal } = readJournal(file);
      expect(journal).toMatchObject({
        date,
        version: 2,
        attempts: 31,
        inputCharacters: 562744,
        calls: original.calls,
        migratedFrom: inspected.journalSha256,
      });
      expect(journal.checkpoints).toEqual(original.checkpoints);
      if (journal.version !== 2) throw Error("Missing progress");
      for (const slot of ["1", "2"] as const) {
        expect(journal.progress[slot]).toMatchObject({
          status: "stalled",
          candidateFingerprint: fingerprints[Number(slot) - 1],
          reviews: [{}, {}, { result: { approved: false } }],
          revisions:
            slot === "2"
              ? [
                  { level: "high", contract: "revision-v4", kind: "editorial" },
                  {
                    level: "high",
                    contract: "revision-v3",
                    kind: "density",
                    changedPaths: eight.map(
                      (id) => "high.paragraphs." + id + ".segments.0.text",
                    ),
                  },
                ]
              : [
                  {
                    level: "low",
                    contract: "revision-v4",
                    changedPaths: ["low.paragraphs.p0001.segments.1.text"],
                  },
                  {
                    level: "medium",
                    contract: "revision-v4",
                    changedPaths: ["medium.paragraphs.p0002.segments.1.text"],
                  },
                ],
        });
      }
      expect(journal.progress[2]).toMatchObject({
        reviews: [
          {},
          { result: pass },
          {
            fingerprint: fingerprints[1],
            result: { approved: false, naturalness: 2, learningValue: 3 },
          },
        ],
        reviewFingerprint: fingerprints[1],
        requiresIndependentReview: true,
      });
      source = work;
    }
    expect(
      log.mock.calls.filter(([line]) =>
        String(line).includes('"addedAttempts":0'),
      ),
    ).toHaveLength(2);
    const usage = log.mock.calls
      .map(([s]) => String(s))
      .filter((s) => s.startsWith("[daily] run usage "));
    expect(
      usage.map((s) => JSON.parse(s.slice("[daily] run usage ".length))),
    ).toEqual(
      [1, 2].map(() => ({
        addedAttempts: 0,
        cumulativeAttempts: 31,
        inputCharacters: 562744,
        checkpointHits: Object.keys(original.checkpoints).length,
      })),
    );
    expect(publish).not.toHaveBeenCalled();
    for (const spy of [request, review, access])
      expect(spy).not.toHaveBeenCalled();
    expect(checkpoint.mock.calls.map(([key]) => key)).toEqual([
      "1.source",
      "2.source",
      "1.source",
      "2.source",
    ]);
    expect(snapshot(f.work).concat(snapshot(f.output)).sort()).toEqual(before);
  });

  it.each(["unchanged", "cycle", "repeated-issue"] as const)(
    "R10/R11 persists %s with the actual prior verdict",
    (reason) => {
      const a = f.article("1");
      const issue = "low p0001 合成问题";
      const initial = a.versions.low.content;
      const fp = a.fingerprint();
      a.review(reject(issue));
      a.revise(
        "low",
        issue,
        reason === "unchanged"
          ? structuredClone(initial)
          : change(initial, 0, "第一次。"),
      );
      if (reason === "cycle") {
        const again = "low p0001 合成第二次问题";
        a.review(reject(again));
        a.revise("low", again, initial);
      }
      if (reason === "repeated-issue")
        a.review(reject("LOW p0001  合成问题！"));
      f.save();
      const working = migrate();
      const { journal } = readJournal(join(working.work, "journal.json"));
      if (journal.version !== 2) throw Error("Missing progress");
      expect(journal.progress[1]).toMatchObject({
        status: "stalled",
        stalledReason: reason,
        requiresIndependentReview: true,
        candidateFingerprint:
          reason === "repeated-issue" ? a.fingerprint() : fp,
      });
      expect(inspectDaily(working).articles[0]).toEqual(journal.progress[1]);
      expect(journal.checkpoints).toEqual(f.journal.checkpoints);
    },
  );

  it("R13 scopes a strategy change to a pending card repair and the covering review", () => {
    const a = f.article("1");
    a.failedChain();
    f.save();
    const before = snapshot(root);
    const state = replayDaily({
      date,
      slot: "1",
      journal: f.journal,
      source: sourceForReplay(f.journal, f.output, date, "1"),
    });
    const old = planTargetedRepair(state.report, "medium", "card-sense-v1");
    const next = planTargetedRepair(state.report, "medium", "card-sense-v2");
    expect(next.repairKey).not.toBe(old.repairKey);
    expect(next).toMatchObject({
      parent: a.fingerprint(),
      requiresNewReview: true,
      authorizedRequests: 0,
    });
    expect(next.reusable).toEqual(old.reusable);
    expect(next.reusable).toEqual(
      expect.arrayContaining([
        "1.source",
        "1.low.polish-v1",
        "1.high.polish-v1",
        expect.stringMatching(/^1\.medium\.validated-/),
      ]),
    );
    expect(next.reusable.some((k) => k.includes(".review-"))).toBe(false);
    expect(() =>
      planTargetedRepair(state.report, "high", "card-sense-v2"),
    ).toThrow(/No pending/);
    expect(snapshot(root)).toEqual(before);
  });

  it("R14 links new parent-bound revisions and review contracts without borrowing approval", () => {
    const a = f.article("1");
    const issue = "high p0009 合成问题";
    a.review(reject(issue), 6);
    const prior = a.fingerprint();
    const key = a.revise(
      "high",
      issue,
      change(a.versions.high.content, 8, "改。"),
      5,
    );
    const final = a.review(pass, 6);
    f.save();
    expect(inspectDaily(f).articles[0]).toMatchObject({
      status: "approved",
      candidateFingerprint: a.fingerprint(),
      reviewStage: final,
      revisions: [{ parent: prior, stage: key, contract: "revision-v5" }],
    });
    f.journal.checkpoints[final] = reject(cardIssue);
    f.save();
    expect(inspectDaily(f).articles[0]).toMatchObject({
      status: "rejected",
      requiresIndependentReview: true,
    });
    f.journal.checkpoints["1.review-v4-" + prior] = pass;
    f.save();
    expect(() => inspectDaily(f)).toThrow(/Ambiguous/);
  });

  it("R16 selects an actual v5 policy re-review, never an earlier verdict by insertion order", () => {
    const a = f.article("1");
    const first = a.review(reject("medium p0023 没有词卡"), 4);
    const final = a.review(reject(cardIssue), 5);
    const checkpoints = f.journal.checkpoints;
    f.journal.checkpoints = Object.fromEntries(
      Object.entries(checkpoints).reverse(),
    );
    f.save();
    expect(inspectDaily(f).articles[0]).toMatchObject({
      reviewStage: final,
      status: "rejected",
      reviews: [{ stage: first }, { stage: final }],
    });
  });

  it.each([
    "missing",
    "corrupt",
    "wrong date",
    "unknown version",
    "source",
    "attribution",
    "chain",
    "contract",
    "receipt",
    "duplicate",
    "negative",
    "chunk",
    "missing draft",
    "old approval",
    "counter",
  ] as const)(
    "R16/R20 blocks %s before migration, generation or any feed writes",
    async (reason) => {
      const a = f.article("1");
      a.failedChain();
      f.save();
      const raw = join(f.work, "journal.json");
      const value = JSON.parse(readFileSync(raw, "utf8"));
      const saved = value.checkpoints;
      const key = Object.keys(saved).find((k) => k.includes(".revision-"))!;
      const options = { ...f };
      switch (reason) {
        case "missing":
          options.work = join(root, "empty-work");
          break;
        case "wrong date":
          options.date = "2026-12-27";
          break;
        case "unknown version":
          value.version = 3;
          break;
        case "source":
          saved["1.source"].markdown += " altered";
          break;
        case "attribution":
          saved["1.source"].attribution.author = "Changed";
          break;
        case "chain":
          delete saved[key];
          break;
        case "contract":
          saved["1.review-v99-" + "0".repeat(20)] = pass;
          break;
        case "receipt":
          value.calls.pop();
          break;
        case "duplicate":
          value.calls[1].id = value.calls[0].id;
          break;
        case "negative":
          value.inputCharacters = -1;
          break;
        case "chunk":
          delete saved[
            Object.keys(saved).find((k) => k.includes(".validated-"))!
          ];
          break;
        case "missing draft":
          delete saved["1.high.polish-v1"];
          break;
        case "old approval":
          saved["1.approved-v1-" + "0".repeat(20) + "-" + "0".repeat(12)] = {};
          break;
        case "counter":
          value.attempts = 0;
          break;
      }
      writeFileSync(
        raw,
        reason === "corrupt" ? "{broken" : JSON.stringify(value),
      );
      const before = snapshot(root);
      expect(() => inspectDaily(options)).toThrow();
      const target = join(root, "unauthorized-copy");
      expect(() =>
        migrateDailyCopy(options, target, sha256(readFileSync(raw, "utf8"))),
      ).toThrow();
      expect(existsSync(target)).toBe(false);
      const publish = vi.fn();
      await expect(runDaily({ ...options, publish })).rejects.toThrow();
      expect(publish).not.toHaveBeenCalled();
      expect(snapshot(root)).toEqual(before);
    },
  );

  it("R20 pins migration to the inspected bytes, seals the copy and forbids overwrites", async () => {
    f.article("1").failedChain();
    f.save();
    const digest = readJournal(join(f.work, "journal.json")).digest;
    expect(() =>
      migrateDailyCopy(f, join(root, "changed"), "0".repeat(64)),
    ).toThrow(/changed/);
    expect(() => migrateDailyCopy(f, join(f.output, "copy"), digest)).toThrow(
      /private directory/,
    );
    const working = migrate();
    expect(() => migrateDailyCopy(f, working.work, digest)).toThrow();
    const path = join(working.work, "journal.json");
    const copy = JSON.parse(readFileSync(path, "utf8"));
    copy.attempts = 0;
    copy.inputCharacters = 0;
    copy.calls = [];
    writeFileSync(path, JSON.stringify(copy));
    await expect(runDaily(working)).rejects.toThrow(/checksum/);
    expect(readJournal(join(f.work, "journal.json")).digest).toBe(digest);
  });
  it("does not let a forensic copy spend the remaining attempts on an interrupted review", async () => {
    f.article("1");
    f.save(31);
    const work = migrate();
    vi.stubEnv("OPENAI_API_KEY", "synthetic-unused-key");
    const before = snapshot(root);
    await expect(runDaily({ ...work, articleCount: 1 })).rejects.toThrow(
      /offline migration/,
    );
    const model = new DailyModel(work.work, { publication: { date } });
    await expect(
      model.review("synthetic", editorialReviewSchema, "synthetic", {}),
    ).rejects.toThrow(/offline migration/);
    expect(readJournal(join(work.work, "journal.json")).journal.attempts).toBe(
      31,
    );
    expect(snapshot(root)).toEqual(before);
  });

  it("R17 prevents a migrated approval from publishing or starting the untouched second slot", async () => {
    f.article("1").review(pass);
    f.save();
    const working = migrate();
    const before = snapshot(root);
    const publish = vi.fn();
    expect(inspectDaily(working)).toMatchObject({
      offlineOnly: true,
      articles: [{ status: "approved" }, { status: "not-started" }],
    });
    for (const articleCount of [1, 2] as const)
      await expect(
        runDaily({ ...working, articleCount, publish }),
      ).rejects.toThrow(/offline migration cannot generate or publish/);
    expect(publish).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it("locates exact card occurrences only, leaving missing level or paragraph information unresolved", () => {
    const article = f.article("1");
    const p = article.versions.medium.content.paragraphs[22];
    const card = p.segments[0];
    if (card.type !== "term") throw Error("No fixture term");
    p.segments.push({ ...card, text: "viewport", termId: "unrelated" });
    const [target, ambiguous, missing] = locateIssues(
      [cardIssue, "p0023 viewport size", "medium viewport size"],
      article.versions,
    );
    expect(target.cards).toHaveLength(1);
    expect(target.cards[0]).toMatchObject({
      text: "viewport size",
      termId: card.termId,
      segmentIndex: 0,
    });
    expect(ambiguous).toMatchObject({ levels: [], cards: [] });
    expect(missing).toMatchObject({ paragraphIds: [], cards: [] });
  });

  it("rejects a matching-looking review with an incomplete or out-of-order receipt", () => {
    f.article("1").review(pass);
    const last = f.journal.calls.at(-1)!;
    last.incomplete = true;
    f.save();
    expect(() => inspectDaily(f)).toThrow(/complete API receipt/);
    delete last.incomplete;
    f.journal.calls.unshift(f.journal.calls.pop()!);
    f.save();
    expect(() => inspectDaily(f)).toThrow(/receipt does not follow/);
  });
});
