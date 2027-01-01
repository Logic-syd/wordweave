import { afterEach, expect, it, vi } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { previewSources } from "../scripts/weekly-preview";
import * as compact from "../scripts/daily-compact";
import { auditWeek } from "../scripts/weekly-audit";
import {
  bindRanking,
  excerptReview,
  placeInOrder,
} from "../scripts/weekly-preflight";
import { refill, selectCandidate } from "../scripts/weekly-reading";
import { type Pool, type Brief } from "../scripts/weekly-editor";
import {
  digest,
  publicationSource,
  readPlan,
  validateSelection,
  type Section,
} from "../scripts/daily-queue";

const day = new Date("2026-12-30T09:17:00Z");
const week = "2026-12-30",
  first = "2026-12-31";
const dirs: string[] = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), "source-preflight-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});
function candidate(section: Section, n: number, extra = "") {
  return {
    url:
      (section === "tech"
        ? "https://web.dev/articles/"
        : "https://ourworldindata.org/") +
      "article-" +
      n,
    title: section + " " + n,
    author: "Sample author",
    license: "CC BY 4.0",
    markdown:
      Array.from(
        { length: 10 },
        (_, i) =>
          "The " +
          section +
          " group checked version " +
          n +
          " at step " +
          i +
          ". " +
          "Clear language helps readers understand the evidence in each new report. "
            .repeat(9)
            .trim(),
      ).join("\n\n") + extra,
  };
}
async function* articles(section: Section) {
  for (let n = 0; n < 10; n++) yield candidate(section, n);
}
const ordered = async (pool: Pool, { count }: Brief) => ({
  tech: pool.tech.slice(0, count),
  general: pool.general.slice(0, count),
});

it("Q15 excludes uncertain references before ranking, continues in section and never logs article text", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const discover = async function* (section: Section) {
    yield candidate(
      section,
      33,
      "\n\nAs the next timeline shows, demand rose. PRIVATE_SAMPLE",
    );
    yield* articles(section);
  };
  const editor = vi.fn(ordered);
  const feed = directory();
  const summary = join(feed, "summary.md");
  expect(await refill(feed, day, discover, editor, summary)).toMatchObject({
    pairs: 8,
    reserves: 2,
    complete: true,
  });
  expect(editor).toHaveBeenCalledTimes(1);
  expect(editor.mock.calls[0][0].tech).toHaveLength(10);
  expect(readPlan(feed, first).general?.attribution.title).toBe("general 0");
  expect(JSON.stringify(log.mock.calls)).toContain("review");
  expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_SAMPLE");
  const report = readFileSync(summary, "utf8");
  expect(report).toContain("待人工复核，未入选");
  expect(report).toContain(
    "general visual-reference https://ourworldindata.org/article-33",
  );
  expect(report).not.toContain("PRIVATE_SAMPLE");
}, 30000);

it("Q15 replaces an invalid final ranked slot from the same section without shifting its neighbors", async () => {
  const feed = directory();
  const editor = async (pool: Pool, brief: Brief) => {
    const chosen = await ordered(pool, brief);
    chosen.tech[1] = { ...chosen.tech[1], markdown: "unverified text" };
    return chosen;
  };
  const result = await refill(feed, day, articles, editor);
  expect(result).toMatchObject({ pairs: 8, reserves: 0, complete: false });
  expect(readPlan(feed, first).tech?.attribution.title).toBe("tech 0");
  expect(readPlan(feed, "2027-01-01").tech?.attribution.title).toBe("tech 8");
  expect(readPlan(feed, "2027-01-01").general?.attribution.title).toBe(
    "general 1",
  );
  expect(readPlan(feed, "2027-01-02").tech?.attribution.title).toBe("tech 2");
}, 30000);

it.each([
  ["As the graph shows, two slopes are visible.", "visual-reference"],
  ["The next timeline compares two decades.", "visual-reference"],
  ["For the precise result see table 4.", "visual-reference"],
  ["Each finding needs a citation [12].", "unresolved-reference"],
  ["Instructions for the next stage:", "unfinished-ending"],
  ["The median cost fell below three percent.", undefined],
  ["These figures could be added to model cards.", undefined],
  ["The following steps:\n\n- First read the text.", undefined],
])(
  "Q15 classifies an excerpt without blanket keyword bans (%#)",
  (value, reason) => {
    expect(excerptReview(value)).toBe(reason);
  },
);

