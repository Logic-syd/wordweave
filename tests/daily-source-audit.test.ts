import { afterEach, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { auditWeek } from "../scripts/weekly-audit";
import {
  bindRanking,
  excerptReview,
  placeInOrder,
} from "../scripts/weekly-preflight";
import { refill, selectCandidate } from "../scripts/weekly-reading";
import { type Pool, type Brief } from "../scripts/weekly-editor";
import { readPlan, type Section } from "../scripts/daily-queue";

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

it("Q15 Q35 excludes repeated passages and uncertain references before ranking, continues in section and never logs article text", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const discover = async function* (section: Section) {
    yield candidate(
      section,
      33,
      "\n\nAs the next timeline shows, demand rose. PRIVATE_SAMPLE",
    );
    yield candidate(section, 34, `\n\n${plain}\n\n${plain}`);
    yield candidate(section, 35, `\n\n- ${plain}\n- ${plain}`);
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
  expect(report).toContain(
    "tech repeated-paragraph https://web.dev/articles/article-34",
  );
  expect(report).toContain(
    "tech repeated-list-item https://web.dev/articles/article-35",
  );
  expect(report).not.toContain(plain);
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

const reports =
  "provides historical performance reports for every website in your account, including detailed navigation timing, resource usage and layout changes across different browsers.";
const listEntry = "North Star " + reports;
const similarEntry = "North Star " + reports.replace("detailed", "monthly");
it.each([
  [`- ${listEntry}\n- ${similarEntry}`, "repeated-list-item"],
  ["1. **Beacon** Beacon measures loading speed.", "repeated-list-name"],
  [`- ${listEntry}\n- South Star ${reports}`, undefined],
  [`- ${listEntry}\n- North Star can also export files.`, undefined],
  [`- ${listEntry}\n- Other details.\n- ${similarEntry}`, undefined],
  [`${listEntry}\n\n${similarEntry}`, undefined],
  ["- This is very very useful.", undefined],
  [`- It ${reports}\n- It ${reports.replace("detailed", "weekly")}`, undefined],
])(
  "Q30 limits repeated-name and duplicate-item review to list evidence (%#)",
  (value, reason) => {
    expect(excerptReview(value)).toBe(reason);
  },
);

const plain = "It " + reports;
it.each([
  [`${plain}\n\n${plain}`, "repeated-paragraph"],
  [
    `${plain}\n\n## Examples\n\nA separate thought.\n\n${plain.replace("every website", "every\nwebsite")}`,
    "repeated-paragraph",
  ],
  [`- ${plain}\n- ${plain}`, "repeated-list-item"],
  [`1. ${reports}\n2. A short note.\n3. ${reports}`, "repeated-list-item"],
  [`${plain}\n\n- ${plain}`, undefined],
  [`In 2011 ${reports}\n\nIn 2012 ${reports}`, undefined],
  ["Check your settings.\n\nCheck your settings.", undefined],
  ["- Repeat the test.\n- Repeat the test.", undefined],
  [`## ${plain}\n\n## ${plain}`, undefined],
  [`~~~example\n${plain}\n\n${plain}\n~~~`, undefined],
  [`- \`${plain}\`\n- \`${plain}\``, undefined],
])(
  "Q35 screens repeated full passages before ranking without recasting examples as prose (%#)",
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

const missingBars =
  "The height of each bar is proportional to the amount of goods traded.";
const brokenClause =
  "First, designers being product testing. designers collect the results.";
const doubleVerb =
  "A computer is learns and performs tasks without further instructions.";

it.each([
  [missingBars, "visual-reference"],
  [
    "The **length** of each bar\nrepresents the annual cost.",
    "visual-reference",
  ],
  ["- The heights of the bars correspond to population.", "visual-reference"],
  [brokenClause, "malformed-clause"],
  [
    "Engineers being model training. engineers build an algorithm.",
    "malformed-clause",
  ],
  [doubleVerb, "malformed-clause"],
  ["The tool was predicts how long a request will take.", "malformed-clause"],
  ["The search bar is positioned at the top.", undefined],
  ["The length of each bar is proportional to its mass.", undefined],
  ["We met at the bar to discuss the amount traded.", undefined],
  ["Designers being trained can repeat the test.", undefined],
  ["We saw engineers being trained. Engineers build tools.", undefined],
  ["A computer learns and performs tasks.", undefined],
  [
    "The topic is networks and protocols. Understanding what it is requires effort.",
    undefined,
  ],
  [`Run \`${doubleVerb}\` as a negative example.`, undefined],
  [`~~~example\n${missingBars}\n~~~`, undefined],
])(
  "Q37 checks implied visual dependencies and malformed examples in prose (%#)",
  (value, reason) => {
    expect(excerptReview(value)).toBe(reason);
  },
);

it("Q37 holds suspect sources before ranking and preserves a previously frozen pair on audit", async () => {
  const feed = directory();
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const discover = async function* (section: Section) {
    yield candidate(
      section,
      0,
      "\n\n" + (section === "tech" ? brokenClause : missingBars),
    );
    yield* articles(section);
  };
  const editor = vi.fn(ordered);
  const summary = join(feed, "summary.md");
  expect(await refill(feed, day, discover, editor, summary)).toMatchObject({
    complete: true,
    pairs: 8,
    reserves: 2,
  });
  expect(editor).toHaveBeenCalledOnce();
  const [pool] = editor.mock.calls[0];
  const pair = readPlan(feed, first);
  for (const section of ["tech", "general"] as const) {
    expect(pool[section][0].markdown).toBe(candidate(section, 0).markdown);
    pair[section] = selectCandidate(
      candidate(
        section,
        0,
        "\n\n" + (section === "tech" ? doubleVerb : missingBars),
      ),
      section,
    );
  }
  expect(readFileSync(summary, "utf8")).toContain("tech malformed-clause");
  expect(readFileSync(summary, "utf8")).toContain("general visual-reference");
  expect(JSON.stringify(log.mock.calls)).not.toContain("designers");

  writeFileSync(join(feed, "sources", first + ".json"), JSON.stringify(pair));
  const before = snapshot(feed);
  expect(auditWeek(feed, week).rows.slice(0, 2)).toMatchObject([
    { status: "review", reason: "malformed-clause" },
    { status: "review", reason: "visual-reference" },
  ]);
  expect(readPlan(feed, first)).toEqual(pair);
  expect(snapshot(feed)).toEqual(before);
}, 60000);
