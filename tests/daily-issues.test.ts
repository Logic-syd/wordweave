// All examples and responses are synthetic. No production draft is embedded.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dailyReviewInput } from "../scripts/daily-review";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import { runDaily } from "../scripts/prepare-daily";
import { inspectDaily } from "../scripts/inspect-daily";
import { replayDaily } from "../scripts/daily-replay";
import { sourceForReplay } from "../scripts/daily-checkpoints";
import {
  asWorkingJournal,
  readJournal,
  serializeJournal,
  sha256,
} from "../scripts/daily-journal";
import { applyDailyRevision } from "../scripts/daily-revision";
import { learningEnglishWords } from "../src/lib/daily-publication";
import { parseSource } from "../src/lib/markdown";
import {
  syntheticFixture,
  reject,
  pass,
  response,
  date,
  cardIssue,
  eight,
  proseIssue,
} from "./fixtures/daily-recovery";

let root: string;
let f: ReturnType<typeof syntheticFixture>;
const network = vi.fn<typeof fetch>();
const publish = vi.fn();
const ledger = () => readJournal(join(f.work, "journal.json")).journal;
const persist = () =>
  writeFileSync(
    join(f.work, "journal.json"),
    serializeJournal(asWorkingJournal(f.save(), date)),
  );
const editionPath = () => join(f.output, "editions", date + ".json");
const readArticle = () =>
  JSON.parse(readFileSync(editionPath(), "utf8")).articles[0];
beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic-unused-key");
  vi.stubEnv("DAILY_OPENAI_MODEL", "synthetic-editor");
  vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", "synthetic-review");
  vi.stubEnv("LLM_CHUNK_CONCURRENCY", "1");
  network.mockReset().mockRejectedValue(new Error("No unmocked requests"));
  publish.mockClear();
  vi.stubGlobal("fetch", network);
  root = mkdtempSync(join(tmpdir(), "synthetic-issue-"));
  f = syntheticFixture(root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

it.each([
  "explanation",
  "exampleTranslation",
  "example",
  "lemma",
  "partOfSpeech",
  "grammar",
] as const)(
  "R04/R05 compares %s in sameAs and sends the actual teaching fields",
  (field) => {
    const a = f.article("1");
    const { markdown } = a.source;
    a.versions.low = structuredClone(a.versions.medium);
    a.versions.high = structuredClone(a.versions.medium);
    const old = a.fingerprint();
    const t = a.versions.medium.content.terms[0];
    if (field === "grammar") t.grammar.note = "独有的备注";
    else if (field === "partOfSpeech") t.partOfSpeech = "verb";
    else t[field] = "only-in-medium-" + field;
    const input = dailyReviewInput(markdown, a.versions);
    const row = input.paragraphs[0] as unknown as {
      medium: { sameAs?: string; cards: string[][] };
      high: { sameAs?: string };
    };
    expect(row.medium.sameAs).toBeUndefined();
    expect(row.high.sameAs).toBe("low");
    const ref = row.medium.cards[0][3];
    const { id, ...teaching } = t;
    expect(input.dictionary[ref]).toEqual(teaching);
    expect(row.medium.cards[0][4]).toEqual(id);
    expect(Object.keys(input.dictionary)).toHaveLength(3);
    expect(dailyVersionsFingerprint(markdown, a.versions)).not.toBe(old);
  },
);

it("R01/R02 #18 corrects an exact viewport size card locally, preserving every receipt and independently reviewing the resulting triple", async () => {
  const a = f.article("1");
  const old = a.fingerprint();
  const prior = a.review(reject(cardIssue));
  const before = structuredClone(a.versions);
  persist();
  const calls = structuredClone(ledger().calls);
  network.mockResolvedValueOnce(response(pass));
  await runDaily({ ...f, articleCount: 1, publish });
  const article = readArticle();
  const after = ledger();
  const final = dailyVersionsFingerprint(a.source.markdown, article.versions);
  expect(final).not.toEqual(old);
  expect(article.versions.low).toEqual(before.low);
  expect(article.versions.high).toEqual(before.high);
  const revised = article.versions.medium.content;
  const original = before.medium.content;
  expect(revised.paragraphs[22].segments[0]).toEqual({
    ...original.paragraphs[22].segments[0],
    meaning: "视口尺寸",
  });
  expect(
    revised.paragraphs.filter((p: { id: string }) => p.id !== "p0023"),
  ).toEqual(original.paragraphs.filter((p) => p.id !== "p0023"));
  const term = revised.terms.find(
    (t: { id: string }) => t.id === revised.paragraphs[22].segments[0].termId,
  );
  expect(term.meaning).toBe("视口尺寸");
  expect(term.explanation).toMatch(/宽度.*高度/);
  expect(term.exampleTranslation).toContain("视口尺寸");
  expect(term.example).toMatch(/viewport size/i);
  expect(learningEnglishWords(revised, a.source.markdown)).toEqual(
    learningEnglishWords(original, a.source.markdown),
  );
  expect(after.calls.slice(0, -1)).toEqual(calls);
  expect(after.checkpoints[prior]).toEqual(reject(cardIssue));
  expect(after.calls.at(-1)?.stage).toBe("1.review-v7-" + final);
  expect(article.versions.medium.processing).toEqual(before.medium.processing);
  expect(article.review.processing.completionIds).toEqual(["synthetic-new-1"]);
  expect(network).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(network.mock.calls[0][1]?.body));
  expect(body.model).toBe("synthetic-review");
  expect(body.messages[1].content).toContain(term.explanation);
  if (after.version !== 2) throw Error();
  expect(after.progress["1"]).toMatchObject({
    status: "approved",
    revisions: [
      {
        parent: old,
        kind: "card-sense",
        origin: "local",
        level: "medium",
        fingerprint: final,
      },
    ],
  });
  expect(inspectDaily(f).articles[0]).toMatchObject({
    status: "published",
    reviewFingerprint: final,
  });
});

