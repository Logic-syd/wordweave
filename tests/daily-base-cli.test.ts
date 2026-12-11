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

const cli = resolve("scripts/prepare-daily-base.ts");
const loader = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const day = "2026-12-11";
const args = ["--live", "--date", day, "--slot", "2"];
const key = "test-only-private-base-key";
let root: string, directory: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "wordweave-base-cli-"));
  directory = join(root, ".local/daily-publisher", day);
  // Preload before the real CLI so no request can leave the child process.
  writeFileSync(
    join(root, "offline.cjs"),
    `
    globalThis.fetch = async (_, init) => {
      require("node:fs").appendFileSync("requests", "x");
      const { blocks } = JSON.parse(JSON.parse(init.body).messages[1].content);
      const reply = {
        paragraphs: blocks.map(({ paragraphId, masked }) => ({
          paragraphId, chinese: masked.startsWith("Further reading")
            ? "延伸阅读 " + masked.match(/⟦[^⟧]+⟧/)[0] : "修改索引之前，工程师检查了查询计划。"
        })),
        candidates: blocks.filter(b => b.masked.includes("query plan")).map(b => ({
          paragraphId: b.paragraphId, sourceSentenceId: b.sentences[0].id,
          quote: "query plan", lemma: "query plan", occurrenceIndex: 0,
          meaningZh: "查询计划", chineseAnchor: "查询计划",
          partOfSpeech: "phrase", kind: "technical", syntax: "noun_phrase"
        })),
        entities: []
      };
      return Response.json({ id: "fixture", model: "fixture",
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 10, completion_tokens: 8 } });
    };`,
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(argv: string[]) {
  const result = spawnSync(
    process.execPath,
    ["--require", "./offline.cjs", "--import", loader, cli, ...argv],
    {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        NODE_ENV: "test",
        DAILY_DEEPSEEK_API_KEY: key,
        DAILY_DEEPSEEK_MODEL: "fixture",
        DAILY_DEEPSEEK_BASE_URL: "https://api.deepseek.com/v1",
      },
    },
  );
  if (result.error) throw result.error;
  expect(result.stdout + result.stderr).not.toContain(key);
  return result;
}

function seed(attempts: number) {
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

it("runs the default offline example without requests or publisher files", () => {
  const result = run([]);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("历史订单页");
  expect(existsSync(join(root, "requests"))).toBe(false);
  expect(existsSync(join(root, ".local"))).toBe(false);
});

it("requires the existing journal and leaves another publisher's lock alone", () => {
  expect(run(args).stderr).toMatch(/missing daily journal/i);
  expect(existsSync(directory)).toBe(false);
  seed(5);
  const lock = join(directory, "publisher.lock");
  writeFileSync(lock, "other-process");
  expect(run(args).status).toBe(1);
  expect(readFileSync(lock, "utf8")).toBe("other-process");
  expect(existsSync(join(root, "requests"))).toBe(false);
});

it("honors the exhausted daily budget and leaves no output or lock", () => {
  seed(50);
  expect(run(args).stderr).toMatch(/budget/i);
  expect(readdirSync(directory)).toEqual(["journal.json"]);
  expect(existsSync(join(root, "requests"))).toBe(false);
});

it("charges the selected saved source to the same day and writes only the private base", () => {
  seed(40);
  const result = run(args);
  expect(result.status, result.stderr).toBe(0);
  const count = statSync(join(root, "requests")).size;
  expect(count).toBeGreaterThan(0);
  const journal = JSON.parse(
    readFileSync(join(directory, "journal.json"), "utf8"),
  );
  expect(journal.attempts).toBe(40 + count);
  expect(journal.checkpoints["2.source"].title).toBe("查询计划");
  expect(readdirSync(join(root, ".local"))).toEqual(["daily-publisher"]);
  const outputs = readdirSync(directory).filter(
    (name) => name !== "journal.json",
  );
  expect(outputs).toEqual([
    expect.stringMatching(/^v2-base-2-[a-f0-9]{64}\.json$/),
  ]);
  const path = join(directory, outputs[0]);
  expect(statSync(path).mode & 0o077).toBe(0);
  const contents = readFileSync(path, "utf8");
  expect(contents).not.toContain(key);
  expect(JSON.parse(contents).status).toBe("base_ready");
});
