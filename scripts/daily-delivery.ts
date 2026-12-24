import { scheduledSource, sections } from "./daily-queue";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  dailyIndexSchema,
  publicationDate,
  validateDailyEdition,
  validateDailyAppend,
} from "../src/lib/daily-publication";

/** Validate against the committed feed before any git write. This same guard
 * protects per-article delivery and the workflow's failure recovery step. */
export function checkStagedDailyEdition(
  directory: string,
  requestedDate: string,
) {
  const date = publicationDate.parse(requestedDate);
  const relative = `editions/${date}.json`;
  const bytes = readFileSync(join(directory, relative));
  const edition = validateDailyEdition(JSON.parse(bytes.toString("utf8")));
  if (edition.date !== date)
    throw new Error("Staged daily edition date mismatch.");
  for (const article of edition.articles) {
    const section = sections[Number(article.id.slice(-1)) - 1];
    const expected = scheduledSource(directory, date, section);
    if (expected || article.attribution) {
      if (
        !expected ||
        article.sourceProcessing.provider !== "open-license" ||
        article.sourceProcessing.sha256 !== expected.sha256 ||
        article.sourceText !== expected.markdown ||
        JSON.stringify(article.attribution) !==
          JSON.stringify(expected.attribution)
      )
        throw new Error("Weekly reading source does not match the edition.");
    }
  }
  const index = dailyIndexSchema.parse(
    JSON.parse(readFileSync(join(directory, "index.json"), "utf8")),
  );
  if (
    index.editions.find((e) => e.date === date)?.sha256 !==
    createHash("sha256").update(bytes).digest("hex")
  )
    throw new Error("Staged daily edition checksum mismatch.");
  const existing = execFileSync(
    "git",
    ["-C", directory, "ls-tree", "HEAD", "--", relative],
    { encoding: "utf8" },
  );
  if (existing.trim()) {
    const previous = validateDailyEdition(
      JSON.parse(
        execFileSync("git", ["-C", directory, "show", `HEAD:${relative}`], {
          encoding: "utf8",
        }),
      ),
    );
    validateDailyAppend(previous, edition);
  }
  return edition;
}

export function publishReadyDailyEdition(directory: string, date: string) {
  const edition = checkStagedDailyEdition(directory, date);
  execFileSync("git", [
    "-C",
    directory,
    "add",
    "--",
    "index.json",
    `editions/${edition.date}.json`,
  ]);
  const diff = spawnSync("git", [
    "-C",
    directory,
    "diff",
    "--cached",
    "--quiet",
  ]);
  if (diff.status !== 0 && diff.status !== 1)
    throw new Error("Could not check the staged daily publication.");
  if (diff.status === 1)
    execFileSync(
      "git",
      [
        "-C",
        directory,
        "commit",
        "-m",
        `Publish daily reading ${edition.date} (${edition.articles.length} approved)`,
      ],
      { stdio: "inherit" },
    );
  // A previous attempt may have committed successfully but failed to push.
  // A clean staging area alone does not establish that readers can fetch it.
  execFileSync(
    "git",
    ["-C", directory, "push", "origin", "HEAD:daily-content"],
    { stdio: "inherit" },
  );
  return edition;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const value = (flag: string, fallback: string) => {
    const i = process.argv.indexOf(flag);
    return i < 0 ? fallback : process.argv[i + 1];
  };
  const directory = resolve(value("--directory", ".local/daily-feed"));
  const date = value("--date", process.env.PUBLICATION_DATE ?? "");
  const edition = process.argv.includes("--publish")
    ? publishReadyDailyEdition(directory, date)
    : checkStagedDailyEdition(directory, date);
  console.log(
    `[daily] ${edition.date}: ${edition.articles.length} approved article(s) are ready; existing articles were preserved.`,
  );
}