it("R06 rejects an entire short sentence appended to Chinese even below 30 words", () => {
  const a = f.article("1");
  const draft = a.versions.high.content;
  const p = structuredClone(draft.paragraphs[8]);
  const original = "A payment may be delayed when the network fails.";
  const source = a.source.markdown.replace(p.original!, original);
  draft.paragraphs[8].original = p.original = original;
  p.segments = [
    { type: "text", text: "网络故障时，付款可能会延迟。 " + original },
  ];
  expect(() =>
    applyDailyRevision(
      source,
      draft,
      { paragraphs: [p], terms: [] },
      { minimum: 20, issues: [proseIssue] },
    ),
  ).toThrow(/copies its entire English source/);
});

it("R06/R09 includes bilingual repetition evidence from a recovered density patch even when an earlier approval exists", () => {
  const a = f.article("2");
  a.failedChain();
  const input = dailyReviewInput(a.source.markdown, a.versions);
  expect(
    input.repetitionChecks
      .filter((x) => x.level === "high")
      .map((x) => x.paragraphId),
  ).toEqual(eight);
  f.save();
  const report = inspectDaily(f).articles[1];
  expect(report).toMatchObject({
    reviewOutcome: "rejected",
    status: "stalled",
    requiresIndependentReview: true,
  });
});

it("#13 refuses the missing licensed queue before any request, without falling back to original generation", async () => {
  renameSync(join(f.output, "sources"), join(root, "other"));
  await expect(runDaily({ ...f, start: true, publish })).rejects.toThrow(
    /Weekly reading queue missing/,
  );
  expect(network).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(ledger().attempts).toBe(0);
});