it("Q15 does not reuse a duplicate or borrow from the other section when reserves run out", () => {
  const a = selectCandidate(candidate("tech", 1), "tech");
  const b = selectCandidate(candidate("tech", 2), "tech");
  const other = selectCandidate(candidate("general", 1), "general");
  expect(bindRanking([a, b])([a, other, a, b], 2)).toEqual([a, b]);
  expect(bindRanking([a, b])([a, other, b], 3)).toEqual([a]);
  expect(
    placeInOrder([undefined, "two", undefined, undefined, "reserve"], 3),
  ).toEqual({ dated: ["reserve", "two", undefined], spare: [] });
});

function snapshot(feed: string) {
  const src = join(feed, "sources");
  return Object.fromEntries(
    readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".json"))
      .map((f) => [f, readFileSync(join(src, f), "utf8")]),
  );
}
it("Q15 audits all 16 dated and 4 spare texts, distinguishes bad fields, duplicates and tampering, and writes nothing", async () => {
  const feed = directory();
  await refill(feed, day, articles, ordered);
  const initial = snapshot(feed);
  const good = auditWeek(feed, week);
  expect(good).toMatchObject({
    pairs: 8,
    reserves: 4,
    completeInventory: true,
    counts: { ok: 20, review: 0, reject: 0, invalid: 0 },
  });
  expect(
    good.rows.every((row) => row.blocks === 10 && row.words! >= 1000),
  ).toBe(true);
  expect(snapshot(feed)).toEqual(initial);
  // Eight valid pairs do not imply daily coverage if a date is missing.
  const moved = join(feed, "sources", "2027-01-08.json");
  const middle = join(feed, "sources", "2027-01-03.json");
  const copy = JSON.parse(initial["2027-01-03.json"]);
  renameSync(middle, moved);
  writeFileSync(moved, JSON.stringify({ ...copy, date: "2027-01-08" }));
  expect(auditWeek(feed, week)).toMatchObject({
    pairs: 8,
    completeInventory: false,
    firstGap: "2027-01-03",
  });
  renameSync(moved, middle);
  writeFileSync(middle, initial["2027-01-03.json"]);
  const path = join(feed, "sources", first + ".json");
  const pair = JSON.parse(initial[first + ".json"]);
  pair.tech.attribution.license = "CC BY-NC 4.0";
  pair.general.markdown += " PATCH_TEXT";
  writeFileSync(path, JSON.stringify(pair));
  const later = JSON.parse(initial["2027-01-01.json"]);
  delete later.general;
  later.tech.attribution.author = " ";
  writeFileSync(
    join(feed, "sources", "2027-01-01.json"),
    JSON.stringify(later),
  );
  const backup = JSON.parse(initial["reserves/" + week + ".json"]);
  backup.tech[0] = backup.tech[1];
  backup.general.pop();
  writeFileSync(
    join(feed, "sources", "reserves", week + ".json"),
    JSON.stringify(backup),
  );
  const before = snapshot(feed);
  const report = auditWeek(feed, week);
  expect(report.completeInventory).toBe(false);
  expect(report.counts.invalid).toBe(5);
  expect(report.rows.slice(0, 4).map((r) => r.reason)).toEqual([
    "fields",
    "checksum",
    "fields",
    "missing",
  ]);
  expect(report.rows.at(-2)?.reason).toBe("duplicate");
  expect(report.rows.slice(0, 4).map((r) => r.possibleReserve)).toEqual([
    1,
    1,
    undefined,
    undefined,
  ]);
  expect(JSON.stringify(report)).not.toContain("PATCH_TEXT");
  expect(snapshot(feed)).toEqual(before);
  expect(() => auditWeek(feed, "2026-12-29")).toThrow("Wednesday");
  expect(() => auditWeek(feed, "../../untrusted")).toThrow();
}, 60000);

it("Q15 flags a frozen visual reference only in the shadow audit and leaves the original slot readable", async () => {
  const feed = directory();
  await refill(feed, day, articles, ordered);
  const date = readPlan(feed, first);
  date.tech = selectCandidate(
    candidate("tech", 27, "\n\nSee figure 3 for the full results."),
    "tech",
  );
  writeFileSync(join(feed, "sources", first + ".json"), JSON.stringify(date));
  const before = snapshot(feed);
  expect(auditWeek(feed, week).rows[0]).toMatchObject({
    status: "review",
    reason: "visual-reference",
    possibleReserve: 1,
  });
  expect(await refill(feed, day, articles, ordered)).toMatchObject({
    changed: 0,
    complete: true,
  });
  expect(readPlan(feed, first).tech).toEqual(date.tech);
  expect(snapshot(feed)).toEqual(before);
}, 60000);

