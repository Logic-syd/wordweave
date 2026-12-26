/** One offline check for development, Actions and local release packaging. */
import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import manifest from "../manifest.json" with { type: "json" };
import pages from "../tests/fixtures/reading-pages.json" with { type: "json" };

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const flags = process.argv.slice(2);
if (flags.some((arg) => !["--release", "--require-snapshots"].includes(arg)))
  throw new Error("可用参数为 --release 和 --require-snapshots");
const release = flags.includes("--release");
const report = "test-results/extension-check/summary.md";
const receipt = "test-results/extension-check/candidate.json";
const forumReport = "test-results/extension-check/forums.json";
const snapshots = [
  ["Addy 公开全文", pages.x.archivedText],
  ["独立 X 长文", pages.independentX],
  ["BetterDisplay 讨论页", pages.githubDiscussion],
];
const missing = snapshots.filter(([, entry]) => !existsSync(entry.file));
const browser =
  process.env.CHROMIUM_PATH ||
  ["/usr/bin/chromium", chromium.executablePath()].find((file) =>
    existsSync(file),
  );
const env = { ...process.env, CHROMIUM_PATH: browser };
// A local fixture override must never replace a standard regression case.
// Live providers have a dedicated, opt-in command outside this runner.
for (const name of [
  "WORDWEAVE_X_SNAPSHOT",
  "DATABASE_URL",
  "OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "LLM_API_KEY",
  "DAILY_DEEPSEEK_API_KEY",
])
  delete env[name];

const run = (script) => [process.env.npm_execpath, "run", script];
const steps = [
  [
    "插件类型检查",
    [
      "node_modules/typescript/bin/tsc",
      "-p",
      "extension/tsconfig.json",
      "--noEmit",
    ],
  ],
  ["L1 翻译质量离线回放", run("eval:l1")],
  ["翻译、词卡和后台单元测试", run("test:extension:unit")],
  ["L2 盲评页离线检查", run("test:extension:review")],
  [
    "论坛词卡与实测工具的离线检查",
    [
      "--import",
      "tsx",
      "--test",
      "extension/tests/forum-draft-quality.ts",
      "extension/tests/live-translation.test.mjs",
    ],
  ],
  ["页面提取、分批和渲染", run("test:extension:pages")],
  ["设置与弹窗", run("test:extension:ui")],
  ["构建插件", run("extension:dev")],
  ["构建产物与浏览器联调", run("test:extension")],
];
if (release)
  steps.push(
    ["商店素材", run("extension:assets")],
    ["打包已测试的文件", ["extension/scripts/package-dist.mjs"]],
    ["检查发布包", ["extension/scripts/release.mjs"]],
  );

const lines = [
  "## Wordweave 插件回归",
  "",
  "使用本地模拟响应。未访问真实翻译服务或登录后的 X。",
  missing.length
    ? "缺少的可选存档：" + missing.map(([name]) => name).join("、")
    : "三份可选存档均在本地，页面测试会校验哈希。",
  "",
  "| 检查 | 结果 | 用时 |",
  "| --- | --- | ---: |",
];
mkdirSync("test-results/extension-check", { recursive: true });
function save() {
  writeFileSync(report, lines.join("\n") + "\n");
}
function fail(message) {
  lines.push("", "**" + message + "**");
  save();
  console.error(message);
  process.exitCode = 1;
}

// Invalidate the previous receipt before any step can fail or be interrupted.
if (release) {
  writeFileSync(receipt, JSON.stringify({ status: "running" }));
  writeFileSync(
    "test-results/extension-check/gate.json",
    JSON.stringify({ status: "pending" }),
  );
  writeFileSync(
    "test-results/extension-check/gate.md",
    "本轮候选包尚未验证。\n",
  );
}
save();
if (flags.includes("--require-snapshots") && missing.length) {
  fail("要求完整存档，缺少 " + missing.map(([, item]) => item.file).join("、"));
} else if (!browser || !existsSync(browser)) {
  fail(
    "未找到 Chromium。请运行 npx playwright install chromium 或设置 CHROMIUM_PATH。",
  );
} else {
  for (const [label, args] of steps) {
    console.log("\n▶ " + label);
    const pagesStep = args.at(-1) === "test:extension:pages";
    if (pagesStep) writeFileSync(forumReport, "null\n");
    const start = performance.now();
    const result = spawnSync(process.execPath, args, { stdio: "inherit", env });
    const elapsed = ((performance.now() - start) / 1000).toFixed(1);
    const ok = result.status === 0;
    const known =
      pagesStep && ok ? JSON.parse(readFileSync(forumReport, "utf8")) : [];
    if (!known) {
      fail("论坛检查未生成本轮结果，请检查 test:extension:pages。");
      break;
    }
    const status = known.length
      ? `${known.length} 项用例复现上线前缺陷（${[...new Set(known.map((item) => item.id))].join("、")}）`
      : ok
        ? "通过"
        : "失败";
    lines.push(`| ${label} | ${status} | ${elapsed} s |`);
    save();
    if (!ok) {
      if (result.error) console.error(result.error.message);
      fail(`${label}失败，后续步骤未执行。请勿使用旧发布包。`);
      break;
    }
    if (release && known.length) {
      fail("论坛上线前缺陷仍可复现，不能生成送审候选。");
      break;
    }
  }
}
if (release) {
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const candidate = process.exitCode
    ? { status: "failed" }
    : {
        status: "passed",
        version: manifest.version,
        sha256: read(`extension/release/v${manifest.version}/checks.json`)
          .sha256,
        engine: read("test-results/translation-eval/report.json").engine,
        l1: read("test-results/translation-eval/summary.json"),
      };
  writeFileSync(receipt, JSON.stringify(candidate, null, 2) + "\n");
  // Creating a candidate does not require credentials or a completed ballot.
  // Only the standalone gate command can return a positive release decision.
  const decision = spawnSync(
    process.execPath,
    ["--import", "tsx", "extension/evaluation/cli.ts", "gate"],
    { stdio: "inherit", env },
  );
  if (!process.exitCode) {
    if (
      decision.status !== 2 ||
      !read("test-results/extension-check/gate.json").l1Count
    )
      fail("未能核对本轮候选，请查看翻译质量报告。");
    else {
      lines.push(
        "",
        '已生成测试候选。提交前运行 `npm run extension:gate -- "private.json" "评分.json"`，核对本包放行结论。',
      );
      save();
    }
  }
}
console.log("\n" + lines.join("\n") + "\n报告 " + report);
