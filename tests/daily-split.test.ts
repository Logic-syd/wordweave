import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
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
  pass,
  reject,
  syntheticFixture,
  response,
} from "./fixtures/daily-recovery";
import { phrases } from "./fixtures/daily-phrases";
import { runDaily } from "../scripts/prepare-daily";
import { inspectDaily, verifyJournal } from "../scripts/inspect-daily";
import { releasePrepared } from "../scripts/daily-release";
import { stageDailyEdition } from "../scripts/daily-staging";
import { revisionForLevel } from "../scripts/daily-candidate";
import { dailyRevisionStage } from "../scripts/daily-revision";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import {
  asWorkingJournal,
  readJournal,
  receiptFor,
  serializeJournal,
  sha256,
} from "../scripts/daily-journal";
import { readPublishedDay } from "../scripts/daily-checkpoints";
import {
  publicationLevels,
  validateDailyLearningVersion,
  type DailyArticle,
} from "../src/lib/daily-publication";
import { chunkBlocks, parseSource } from "../src/lib/markdown";
import type { Generation } from "../src/lib/schemas";

const before = new Date("2026-12-25T22:59:59Z");
const midnight = new Date("2026-12-25T23:00:00Z");
const network = vi.fn<typeof fetch>();
let f: ReturnType<typeof syntheticFixture>;
let ledger: string, index: string, edition: string;
let rows: ReturnType<typeof fixture>[];
let serial: number;
function fixture(section: "tech" | "general", recovery?: "sense" | "density") {
  const plan = JSON.parse(readFileSync(f.sourcePath, "utf8"));
  const groups = Array.from({ length: 40 }, (_, i) =>
    Array.from({ length: 3 }, (_, n) => phrases[(i + n) % phrases.length]),
  );
  if (recovery === "sense") groups[0][0] = ["viewport size", "视口"];
  const refill = (i: number) => recovery === "density" && i === 34;
  const markdown = groups
    .map(
      (group, i) =>
        `Before releasing ${section} report ${i + 1}, the engineers checked ${group.map(([term]) => term).join(", ")} and recorded their observations in the final report for the entire testing team to verify.` +
        (refill(i) ? " Engineers document every result." : ""),
    )
    .join("\n\n");
  const source = plan[section];
  source.markdown = markdown;
  source.sha256 = sha256(JSON.stringify([source.attribution, markdown]));
  writeFileSync(f.sourcePath, JSON.stringify(plan));
  return chunkBlocks(parseSource(markdown), 2400).map((chunk) => ({
    title: "合成测试，禁止发布",
    paragraphs: chunk.map(({ id }) => {
      const i = Number(id.slice(1)) - 1;
      const group = groups[i];
      const chinese = `发布第 ${i + 1} 版前，工程师检查了${group.map(([, meaning]) => meaning).join("、")}，并将观察结果写入最终报告，供团队核查。`;
      const candidates = recovery === "density" ? group.slice(0, 1) : group;
      return {
        id,
        chinese: chinese + (refill(i) ? "工程师记录每项结果。" : ""),
        candidates: candidates.map(([text, anchor]) => ({
          text,
          anchor,
          lemma: text,
          explanation: anchor,
          category: "technical",
          partOfSpeech: "noun",
          sentence: "wws_" + id + "_0",
          exampleTranslation: chinese,
        })),
      };
    }),
  }));
}
function reply(value: unknown) {
  network.mockResolvedValueOnce(response(value, ++serial));
}
function prompt(i: number) {
  return JSON.parse(
    JSON.parse(String(network.mock.calls.at(i)![1]?.body)).messages[1].content,
  );
}
function supply(slot: number) {
  for (const chunk of rows[slot]) reply(chunk);
  reply(pass);
}
function prepare(count: 1 | 2 = 2) {
  return runDaily({
    ...f,
    prepareOnly: true,
    start: true,
    articleCount: count,
  });
}
function saved() {
  const { journal } = readJournal(ledger);
  if (journal.version !== 2) throw Error("expected dated journal");
  return journal;
}
beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic-mock-key-no-network");
  vi.stubEnv("DAILY_OPENAI_MODEL", "synthetic-editor");
  vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", "synthetic-review");
  vi.stubEnv("DAILY_OPENAI_BASE_URL", "https://api.openai.com/v1");
  serial = 0;
  network
    .mockReset()
    .mockRejectedValue(new Error("No unmocked requests allowed"));
  vi.stubGlobal("fetch", network);
  f = syntheticFixture(mkdtempSync(join(tmpdir(), "daily-split-")));
  ledger = join(f.work, "journal.json");
  index = join(f.output, "index.json");
  edition = join(f.output, "editions", date + ".json");
  rows = [fixture("tech"), fixture("general")];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(f.root, { recursive: true, force: true });
});