function setShortSource() {
  const plan = JSON.parse(readFileSync(f.sourcePath, "utf8"));
  const source = Array.from(
    { length: 10 },
    (_, i) =>
      Array(i < 3 ? 80 : 79)
        .fill("workflow")
        .join(" ") + ".",
  ).join("\n\n");
  plan.tech.markdown = source;
  plan.tech.sha256 = sha256(JSON.stringify([plan.tech.attribution, source]));
  writeFileSync(f.sourcePath, JSON.stringify(plan));
  expect(parseSource(source)).toHaveLength(10);
}
it("#13 rejects a licensed 793 word article before requests or publication", async () => {
  setShortSource();
  await expect(
    runDaily({ ...f, articleCount: 1, start: true, publish }),
  ).rejects.toThrow(/793 English prose words/);
  expect(network).not.toHaveBeenCalled();
  expect(ledger().attempts).toBe(0);
  expect(existsSync(editionPath())).toBe(false);
});

function overfullLow() {
  const a = f.article("1");
  const draft = a.versions.low.content;
  const id = "synthetic-width-height";
  draft.terms.push({
    ...draft.terms[0],
    id,
    lemma: "width and height",
    meaning: "宽度和高度",
    partOfSpeech: "noun",
  });
  const targetIds: string[] = [];
  for (const p of draft.paragraphs.slice(6, 30)) {
    p.segments.push(
      { type: "text", text: "还要核对" },
      {
        type: "term",
        text: "width and height",
        termId: id,
        meaning: "宽度和高度",
        sentence: p.original!.split(". ")[1],
      },
      { type: "text", text: "。" },
    );
    targetIds.push(p.id);
  }
  draft.paragraphs[0].segments.push({ type: "text", text: " screen" });
  return { a, draft, targetIds };
}

it("#6 fixes a safe 115→100 low overrun without another editor call; preserves all six required cards and obtains a new review", async () => {
  const { a, draft } = overfullLow();
  expect(learningEnglishWords(draft, a.source.markdown)).toBe(115);
  const prior = a.review(pass);
  persist();
  network.mockResolvedValueOnce(response(pass));
  await runDaily({ ...f, articleCount: 1, publish });
  const article = readArticle();
  const after = ledger();
  const result = article.versions.low.content;
  expect(learningEnglishWords(result, a.source.markdown)).toBe(100);
  expect(result.terms.length).toBeGreaterThanOrEqual(6);
  expect(article.versions.medium).toEqual(a.versions.medium);
  expect(article.versions.high).toEqual(a.versions.high);
  expect(article.versions.low.processing).toEqual(a.versions.low.processing);
  expect(after.checkpoints[prior]).toEqual(pass);
  expect(after.calls.at(-1)?.stage).toBe(
    "1.review-v7-" +
      dailyVersionsFingerprint(a.source.markdown, article.versions),
  );
  expect(network).toHaveBeenCalledTimes(1);
  if (after.version !== 2) throw Error();
  expect(after.progress[1]).toMatchObject({
    revisions: [{ kind: "density", origin: "local" }],
  });
});

it("#6 only fills a 106→100 residual gap inside the density scope, preserving protected edits", () => {
  const { a, draft, targetIds } = overfullLow();
  const changed = draft.paragraphs.slice(6, 9).map((p) => ({
    ...p,
    segments: [
      ...p.segments.slice(0, -3),
      { type: "text" as const, text: "宽度和高度。" },
    ],
  }));
  const scope = new Set(targetIds.slice(0, 6));
  const preserve = targetIds.slice(3, 4);
  const limits = {
    issues: ["density"],
    densityOnly: true,
    minimum: 20,
    maximum: 100,
    preserve,
  };
  const result = applyDailyRevision(
    a.source.markdown,
    draft,
    { paragraphs: changed, terms: [] },
    limits,
    scope,
  );
  expect(learningEnglishWords(result, a.source.markdown)).toBe(100);
  for (const p of draft.paragraphs)
    if (!scope.has(p.id) || preserve.includes(p.id))
      expect(result.paragraphs.find((other) => other.id === p.id)).toEqual(p);
  expect(() =>
    applyDailyRevision(
      a.source.markdown,
      draft,
      { paragraphs: changed, terms: [] },
      { ...limits, preserve: targetIds.slice(3) },
      scope,
    ),
  ).toThrow(/106 English words/);
});