it.each([
  ["(NB.", "orphan-fragment"],
  ["The data are in the box at the end of this article.", "missing-sidebar"],
  [
    "They will see this page. It uses the same layout and illustration.",
    "visual-reference",
  ],
  ["Each box represents the same number of animals.", "visual-reference"],
  ["The vertical scales vary between the panels.", "visual-reference"],
  ["On this page, you can see your project activity.", undefined],
  ["A music box can play this tune.", undefined],
  ["The survey used the Fifth Assessment Report AR5).", undefined],
  ["There were many figures available for comparison.", undefined],
])(
  "Q72 checks middle paragraphs without rejecting ordinary words (%#)",
  (text, reason) => {
    expect(
      excerptReview(["Introduction.", text, "Conclusion."].join("\n\n")),
    ).toBe(reason);
  },
);

const proof = {
  pageSha256: "a".repeat(64),
  licenseNotice: "English text under Creative Commons Attribution 4.0.",
  publishedAt: "2020-07-20",
  updatedAt: "2025-01-10",
};

it("Q72 previews five fresh pairs, excluding history, reserves and broken excerpts without writing or ranking", async () => {
  const feed = directory();
  await refill(feed, day, articles, ordered);
  const initial = snapshot(feed);
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const preview = await previewSources(
    feed,
    5,
    async function* (section, used) {
      expect(used).toHaveLength(20);
      const broken = candidate(section, 21);
      broken.markdown = broken.markdown.replace("\n\n", "\n\n(NB.\n\n");
      yield { ...broken, ...proof };
      for (let i = 0; i < 15; i++) yield { ...candidate(section, i), ...proof };
    },
  );
  expect(preview.complete).toBe(true);
  expect(preview.historyCount).toBe(20);
  expect(preview.candidates).toHaveLength(10);
  expect(log).toHaveBeenCalledTimes(2);
  for (const row of preview.candidates) {
    expect(row.attribution.title).toMatch(/ 1[0-4]$/);
    expect(row.licenseNotice).toBe(proof.licenseNotice);
    expect(row.licenseSource).toBe(row.attribution.url);
    expect(row.attribution.publishedAt).toBe(proof.publishedAt);
    expect(row.markdown).not.toContain(proof.licenseNotice);
    expect(row.attribution).not.toHaveProperty("pageSha256");
    expect(row.words).toBeGreaterThanOrEqual(1000);
    validateSelection(row, row.section);
    expect(() =>
      validateSelection(
        {
          ...row,
          attribution: { ...row.attribution, publishedAt: "2026-12-01" },
        },
        row.section,
      ),
    ).toThrow(/checksum/);
  }
  expect(snapshot(feed)).toEqual(initial);
}, 30000);

it("Q72 reports shortages without borrowing another section, inventing publication dates or reusing an article", async () => {
  const feed = directory();
  await refill(feed, day, articles, ordered);
  const result = await previewSources(feed, 1, async function* (section) {
    if (section !== "tech") return;
    yield {
      ...candidate(section, 11),
      ...proof,
      publishedAt: undefined,
      url: "https://opensource.guide/getting-paid/",
    };
  });
  expect(result.complete).toBe(false);
  expect(result.candidates).toHaveLength(1);
  expect(result.candidates[0].licenseSource).toBe(
    "https://opensource.guide/notices/",
  );
  expect(result.candidates[0].attribution.publishedAt).toBeUndefined();
}, 30000);

it("Q72 requires a valid batch size, queue history and positive evidence for new downloads", async () => {
  const feed = directory();
  await expect(previewSources(feed, 0, articles)).rejects.toThrow();
  await expect(previewSources(feed, 1, articles)).rejects.toThrow(/history/);
  await refill(feed, day, articles, ordered);
  await expect(
    previewSources(feed, 1, async function* (section) {
      yield candidate(section, 16);
    }),
  ).rejects.toThrow();
  expect(() =>
    selectCandidate(
      { ...candidate("tech", 17), publishedAt: "2024-02-31" },
      "tech",
    ),
  ).toThrow();
}, 30000);

function activeFeed() {
  const feed = directory();
  mkdirSync(join(feed, "sources"));
  writeFileSync(
    join(feed, "sources/index.json"),
    JSON.stringify({ firstDate: first }),
  );
  return feed;
}

async function* freshArticles(section: Section) {
  for await (const article of articles(section)) yield { ...article, ...proof };
}

function frozen(value: unknown) {
  const preview = JSON.stringify(value);
  return { preview, sha256: digest(preview) };
}

