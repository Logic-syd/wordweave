import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, onTestFinished } from "vitest";

const script = resolve("scripts/check-branches.mjs");

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "wordweave-branches-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_ALLOW_PROTOCOL: "file",
  };
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Branch test");
  git("config", "user.email", "test@example.invalid");
  git("commit", "-q", "--allow-empty", "-m", "fixture");
  git("branch", "pre");
  git("branch", "daily-content");
  for (let i = 1; i <= 7; i++) git("branch", "feat/task-" + i);
  git("tag", "downloads/extension-v1.0.0");
  git("clone", "-q", "--bare", ".", "remote.git");
  git("remote", "add", "origin", join(cwd, "remote.git"));
  git("update-ref", "refs/remotes/origin/stale", "HEAD");
  git("update-ref", "refs/pull/42/merge", "HEAD");

  function run(args: string[] = [], extra: Record<string, string> = {}) {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd,
      env: { ...env, ...extra },
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    return result;
  }
  return { git, run, cwd };
}

it("ignores tags, stale tracking refs and PR refs at ten and forecasts only a new name", () => {
  const { git, run } = fixture();
  const before = git("show-ref");
  expect(run().stdout).toContain("同名去重后共 10 个");
  expect(run().stderr).toBe("");
  expect(run(["--plan", "feat/task-7"]).stderr).toBe("");
  expect(run(["--plan", "fix/new"]).stderr).toContain("新建后将有 11 个");
  expect(git("show-ref")).toBe(before);
});

it("counts a local-only branch and a remote-only branch once each", () => {
  const { git, run } = fixture();
  git("branch", "-d", "feat/task-7");
  git("branch", "fix/local");
  const result = run();
  expect(result.stdout).toContain("本地 10 个，远端 10 个，同名去重后共 11 个");
  expect(result.stderr).toContain("分支预警");
});

it("warns before a trial and while working on it, independently of the threshold", () => {
  const { git, run } = fixture();
  expect(run(["--trial"]).stderr).toContain("试验功能提醒");
  expect(run(["--plan", "feat/try-reader"]).stderr).toContain("试验功能提醒");
  git("switch", "-q", "-c", "feat/try-reader");
  expect(run().stderr).toContain("试验功能提醒");
});

it("annotates the remote count and the PR source in Actions, without failing the run", () => {
  const { git, run, cwd } = fixture();
  git("-C", "remote.git", "branch", "fix/eleven");
  git("branch", "feat/unrelated-local");
  const summary = join(cwd, "summary.md");
  const result = run([], {
    GITHUB_ACTIONS: "true",
    GITHUB_HEAD_REF: "feat/try-reader",
    GITHUB_REF_NAME: "42/merge",
    GITHUB_STEP_SUMMARY: summary,
  });
  expect(result.stdout).toContain("远端分支 11 个");
  expect(result.stderr).toContain("::warning::分支预警");
  expect(result.stderr).toContain("::warning::试验功能提醒");
  expect(readFileSync(summary, "utf8")).toContain("超过 10 个");
});

it("reports an unavailable origin without printing its URL or treating it as empty", () => {
  const { git, run, cwd } = fixture();
  git("remote", "set-url", "origin", join(cwd, "private-missing-remote"));
  const result = run();
  expect(result.stderr).toContain("无法核对 origin");
  expect(result.stderr).not.toContain("private-missing-remote");
  expect(result.stdout).not.toContain("远端 0");
});
