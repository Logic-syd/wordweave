import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  changedPaths,
  owners,
  plan,
  verifiedSuites,
} from "../scripts/ci-scope.mjs";

const all = ["web", "extension", "daily"];
const full = { web: "full", extension: "full", daily: "full" };
const skip = { web: "skip", extension: "skip", daily: "skip" };
const repository = { full_name: "owner/wordweave" };

for (const [expected, paths] of [
  [[], ["docs/branch-workflow.md", "README.md", "AGENTS.md"]],
  [
    ["web"],
    [
      "src/app/page.tsx",
      "src/app/daily-learning.css",
      "src/components/reader.tsx",
      "reading/web/app.js",
      "tests/e2e/app.spec.ts",
      "playwright.ci.config.ts",
      "src/lib/ui-de.json",
    ],
  ],
  [
    ["extension"],
    [
      "extension/src/translation.ts",
      "extension/PRIVACY.md",
      "tests/extension.test.ts",
      "tests/extension-ui.browser.mjs",
      "docs/wordweave-gmail.n8n.json",
    ],
  ],
  [
    ["daily"],
    [
      "scripts/weekly/collect.py",
      "scripts/weekly-reading.ts",
      "scripts/daily-start.ts",
      "scripts/prepare-daily.ts",
      "scripts/test-daily-offline.mjs",
      "tests/daily.test.ts",
      "tests/fixtures/daily-recovery.ts",
      ".github/workflows/inspect-daily-reading.yml",
      ".github/workflows/daily-reading.yml",
    ],
  ],
  [
    ["web", "daily"],
    [
      "src/lib/daily-publication.ts",
      "src/content/daily-seed.json",
      "netlify/functions/daily-reading-clock.mjs",
      "public/reading-capabilities.json",
      "prisma/schema.prisma",
    ],
  ],
  [
    ["web", "extension"],
    [
      "src/app/api/extension/status/route.ts",
      "src/lib/extension-auth.ts",
      "src/proxy.ts",
    ],
  ],
  [
    all,
    [
      "src/lib/english-translation.ts",
      "src/lib/term-alignment.ts",
      "src/lib/markdown.ts",
      "src/lib/schemas.ts",
      "tests/english-translation.test.ts",
      "scripts/ci-scope.mjs",
      ".github/workflows/extension-regression.yml",
      "package-lock.json",
      "package.json",
      "tsconfig.json",
      "unknown/file.ts",
      "README.md.js",
    ],
  ],
]) {
  test("scope: " + (expected.join(" + ") || "documentation"), () => {
    for (const path of paths) assert.deepEqual(owners(path), expected, path);
  });
}

// Exercise the real two-tree diff with synthetic commits, without a remote.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "wordweave-ci-"));
  const cwd = process.cwd();
  process.chdir(root);
  t.after(() => {
    process.chdir(cwd);
    rmSync(root, { force: true, recursive: true });
  });
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  git("init", "--quiet", "-b", "main");
  git("config", "user.email", "ci@example.invalid");
  git("config", "user.name", "CI fixture");
  function commit(path, data = "initial") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    git("add", "-A");
    git("commit", "-qm", "test");
    return git("rev-parse", "HEAD");
  }
  const base = commit("extension/card.ts");
  git("switch", "-qc", "pre");
  return { git, commit, base };
}

function pr(base, sha, target = "pre", ref = "feat/feature") {
  return {
    event: "pull_request",
    sha,
    payload: {
      repository,
      pull_request: {
        base: { ref: target, sha: base },
        head: { ref, repo: repository, sha },
      },
    },
  };
}

test("all commits count, including old and new paths of a move, newline names and deletions", (t) => {
  const { base, commit, git } = fixture(t);
  git("rm", "-q", "extension/card.ts");
  const docs = commit("docs/moved.md");
  assert.deepEqual(changedPaths(base, docs), [
    "docs/moved.md",
    "extension/card.ts",
  ]);
  const web = commit("src/app/café\npage.tsx");
  assert.deepEqual(plan(pr(base, web)), {
    ...skip,
    extension: "quick",
    web: "quick",
  });
  assert.deepEqual(
    plan({ event: "push", ref: "pre", sha: web, payload: { before: docs } }),
    { ...skip, web: "full" },
  );
  assert.deepEqual(plan(pr(web, commit("docs/only.md"))), skip);
  assert.deepEqual(plan(pr(base, commit("scripts/ci-scope.mjs"))), full);
});

test("incomplete diff data always runs all full checks", () => {
  for (const before of [undefined, "0".repeat(40), "not-a-ref"]) {
    assert.deepEqual(plan(pr(before, "a".repeat(40))), full);
  }
});

test("manual runs retain the extension default and allow targeted full reruns", () => {
  const manual = (suite) =>
    plan({
      event: "workflow_dispatch",
      ref: "main",
      payload: { inputs: { suite } },
    });
  assert.deepEqual(manual(), { ...skip, extension: "full" });
  assert.deepEqual(manual("all"), full);
  assert.deepEqual(manual("daily"), { ...skip, daily: "full" });
  assert.deepEqual(manual("web"), { ...skip, web: "full" });
});