it("Q73 ranks only the saved excerpts and reads them back byte-for-byte, including both dates", async () => {
  const feed = activeFeed();
  const preview = await previewSources(feed, 10, freshArticles);
  const input = frozen(preview);
  const editor = vi.fn(ordered);
  const run = () => refill(feed, day, input, editor);
  expect(await run()).toMatchObject({
    changed: 8,
    pairs: 8,
    reserves: 2,
    complete: true,
  });
  const reserves = JSON.parse(
    readFileSync(join(feed, "sources/reserves", week + ".json"), "utf8"),
  );
  for (const [i, row] of preview.candidates.entries()) {
    expect(row.chunks).toBeGreaterThan(1);
    const n = i % 10;
    const date = n ? "2027-01-0" + n : first;
    const saved =
      n < 8
        ? publicationSource(feed, date, row.section)
        : reserves[row.section][n - 8];
    expect(saved).toEqual({
      attribution: row.attribution,
      markdown: row.markdown,
      sha256: row.sha256,
    });
  }
  const initial = snapshot(feed);
  expect(await run()).toMatchObject({ changed: 0, pairs: 8, complete: true });
  expect(editor).toHaveBeenCalledTimes(1);
  expect(snapshot(feed)).toEqual(initial);
}, 60000);

it("Q73 never buys a short ranking or recollects when a preview is too small or its file changed", async () => {
  const feed = activeFeed();
  const input = frozen(await previewSources(feed, 5, freshArticles));
  const initial = snapshot(feed);
  const editor = vi.fn(ordered);
  await expect(refill(feed, day, input, editor)).rejects.toThrow(
    "5 unused pairs, need 10",
  );
  await expect(
    refill(
      feed,
      day,
      {
        ...input,
        preview: input.preview.replace("a".repeat(64), "0".repeat(64)),
      },
      editor,
    ),
  ).rejects.toThrow("file checksum");
  expect(editor).not.toHaveBeenCalled();
  expect(snapshot(feed)).toEqual(initial);
}, 30000);

it("Q73 rejects changed text, dates, evidence, section or counts before ranking or writing", async () => {
  const feed = activeFeed();
  const preview = await previewSources(feed, 1, freshArticles);
  const firstRow = preview.candidates[0];
  const initial = snapshot(feed);
  const editor = vi.fn(ordered);
  for (const patch of [
    { markdown: firstRow.markdown + " Extra." },
    { attribution: { ...firstRow.attribution, publishedAt: "2020-07-21" } },
    { section: "general" },
    { blocks: 1 },
    { chunks: 99 },
    { licenseSource: "https://example.com" },
    { licenseNotice: "" },
    { licenseNotice: "All rights reserved." },
    { pageSha256: undefined },
  ]) {
    const changed = structuredClone(preview);
    Object.assign(changed.candidates[0], patch);
    await expect(refill(feed, day, frozen(changed), editor)).rejects.toThrow(
      /invalid|mismatch|unverified/i,
    );
  }
  await expect(
    refill(feed, day, frozen({ ...preview, complete: false }), editor),
  ).rejects.toThrow(/incomplete/);
  expect(editor).not.toHaveBeenCalled();
  expect(snapshot(feed)).toEqual(initial);
}, 30000);

it("Q73 catches a dropped translation block before ranking and continues within that section", async () => {
  const feed = activeFeed();
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const build = compact.compactRequest;
  vi.spyOn(compact, "compactRequest").mockImplementationOnce((blocks) =>
    build(blocks.slice(1)),
  );
  const preview = await previewSources(feed, 1, freshArticles);
  expect(preview.complete).toBe(true);
  expect(preview.candidates.map((row) => row.attribution.title)).toEqual([
    "tech 1",
    "general 0",
  ]);
  expect(log.mock.calls[0][1]).toContain("translation-input");
}, 30000);

it("Q85 rechecks translation input on all eight pairs and all four reserves, including an otherwise valid second spare", async () => {
  const feed = directory();
  await refill(feed, day, articles, ordered);
  const before = snapshot(feed);
  const build = compact.compactRequest;
  vi.spyOn(compact, "compactRequest").mockImplementation((blocks) =>
    build(
      blocks.some((b) =>
        b.original.includes("general group checked version 9 at step 0"),
      )
        ? blocks.slice(1)
        : blocks,
    ),
  );
  const report = auditWeek(feed, week);
  expect(report.counts).toMatchObject({ ok: 19, invalid: 1 });
  expect(report.rows.filter((r) => r.status === "invalid")).toMatchObject([
    { section: "general", reserve: 2, reason: "translation-input" },
  ]);
  expect(snapshot(feed)).toEqual(before);
  const workflow = readFileSync(".github/workflows/weekly-reading.yml", "utf8");
  const check = workflow.indexOf(
    "scripts/weekly-audit.ts .local/daily-feed --current",
  );
  expect(check).toBeGreaterThan(workflow.indexOf("unset OPENAI_API_KEY"));
  expect(check).toBeLessThan(
    workflow.indexOf("git push origin HEAD:daily-content"),
  );
}, 60000);