it("Q19 Q20 translates each chunk once, renders three levels, keeps approvals off the feed and releases at Berlin midnight with no model", async () => {
  supply(0);
  supply(1);
  const snapshot = readFileSync(index);
  await prepare();
  expect(existsSync(edition)).toBe(false);
  expect(readFileSync(index)).toEqual(snapshot);
  const calls = saved().calls;
  expect(calls.filter((c) => c.stage.includes(".base-v1-"))).toHaveLength(
    rows.flat().length,
  );
  expect(calls.filter((c) => c.stage.includes(".review-v7-"))).toHaveLength(2);
  expect(calls).toHaveLength(rows.flat().length + 2);
  // Only the preceding accepted chunk can provide translation context.
  // Never leak one article's last paragraphs into the other article.
  expect(prompt(0)).not.toHaveProperty("previous");
  expect(prompt(1).previous).toEqual(
    rows[0][0].paragraphs.slice(-2).map((p) => p.chinese),
  );
  expect(prompt(rows[0].length + 1)).not.toHaveProperty("previous");
  expect(inspectDaily(f).articles.map((a) => a.status)).toEqual([
    "approved",
    "approved",
  ]);
  await prepare();
  const frozen = readFileSync(ledger);
  vi.stubEnv("OPENAI_API_KEY", "");
  const publish = vi.fn();
  expect(releasePrepared(f)).toBe(2);
  expect(() => releasePrepared(f, publish, before)).toThrow(/midnight/);
  expect(existsSync(edition)).toBe(false);
  expect(releasePrepared(f, publish, midnight)).toBe(2);
  const published = readPublishedDay(f.output, date)!;
  expect(published.edition.publishedAt).toBe(midnight.toISOString());
  for (const article of published.edition.articles) {
    const cards = publicationLevels.map((level) =>
      article.versions[level].content.terms.map((t) => t.id),
    );
    expect(cards[0].length).toBeGreaterThanOrEqual(6);
    expect(cards[1]).toEqual(expect.arrayContaining(cards[0]));
    expect(cards[2]).toEqual(expect.arrayContaining(cards[1]));
    expect(
      publicationLevels.map((level) =>
        validateDailyLearningVersion(
          article.versions[level].content,
          article.sourceText,
        ),
      ),
    ).toEqual([60, 170, 240]);
  }
  expect(releasePrepared(f, publish, midnight)).toBe(2);
  expect(readPublishedDay(f.output, date)?.hash).toBe(published.hash);
  expect(publish).toHaveBeenCalledOnce();
  expect(network).toHaveBeenCalledTimes(calls.length);
  expect(readFileSync(ledger)).toEqual(frozen);
}, 60000);

it("Q20 permits only a verified single article, then appends without rewriting it or resetting its timestamp", async () => {
  supply(0);
  await prepare(1);
  expect(releasePrepared(f)).toBe(1);
  const publish = vi.fn();
  expect(releasePrepared(f, publish, midnight)).toBe(1);
  const one = readPublishedDay(f.output, date)!.edition;
  expect(one.articles).toHaveLength(1);
  supply(1);
  await prepare();
  expect(readPublishedDay(f.output, date)?.edition).toEqual(one);
  expect(releasePrepared(f, publish, new Date(+midnight + 60000))).toBe(2);
  const two = readPublishedDay(f.output, date)!.edition;
  expect(two.articles[0]).toEqual(one.articles[0]);
  expect(two.publishedAt).toBe(one.publishedAt);
  expect(publish).toHaveBeenCalledTimes(2);
}, 60000);

