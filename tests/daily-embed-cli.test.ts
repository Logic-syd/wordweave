import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

const cli = resolve("scripts/prepare-daily-embed.ts");
const loader = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const day = "2026-12-11";
const live = ["--live", "--date", day, "--slot", "2"];
const key = "test-only-private-embed-key";
let root: string, directory: string, requests: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "wordweave-embed-cli-"));
  directory = join(root, ".local/daily-publisher", day);
  requests = join(root, "requests");
  // Exercise the real CLI and journal, replacing the network before any import.
  writeFileSync(
    join(root, "offline.cjs"),
    `
    const chinese = "修改索引之前，工程师检查了查询计划。";
    function respond({blocks, remaining, rows, paragraphs}) {
      if (remaining !== undefined) return {candidates: []};
      if (blocks) return {
        paragraphs: blocks.map(({ paragraphId, masked }) => ({
          paragraphId, chinese: masked.startsWith("Further reading")
            ? "延伸阅读 " + masked.match(/⟦[^⟧]+⟧/)[0] : chinese
        })),
        candidates: process.env.MOCK === "shortage" ? [] :
          blocks.filter(b => b.masked.includes("query plan")).map(b => ({
            paragraphId: b.paragraphId, sourceSentenceId: b.sentences[0].id,
            quote: "query plan", lemma: "query plan", occurrenceIndex: 0,
            meaningZh: "查询计划", chineseAnchor: "查询计划",
            partOfSpeech: "phrase", kind: "technical", syntax: "noun_phrase"
          })),
        entities: []
      };
      if (rows) return { rows: rows.map(r => r.expressions
        ? {paragraphId: r.paragraphId, text: chinese.replace("查询计划", r.expressions[0].marker)}
        : {occurrenceId: r.occurrenceId, meaning: "查询计划",
          explanation: "数据库执行查询时读取和组合数据的步骤。", exampleTranslation: chinese})
      };
      if (paragraphs) return process.env.MOCK === "reject"
        ? {score: 1, approved: false, issues: [{
            scope: "source", paragraphId: paragraphs[0].paragraphId, reason: "private-review-feedback"
          }]}
        : {score: 5, approved: true, issues: []};
      throw Error("Unexpected request");
    }
    globalThis.fetch = async (_, init) => {
      require("node:fs").appendFileSync("requests", "x");
      const reply = respond(JSON.parse(JSON.parse(init.body).messages[1].content));
      return Response.json({ id: "fixture", model: "fixture",
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 10, completion_tokens: 8 } });
    };`,
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(argv: string[], scenario = "approve") {
  const result = spawnSync(
    process.execPath,
    ["--require", "./offline.cjs", "--import", loader, cli, ...argv],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        NODE_ENV: "test",
        MOCK: scenario,
        DAILY_DEEPSEEK_API_KEY: key,
        DAILY_DEEPSEEK_MODEL: "fixture",
        DAILY_DEEPSEEK_BASE_URL: "https://api.deepseek.com/v1",
      },
    },
  );
  if (result.error) throw result.error;
  expect(result.stdout + result.stderr).not.toContain(key);
  expect(result.stdout + result.stderr).not.toContain(
    "private-review-feedback",
  );
  return result;
}

function seed(attempts = 5) {
  mkdirSync(directory, { recursive: true });
  const sentence =
    "The engineer checked the query plan before changing the index.";
  const markdown = Array(21)
    .fill(Array(5).fill(sentence).join(" "))
    .join("\n\n");
  writeFileSync(
    join(directory, "journal.json"),
    JSON.stringify({
      version: 1,
      attempts,
      inputCharacters: 100,
      calls: [],
      checkpoints: { "2.source": { title: "查询计划", markdown } },
    }),
  );
}

it("prints three unreviewed handwritten examples offline, with no files or API calls", () => {
  const result = run([]);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain(
    "手写样例 · 模型调用 0 次 · 未经真实模型审校",
  );
  for (const label of ["少", "中", "多"])
    expect(result.stdout).toContain("英文保留量「" + label + "」");
  expect(result.stdout.match(/\d+ 个学习英文词 · \d+ 张词卡/g)).toHaveLength(3);
  expect(existsSync(requests)).toBe(false);
  expect(existsSync(join(root, ".local"))).toBe(false);
});

it("requires the day's journal and rejects arbitrary inputs or the wrong source slot", () => {
  expect(run(live).stderr).toMatch(/missing daily journal/i);
  expect(existsSync(directory)).toBe(false);
  seed();
  expect(run([...live, "--input", "base.json"]).status).toBe(1);
  expect(run([...live.slice(0, -1), "1"]).status).toBe(1);
  expect(readdirSync(directory)).toEqual(["journal.json"]);
  expect(existsSync(requests)).toBe(false);
}, 15000);

it("enforces the existing request limit and respects another publisher's lock", () => {
  seed(50);
  expect(run(live).stderr).toMatch(/budget/i);
  expect(readdirSync(directory)).toEqual(["journal.json"]);
  const lock = join(directory, "publisher.lock");
  writeFileSync(lock, "other-process");
  expect(run(live).status).toBe(1);
  expect(readFileSync(lock, "utf8")).toBe("other-process");
  expect(existsSync(requests)).toBe(false);
}, 10000);

it.each([
  ["shortage", "needs_candidates"],
  ["reject", "needs_revision"],
])(
  "retains checkpoints without exporting an unapproved result (%s)",
  (scenario, status) => {
    seed();
    const result = run(live, scenario);
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain(status);
    expect(readdirSync(directory)).toEqual(["journal.json"]);
    const journal = JSON.parse(
      readFileSync(join(directory, "journal.json"), "utf8"),
    );
    expect(Object.keys(journal.checkpoints).length).toBeGreaterThan(1);
    expect(journal.attempts).toBe(5 + statSync(requests).size);
  },
);

it("runs both phases against one journal and exports only the private reviewed result", () => {
  seed();
  const result = run(live);
  expect(result.status, result.stderr).toBe(0);
  const journal = JSON.parse(
    readFileSync(join(directory, "journal.json"), "utf8"),
  );
  expect(journal.attempts).toBe(5 + statSync(requests).size);
  expect(journal.checkpoints["2.source"].title).toBe("查询计划");
  expect(readdirSync(root).sort()).toEqual([
    ".local",
    "offline.cjs",
    "requests",
  ]);
  expect(readdirSync(join(root, ".local"))).toEqual(["daily-publisher"]);
  const files = readdirSync(directory).filter(
    (name) => name !== "journal.json",
  );
  expect(files).toEqual([
    expect.stringMatching(/^v2-embed-2-[a-f0-9]{64}\.json$/),
  ]);
  const path = join(directory, files[0]);
  expect(statSync(path).mode & 0o077).toBe(0);
  const contents = readFileSync(path, "utf8");
  expect(contents).not.toContain(key);
  const artifact = JSON.parse(contents);
  expect(artifact.status).toBe("reviewed");
  expect(files[0]).toBe("v2-embed-2-" + artifact.fingerprint + ".json");
  expect(Object.keys(artifact.versions).sort()).toEqual([
    "high",
    "low",
    "medium",
  ]);
});
