import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";

const suites = ["web", "extension", "daily"];

// The first matching rule wins. More specific shared paths precede their
// parent directories. Only ordinary Markdown documentation skips all suites.
const rules = [
  [[], ["docs/**/*.md", "README.md", "AGENTS.md"]],
  [
    ["web", "extension"],
    ["src/app/api/extension/**", "src/lib/extension-*", "src/proxy.ts"],
  ],
  [
    ["web", "daily"],
    [
      "src/content/**",
      "src/lib/daily[.-]*",
      "public/reading-capabilities.json",
      "netlify/functions/daily-reading-clock.mjs",
      "prisma/**",
      "prisma.config.ts",
    ],
  ],
  [
    ["extension"],
    [
      "extension/**",
      "tests/extension[.-]*",
      "docs/wordweave-gmail.n8n.json",
      "vitest.extension.config.mts",
    ],
  ],
  [
    ["daily"],
    [
      "scripts/{daily-*,astra-*,weekly-*,*daily.*}",
      "scripts/weekly/**",
      "scripts/{test-daily-offline,check-daily-publication}.mjs",
      "tests/{daily[.-]*,astra-*}",
      "tests/fixtures/daily-*",
      ".github/workflows/{daily-*,inspect-daily-*,weekly-*}",
      "tsconfig.daily.json",
    ],
  ],
  [
    ["web"],
    [
      "src/{app,components}/**",
      "reading/**",
      "public/**",
      "netlify/**",
      "src/lib/{ui.ts,ui-*.json,interface-*,practice-*}",
      "tests/e2e/**",
      "tests/{interface-language,reading-source,readalong,practice}.test.ts",
      "scripts/build-readalong.mjs",
      "netlify.toml",
      "tsconfig.web.json",
      "{next,postcss,playwright,playwright.ci,vitest.web}.config.*",
    ],
  ],
];

export function owners(path) {
  for (const [names, patterns] of rules) {
    if (patterns.some((pattern) => posix.matchesGlob(path, pattern)))
      return names;
  }
  // Shared translation code, dependency changes and unknown paths.
  return suites;
}

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// A PR checkout is the merge candidate. Compare it to the target, not to the
// last PR push. Show both sides of renames, including deletions into docs/.
export function changedPaths(base, head) {
  if (![base, head].every((sha) => /^[0-9a-f]{40}$/.test(sha))) return null;
  try {
    return git("diff", "--no-renames", "--name-only", "-z", base, head, "--")
      .split("\0")
      .filter(Boolean);
  } catch {
    return null; // Missing history, new branch, forced rewrite or large diff.
  }
}

function github(endpoint) {
  return JSON.parse(
    execFileSync("gh", ["api", "repos/{owner}/{repo}/" + endpoint], {
      encoding: "utf8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

// Only a successful same-repository push to pre can certify a release tree.
// A green workflow alone is insufficient: conditional jobs can be skipped.
export function verifiedSuites(sha, request = github) {
  const path = "actions/workflows/extension-regression.yml/runs";
  const {
    workflow_runs: [run],
  } = request(path + "?branch=pre&event=push&head_sha=" + sha + "&per_page=1");
  if (
    run?.head_sha !== sha ||
    run.event !== "push" ||
    run.head_branch !== "pre" ||
    run.conclusion !== "success"
  )
    return [];
  const { jobs } = request(`actions/runs/${run.id}/jobs`);
  return suites.filter((name) =>
    jobs.some(
      (job) => job.name === name + " / full" && job.conclusion === "success",
    ),
  );
}

function preCommit(event, head) {
  const pr = event.pull_request;
  if (pr) {
    if (
      pr.head.ref !== "pre" ||
      pr.head.repo?.full_name !== event.repository.full_name
    )
      return null;
    return pr.head.sha;
  }
  // Release merges preserve history. Single-parent pushes need fresh checks.
  return git("show", "-s", "--format=%P", head).trim().split(" ")[1];
}

export function plan({ event, ref, sha, payload }, request = github) {
  const manual = event === "workflow_dispatch";
  const paths = manual
    ? []
    : changedPaths(payload.pull_request?.base.sha ?? payload.before, sha);
  const target = payload.pull_request?.base.ref ?? ref;
  const choice = payload.inputs?.suite || "extension";
  const affected = new Set(
    manual
      ? suites.includes(choice)
        ? [choice]
        : suites
      : paths === null
        ? suites
        : paths.flatMap(owners),
  );
  // Shared, unknown and CI changes exercise the whole pipeline before merge.
  const quick =
    event === "pull_request" &&
    target === "pre" &&
    affected.size < suites.length;
  const jobs = Object.fromEntries(
    suites.map((s) => [
      s,
      affected.has(s) ? (quick ? "quick" : "full") : "skip",
    ]),
  );
  // An incident-only run must not skip the new regression in a daily PR.
  if (
    jobs.daily === "quick" &&
    paths.some(
      (path) => path.startsWith("tests/") || path.startsWith("scripts/weekly"),
    )
  ) {
    jobs.daily = "full";
  }
  if (manual || target !== "main" || paths === null || !affected.size)
    return jobs;
  try {
    const pre = preCommit(payload, sha);
    if (
      pre &&
      git("rev-parse", pre + "^{tree}") === git("rev-parse", sha + "^{tree}")
    ) {
      const passed = verifiedSuites(pre, request);
      // A shared change also needs project-wide typechecking and lint.
      // Partial evidence for a batch cannot certify that those ran.
      if ([...affected].every((name) => passed.includes(name))) {
        console.log("Verified full pre checks for " + pre);
        for (const name of affected) jobs[name] = "reuse";
      }
    }
  } catch {
    console.warn("No verified pre results available. Running affected checks.");
  }
  return jobs;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const jobs = plan({
    event: env.GITHUB_EVENT_NAME,
    ref: env.GITHUB_REF_NAME,
    sha: env.GITHUB_SHA,
    payload: JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")),
  });
  const result = Object.entries(jobs)
    .map(([name, mode]) => name + "=" + mode)
    .join("\n");
  console.log(result);
  const rootChecks = suites.every((name) => jobs[name] === "full");
  appendFileSync(env.GITHUB_OUTPUT, result + "\nroot=" + rootChecks + "\n");
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    "\n### CI scope\n\n" + result.replaceAll("\n", " · ") + "\n",
  );
}