it("Q10 #6 replays an eleven-paragraph cut only with the bounded retry's second receipt", async () => {
  const a = f.article("1");
  const draft = a.versions.low.content;
  const sizes = [15, 15, 20, 14, 12, 15, 29, 13, ...Array(9).fill(10)];
  for (const p of draft.paragraphs) {
    const n = p.segments.some((s) => s.type === "term")
      ? 0
      : (sizes.shift() ?? 0);
    p.segments.at(-1)!.text = "团队会检查屏幕。" + " width".repeat(n);
  }
  expect(learningEnglishWords(draft, a.source.markdown)).toBe(231);
  a.review(pass, 7);
  persist();
  const scopes: string[][] = [];
  network.mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const input = JSON.parse(body.messages[1].content);
    if (body.model === "synthetic-review") return response(pass, 3);
    const plan = input.retentionPlan.paragraphs as {
      id: string;
      currentEnglishWords: number;
      maximumEnglishWords: number;
    }[];
    scopes.push(input.editableParagraphIds);
    let remaining = 115;
    const paragraphs = plan.map((p) => {
      const reduce = Math.min(remaining, p.currentEnglishWords);
      remaining -= reduce;
      const left =
        scopes.length === 1
          ? p.currentEnglishWords - reduce
          : p.maximumEnglishWords;
      return {
        id: p.id,
        segments: [
          {
            type: "text",
            text: "团队会检查屏幕宽度。" + " width".repeat(left),
          },
        ],
      };
    });
    return response({ terms: [], paragraphs }, scopes.length);
  });
  await runDaily({ ...f, articleCount: 1, publish });
  expect(scopes.map((s) => s.length)).toEqual([8, 11]);
  expect(network).toHaveBeenCalledTimes(3);
  const article = readArticle();
  expect(
    learningEnglishWords(article.versions.low.content, a.source.markdown),
  ).toBe(70);
  const saved = ledger();
  const source = sourceForReplay(saved, f.output, date, "1");
  const replay = () => replayDaily({ date, slot: "1", source, journal: saved });
  expect(replay().action.kind).toBe("approved");
  const first = saved.calls.findIndex((c) =>
    c.stage.startsWith("1.low.revision-v6-"),
  );
  expect(first).toBeGreaterThan(0);
  const repaired = saved.checkpoints[saved.calls[first].stage] as typeof draft;
  const unrelated = repaired.paragraphs.at(-1)!.segments[0];
  const priorText = unrelated.text;
  unrelated.text = "不应修改的段落。";
  expect(replay).toThrow(/scope/);
  unrelated.text = priorText;
  saved.calls.splice(first, 1);
  expect(replay).toThrow(/scope/);
  expect(network).toHaveBeenCalledTimes(3);
});

