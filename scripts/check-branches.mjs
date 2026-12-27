import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";

const limit = 10;
const { values } = parseArgs({
  options: { plan: { type: "string" }, trial: { type: "boolean" } },
});
const actions = process.env.GITHUB_ACTIONS === "true";

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function report(text, warning = false) {
  if (warning) console.warn((actions ? "::warning::" : "⚠ ") + text);
  else console.log(text);
  if (actions && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      (warning ? "⚠ " : "") + text + "\n\n",
    );
  }
}

// Only real heads count. Runner checkouts may be detached or synthetic PR refs.
const names = new Set();
if (!actions) {
  const local = git(
    "for-each-ref",
    "--format=%(refname:strip=2)",
    "refs/heads/",
  );
  for (const name of local.split(/\r?\n/)) if (name) names.add(name);
}
const localCount = names.size;
try {
  const remote = git("ls-remote", "--heads", "origin");
  const heads = [...remote.matchAll(/\trefs\/heads\/(.+)$/gm)];
  for (const [, name] of heads) names.add(name);
  report(
    actions
      ? `远端分支 ${heads.length} 个。`
      : `本地 ${localCount} 个，远端 ${heads.length} 个，同名去重后共 ${names.size} 个分支。`,
  );
} catch {
  // Never print a Git error that could include an authenticated remote URL.
  report("无法核对 origin 的分支数，请检查连接后重试。", true);
}

const planned = values.plan;
if (
  names.size > limit ||
  (names.size === limit && planned && !names.has(planned))
) {
  const count =
    names.size > limit
      ? `已有 ${names.size} 个分支`
      : `新建后将有 ${names.size + 1} 个分支`;
  report(
    `分支预警，${count}，超过 ${limit} 个。请先核对可复用和已合入的分支。`,
    true,
  );
}

const current = actions
  ? process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME
  : git("branch", "--show-current");
if (values.trial || (planned || current)?.startsWith("feat/try-")) {
  report("试验功能提醒，先复用已有分支，验证后再决定是否进入 pre。", true);
}
