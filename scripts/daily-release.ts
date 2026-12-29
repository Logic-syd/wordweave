import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  publicationDate,
  publicationDay,
  validateDailyArticle,
} from "../src/lib/daily-publication";
import {
  approvalStage,
  lastReceipt,
  readPublishedDay,
  sourceForReplay,
  type Slot,
} from "./daily-checkpoints";
import { readJournal, receiptFor, type WorkingJournal } from "./daily-journal";
import { publishReadyDailyEdition } from "./daily-delivery";
import { replayDaily } from "./daily-replay";
import { stageDailyEdition, validateReadyEdition } from "./daily-staging";
import { verifyJournal } from "./inspect-daily";

type Options = { date: string; work: string; output: string };

// A progress summary is not a release authorization. Recreate the exact
// article from the frozen source, revisions and final independent verdict.
function approvedArticle(
  journal: WorkingJournal,
  { date, output }: Options,
  slot: Slot,
) {
  const keys = Object.keys(journal.checkpoints).filter((k) =>
    k.startsWith(slot + ".approved-"),
  );
  if (!keys.length) return;
  const source = sourceForReplay(journal, output, date, slot);
  const stage = approvalStage(date, slot, source.sourceText);
  if (keys.length !== 1 || keys[0] !== stage)
    throw new Error("Stale or ambiguous approval.");
  const { action, versions } = replayDaily({ journal, source, date, slot });
  if (
    !("verdict" in action) ||
    !action.verdict ||
    !action.verdict.stage.startsWith(slot + ".review-v7-")
  )
    throw new Error("Missing independent full-card review.");
  const expected = validateDailyArticle({
    id: "sample-daily-" + date + "-" + slot,
    ...source,
    title: source.title ?? versions.medium.content.title,
    versions,
    review: {
      result: action.verdict.result,
      processing: receiptFor([lastReceipt(journal, action.verdict.stage)]),
    },
  });
  const saved = validateDailyArticle(journal.checkpoints[stage]);
  if (JSON.stringify(expected) !== JSON.stringify(saved))
    throw new Error("Prepared article differs from reviewed content.");
  return { article: expected, ready: action.kind === "approved" };
}

// With no publish callback this is a read-only preflight, including on the
// previous afternoon. Midnight has no model, prompt, or recovery allowance.
export function releasePrepared(
  options: Options,
  publish?: (output: string, date: string) => void,
  now = new Date(),
) {
  const { output, work } = options;
  const date = publicationDate.parse(options.date);
  if (publish && date > publicationDay(now))
    throw new Error("Cannot publish before Berlin midnight.");
  const current = readPublishedDay(output, date);
  const articles = [...(current?.edition.articles ?? [])];
  if (articles.length === 2) return 2;
  const { journal } = readJournal(join(work, "journal.json"));
  verifyJournal(journal, date);
  if (journal.version !== 2 || journal.migratedFrom)
    throw new Error("Cannot release a legacy or offline journal.");
  for (const slot of ["1", "2"] as const) {
    const existing = articles.find((a) => a.id.endsWith("-" + slot));
    const prepared = approvedArticle(journal, options, slot);
    if (existing) {
      if (
        !prepared ||
        JSON.stringify(existing) !== JSON.stringify(prepared.article)
      )
        throw new Error("Published article differs from prepared approval.");
    } else if (prepared?.ready) articles.push(prepared.article);
  }
  if (!publish && articles.length) {
    validateReadyEdition(date, articles, now, current?.edition);
  } else if (
    publish &&
    articles.length > (current?.edition.articles.length ?? 0)
  ) {
    stageDailyEdition(output, date, articles, current?.hash, now);
    publish(output, date);
  }
  return articles.length;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const date = publicationDate.parse(process.env.PUBLICATION_DATE);
    const mode = process.argv[2];
    if (
      process.argv.length !== 3 ||
      (mode !== "--verify" && mode !== "--publish")
    )
      throw new Error("Explicit release mode required.");
    const count = releasePrepared(
      {
        date,
        work: ".local/daily-publisher-openai/" + date,
        output: ".local/daily-feed",
      },
      mode === "--publish" ? publishReadyDailyEdition : undefined,
    );
    console.log(
      "[daily] " +
        (mode === "--publish" ? "available" : "prepared") +
        " " +
        count +
        "/2 for " +
        date,
    );
    if (mode === "--publish" && count && process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, "available=true\n");
    if (count !== 2) process.exitCode = 1;
  } catch (e) {
    console.error(
      e instanceof Error && e.name === "Error"
        ? e.message
        : "Prepared edition verification failed.",
    );
    process.exitCode = 1;
  }
}