it("R09 protects the corrected eight paragraphs through a density repair, then obeys a fresh rejection", async () => {
  const a = f.article("1");
  const draft = a.versions.high.content;
  for (const p of draft.paragraphs)
    p.segments.at(-1)!.text =
      "团队会核对 the actual screen width and height，方便读者。";
  a.review(reject(proseIssue), 7);
  persist();
  const initial = readFileSync(join(f.output, "index.json"));
  const patched = draft.paragraphs
    .filter((p) => eight.includes(p.id))
    .map((p) => ({
      ...p,
      segments: [{ type: "text", text: "团队会核对 width，方便读者。" }],
    }));
  const reviewInputs: Record<string, unknown>[] = [];
  const repairScopes: string[][] = [];
  network.mockImplementation(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const input = JSON.parse(body.messages[1].content);
    const sequence = network.mock.calls.length;
    if (body.model === "synthetic-review") {
      reviewInputs.push(input);
      return response(
        reviewInputs.length === 1 ? pass : reject(proseIssue),
        sequence,
      );
    }
    const ids: string[] = input.editableParagraphIds;
    repairScopes.push(ids);
    if (repairScopes.length === 1)
      return response({ paragraphs: patched, terms: [] }, sequence);
    const paragraphs = draft.paragraphs
      .filter((p) => ids.includes(p.id))
      .map((old) => {
        const p = structuredClone(old);
        p.segments.at(-1)!.text =
          "团队会核对 the actual width and height in different situations before they choose a design。";
        return p;
      });
    return response({ paragraphs, terms: [] }, sequence);
  });
  const options = { ...f, articleCount: 1 as const, publish };
  await expect(runDaily(options)).rejects.toThrow(/stalled/);
  expect(repairScopes).toHaveLength(2);
  expect(repairScopes[0]).toEqual(eight);
  expect(repairScopes[1].length).toBeGreaterThan(0);
  expect(repairScopes[1].filter((id) => eight.includes(id))).toEqual([]);
  expect(reviewInputs).toHaveLength(2);
  expect(reviewInputs[1].recheck).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ level: "high", paragraphIds: eight }),
    ]),
  );
  const after = ledger();
  if (after.version !== 2) throw Error();
  expect(after.progress[1]).toMatchObject({
    status: "stalled",
    reviewOutcome: "rejected",
    requiresIndependentReview: true,
    revisions: [{ kind: "editorial" }, { kind: "density", preserve: eight }],
    reviews: [
      { result: reject(proseIssue) },
      { result: pass },
      { result: reject(proseIssue) },
    ],
  });
  expect(after.calls.at(-1)?.stage).toContain("review-v7-");
  expect(after.calls.at(-1)?.stage).not.toEqual(after.calls.at(-3)?.stage);
  await expect(runDaily(options)).rejects.toThrow(/stalled/);
  expect(network).toHaveBeenCalledTimes(4);
  expect(readFileSync(join(f.output, "index.json"))).toEqual(initial);
  expect(existsSync(editionPath())).toBe(false);
  expect(publish).not.toHaveBeenCalled();
}, 60000);

it("R02 handles another pure card issue via the scoped model contract and never asks for prose", async () => {
  const a = f.article("1");
  const issue = "[card-sense] medium p0001 screen 的词卡释义错误";
  a.review(reject(issue), 7);
  persist();
  const before = structuredClone(a.versions.medium.content);
  const id = before.terms[0].id;
  const replacement = {
    id,
    meaning: "显示屏",
    explanation: "此处指设备的显示屏。",
    example: "This screen is bright.",
    exampleTranslation: "这块显示屏很亮。",
  };
  network.mockResolvedValueOnce(
    response({ paragraphs: [], terms: [replacement] }),
  );
  network.mockResolvedValueOnce(response(pass, 2));
  await runDaily({ ...f, articleCount: 1, publish });
  const article = readArticle();
  const after = article.versions.medium.content;
  const input = JSON.parse(
    JSON.parse(String(network.mock.calls[0][1]?.body)).messages[1].content,
  );
  expect(input.targets).toHaveLength(1);
  expect(input.targets[0].before).toEqual(before.terms[0]);
  expect(after.terms[0]).toMatchObject(replacement);
  expect(after.paragraphs[0].segments[0]).toEqual({
    ...before.paragraphs[0].segments[0],
    meaning: "显示屏",
  });
  expect(after.paragraphs.slice(1)).toEqual(before.paragraphs.slice(1));
  expect(article.versions.low).toEqual(a.versions.low);
  expect(article.versions.high).toEqual(a.versions.high);
  expect(network).toHaveBeenCalledTimes(2);
  expect(ledger().calls.at(-1)?.stage).toContain("review-v7-");
});