it("Q19 refuses insufficient candidates, never fabricates approvals or repeats translation on restart", async () => {
  for (const c of rows[0])
    reply({
      ...c,
      paragraphs: c.paragraphs.map((p) => ({ ...p, candidates: [] })),
    });
  await expect(prepare(1)).rejects.toThrow("needs-candidates");
  await expect(prepare(1)).rejects.toThrow("needs-candidates");
  expect(network).toHaveBeenCalledTimes(rows[0].length);
  expect(releasePrepared(f, vi.fn(), midnight)).toBe(0);
  expect(existsSync(edition)).toBe(false);
});

it("Q19 retries only the broken chunk, never retries a rejected chunk beyond the limit", async () => {
  reply(rows[0][0]);
  reply(rows[0][0]);
  reply(rows[0][0]);
  await expect(prepare(1)).rejects.toThrow();
  await expect(prepare(1)).rejects.toThrow("validation-limit");
  expect(network).toHaveBeenCalledTimes(3);
  expect(saved().calls[1].stage).toBe(saved().calls[2].stage);
  expect(
    Object.keys(saved().checkpoints).filter((k) => k.includes(".base-v1-")),
  ).toHaveLength(1);
});

it("Q20 rejects missing, stale, forged, migrated or altered evidence without publishing", async () => {
  const publish = vi.fn();
  const check = () => releasePrepared(f, publish, midnight);
  expect(check).toThrow(/Missing/);
  supply(0);
  await prepare(1);
  const journal = saved();
  const approval = Object.keys(journal.checkpoints).find((k) =>
    k.startsWith("1.approved-"),
  )!;
  const review = journal.calls.at(-1)!.stage;
  const save = (value: typeof journal) =>
    writeFileSync(ledger, serializeJournal(value));
  writeFileSync(
    ledger,
    readFileSync(ledger, "utf8").replace("合成测试", "已改动"),
  );
  expect(check).toThrow(/checksum/);
  save({ ...journal, migratedFrom: "a".repeat(64) });
  expect(check).toThrow(/offline/);
  save({ ...journal, date: "2026-12-25" });
  expect(check).toThrow(/date mismatch/);
  save({
    ...journal,
    checkpoints: { ...journal.checkpoints, [review]: { ...pass, fidelity: 3 } },
  });
  expect(check).toThrow();
  const forged = structuredClone(journal);
  (forged.checkpoints[approval] as { title: string }).title = "无人审过的标题";
  save(forged);
  expect(check).toThrow(/differs/);
  save({ ...journal, checkpoints: { ...journal.checkpoints, "1.medium": {} } });
  expect(check).toThrow(/mixed/);
  save(journal);
  const plan = JSON.parse(readFileSync(f.sourcePath, "utf8"));
  plan.tech.markdown = plan.tech.markdown.replace("engineers", "editors");
  writeFileSync(f.sourcePath, JSON.stringify(plan));
  expect(check).toThrow(/checksum/);
  expect(existsSync(edition)).toBe(false);
  expect(publish).not.toHaveBeenCalled();
}, 60000);

it("Q19 drops a single malformed suggestion without retranslating a valid block", async () => {
  const chunk = structuredClone(rows[0][0]);
  chunk.paragraphs[0].candidates.push({
    ...chunk.paragraphs[0].candidates[0],
    partOfSpeech: "unknown",
  });
  reply(chunk);
  rows[0].slice(1).forEach(reply);
  reply(pass);
  await prepare(1);
  expect(network).toHaveBeenCalledTimes(rows[0].length + 1);
  expect(releasePrepared(f)).toBe(1);
}, 60000);

