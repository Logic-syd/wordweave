import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, expect, it } from "vitest";
import {
  futureDates,
  refill,
  selectCandidate,
} from "../scripts/weekly-reading";
import { scheduledSource, type Section } from "../scripts/daily-queue";
import { classify } from "../scripts/daily-bugs.mjs";
import { validateDailyArticle } from "../src/lib/daily-publication";
import seed from "../src/content/daily-seed.json";

const wednesday = new Date("2026-12-30T09:17:00Z");
const thursday = "2026-12-31";
const dirs: string[] = [];
function temporary() {
  const dir = mkdtempSync(join(tmpdir(), "weekly-reading-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function candidate(section: Section, i: number) {
  const base =
    section === "tech"
      ? "https://web.dev/articles"
      : "https://ourworldindata.org";
  return {
    url: base + "/reading-" + i,
    title: section + " reading " + i,
    author: "Example Writer",
    license: "CC BY 4.0",
    markdown: Array.from(
      { length: 10 },
      (_, p) =>
        `A ${section} reading ${i} in paragraph ${p}. ` +
        "We can learn from an example in a short paragraph. ".repeat(10).trim(),
    ).join("\n\n"),
  };
}
function articles(tech: number, general = tech) {
  return async function* (section: Section) {
    for (let i = 0; i < (section === "tech" ? tech : general); i++)
      yield candidate(section, i);
  };
}

it("reserves the next Berlin morning through DST, midnight and the year boundary", () => {
  expect(futureDates(wednesday).slice(0, 2)).toEqual([thursday, "2027-01-01"]);
  expect(futureDates(new Date("2026-03-25T09:17:00Z"))[4]).toBe("2026-03-30");
  expect(futureDates(new Date("2026-10-21T08:17:00Z"))[4]).toBe("2026-10-26");
  expect(futureDates(new Date("2026-06-03T21:05:00Z"))[0]).toBe("2026-06-05");
  expect(futureDates(new Date("2026-06-03T22:05:00Z"))[0]).toBe("2026-06-05");
});

it("adds eight new pairs each Wednesday and never reorders the spare Thursday", async () => {
  const feed = temporary();
  const first = await refill(feed, wednesday, articles(16));
  expect(first).toMatchObject({
    first: thursday,
    coverage: 8,
    pairs: 8,
    complete: true,
  });
  expect(scheduledSource(feed, "2026-12-30", "general")).toBeUndefined();
  const spare = () => scheduledSource(feed, "2027-01-07", "general");
  expect(spare()?.attribution.title).toBe("general reading 7");
  const original = spare();
  const second = new Date("2027-01-06T09:17:00Z");
  expect(
    await refill(feed, new Date("2026-12-31T11:00:00Z"), articles(0)),
  ).toMatchObject({ changed: 0, complete: true, coverage: 7 });
  const more = await refill(feed, second, articles(16));
  expect(more).toMatchObject({
    coverage: 9,
    changed: 8,
    pairs: 8,
    complete: true,
  });
  expect(spare()).toEqual(original);
  expect(scheduledSource(feed, "2027-01-08", "tech")?.attribution.title).toBe(
    "tech reading 8",
  );
  expect(
    scheduledSource(feed, "2027-01-15", "general")?.attribution.title,
  ).toBe("general reading 15");
  const again = await refill(feed, second, articles(24));
  expect(again).toMatchObject({ changed: 0, pairs: 8, complete: true });
}, 20000);

it("protects the next Thursday if the next selection never runs or fails, then tops up only the shortage", async () => {
  const feed = temporary();
  await expect(refill(feed, wednesday, articles(9, 7))).rejects.toThrow(
    "eight pairs",
  );
  expect(scheduledSource(feed, thursday, "tech")).toBeUndefined();
  await refill(feed, wednesday, articles(8));
  const reserve = () =>
    ["tech", "general"].map((section) =>
      scheduledSource(feed, "2027-01-07", section as Section),
    );
  expect(reserve().map((s) => s?.attribution.title)).toEqual([
    "tech reading 7",
    "general reading 7",
  ]);
  expect(() => scheduledSource(feed, "2027-01-08", "tech")).toThrow(
    "queue missing",
  );
  const second = new Date("2027-01-06T09:17:00Z");
  const original = reserve();
  const failed = await refill(feed, second, articles(0));
  expect(failed).toMatchObject({ coverage: 1, complete: false, changed: 0 });
  expect(reserve()).toEqual(original);
  const partial = await refill(feed, second, articles(16, 15));
  expect(partial).toMatchObject({ coverage: 8, complete: false, pairs: 7 });
  const resumed = await refill(feed, second, articles(16));
  expect(resumed).toMatchObject({
    coverage: 9,
    complete: true,
    pairs: 8,
    changed: 1,
  });
  expect(reserve()).toEqual(original);
}, 20000);

it("requires a credit, canonical URL, clean prose and an intact snapshot", () => {
  const feed = temporary();
  const input = candidate("tech", 1);
  for (const bad of [
    { author: " " },
    { license: "CC BY-NC 4.0" },
    { license: undefined },
    { url: "https://web.dev@example.org/articles/demo" },
    { url: "https://web.dev/articles/demo?x" },
    { markdown: input.markdown + "\n\n[image](bad)" },
  ])
    expect(() => selectCandidate({ ...input, ...bad }, "tech")).toThrow();
  expect(() => selectCandidate(input, "general")).toThrow();
  const source = selectCandidate(
    {
      ...input,
      markdown: input.markdown + "\n\n## Next section\n\n" + input.markdown,
    },
    "tech",
  );
  expect(source.markdown).toBe(input.markdown);
  const article = {
    ...seed[0].articles[0],
    sourceProcessing: { provider: "open-license", sha256: source.sha256 },
  };
  expect(() => validateDailyArticle(article)).toThrow(/attribution/);
  expect(() =>
    validateDailyArticle({ ...article, attribution: source.attribution }),
  ).toThrow(/source link/);
  mkdirSync(join(feed, "sources"));
  writeFileSync(
    join(feed, "sources/index.json"),
    JSON.stringify({ firstDate: thursday }),
  );
  writeFileSync(
    join(feed, "sources", thursday + ".json"),
    JSON.stringify({
      date: thursday,
      tech: { ...source, markdown: source.markdown + " edited" },
    }),
  );
  expect(() => scheduledSource(feed, thursday, "tech")).toThrow(/checksum/);
});

it("restores the same article without charging a draft request, even with no budget left", () => {
  const feed = temporary();
  const work = temporary();
  const source = selectCandidate(candidate("tech", 0), "tech");
  mkdirSync(join(feed, "sources"));
  writeFileSync(
    join(feed, "sources/index.json"),
    JSON.stringify({ firstDate: thursday }),
  );
  writeFileSync(
    join(feed, "sources", thursday + ".json"),
    JSON.stringify({ date: thursday, tech: source }),
  );
  const journal = join(work, "journal.json");
  writeFileSync(
    journal,
    JSON.stringify({
      version: 1,
      attempts: 50,
      inputCharacters: 1200000,
      calls: [],
      checkpoints: {},
    }),
  );
  const run = () =>
    spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        "data:text/javascript,globalThis.fetch=()=>process.exit(99)",
        "scripts/prepare-daily.ts",
        "--date",
        thursday,
        "--output",
        feed,
        "--work",
        work,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          OPENAI_API_KEY: "offline-no-key-used",
          DAILY_OPENAI_BASE_URL: "https://api.openai.com/v1",
        },
      },
    );
  for (let i = 0; i < 2; i++) {
    const stopped = run();
    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toMatch(/budget exhausted/);
    const saved = JSON.parse(readFileSync(journal, "utf8"));
    expect(saved.attempts).toBe(50);
    expect(saved.calls).toEqual([]);
    expect(saved.checkpoints["1.source"]).toEqual(source);
  }
}, 15000);

it("tracks weekly failures and empty slots in the same issue category", () => {
  const job = {
    conclusion: "failure",
    steps: [
      { name: "Prepare and validate both articles", conclusion: "failure" },
    ],
  };
  expect(
    classify({ path: ".github/workflows/weekly-reading.yml" }, job, ""),
  ).toBe("weekly-selection");
  expect(
    classify(
      { path: ".github/workflows/daily-reading.yml" },
      job,
      "Weekly reading queue missing tech",
    ),
  ).toBe("weekly-selection");
});