it("R03 stops two invalid replies on restart without spending on the same failing repair again", async () => {
  const a = f.article("1");
  a.review(
    reject(
      cardIssue.replace("p0023", "p0001").replace("viewport size", "screen"),
    ),
    7,
  );
  persist();
  for (const n of [1, 2])
    network.mockResolvedValueOnce(response({ paragraphs: [], terms: [] }, n));
  const run = () => runDaily({ ...f, articleCount: 1, publish });
  await expect(run()).rejects.toThrow();
  const after = ledger();
  await expect(run()).rejects.toThrow(/validation-limit/);
  expect(network).toHaveBeenCalledTimes(2);
  expect(ledger().attempts).toEqual(after.attempts);
  expect(existsSync(editionPath())).toBe(false);
});

it("R07 allows natural mixed reading, meaningful following clauses, links and code", async () => {
  const { assertNoDailySourceCopy, dailyRepetitionChecks } =
    await import("../scripts/daily-overlap");
  const source =
    "The server may log an error when the network fails. The client can retry after five seconds.\n\nRead [the guide](https://example.com) and use `getStatus()`.\n\n~~~js\nconst message = 'Keep this example';\n~~~";
  const blocks = parseSource(source);
  const a = f.article("1");
  const draft = structuredClone(a.versions.high.content);
  draft.paragraphs = blocks.map((b, i) => ({
    id: b.id,
    original: b.original,
    segments: [
      {
        type: "text",
        text:
          i === 0
            ? "网络中断时，服务器可能会 log an error，随后 the client can retry after five seconds。"
            : i === 1
              ? "阅读 [the guide](https://example.com) 并使用 `getStatus()`。"
              : b.original,
      },
    ],
  }));
  expect(() => assertNoDailySourceCopy(draft, blocks)).not.toThrow();
  expect(
    dailyRepetitionChecks(draft, blocks).every(
      (x) => x.paragraphId === "p0001" && x.reason === "check-clause",
    ),
  ).toBe(true);
  expect(draft.paragraphs[1].segments[0].text).toContain("`getStatus()`");
  expect(draft.paragraphs[2].segments[0].text).toBe(blocks[2].original);
});

it.each(["review", "revision"] as const)(
  "limits %s replies across a restart between the two attempts",
  async (kind) => {
    const a = f.article("1");
    if (kind === "revision")
      a.review(reject("[card-sense] medium p0001 screen 的词卡释义错误"), 7);
    persist();
    const plan = inspectDaily(f).articles[0];
    if (!("nextStage" in plan) || !plan.nextStage)
      throw new Error("Missing synthetic target");
    const stage = plan.nextStage;
    const failed = {
      ...f.journal.calls.at(-1)!,
      id: "synthetic-failure-1",
      stage,
      incomplete: true,
    };
    f.journal.calls.push(failed);
    persist();
    const before = ledger();
    network
      .mockResolvedValueOnce(response({ paragraphs: [], terms: [] }))
      .mockResolvedValueOnce(response(pass, 2));
    const run = () => runDaily({ ...f, articleCount: 1, publish });
    await expect(run()).rejects.toThrow();
    const after = ledger();
    expect(network).toHaveBeenCalledTimes(1);
    expect(after.attempts).toEqual(before.attempts + 1);
    if (after.version !== 2) throw new Error();
    expect(after.progress[1]).toMatchObject({
      status: "stalled",
      stalledReason: "validation-limit",
      failedStage: stage,
    });
    expect(inspectDaily(f).articles[0]).toMatchObject({
      status: "stalled",
      reviewOutcome: kind === "review" ? "pending" : "rejected",
    });
    await expect(run()).rejects.toThrow(/validation-limit/);
    expect(network).toHaveBeenCalledTimes(1);
    expect(ledger().calls).toEqual(after.calls);
    expect(publish).not.toHaveBeenCalled();
    expect(existsSync(editionPath())).toBe(false);
  },
  60000,
);