function evidence(sha, overrides = {}) {
  const run = {
    head_sha: sha,
    id: 21,
    event: "push",
    head_branch: "pre",
    conclusion: "success",
    ...overrides,
  };
  return (url) =>
    url.startsWith("actions/workflows/")
      ? { workflow_runs: [run] }
      : {
          jobs: [
            { name: "web / full", conclusion: "success" },
            { name: "extension / full", conclusion: "skipped" },
            { name: "extension / quick", conclusion: "success" },
            { name: "daily / full", conclusion: "failure" },
          ],
        };
}

test("only successful full jobs from the exact successful pre push qualify", () => {
  const sha = "a".repeat(40);
  assert.deepEqual(verifiedSuites(sha, evidence(sha)), ["web"]);
  for (const invalid of [
    { event: "pull_request" },
    { head_branch: "main" },
    { conclusion: "failure" },
    { conclusion: null },
    { head_sha: "b".repeat(40) },
  ]) {
    assert.deepEqual(verifiedSuites(sha, evidence(sha, invalid)), []);
  }
  assert.deepEqual(
    verifiedSuites(sha, () => ({ workflow_runs: [] })),
    [],
  );
});

test("main release verifies tree equality on the PR and the actual merge, with full fallback", (t) => {
  const { base, commit, git } = fixture(t);
  const pre = commit("src/app/page.tsx");
  const release = pr(base, pre, "main", "pre");
  const expected = { ...skip, web: "reuse" };
  const rerun = { ...skip, web: "full" };
  assert.deepEqual(plan(release, evidence(pre)), expected);
  assert.deepEqual(
    plan(release, () => {
      throw Error("offline");
    }),
    rerun,
  );
  assert.deepEqual(
    plan(pr(base, pre, "main", "fix/direct"), evidence(pre)),
    rerun,
  );
  release.payload.pull_request.head.repo = { full_name: "fork/wordweave" };
  assert.deepEqual(plan(release, evidence(pre)), rerun);
  git("switch", "-q", "main");
  git("merge", "--no-ff", "-qm", "release", "pre");
  const merge = git("rev-parse", "HEAD");
  const push = {
    event: "push",
    ref: "main",
    sha: merge,
    payload: { before: base },
  };
  assert.deepEqual(plan(push, evidence(pre)), expected);
  const changed = commit("src/app/page.tsx", "different");
  const updated = pr(base, pre, "main", "pre");
  updated.sha = changed;
  assert.deepEqual(plan(updated, evidence(pre)), rerun);
  assert.deepEqual(plan({ ...push, sha: changed }, evidence(pre)), rerun);
});

test("missing full results for one component force a fresh shared run", (t) => {
  const { base, commit } = fixture(t);
  const pre = commit("src/lib/term-alignment.ts");
  const release = pr(base, pre, "main", "pre");
  assert.deepEqual(plan(release, evidence(pre)), full);
  const allPassed = (url) =>
    url.endsWith("/jobs")
      ? {
          jobs: all.map((name) => ({
            name: name + " / full",
            conclusion: "success",
          })),
        }
      : evidence(pre)(url);
  assert.deepEqual(plan(release, allPassed), {
    web: "reuse",
    extension: "reuse",
    daily: "reuse",
  });
});

test("daily tests and weekly queue PRs run beyond the permanent incident list", (t) => {
  const { base, commit } = fixture(t);
  const daily = commit("scripts/daily-start.ts");
  assert.deepEqual(plan(pr(base, daily)), { ...skip, daily: "quick" });
  const regression = commit("tests/daily-queue.test.ts");
  assert.deepEqual(plan(pr(base, regression)), { ...skip, daily: "full" });
  const weekly = commit("scripts/weekly-reading.ts");
  assert.deepEqual(plan(pr(regression, weekly)), { ...skip, daily: "full" });
});

test("Actions outputs select the correct jobs without exposing path names", (t) => {
  const { base, commit } = fixture(t);
  const scope = fileURLToPath(
    new URL("../scripts/ci-scope.mjs", import.meta.url),
  );
  function run(sha) {
    const event = pr(base, sha);
    writeFileSync(".git/event.json", JSON.stringify(event.payload));
    writeFileSync(".git/output", "");
    execFileSync(process.execPath, [scope], {
      env: {
        PATH: process.env.PATH,
        GITHUB_EVENT_NAME: event.event,
        GITHUB_SHA: sha,
        GITHUB_EVENT_PATH: ".git/event.json",
        GITHUB_OUTPUT: ".git/output",
        GITHUB_STEP_SUMMARY: ".git/summary",
      },
    });
    return readFileSync(".git/output", "utf8").trim().split("\n");
  }
  assert.deepEqual(run(commit("extension/change\ndaily=full")), [
    "web=skip",
    "extension=quick",
    "daily=skip",
    "root=false",
  ]);
  assert.deepEqual(run(commit("package-lock.json")), [
    "web=full",
    "extension=full",
    "daily=full",
    "root=true",
  ]);
});
