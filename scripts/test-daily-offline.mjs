import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  regressionFiles,
  verifyDailyRegressions,
} from "./daily-regressions.mjs";

// Never inherit provider credentials, GitHub tokens, proxies or a deployment
// environment. Delivery tests only use temporary, file-only Git remotes.
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--incidents"))
  throw new Error("Usage: node scripts/test-daily-offline.mjs [--incidents]");
const suites = args.length
  ? regressionFiles
  : readdirSync("tests").filter((name) =>
      /^(daily(?:-.*)?|astra-.*|generation-performance|english-translation|english-citation-format|markdown|output)\.test\.ts$/.test(
        name,
      ),
    );
const dir = mkdtempSync(join(tmpdir(), "daily-offline-"));
const output = join(dir, "results.json");
try {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/vitest/vitest.mjs",
      "run",
      "--no-color",
      "--allowOnly=false",
      "--testTimeout=60000",
      "--reporter=default",
      "--reporter=json",
      "--outputFile.json=" + output,
      ...suites.map((name) => "tests/" + name),
    ],
    {
      stdio: "inherit",
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        SystemRoot: process.env.SystemRoot,
        GIT_ALLOW_PROTOCOL: "file",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        NODE_OPTIONS:
          "--import=" +
          new URL("../tests/fixtures/daily-offline.mjs", import.meta.url).href,
      },
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  if (!process.exitCode) {
    const total = verifyDailyRegressions(
      JSON.parse(readFileSync(output, "utf8")),
      suites,
    );
    console.log(
      `Daily offline: ${total} passed with permanent incident coverage. R19 private replay and live review are separate.`,
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
