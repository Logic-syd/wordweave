import {
  DailyFault,
  guardDaily,
  reportDailyFault,
  dailyOutcome,
  dailyPolicy,
} from "./daily-fault";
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
import { sharedMode, usesStructuredReview } from "./daily-shared";
import { verifySharedJournal, verifySlotSource } from "./inspect-daily";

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
    action.kind !== "approved" ||
    !action.verdict.stage.startsWith(
      slot +
        (usesStructuredReview(journal.checkpoints[sharedMode])
          ? ".review-v9-"
          : ".review-v7-"),
    )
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
  return expected;
}

// With no publish callback this is a read-only preflight, including on the
// previous afternoon. Midnight has no model, prompt, or recovery allowance.
export function releasePrepared(
  options: Options,
  publish?: (output: string, date: string) => void,
  now = new Date(),
) {
  try {
    const count = releaseVerified(options, publish, now);
    console.log(
      "[daily] " +
        JSON.stringify({
          date: options.date,
          phase: publish ? "release" : "verify",
          articles: count,
          status: dailyOutcome(count),
        }),
    );
    return count;
  } catch (error) {
    if (error instanceof DailyFault && dailyPolicy[error.code].scope !== "slot")
      reportDailyFault(error.code);
    throw error;
  }
}

function releaseVerified(
  options: Options,
  publish: ((output: string, date: string) => void) | undefined,
  now: Date,
) {
  const { output, work } = options;
  const date = publicationDate.parse(options.date);
  if (publish && date > publicationDay(now))
    throw new DailyFault("delivery", "Cannot publish before Berlin midnight.");
  const current = guardDaily("published", () => readPublishedDay(output, date));
  const articles = [...(current?.edition.articles ?? [])];
  if (articles.length === 2) return 2;
  const { journal } = guardDaily("journal", () =>
    readJournal(join(work, "journal.json")),
  );
  guardDaily("journal", () => verifySharedJournal(journal, date));
  if (journal.version !== 2 || journal.migratedFrom)
    throw new DailyFault(
      "journal",
      "Cannot release a legacy or offline journal.",
    );
  let firstInvalid: DailyFault | undefined;
  for (const slot of ["1", "2"] as const) {
    const existing = articles.find((a) => a.id.endsWith("-" + slot));
    const verify = () => {
      verifySlotSource(journal, slot);
      return approvedArticle(journal, options, slot);
    };
    if (existing) {
      const article = guardDaily("published", verify);
      if (!article || JSON.stringify(existing) !== JSON.stringify(article))
        throw new DailyFault(
          "published",
          "Published article differs from prepared approval.",
        );
      continue;
    }
    try {
      const article = guardDaily("approval", verify);
      if (article) articles.push(article);
    } catch (error) {
      if (
        !(error instanceof DailyFault) ||
        dailyPolicy[error.code].scope !== "slot"
      )
        throw error;
      reportDailyFault(error.code, slot);
      firstInvalid ??= error;
    }
  }
  if (!articles.length && firstInvalid) throw firstInvalid;
  if (!publish && articles.length) {
    guardDaily("staging", () =>
      validateReadyEdition(date, articles, now, current?.edition),
    );
  } else if (
    publish &&
    articles.length > (current?.edition.articles.length ?? 0)
  ) {
    guardDaily("staging", () =>
      stageDailyEdition(output, date, articles, current?.hash, now),
    );
    guardDaily("delivery", () => publish(output, date));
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