it("Q22 blocks repeated fidelity 3/5 after revision and still delivers the other approved slot", async () => {
  rows[0].forEach(reply);
  const review = {
    approved: false,
    fidelity: 3,
    naturalness: 5,
    learningValue: 4,
    issues: ["low p0001 漏译报告中的条件。"],
  };
  reply(review);
  reply({
    terms: [],
    paragraphs: [
      {
        id: "p0001",
        segments: [
          {
            type: "text",
            text: "工程师发布报告前先检查设计，再记录观察结果。",
          },
        ],
      },
    ],
  });
  reply(review);
  supply(1);
  await expect(prepare()).rejects.toThrow("repeated-issue");
  const calls = saved().calls;
  expect(calls.filter((c) => c.stage.startsWith("1.review-v7-"))).toHaveLength(
    2,
  );
  expect(calls.filter((c) => c.stage.includes(".revision-"))).toHaveLength(1);
  expect(inspectDaily(f).articles[0]).toMatchObject({
    status: "stalled",
    reviewOutcome: "rejected",
  });
  expect(releasePrepared(f, vi.fn(), midnight)).toBe(1);
  expect(
    readPublishedDay(f.output, date)?.edition.articles.map((a) => a.id),
  ).toEqual(["sample-daily-" + date + "-2"]);
  expect(network).toHaveBeenCalledTimes(calls.length);
}, 60000);

it("Q20 rejects a duplicate article in the readiness check before midnight, even with separate valid reviews", async () => {
  const plan = JSON.parse(readFileSync(f.sourcePath, "utf8"));
  plan.general.markdown = plan.tech.markdown;
  plan.general.sha256 = sha256(
    JSON.stringify([plan.general.attribution, plan.general.markdown]),
  );
  writeFileSync(f.sourcePath, JSON.stringify(plan));
  supply(0);
  supply(0);
  await prepare();
  const frozen = readFileSync(ledger);
  const originalIndex = readFileSync(index);
  const publish = vi.fn();
  expect(() => releasePrepared(f, undefined, before)).toThrow(
    /must be different/,
  );
  expect(() => releasePrepared(f, publish, midnight)).toThrow(
    /must be different/,
  );
  expect(publish).not.toHaveBeenCalled();
  expect(readFileSync(ledger)).toEqual(frozen);
  expect(readFileSync(index)).toEqual(originalIndex);
  expect(existsSync(edition)).toBe(false);
}, 60000);

// Both repairs write local-v2 checkpoints in production. A per-article
// replay alone used to pass even when the whole day's reader rejected them.
function supplySense() {
  fixture("tech", "sense").forEach(reply);
  reply(
    reject(
      "medium p0001 “viewport size” 的释义、解释、英文例句和例句译文缺少尺寸。",
    ),
  );
  reply(pass);
}

it("Q36 #37 reads back both local repairs and releases only approved slots, once", async () => {
  supplySense();
  // Spend all 40 phrases. Removing two uncarded expressions then needs the
  // extra aligned sentence in p0035 to restore the medium-to-high gap.
  const density = fixture("general", "density");
  density.forEach(reply);
  reply(reject("high p0021 p0022 两处应改用中文表达。"));
  reply({
    terms: [],
    paragraphs: density
      .flatMap((c) => c.paragraphs)
      .filter((p) => ["p0021", "p0022"].includes(p.id))
      .map(({ id, chinese }) => ({
        id,
        segments: [{ type: "text", text: chinese }],
      })),
  });
  reply(pass);
  await prepare();
  const journal = saved();
  const keys = Object.keys(journal.checkpoints);
  expect(keys.some((k) => k.startsWith("1.medium.local-v1-"))).toBe(true);
  expect(keys.some((k) => k.startsWith("1.high.local-v2-"))).toBe(true);
  expect(keys.some((k) => k.startsWith("2.high.local-v2-"))).toBe(true);
  expect(journal.calls.some((c) => c.stage.includes(".local-"))).toBe(false);
  expect(inspectDaily(f).articles.map((a) => a.status)).toEqual([
    "approved",
    "approved",
  ]);
  const publish = vi.fn();
  const frozen = readFileSync(ledger);
  expect(() => releasePrepared(f, publish, before)).toThrow(/midnight/);
  const retry = new Date(+midnight + (5 * 60 + 17) * 60_000);
  // Simulate each approval arriving separately. The review result or a
  // progress record alone must never authorize publication.
  for (const count of [0, 1, 2]) {
    const copy = structuredClone(journal);
    for (const key of keys)
      if (key.includes(".approved-") && Number(key[0]) > count)
        delete copy.checkpoints[key];
    writeFileSync(ledger, serializeJournal(copy));
    expect(releasePrepared(f, undefined, before)).toBe(count);
    expect(releasePrepared(f, publish, midnight)).toBe(count);
    expect(releasePrepared(f, publish, retry)).toBe(count);
    expect(publish).toHaveBeenCalledTimes(count);
    expect(readPublishedDay(f.output, date)?.edition.articles.length ?? 0).toBe(
      count,
    );
  }
  expect(network).toHaveBeenCalledTimes(journal.calls.length);
  expect(readFileSync(ledger)).toEqual(frozen);
}, 60000);