it("R06 prevents a pasted full source at polish time and on restoring an unreviewed candidate", async () => {
  const { DailyModel } = await import("../scripts/daily-model");
  const { polishDailyVersion } = await import("../scripts/daily-polish");
  const a = f.article("1");
  const draft = a.versions.high.content;
  const p = draft.paragraphs[8];
  p.segments.push({ type: "text", text: p.original! });
  const reply = {
    paragraphs: draft.paragraphs.map(({ id, segments, translationStatus }) => ({
      id,
      segments,
      translationStatus,
    })),
  };
  network
    .mockResolvedValueOnce(response(reply, 1))
    .mockResolvedValueOnce(response(reply, 2));
  const model = new DailyModel(join(root, "mock-polish"));
  await expect(
    polishDailyVersion(
      model,
      "1",
      "high",
      a.source.markdown,
      draft,
      AbortSignal.timeout(10000),
    ),
  ).rejects.toThrow(/copies its entire English source/);
  expect(model.savedCheckpoints()).not.toHaveProperty("1.high.polish-v1");
  persist();
  expect(inspectDaily(f).articles[0]).toMatchObject({
    status: "stalled",
    stalledReason: "source-copy",
  });
  await expect(runDaily({ ...f, articleCount: 1, publish })).rejects.toThrow(
    /source-copy/,
  );
  expect(network).toHaveBeenCalledTimes(2);
  expect(publish).not.toHaveBeenCalled();
});
it("R07 an English example quoted naturally in a Chinese sentence is not an appended translation", async () => {
  const { dailyRepetitionChecks } = await import("../scripts/daily-overlap");
  const blocks = parseSource("It can work.");
  const draft = f.article("1").versions.high.content;
  draft.paragraphs = [
    {
      id: blocks[0].id,
      original: blocks[0].original,
      segments: [
        {
          type: "text",
          text: "作者举了一个例子。比如用“It can work.”来表达一种可能。",
        },
      ],
    },
  ];
  expect(dailyRepetitionChecks(draft, blocks)).toEqual([]);
});
it.each(["card-sense", "prose"] as const)(
  "R03/R08 never resumes a v6 %s checkpoint with out-of-scope changes",
  (kind) => {
    const a = f.article("1");
    a.review(
      reject(
        kind === "card-sense"
          ? "[card-sense] medium p0001 screen 的词卡释义错误"
          : "medium p0008 语序错误",
      ),
      7,
    );
    persist();
    const plan = inspectDaily(f).articles[0];
    if (!("nextStage" in plan) || !plan.nextStage) throw new Error();
    const stage = plan.nextStage;
    const content = structuredClone(a.versions.medium.content);
    content.paragraphs[9].segments[0].text += "无关段落。";
    f.journal.checkpoints[stage] = content;
    f.journal.calls.push({
      ...f.journal.calls.at(-1)!,
      id: "synthetic-wrong-scope",
      stage,
    });
    persist();
    expect(() => inspectDaily(f)).toThrow(/scope|unrelated/i);
    expect(network).not.toHaveBeenCalled();
  },
);

it("#13/#14 keeps an approved second article and reports partial when the first source is too short", async () => {
  const a = f.article("2");
  a.review(pass);
  persist();
  setShortSource();
  const first = ledger();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    for (let i = 0; i < 2; i++) {
      await expect(runDaily({ ...f, publish })).rejects.toThrow(
        /1\/2 approved.*793 English prose words/,
      );
      const article = readArticle();
      expect(article.id).toBe("sample-daily-" + date + "-2");
      expect(article.sourceText).toBe(a.source.markdown);
      expect(ledger().calls).toEqual(first.calls);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(network).not.toHaveBeenCalled();
    }
    const reports = log.mock.calls
      .map((args) => String(args[0]))
      .filter((s) => s.startsWith("{"))
      .map((s) => JSON.parse(s));
    expect(reports).toHaveLength(2);
    for (const r of reports) {
      expect(r).toMatchObject({
        date,
        publicationStatus: "partial",
        articles: 1,
      });
      expect(r).not.toHaveProperty("published");
    }
  } finally {
    log.mockRestore();
  }
}, 60000);

