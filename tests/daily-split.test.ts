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
  syntheticFixture,
  response,
} from "./fixtures/daily-recovery";
import { phrases } from "./fixtures/daily-phrases";
import { runDaily } from "../scripts/prepare-daily";
import { DailyModel } from "../scripts/daily-model";
import { inspectDaily } from "../scripts/inspect-daily";
import { releasePrepared } from "../scripts/daily-release";
import {
  readJournal,
  serializeJournal,
  sha256,
} from "../scripts/daily-journal";
import { readPublishedDay } from "../scripts/daily-checkpoints";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { chunkBlocks, parseSource } from "../src/lib/markdown";

const before = new Date("2026-12-25T22:59:59Z");
const midnight = new Date("2026-12-25T23:00:00Z");
const network = vi.fn<typeof fetch>();
let f: ReturnType<typeof syntheticFixture>;
let ledger: string, index: string, edition: string;
let rows: ReturnType<typeof fixture>[];
let serial: number;
function fixture(section: "tech" | "general") {
  const plan = JSON.parse(readFileSync(f.sourcePath, "utf8"));
  const groups = Array.from({ length: 40 }, (_, i) =>
    Array.from({ length: 3 }, (_, n) => phrases[(i + n) % phrases.length]),
  );
  const markdown = groups
    .map(
      (group, i) =>
        `Before releasing ${section} report ${i + 1}, the engineers checked ${group.map(([term]) => term).join(", ")} and recorded their observations in the final report for the entire testing team to verify.`,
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
      return {
        id,
        chinese,
        candidates: group.map(([text, anchor]) => ({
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
function supply(slot: number) {
  for (const chunk of rows[slot]) reply(chunk);
  reply(pass);
}
type SourceDates = { publishedAt?: string; updatedAt?: string };
function dateTechArticle(dates: SourceDates) {
  const plan = JSON.parse(readFileSync(f.sourcePath, "utf8"));
  const { attribution, markdown } = plan.tech;
  Object.assign(attribution, dates);
  plan.tech.sha256 = sha256(JSON.stringify([attribution, markdown]));
  writeFileSync(f.sourcePath, JSON.stringify(plan));
}
function checkDateContext(dates: SourceDates) {
  // Inspect the actual serialized requests, including the final recheck.
  const calls = saved().calls;
  expect(network).toHaveBeenCalledTimes(calls.length);
  calls.forEach(({ stage }, i) => {
    const body = JSON.parse(String(network.mock.calls[i][1]!.body));
    const instruction = body.messages[0].content;
    if (stage.startsWith("1.")) {
      expect(sentData(i).sourceDates).toEqual(dates);
      expect(instruction).toContain("按原文语境");
      expect(instruction).toContain("不得把更新日当作发布日期");
      expect(instruction).toContain("不臆测年份");
    } else {
      expect(sentData(i)).not.toHaveProperty("sourceDates");
      expect(instruction).not.toContain("sourceDates");
    }
  });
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

it("Q22 Q74 carries an update date through revision, blocks repeated fidelity 3/5 and delivers the undated sibling", async () => {
  const dates = { updatedAt: "2025-09-02" };
  dateTechArticle(dates);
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
  checkDateContext(dates);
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

function prepareV9(count: 1 | 2 = 1) {
  return runDaily({
    ...f,
    prepareOnly: true,
    start: true,
    reviewProtocol: "review-v9",
    articleCount: count,
  });
}
const flagged = {
  ...pass,
  approved: false,
  issues: [
    {
      kind: "fidelity",
      target: "L.p0001.s1",
      field: null,
      references: ["L.p0002"],
      reason: "private reason high p0002",
    },
  ],
};

it("Q55 holds the exact structured scope without a prose retry and releases only the approved slot", async () => {
  rows[0].forEach(reply);
  reply(flagged);
  supply(1);
  await expect(prepareV9(2)).rejects.toThrow("scope-only");
  const report = inspectDaily(f);
  expect(report.articles[0]).toMatchObject({
    status: "stalled",
    structured: {
      decision: "scope-only",
      scope: [
        {
          target: "L.p0001.s1",
          location: { level: "low", paragraphId: "p0001", index: 1 },
        },
      ],
    },
  });
  expect(JSON.stringify(report)).not.toContain("private reason");
  expect(report.targets).toEqual([]);
  expect(report.articles[1].status).toBe("approved");
  expect(releasePrepared(f)).toBe(1);
  expect(existsSync(edition)).toBe(false);
  const frozen = readFileSync(ledger);
  await expect(prepare(2)).rejects.toThrow("scope-only");
  expect(readFileSync(ledger)).toEqual(frozen);
  expect(network).toHaveBeenCalledTimes(rows.flat().length + 2);
  expect(releasePrepared(f, vi.fn(), midnight)).toBe(1);
  expect(inspectDaily(f).articles[1].status).toBe("published");
  expect(
    readPublishedDay(f.output, date)?.edition.articles.map((a) => a.id),
  ).toEqual(["sample-daily-" + date + "-2"]);
});

it("Q55 replays both independent approvals and rejects stale binding, mixed protocols and missing receipts", async () => {
  supply(0);
  supply(1);
  await prepareV9(2);
  expect(releasePrepared(f)).toBe(2);
  const j = saved();
  const key = j.calls.find((c) => c.stage.startsWith("1.review-v9-"))!.stage;
  expect(key).toMatch(/^1\.review-v9-/);
  const persist = (value: typeof j) =>
    writeFileSync(ledger, serializeJournal(value));
  for (const name of [
    "receipt",
    "fingerprint",
    "targets",
    "source",
    "request",
    "receiptDigest",
    "date",
    "slot",
  ]) {
    const edited = structuredClone(j);
    (edited.checkpoints[key] as Record<string, unknown>)[name] = "changed";
    persist(edited);
    expect(() => inspectDaily(f)).toThrow();
    expect(releasePrepared(f)).toBe(1);
  }
  const altered = structuredClone(j);
  (altered.checkpoints[key] as { result: typeof pass }).result.fidelity = 5;
  persist(altered);
  expect(() => inspectDaily(f)).toThrow(/Stale/);
  persist({ ...j, calls: j.calls.slice(0, -1) });
  expect(() => inspectDaily(f)).toThrow(/receipt/);
  expect(releasePrepared(f)).toBe(1);
  persist({
    ...j,
    checkpoints: { ...j.checkpoints, [key.replace("v9", "v7")]: pass },
  });
  expect(() => releasePrepared(f)).toThrow(/Mixed/);
  persist(j);
  await prepareV9(2);
  expect(network).toHaveBeenCalledTimes(j.attempts);
  expect(releasePrepared(f, vi.fn(), midnight)).toBe(2);
  expect(inspectDaily(f).articles.map((a) => a.status)).toEqual([
    "published",
    "published",
  ]);
});

it("Q55 invalid shape or unknown target consumes only two attempts including restarts", async () => {
  rows[0].forEach(reply);
  reply({ ...pass, approved: false });
  reply({
    ...flagged,
    issues: [{ ...flagged.issues[0], target: "L.p9999.s1" }],
  });
  await expect(prepareV9()).rejects.toThrow(/Invalid structured/);
  await expect(prepareV9()).rejects.toThrow("validation-limit");
  expect(network).toHaveBeenCalledTimes(rows[0].length + 2);
  expect(releasePrepared(f)).toBe(0);
});

it("Q55 refuses to upgrade an existing v7 journal or reissue its approved review", async () => {
  supply(0);
  await prepare(1);
  const original = readFileSync(ledger);
  await expect(prepareV9()).rejects.toThrow(/switch/);
  expect(readFileSync(ledger)).toEqual(original);
  expect(releasePrepared(f)).toBe(1);
  expect(network).toHaveBeenCalledTimes(rows[0].length + 1);
});

it("Q55 marks missing source as a non-retryable hold and sends the full labeled candidate", async () => {
  rows[0].forEach(reply);
  reply({
    ...flagged,
    issues: [
      {
        ...flagged.issues[0],
        kind: "source_missing",
        target: "S.article",
        references: [],
      },
    ],
  });
  await expect(prepareV9()).rejects.toThrow("source-review");
  expect(network).toHaveBeenCalledTimes(rows[0].length + 1);
  const payload = JSON.parse(String(network.mock.calls.at(-1)![1]!.body));
  const input = JSON.parse(payload.messages[1].content);
  expect(input.protocol).toBe("review-v9");
  expect(input.targets).toContain("S.article");
  for (const p of input.paragraphs) {
    for (const level of publicationLevels) {
      const row = p[level],
        read = row.sameAs ? p[row.sameAs] : row;
      const prefix = level[0].toUpperCase() + "." + p.id;
      expect(
        row.targets.every((id: string) => id.startsWith(prefix + ".")),
      ).toBe(true);
      if (row.sameAs) expect(row.targets).toContain(prefix + ".s1");
      else expect(read.text[0][0]).toBe(prefix + ".s1");
      expect(
        row.targets.filter((id: string) => id.startsWith(prefix + ".c")),
      ).toHaveLength(read.cards.length);
    }
  }
  expect(releasePrepared(f)).toBe(0);
});

function prepareScoped() {
  return runDaily({
    ...f,
    prepareOnly: true,
    start: true,
    reviewProtocol: "review-v9-scoped-v1",
    articleCount: 1,
  });
}
const titleIssue = { ...flagged.issues[0], target: "M.title", references: [] };
const titleReview = { ...flagged, issues: [titleIssue] };
const fixTitle = (value: string) => ({
  edits: [{ target: "M.title", field: null, values: [value] }],
});
it("Q74 keeps both original dates through scoped revision and final approval on a later reading day", async () => {
  const dates = { publishedAt: "2023-05-19", updatedAt: "2025-09-02" };
  dateTechArticle(dates);
  rows[0].forEach(reply);
  reply(titleReview);
  reply(fixTitle("修订后的合成标题"));
  reply(pass);
  await prepareScoped();
  checkDateContext(dates);
  const calls = saved().calls;
  expect(calls.slice(-3).map((c) => c.stage.split("-")[0])).toEqual([
    "1.review",
    "1.revision",
    "1.review",
  ]);
  await prepareScoped();
  expect(network).toHaveBeenCalledTimes(calls.length);
  expect(releasePrepared(f)).toBe(1);
}, 60000);
it("Q56 revises once across grades, replays a saved patch after interruption and requires final independent approval", async () => {
  rows[0].forEach(reply);
  reply({ ...flagged, issues: [flagged.issues[0], titleIssue] });
  network.mockImplementationOnce(async (_url, init) => {
    const data = JSON.parse(JSON.parse(String(init!.body)).messages[1].content);
    const fields = data.tasks[0].parts.flatMap((p: { value?: string }) =>
      p.value ? [p.value] : [],
    );
    fields[0] = "本次" + fields[0];
    return response(
      {
        edits: [
          { target: "L.p0001.s1", field: null, values: fields },
          ...fixTitle("修订后的合成标题").edits,
        ],
      },
      ++serial,
    );
  });
  reply(pass);
  await prepareScoped();
  const j = saved(),
    calls = j.calls;
  expect(calls.map((c) => c.stage.split("-")[0])).toEqual([
    ...rows[0].map(() => "1.base"),
    "1.review",
    "1.revision",
    "1.review",
  ]);
  const [first, patch, last] = calls.slice(-3);
  expect(first.stage).not.toBe(last.stage);
  const approved = Object.keys(j.checkpoints).find((k) =>
    k.startsWith("1.approved-"),
  )!;
  const article = j.checkpoints[
    approved
  ] as import("../src/lib/daily-publication").DailyArticle;
  expect(article.versions.low.content.paragraphs[0].segments[0].text).toMatch(
    /^本次/,
  );
  expect(article.versions.medium.content.title).toBe("修订后的合成标题");
  expect(article.versions.high.content.title).not.toBe("修订后的合成标题");
  expect(article.versions.low.processing.completionIds).toContain(patch.id);
  expect(article.versions.high.processing.completionIds).not.toContain(
    patch.id,
  );
  expect(article.review.processing.completionIds).toEqual([last.id]);
  expect(releasePrepared(f)).toBe(1);
  const incomplete = structuredClone(j);
  delete incomplete.checkpoints[approved];
  delete incomplete.checkpoints[last.stage];
  incomplete.calls.pop();
  incomplete.attempts--;
  writeFileSync(ledger, serializeJournal(incomplete));
  expect(inspectDaily(f).articles[0]).toMatchObject({
    status: "pending-review",
    nextStage: last.stage,
    requiresIndependentReview: true,
  });
  expect(releasePrepared(f)).toBe(0);
  reply(pass);
  await prepareScoped();
  await prepareScoped();
  expect(network).toHaveBeenCalledTimes(calls.length + 1);
  expect(saved().calls.at(-1)?.stage).toBe(last.stage);
  expect(releasePrepared(f, vi.fn(), midnight)).toBe(1);
  expect(inspectDaily(f).articles[0].status).toBe("published");
});

it("Q56 rejects the entire patch when a reference is edited and caps attempts on restart", async () => {
  rows[0].forEach(reply);
  reply(flagged);
  for (let i = 0; i < 2; i++)
    reply({
      edits: [{ target: "L.p0002.s1", field: null, values: ["越界。"] }],
    });
  await expect(prepareScoped()).rejects.toThrow(/Invalid scoped/);
  await expect(prepareScoped()).rejects.toThrow(/validation-limit/);
  expect(saved().calls).toHaveLength(rows[0].length + 3);
  expect(releasePrepared(f)).toBe(0);
  expect(
    Object.keys(saved().checkpoints).some((k) =>
      k.includes(".revision-scoped"),
    ),
  ).toBe(false);
});
it("Q56 detects repeated findings with reworded reasons, no legacy repair and no valid approval", async () => {
  rows[0].forEach(reply);
  reply(titleReview);
  reply(fixTitle("合成标题调整"));
  reply({
    ...titleReview,
    issues: [{ ...titleIssue, reason: "same title but another reason" }],
  });
  await expect(prepareScoped()).rejects.toThrow(/repeated-issue/);
  expect(saved().calls).toHaveLength(rows[0].length + 3);
  expect(releasePrepared(f)).toBe(0);
  await expect(prepareV9()).rejects.toThrow(/switch/);
});

it("Q56 never resends a charged request after losing its response or crashing before validation", async () => {
  rows[0].forEach(reply);
  reply(titleReview);
  network.mockRejectedValueOnce(new Error("lost reply"));
  await expect(prepareScoped()).rejects.toThrow(/Unconfirmed/);
  const j = saved();
  const patch = j.unconfirmed!["1"]!;
  expect(patch).toMatch(/^1\.revision-scoped-v1-/);
  await expect(prepareScoped()).rejects.toThrow(/unconfirmed-request/);
  expect(saved().attempts).toBe(rows[0].length + 2);
  // Crash immediately after storing cost, before accepting the changes.
  delete j.unconfirmed;
  j.calls.push({ ...j.calls.at(-1)!, id: "synthetic-lost", stage: patch });
  writeFileSync(ledger, serializeJournal(j));
  await expect(prepareScoped()).rejects.toThrow(/unconfirmed-request/);
  expect(network).toHaveBeenCalledTimes(rows[0].length + 2);
  expect(releasePrepared(f)).toBe(0);
});
it.each(["cycle", "repair-limit"])(
  "Q56 stops at %s without running a third patch or publishing a stale candidate",
  async (reason) => {
    rows[0].forEach(reply);
    reply(titleReview);
    reply(fixTitle("第一轮修改"));
    reply({ ...titleReview, issues: [{ ...titleIssue, kind: "fluency" }] });
    reply(fixTitle(reason === "cycle" ? rows[0][0].title : "第二轮修改"));
    if (reason === "repair-limit") reply(titleReview);
    await expect(prepareScoped()).rejects.toThrow(reason);
    expect(
      saved().calls.filter((c) => c.stage.includes(".revision-scoped-")),
    ).toHaveLength(2);
    expect(releasePrepared(f)).toBe(0);
  },
);

it("Q27 separates adjacent replacements before review, resumes without retranslating and releases only the approved slot", async () => {
  for (const chunk of rows[0])
    for (const p of chunk.paragraphs) {
      p.chinese = p.chinese.replaceAll("、", "");
      for (const c of p.candidates) c.exampleTranslation = p.chinese;
    }
  supply(0);
  rows[1].forEach(reply);
  reply({
    ...flagged,
    issues: [
      {
        ...flagged.issues[0],
        kind: "source_missing",
        target: "S.article",
        references: [],
      },
    ],
  });
  const run = () =>
    runDaily({
      ...f,
      prepareOnly: true,
      start: true,
      reviewProtocol: "review-v9-scoped-v1",
    });
  await expect(run()).rejects.toThrow("source-review");
  expect(inspectDaily(f).articles.map((a) => a.status)).toEqual([
    "approved",
    "stalled",
  ]);
  await expect(run()).rejects.toThrow("source-review");
  expect(network).toHaveBeenCalledTimes(rows.flat().length + 2);
  expect(releasePrepared(f, vi.fn(), midnight)).toBe(1);
  const articles = readPublishedDay(f.output, date)!.edition.articles;
  expect(articles.map((a) => a.id)).toEqual(["sample-daily-" + date + "-1"]);
  const high = articles[0].versions.high.content;
  for (const [i, p] of high.paragraphs.entries()) {
    const expected = Array.from(
      { length: 3 },
      (_, n) => phrases[(i + n) % phrases.length][0],
    ).join(" ");
    expect(p.segments.map((s) => s.text).join("")).toContain(expected);
  }
});

it("Q57 isolates a validation error even when its text contains monkey, key, budget or auth", async () => {
  const err = new Error("monkey paragraph key budget auth");
  const spy = vi
    .spyOn(DailyModel.prototype, "request")
    .mockRejectedValueOnce(err)
    .mockRejectedValueOnce(err);
  try {
    supply(1);
    await expect(prepare()).rejects.toThrow();
    expect(releasePrepared(f)).toBe(1);
    expect(saved().calls.every((c) => c.stage.startsWith("2."))).toBe(true);
    expect(network).toHaveBeenCalledTimes(rows[1].length + 1);
  } finally {
    spy.mockRestore();
  }
});

it.each(["1", "2"])(
  "Q57 quarantines damaged slot %s and delivers its sibling exactly once",
  async (slot) => {
    supply(0);
    if (slot === "2") supply(1);
    await prepare(slot === "1" ? 1 : 2);
    const j = saved();
    const key = Object.keys(j.checkpoints).find((k) =>
      k.startsWith(slot + ".approved-"),
    )!;
    (j.checkpoints[key] as { id: string }).id = "invalid";
    writeFileSync(ledger, serializeJournal(j));
    expect(() => inspectDaily(f)).toThrow();
    if (slot === "1") supply(1);
    await expect(prepare()).rejects.toThrow();
    expect(releasePrepared(f)).toBe(1);
    const publish = vi.fn();
    expect(releasePrepared(f, publish, midnight)).toBe(1);
    expect(
      readPublishedDay(f.output, date)?.edition.articles.map((a) => a.id),
    ).toEqual(["sample-daily-" + date + (slot === "1" ? "-2" : "-1")]);
    await expect(prepare()).rejects.toThrow();
    expect(releasePrepared(f, publish, midnight)).toBe(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledTimes(rows.flat().length + 2);
  },
);

it("Q57 stops both slots on shared ledger corruption, even with an approval", async () => {
  supply(0);
  await prepare(1);
  const j = saved();
  j.calls[1].id = j.calls[0].id;
  writeFileSync(ledger, serializeJournal(j));
  await expect(prepare()).rejects.toThrow(/duplicate/);
  const publish = vi.fn();
  expect(() => releasePrepared(f, publish, midnight)).toThrow(/duplicate/);
  expect(publish).not.toHaveBeenCalled();
  expect(network).toHaveBeenCalledTimes(j.attempts);
});
it("Q57 stops generation on actual provider authentication failure", async () => {
  network.mockResolvedValueOnce(new Response("{}", { status: 401 }));
  await expect(prepare()).rejects.toThrow();
  expect(network).toHaveBeenCalledTimes(1);
  expect(releasePrepared(f)).toBe(0);
});

it("Q57 preserves the published approval when a sibling loses its source, then blocks any change to the published slot", async () => {
  supply(0);
  supply(1);
  await prepare();
  const original = saved();
  const damaged = structuredClone(original);
  delete damaged.checkpoints["2.source"];
  writeFileSync(ledger, serializeJournal(damaged));
  expect(() => inspectDaily(f)).toThrow(/Missing source/);
  const publish = vi.fn();
  expect(releasePrepared(f, publish, midnight)).toBe(1);
  const frozen = readFileSync(edition);
  await expect(prepare()).rejects.toThrow(/Missing source/);
  const key = Object.keys(original.checkpoints).find((k) =>
    k.startsWith("1.approved-"),
  )!;
  (original.checkpoints[key] as { title: string }).title = "未授权修改";
  writeFileSync(ledger, serializeJournal(original));
  await expect(prepare()).rejects.toMatchObject({ code: "published" });
  expect(() => releasePrepared(f, publish, midnight)).toThrow(/differs/);
  expect(readFileSync(edition)).toEqual(frozen);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(network).toHaveBeenCalledTimes(original.attempts);
});

const prepareTerms = () =>
  runDaily({
    ...f,
    prepareOnly: true,
    start: true,
    reviewProtocol: "review-v9-scoped-v2",
  });
const engineers = {
  english: "engineers",
  rejected: "工头",
  preferred: "工程师",
  otherSenses: [],
};
const affected = ["p0001", "p0039"];
function mistakenDraft(ids = affected) {
  for (const chunk of rows[0]) {
    const draft = structuredClone(chunk);
    for (const p of draft.paragraphs)
      if (ids.includes(p.id)) p.chinese = p.chinese.replace("工程师", "工头");
    reply(draft);
  }
}
function termLocations(ids: string[], kind = "consistency") {
  return ["L", "M", "H"].flatMap((level) =>
    ids.map((id) => ({
      kind,
      target: level + "." + id + ".s1",
      field: null,
      references: ["S." + id],
    })),
  );
}
function termRound(p: string, variant = "consistency") {
  reply({
    ...flagged,
    issues: termLocations(
      [p],
      variant === "consistency" ? "consistency" : "fidelity",
    ).map((l) => ({
      ...l,
      reason:
        "engineers 是工程师，误译为工头，需要核实同一术语在其他段落的译法。",
    })),
    terminology: variant === "fidelity-without-term" ? [] : [engineers],
  });
  repairEngineers();
}
function repairEngineers() {
  network.mockImplementationOnce(async (_url, init) => {
    const data = JSON.parse(JSON.parse(String(init!.body)).messages[1].content);
    return response(
      {
        edits: data.tasks.map(
          (task: { target: string; parts: { value?: string }[] }) => ({
            target: task.target,
            field: null,
            values: task.parts.flatMap((part) =>
              part.value ? [part.value.replaceAll("工头", "工程师")] : [],
            ),
          }),
        ),
      },
      ++serial,
    );
  });
}

it.each([false, true])(
  "Q59 #38 rechecks same-sense omissions at final review, restart and release (second repair=%s)",
  async (complete) => {
    mistakenDraft();
    termRound("p0001");
    if (complete) termRound("p0039");
    reply({ ...pass, terminology: [] });
    supply(1);
    if (complete) await prepareTerms();
    else await expect(prepareTerms()).rejects.toThrow("terminology-residual");
    const calls = network.mock.calls.length;
    const reviews = saved().calls.filter((c) =>
      c.stage.startsWith("1.review-v9-"),
    );
    expect(reviews).toHaveLength(complete ? 3 : 2);
    const reviewData = JSON.parse(
      JSON.parse(String(network.mock.calls[rows[0].length + 2][1]!.body))
        .messages[1].content,
    );
    expect(
      reviewData.termChecks[0].remaining.map(
        (v: { target: string }) => v.target,
      ),
    ).toEqual(["L.p0039", "M.p0039", "H.p0039"]);
    if (complete) await prepareTerms();
    else {
      expect(inspectDaily(f).articles[0]).toMatchObject({
        status: "stalled",
        reviewOutcome: "rejected",
        stalledReason: "terminology-residual",
      });
      await expect(prepareTerms()).rejects.toThrow("terminology-residual");
    }
    await expect(prepareScoped()).rejects.toThrow("switch");
    const publish = vi.fn();
    // Simulate the second slot reaching midnight before the first approval
    // is persisted. Replaying a complete journal can only append the first.
    if (complete) {
      const both = readFileSync(ledger);
      const partial = saved();
      const key = Object.keys(partial.checkpoints).find((k) =>
        k.startsWith("1.approved-"),
      )!;
      delete partial.checkpoints[key];
      writeFileSync(ledger, serializeJournal(partial));
      expect(releasePrepared(f, publish, midnight)).toBe(1);
      writeFileSync(ledger, both);
    }
    const first = complete
      ? readPublishedDay(f.output, date)!.edition.articles[0]
      : undefined;
    expect(releasePrepared(f)).toBe(complete ? 2 : 1);
    expect(releasePrepared(f, publish, midnight)).toBe(complete ? 2 : 1);
    const issued = readPublishedDay(f.output, date)!.edition;
    expect(issued.articles.map((a) => a.id.slice(-1))).toEqual(
      complete ? ["2", "1"] : ["2"],
    );
    expect(JSON.stringify(issued)).not.toContain("工头");
    if (complete) {
      expect(issued.articles[0]).toEqual(first);
      expect(issued.articles[1].review.processing.completionIds).toEqual([
        reviews.at(-1)!.id,
      ]);
    }
    expect(releasePrepared(f, publish, midnight)).toBe(complete ? 2 : 1);
    expect(publish).toHaveBeenCalledTimes(complete ? 2 : 1);
    expect(network).toHaveBeenCalledTimes(calls);
  },
  60000,
);

it.each(["fidelity-without-term", "fidelity-with-term", "consistency"])(
  "Q60 #38 a known mistranslation must not survive restart or a final passing score with %s",
  async (variant) => {
    mistakenDraft();
    termRound("p0001", variant);
    reply({ ...pass, terminology: [] });
    supply(1);
    await expect(prepareTerms()).rejects.toThrow("terminology-residual");
    const calls = network.mock.calls.length;
    await expect(prepareTerms()).rejects.toThrow("terminology-residual");
    expect(inspectDaily(f).articles[0]).toMatchObject({
      status: "stalled",
      reviewOutcome: "rejected",
      stalledReason: "terminology-residual",
      structured: {
        remaining: ["L", "M", "H"].map((level) => ({
          target: level + ".p0039",
          field: "text",
          count: 1,
        })),
      },
    });
    const publish = vi.fn();
    expect(releasePrepared(f)).toBe(1);
    expect(releasePrepared(f, publish, midnight)).toBe(1);
    expect(releasePrepared(f, publish, midnight)).toBe(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledTimes(calls);
    expect(
      readPublishedDay(f.output, date)!.edition.articles.map((a) =>
        a.id.slice(-1),
      ),
    ).toEqual(["2"]);
  },
  60000,
);

const prepareGroups = () =>
  runDaily({
    ...f,
    prepareOnly: true,
    start: true,
    reviewProtocol: "review-v9-scoped-v3",
  });
function groupRound(ids: string[]) {
  const issue = {
    basis: "term",
    reason: "同一职业误译",
    term: engineers,
    locations: termLocations(ids),
  };
  reply({ ...flagged, issues: [issue] });
  repairEngineers();
  return issue;
}
function sentData(index: number) {
  return JSON.parse(
    JSON.parse(String(network.mock.calls[index][1]!.body)).messages[1].content,
  );
}
it.each(["complete", "partial", "repaired"])(
  "Q64 #38 grouped daily approval after 15 authorized locations or a missing group (%s)",
  async (scenario) => {
    const ids = ["p0001", "p0002", "p0003", "p0038", "p0039"];
    mistakenDraft(ids);
    const all = scenario === "complete";
    const first = groupRound(all ? ids : ids.slice(0, 3));
    if (scenario === "repaired") groupRound(ids.slice(3));
    reply(pass);
    supply(1);
    const complete = scenario !== "partial";
    if (complete) await prepareGroups();
    else await expect(prepareGroups()).rejects.toThrow("terminology-residual");
    const n = rows[0].length;
    const batch = sentData(n + 1);
    expect(
      batch.tasks
        .flatMap((t: { target: string; also?: string[] }) => [
          t.target,
          ...(t.also ?? []),
        ])
        .sort(),
    ).toEqual(first.locations.map((l) => l.target).sort());
    expect(batch.issues).toHaveLength(1);
    const review = sentData(n + 2);
    expect(review.previousIssues).toEqual([first]);
    expect(review.termChecks[0].remaining).toEqual(
      all
        ? []
        : termLocations(ids.slice(3)).map((l) => ({
            target: l.target,
            field: "text",
            count: 1,
          })),
    );
    const calls = network.mock.calls.length;
    expect(calls).toBe(rows.flat().length + (scenario === "repaired" ? 6 : 4));
    await expect(prepareTerms()).rejects.toThrow("switch");
    if (complete) await prepareGroups();
    else await expect(prepareGroups()).rejects.toThrow("terminology-residual");
    const publish = vi.fn();
    expect(releasePrepared(f)).toBe(complete ? 2 : 1);
    expect(releasePrepared(f, publish, midnight)).toBe(complete ? 2 : 1);
    const edition = readPublishedDay(f.output, date)!.edition;
    expect(JSON.stringify(edition)).not.toMatch(
      /工头|同一职业误译|previousIssues/,
    );
    expect(network).toHaveBeenCalledTimes(calls);
    expect(publish).toHaveBeenCalledTimes(1);
  },
  60000,
);

it("Q64 holds 25 distinct edits before spending a revision request and keeps the approved sibling", async () => {
  const ids = Array.from(
    { length: 25 },
    (_, i) => "p" + String(i + 1).padStart(4, "0"),
  );
  mistakenDraft(ids);
  reply({
    ...flagged,
    issues: [
      {
        basis: "term",
        reason: "同一职业误译",
        term: engineers,
        locations: termLocations(ids).slice(0, 25),
      },
    ],
  });
  supply(1);
  await expect(prepareGroups()).rejects.toThrow("needs-evidence");
  await expect(prepareGroups()).rejects.toThrow("needs-evidence");
  expect(network).toHaveBeenCalledTimes(rows.flat().length + 2);
  expect(releasePrepared(f)).toBe(1);
}, 60000);

function prepareCompact() {
  return runDaily({
    ...f,
    prepareOnly: true,
    start: true,
    reviewProtocol: "review-v9-compact-v1",
  });
}
function supplyCompact(slot: number, verdict: unknown = pass) {
  for (const c of rows[slot])
    reply({
      ...c,
      paragraphs: c.paragraphs.map((p) => ({
        ...p,
        candidates: p.candidates.map(({ text, anchor, sentence }) => ({
          text,
          anchor,
          sentence,
          pos: "noun",
        })),
      })),
    });
  reply(verdict);
}
it("Q69 Q74 uses compact generation with dated independent group review, replays at zero cost and rejects a contract switch", async () => {
  const dates = { publishedAt: "2026-07-20" };
  dateTechArticle(dates);
  const originalIndex = readFileSync(index);
  supplyCompact(0);
  supplyCompact(1);
  await prepareCompact();
  const calls = network.mock.calls.length;
  expect(calls).toBe(rows[0].length + rows[1].length + 2);
  checkDateContext(dates);
  expect(sentData(0)).toHaveProperty("blocks");
  expect(sentData(0).context.previousChinese).toBeUndefined();
  expect(sentData(1).context.previousChinese).toBe(
    rows[0][0].paragraphs.at(-1)?.chinese,
  );
  expect(sentData(rows[0].length + 1).context.previousChinese).toBeUndefined();
  expect(sentData(rows[0].length + 1).context.terms).toEqual([]);
  expect(sentData(rows[0].length)).toHaveProperty("correctionChecks");
  expect(saved().checkpoints["shared-draft-v1"]).toBe("review-v9-compact-v1");
  const requested = network.mock.calls.map(
    ([, init]) => JSON.parse(String(init!.body)).model,
  );
  expect(requested).toEqual(
    rows.flatMap((chunks) => [
      ...chunks.map(() => "synthetic-editor"),
      "synthetic-review",
    ]),
  );
  expect(readFileSync(index)).toEqual(originalIndex);
  expect(existsSync(edition)).toBe(false);
  await prepareCompact();
  await expect(prepareGroups()).rejects.toThrow("switch");
  expect(releasePrepared(f)).toBe(2);
  expect(releasePrepared(f)).toBe(2);
  expect(network).toHaveBeenCalledTimes(calls);
}, 60000);

it("Q79 compact source review isolates the first article and reports partial at both midnight and 05:17", async () => {
  supplyCompact(0, {
    ...flagged,
    issues: [
      {
        basis: "source",
        term: null,
        reason: "原文预告了工具清单，但节选缺少清单。",
        locations: [
          {
            kind: "source_missing",
            target: "S.p0040",
            field: null,
            references: [],
          },
        ],
      },
    ],
  });
  supplyCompact(1);
  await expect(prepareCompact()).rejects.toThrow("source-review");
  expect(inspectDaily(f).articles).toMatchObject([
    { status: "stalled", stalledReason: "source-review" },
    { status: "approved" },
  ]);
  expect(existsSync(edition)).toBe(false);
  const frozen = readFileSync(ledger);
  vi.stubEnv("OPENAI_API_KEY", "");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const publish = vi.fn();
  const fallback = new Date("2026-12-26T04:17:00Z");
  for (const time of [midnight, fallback]) {
    expect(releasePrepared(f, publish, time)).toBe(1);
    expect(log).toHaveBeenLastCalledWith(
      expect.stringContaining('"status":"partial"'),
    );
    const result = readPublishedDay(f.output, date)!.edition;
    expect(result.articles.map((a) => a.id)).toEqual([
      "sample-daily-" + date + "-2",
    ]);
    expect(result.publishedAt).toBe(midnight.toISOString());
  }
  expect(publish).toHaveBeenCalledOnce();
  expect(readFileSync(ledger)).toEqual(frozen);
  expect(network).toHaveBeenCalledTimes(rows.flat().length + 2);
}, 60000);

it("Q83 binds both articles to the new planner before generation and preserves approvals on restart", async () => {
  const next = () =>
    runDaily({
      ...f,
      prepareOnly: true,
      start: true,
      reviewProtocol: "review-v9-compact-v2",
    });
  supplyCompact(0);
  supplyCompact(1);
  await next();
  expect(saved().checkpoints["shared-draft-v1"]).toBe("review-v9-compact-v2");
  const calls = rows.flat().length + 2;
  expect(network).toHaveBeenCalledTimes(calls);
  const bytes = readFileSync(ledger);
  await expect(prepareCompact()).rejects.toThrow("switch");
  await next();
  expect(releasePrepared(f)).toBe(2);
  expect(readFileSync(ledger)).toEqual(bytes);
  expect(network).toHaveBeenCalledTimes(calls);
}, 60000);
