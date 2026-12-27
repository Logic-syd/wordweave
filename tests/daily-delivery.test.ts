import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import seed from "../src/content/daily-seed.json";
import {
  dailyEditionSchema,
  validateDailyEdition,
  validateDailyAppend,
} from "../src/lib/daily-publication";
import {
  publishReadyDailyEdition,
  checkStagedDailyEdition,
} from "../scripts/daily-delivery";

it("Q17 publishes a first approved article independently, appends the other, and refuses edits to the first", () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const directory = mkdtempSync(join(tmpdir(), "wordweave-delivery-"));
  const remote = join(directory, "remote.git"),
    working = join(directory, "feed");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    git("init", "--bare", remote);
    git("init", working);
    git("-C", working, "config", "user.name", "Delivery test");
    git("-C", working, "config", "user.email", "delivery@example.invalid");
    writeFileSync(
      join(working, "index.json"),
      JSON.stringify({ schemaVersion: 1, editions: [] }),
    );
    git("-C", working, "add", "index.json");
    git("-C", working, "commit", "-m", "Initialize fixture feed");
    git(
      "-C",
      working,
      "remote",
      "add",
      "origin",
      join(directory, "unavailable.git"),
    );
    const full = dailyEditionSchema.parse(structuredClone(seed[0]));
    const first = { ...full, articles: [full.articles[0]] };
    const write = (value: unknown) => {
      const bytes = JSON.stringify(value);
      mkdirSync(join(working, "editions"), { recursive: true });
      writeFileSync(join(working, "editions", `${full.date}.json`), bytes);
      writeFileSync(
        join(working, "index.json"),
        JSON.stringify({
          schemaVersion: 1,
          editions: [
            {
              date: full.date,
              sha256: createHash("sha256").update(bytes).digest("hex"),
            },
          ],
        }),
      );
    };
    write(first);
    // A failed push leaves a local commit. The next attempt must push it even
    // when there is no staged diff, rather than report a false publication.
    expect(() => publishReadyDailyEdition(working, full.date)).toThrow();
    expect(log).not.toHaveBeenCalled();
    git("-C", working, "remote", "set-url", "origin", remote);
    publishReadyDailyEdition(working, full.date);
    const publishedFirst = JSON.parse(
      git(
        "--git-dir",
        remote,
        "show",
        `daily-content:editions/${full.date}.json`,
      ),
    );
    expect(publishedFirst.articles).toHaveLength(1);
    const firstCommit = git(
      "--git-dir",
      remote,
      "rev-parse",
      "daily-content",
    ).trim();
    // Nothing about the second article's later failure can remove this commit.
    expect(validateDailyEdition(publishedFirst).articles[0]).toEqual(
      full.articles[0],
    );
    write(full);
    publishReadyDailyEdition(working, full.date);
    const publishedBoth = JSON.parse(
      git(
        "--git-dir",
        remote,
        "show",
        `daily-content:editions/${full.date}.json`,
      ),
    );
    expect(publishedBoth.articles).toHaveLength(2);
    expect(publishedBoth.articles[0]).toEqual(publishedFirst.articles[0]);
    const previousHead = git("--git-dir", remote, "rev-parse", "daily-content");
    const pushes = log.mock.calls
      .filter(([key]) => key === "[daily-delivery]")
      .map(([, value]) => JSON.parse(value));
    expect(pushes).toMatchObject(
      [first, full].map((edition, i) => ({
        date: full.date,
        articles: i + 1,
        commit: i === 0 ? firstCommit : previousHead.trim(),
        sha256: createHash("sha256")
          .update(JSON.stringify(edition))
          .digest("hex"),
        pushedAt: expect.any(String),
      })),
    );
    const changed = structuredClone(full);
    changed.articles[0].title += " changed";
    write(changed);
    expect(() => publishReadyDailyEdition(working, full.date)).toThrow(
      "immutable",
    );
    expect(git("--git-dir", remote, "rev-parse", "daily-content")).toBe(
      previousHead,
    );
    write(full);
    writeFileSync(join(working, "editions", `${full.date}.json`), "{}");
    expect(() => checkStagedDailyEdition(working, full.date)).toThrow();
  } finally {
    log.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("can deliver slot two first while preserving stable IDs and forbids removal or replacement on append", () => {
  const full = dailyEditionSchema.parse(structuredClone(seed[0]));
  const secondFirst = validateDailyEdition({
    ...full,
    articles: [full.articles[1]],
  });
  const appended = validateDailyAppend(secondFirst, {
    ...full,
    articles: [full.articles[1], full.articles[0]],
  });
  expect(appended.articles[0].id).toBe(full.articles[1].id);
  expect(() => validateDailyAppend(appended, secondFirst)).toThrow("immutable");
  expect(() => validateDailyAppend(secondFirst, full)).toThrow("immutable");
  expect(() =>
    validateDailyEdition({
      ...full,
      articles: [full.articles[0], full.articles[0]],
    }),
  ).toThrow("ID");
});