it("R05 a card-only explanation fix invalidates approval and identifies the unchanged occurrence for recheck", async () => {
  const a = f.article("1");
  a.review(reject("[card-sense] medium p0001 screen 的词卡解释不准确"), 7);
  persist();
  const before = a.fingerprint();
  const { id, meaning, example, exampleTranslation } =
    a.versions.medium.content.terms[0];
  const explanation = "这里指设备上用于显示内容的屏幕。";
  network.mockResolvedValueOnce(
    response({
      paragraphs: [],
      terms: [{ id, meaning, example, exampleTranslation, explanation }],
    }),
  );
  network.mockResolvedValueOnce(response(pass, 2));
  await runDaily({ ...f, articleCount: 1, publish });
  const article = readArticle();
  expect(article.versions.medium.content.paragraphs).toEqual(
    a.versions.medium.content.paragraphs,
  );
  const after = dailyVersionsFingerprint(a.source.markdown, article.versions);
  expect(after).not.toEqual(before);
  expect(ledger().calls.at(-1)?.stage).toBe("1.review-v7-" + after);
  const input = JSON.parse(
    JSON.parse(String(network.mock.calls[1][1]?.body)).messages[1].content,
  );
  expect(input.recheck).toContainEqual({
    level: "medium",
    reason: "card-sense",
    paragraphIds: ["p0001"],
  });
  expect(JSON.stringify(input.dictionary)).toContain(explanation);
});

it.each([true, false])(
  "Q03 merges a mixed repair without echoing unchanged prose and requires independent review (approved=%s)",
  async (approved) => {
    const a = f.article("1");
    const { content } = a.versions.medium;
    const original = structuredClone(content);
    const explanation = "此处指设备上显示页面内容的屏幕。";
    const term = { ...content.terms[0], explanation };
    const text = "为了方便读者，示例中应核对 width and height carefully。";
    const issue = "medium p0008 删除句尾的重复分句";
    a.review(
      {
        ...reject(issue),
        issues: [
          issue,
          `[card-sense] medium p0001 ${term.id} screen 解释不准确`,
        ],
      },
      7,
    );
    persist();
    network
      .mockResolvedValueOnce(
        response({
          paragraphs: [{ id: "p0008", segments: [{ type: "text", text }] }],
          terms: [term],
        }),
      )
      .mockResolvedValueOnce(response(approved ? pass : reject(issue), 2));
    const run = () => runDaily({ ...f, articleCount: 1, publish });
    if (!approved) {
      await expect(run()).rejects.toThrow(/stalled/);
      await expect(run()).rejects.toThrow(/stalled/);
      expect(ledger().calls.at(-1)?.stage).toContain(".review-v7-");
      expect(network).toHaveBeenCalledTimes(2);
      expect(existsSync(editionPath())).toBe(false);
      expect(publish).not.toHaveBeenCalled();
      return;
    }
    await run();
    expect(network).toHaveBeenCalledTimes(2);
    const result = readArticle();
    const actual = result.versions.medium.content;
    expect(actual.paragraphs[0]).toEqual(original.paragraphs[0]);
    expect(actual.terms[0]).toEqual(term);
    expect(actual.paragraphs[7].segments).toEqual([{ type: "text", text }]);
    expect(result.versions.low.content).toEqual(a.versions.low.content);
    expect(result.versions.high.content).toEqual(a.versions.high.content);
    const fp = dailyVersionsFingerprint(a.source.markdown, result.versions);
    expect(fp).not.toEqual(a.fingerprint());
    expect(ledger().calls.at(-1)?.stage).toBe("1.review-v7-" + fp);
    const input = JSON.parse(
      JSON.parse(String(network.mock.calls[1][1]?.body)).messages[1].content,
    );
    expect(input.recheck).toContainEqual({
      level: "medium",
      reason: "editorial",
      paragraphIds: ["p0001", "p0008"],
    });
    expect(JSON.stringify(input.dictionary)).toContain(explanation);
  },
);