it("Q36 #37 rejects a resealed change or stale fingerprint in a local repair", async () => {
  supplySense();
  await prepare(1);
  const journal = saved();
  const stage = Object.keys(journal.checkpoints).find((k) =>
    k.includes(".local-v2-"),
  )!;
  const publish = vi.fn();
  expect(releasePrepared(f)).toBe(1);
  for (const change of ["content", "fingerprint", "receipt"]) {
    const copy = structuredClone(journal);
    const cp = copy.checkpoints;
    if (change === "content") {
      (cp[stage] as { title: string }).title = "未经过审校的改动";
    } else if (change === "fingerprint") {
      cp[stage.slice(0, -20) + "0".repeat(20)] = cp[stage];
      delete cp[stage];
    } else copy.calls.at(-1)!.id = "forged";
    writeFileSync(ledger, serializeJournal(copy));
    expect(() => releasePrepared(f, publish, midnight)).toThrow();
    expect(() => inspectDaily(f)).toThrow();
  }
  expect(publish).not.toHaveBeenCalled();
  expect(existsSync(edition)).toBe(false);
}, 60000);

it("Q36 #37 accepts local-v2 only as a shared checkpoint, never a paid receipt", () => {
  const stage = "1.high.local-v2-" + "a".repeat(20);
  const journal = asWorkingJournal(f.journal, date);
  const cp = journal.checkpoints;
  cp["1.source"] = {};
  cp[stage] = {};
  const verify = () => verifyJournal(journal, date);
  expect(verify).toThrow(/unsupported/i);
  cp["shared-draft-v1"] = true;
  expect(verify).not.toThrow();
  for (const invalid of [stage.replace("v2", "v3"), stage.slice(0, -1)]) {
    cp[invalid] = {};
    expect(verify).toThrow(/unsupported/i);
    delete cp[invalid];
  }
  journal.attempts = journal.inputCharacters = 1;
  journal.calls.push({
    stage,
    id: "fake",
    model: "fake",
    inputTokens: 1,
    outputTokens: 1,
    completedAt: midnight.toISOString(),
  });
  expect(verify).toThrow(/unsupported/i);
});

const missingScope = {
  id: "Q42",
  issue: "low p0001.s1：漏译了由整个测试团队核查这一限定。",
  before: "供团队核查",
  after: "供整个测试团队核查",
  reason: "unresolved-example",
  paragraph: "p0001",
};
const histories = [
  {
    id: "Q41",
    issue:
      "low p0001.s1：“final report”误译为“旧译术语”，同一术语在后文也需统一修正。",
    before: "旧译术语",
    after: "最终报告",
    reason: "unresolved-terminology",
    paragraph: "p0002",
  },
  missingScope,
];

// Build the old fields-v1 history explicitly. Today's editor must not be
// asked to produce (or approve) the very omission this test guards against.
async function historicalApproval(sample: (typeof histories)[number]) {
  if (sample.id === "Q41")
    for (const p of rows[0][0].paragraphs.slice(0, 2))
      p.chinese = p.chinese.replace(sample.after, sample.before);
  supply(0);
  supply(1);
  await prepare();
  const journal = saved();
  const cp = journal.checkpoints;
  const key = Object.keys(cp).find((k) => k.startsWith("1.approved-"))!;
  const article = cp[key] as DailyArticle;
  const { sourceText, versions } = article;
  const parent = dailyVersionsFingerprint(sourceText, versions);
  const first = journal.calls.find((c) => c.stage === "1.review-v7-" + parent)!;
  const rejected = reject(sample.issue);
  cp[first.stage] = rejected;
  const counts = publicationLevels.map((l) =>
    validateDailyLearningVersion(versions[l].content, sourceText),
  );
  const draft = versions.low.content;
  const revision = dailyRevisionStage(
    "1",
    "low",
    sourceText,
    draft,
    { ...revisionForLevel(rejected, "low", counts)!, scope: "fields-v1" },
    parent,
  );
  const prose = draft.paragraphs[0].segments.find((s) =>
    s.text.includes(sample.before),
  )!;
  prose.text = prose.text.replace(sample.before, sample.after);
  cp[revision] = draft;
  const repair = {
    ...first,
    stage: revision,
    id: "historical-revision",
    model: "synthetic-editor",
  };
  versions.low.processing = receiptFor([repair]);
  const review = {
    ...first,
    stage: "1.review-v7-" + dailyVersionsFingerprint(sourceText, versions),
    id: "historical-review",
  };
  cp[review.stage] = pass;
  article.review.processing = receiptFor([review]);
  journal.calls.splice(journal.calls.indexOf(first) + 1, 0, repair, review);
  journal.attempts += 2;
  writeFileSync(ledger, serializeJournal(journal));
  return { journal, article, key };
}

it.each(histories)(
  "$id #38 isolates a historic false pass without bypassing integrity checks or blocking slot two",
  async (sample) => {
    const { journal, key } = await historicalApproval(sample);
    const frozen = readFileSync(ledger);
    const requests = network.mock.calls.length;
    const publish = vi.fn();
    expect(inspectDaily(f).articles).toMatchObject([
      {
        status: "stalled",
        stalledReason: sample.reason,
        reviewOutcome: "passed",
        unresolved: expect.arrayContaining([
          expect.objectContaining({
            levels: ["low"],
            paragraphIds: [sample.paragraph],
          }),
        ]),
      },
      { status: "approved" },
    ]);
    expect(releasePrepared(f)).toBe(1);
    expect(readFileSync(ledger)).toEqual(frozen);
    const forged = structuredClone(journal);
    const approval = forged.checkpoints[key] as DailyArticle;
    approval.title = "未审校的新标题";
    writeFileSync(ledger, serializeJournal(forged));
    expect(() => releasePrepared(f, publish, midnight)).toThrow(/differs/);
    approval.title = (journal.checkpoints[key] as DailyArticle).title;
    approval.review.result.fidelity = 5; // Still a pass, but not the recorded verdict.
    writeFileSync(ledger, serializeJournal(forged));
    expect(() => inspectDaily(f)).toThrow(/exact review/);
    expect(() => releasePrepared(f, publish, midnight)).toThrow(/differs/);
    expect(publish).not.toHaveBeenCalled();
    expect(existsSync(edition)).toBe(false);
    writeFileSync(ledger, frozen);
    expect(releasePrepared(f, publish, midnight)).toBe(1);
    expect(
      readPublishedDay(f.output, date)?.edition.articles.map((a) => a.id),
    ).toEqual(["sample-daily-" + date + "-2"]);
    expect(publish).toHaveBeenCalledOnce();
    expect(readFileSync(ledger)).toEqual(frozen);
    expect(network).toHaveBeenCalledTimes(requests);
  },
  60000,
);

it.each(histories)(
  "$id #38 preserves an already published historical article when appending the other slot",
  async (sample) => {
    const { article } = await historicalApproval(sample);
    const frozen = readFileSync(ledger);
    const requests = network.mock.calls.length;
    const one = stageDailyEdition(
      f.output,
      date,
      [article],
      undefined,
      midnight,
    ).edition;
    expect(inspectDaily(f).articles[0].status).toBe("published");
    expect(releasePrepared(f)).toBe(2);
    expect(readPublishedDay(f.output, date)?.edition).toEqual(one);
    const publish = vi.fn();
    expect(releasePrepared(f, publish, new Date(+midnight + 60000))).toBe(2);
    const two = readPublishedDay(f.output, date)!.edition;
    expect(two.articles[0]).toEqual(one.articles[0]);
    expect(two.publishedAt).toBe(one.publishedAt);
    expect(publish).toHaveBeenCalledOnce();
    expect(readFileSync(ledger)).toEqual(frozen);
    expect(network).toHaveBeenCalledTimes(requests);
  },
  60000,
);

function replyProse(
  before: string,
  after: string,
  count = 1,
  scopes?: unknown[],
) {
  const seq = ++serial;
  network.mockImplementationOnce(async () => {
    const edit = prompt(-1);
    scopes?.push(edit.editableSentences);
    const paragraphs = edit.current.paragraphs.slice(0, count);
    return response(
      {
        terms: [],
        paragraphs: JSON.parse(
          JSON.stringify(paragraphs).replaceAll(before, after),
        ),
      },
      seq,
    );
  });
}

it.each([true, false])(
  "Q41 #38 sends just the matching sentences in the existing round and rechecks the entire article (complete=%s)",
  async (complete) => {
    for (const p of rows[0][0].paragraphs.slice(0, 2))
      p.chinese = p.chinese.replace("最终报告", "旧译术语");
    for (const chunk of rows[0]) reply(chunk);
    reply({
      ...reject("fixture"),
      issues: publicationLevels.map(
        (level) =>
          level + " p0001.s1：“final report”误译为“旧译术语”，全文统一修正。",
      ),
    });
    const scopes: unknown[] = [];
    for (let i = 0; i < publicationLevels.length; i++)
      replyProse("旧译术语", "最终报告", complete ? 2 : 1, scopes);
    if (complete) {
      reply(pass);
      await prepare(1);
      expect(releasePrepared(f)).toBe(1);
      const last = prompt(-1);
      expect(last.paragraphs).toHaveLength(40);
      expect(JSON.stringify(last)).not.toContain("旧译术语");
      expect(last.recheck).toHaveLength(3);
      await prepare(1);
    } else {
      await expect(prepare(1)).rejects.toThrow("unresolved-terminology");
      await expect(prepare(1)).rejects.toThrow("unresolved-terminology");
      expect(releasePrepared(f)).toBe(0);
    }
    expect(scopes).toEqual(
      publicationLevels.map(() => ({ p0001: [1], p0002: [1] })),
    );
    expect(
      saved().calls.filter((c) => c.stage.includes(".revision-")),
    ).toHaveLength(3);
    expect(network).toHaveBeenCalledTimes(
      rows[0].length + 4 + Number(complete),
    );
  },
  60000,
);

it("Q42 #38 updates the exact-source example locally before full review and rejects a resealed change on replay", async () => {
  const { issue, before, after } = missingScope;
  rows[0].forEach(reply);
  reply(reject(issue));
  replyProse(before, after);
  reply(pass);
  await prepare(1);
  const reviewed = prompt(-1);
  const original = rows[0][0].paragraphs[0].chinese;
  const corrected = original.replace(before, after);
  const first = reviewed.paragraphs[0];
  const [, , , ref, id] = first.low.cards[0];
  expect(reviewed.paragraphs).toHaveLength(40);
  expect(first.low.text).toContain(after);
  expect(reviewed.dictionary[ref]).toMatchObject({
    example: first.source,
    exampleTranslation: corrected,
  });
  expect(reviewed.dictionary[first.medium.cards[0][3]].exampleTranslation).toBe(
    original,
  );
  const journal = saved();
  const stage = Object.keys(journal.checkpoints).find((k) =>
    k.startsWith("1.low.local-v2-"),
  )!;
  expect(stage).toBeDefined();
  expect(journal.calls.some((c) => c.stage.includes(".local-"))).toBe(false);
  // Only the copied example changes between the paid edit and local repair.
  const paid = journal.calls.find((c) => c.stage.includes(".revision-"))!;
  const expected = structuredClone(
    journal.checkpoints[paid.stage],
  ) as Generation;
  const local = journal.checkpoints[stage] as Generation;
  expected.terms.find((t) => t.id === id)!.exampleTranslation = corrected;
  expect(local).toEqual(expected);
  await prepare(1);
  expect(releasePrepared(f)).toBe(1);
  local.terms.find((t) => t.id === id)!.exampleTranslation = original;
  writeFileSync(ledger, serializeJournal(journal));
  expect(() => inspectDaily(f)).toThrow();
  expect(() => releasePrepared(f, vi.fn(), midnight)).toThrow();
  expect(existsSync(edition)).toBe(false);
  expect(network).toHaveBeenCalledTimes(rows[0].length + 3);
}, 60000);
