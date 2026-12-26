import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import {
  learningEnglishWords,
  learningParagraphWords,
  publicationDate,
  publicationLevels,
  validateDailyArticle,
  type DailyArticle,
} from "../src/lib/daily-publication";
import {
  lastReceipt,
  readPublishedDay,
  sourceForReplay,
  sourceIdentity,
  type Slot,
  type Source,
} from "./daily-checkpoints";
import { dailyVersionsFingerprint } from "./daily-editorial";
import {
  asWorkingJournal,
  dailyLimits,
  readJournal,
  receiptFor,
  serializeJournal,
  type Journal,
} from "./daily-journal";
import { planTargetedRepair, replayDaily } from "./daily-replay";
import { savedReviews } from "./daily-resume";
import { parseSource } from "../src/lib/markdown";
import { dailyRepetitionChecks } from "./daily-overlap";
import { dailyRepairWordLimits } from "../src/lib/daily-retention";
import { selectDensityGrowth, growthCeiling } from "./daily-density";
import {
  planCardSense,
  UnsafeCardSplit,
  localCardSensePatch,
  applyCardSensePatch,
} from "./daily-card-sense";

type Options = { date: string; work: string; output: string };
const slots = ["1", "2"] as const;
const checkpoint =
  /^[12]\.(?:source|(?:low|medium|high)(?:\.polish-v1|\.polish\.forms-[a-f0-9]{12}|\.(?:revision-v[23456]|local-v1)-[a-f0-9]{20})?|medium\.(?:chunk-size|validated-v1-[a-f0-9]{16})|shared\.forms-[a-f0-9]{12}|review-v[4567]-[a-f0-9]{20}|approved-v1-[a-f0-9]{20}-[a-f0-9]{12})$/;
const call =
  /^[12]\.(?:source|medium|(?:low|medium|high)\.(?:polish(?:\.forms)?|revision-v[23456]-[a-f0-9]{20})|review-v[4567]-[a-f0-9]{20})$/;

export function verifyJournal(journal: Journal, date: string) {
  publicationDate.parse(date);
  if (journal.version === 2 && journal.date !== date)
    throw new Error("Daily journal date mismatch.");
  if (
    journal.attempts < journal.calls.length ||
    journal.inputCharacters < journal.attempts ||
    (!journal.attempts && journal.inputCharacters) ||
    new Set(journal.calls.map((c) => c.id)).size !== journal.calls.length
  )
    throw new Error("Inconsistent daily budget or duplicate receipts.");
  const keys = Object.keys(journal.checkpoints);
  if (
    keys.some((k) => k !== "style-examples-v1" && !checkpoint.test(k)) ||
    journal.calls.some((c) => !call.test(c.stage))
  )
    throw new Error("Unsupported daily checkpoint or receipt contract.");
  if (journal.version === 1 && !keys.some((k) => k.endsWith(".source")))
    throw new Error("Legacy journal has no verifiable dated source.");
  for (const slot of slots) {
    if (journal.checkpoints[slot + ".source"]) continue;
    if (
      keys.some((k) => k.startsWith(slot + ".")) ||
      journal.calls.some(
        (c) => c.stage.startsWith(slot + ".") && c.stage !== slot + ".source",
      ) ||
      (journal.version === 2 && journal.progress[slot])
    )
      throw new Error("Missing source for a saved article.");
  }
}

function verifyApproval(
  journal: Journal,
  slot: Slot,
  article: DailyArticle,
  source: Source,
) {
  if (
    article.sourceText !== source.sourceText ||
    JSON.stringify(article.attribution) !==
      JSON.stringify(source.attribution) ||
    JSON.stringify(article.sourceProcessing) !==
      JSON.stringify(source.sourceProcessing)
  )
    throw new Error("Approved article differs from its saved source.");
  const fp = dailyVersionsFingerprint(source.sourceText, article.versions);
  const exact = savedReviews(journal.checkpoints, slot, fp).at(-1);
  if (
    !exact ||
    JSON.stringify(exact.result) !== JSON.stringify(article.review.result) ||
    article.review.processing.completionIds.at(-1) !==
      lastReceipt(journal, exact.stage).id
  )
    throw new Error("Cannot verify the exact review of the approved article.");
  const reviewStage = exact.stage;
  for (const [level, value] of Object.entries({
    ...article.versions,
    review: article.review,
  })) {
    const ids = value.processing.completionIds;
    const calls = journal.calls.filter(
      (c) =>
        !c.incomplete &&
        ids.includes(c.id) &&
        (level === "review"
          ? c.stage === reviewStage
          : c.stage === slot + ".medium" ||
            c.stage.startsWith(slot + "." + level + ".") ||
            c.stage.startsWith(slot + ".medium.polish")),
    );
    if (
      !calls.length ||
      JSON.stringify(value.processing) !== JSON.stringify(receiptFor(calls))
    )
      throw new Error("Approved article has an unmatched processing receipt.");
  }
  return { candidateFingerprint: fp, reviewFingerprint: fp, reviewStage };
}

// A published article is immutable. It can be verified without rerunning a
// historical manual edit. This result never enters the ready-to-publish path.
export function inspectSlot(
  journal: Journal,
  options: Options,
  slot: Slot,
  published?: DailyArticle,
) {
  const { date, output } = options;
  const source = sourceForReplay(journal, output, date, slot);
  const approvals = Object.entries(journal.checkpoints).filter(([k]) =>
    k.startsWith(slot + ".approved-"),
  );
  if (approvals.length > 1) throw new Error("Ambiguous approved checkpoints.");
  const approved = approvals.length
    ? validateDailyArticle(approvals[0][1])
    : undefined;
  if (approved && approved.id !== `sample-daily-${date}-${slot}`)
    throw new Error("Approval date or slot mismatch.");
  if (published) {
    if (approved && JSON.stringify(approved) !== JSON.stringify(published))
      throw new Error("Published article differs from the saved approval.");
    return {
      slot,
      status: "published" as const,
      source: source.attribution ?? { title: source.topic },
      sourceFingerprint: sourceIdentity(source),
      ...verifyApproval(journal, slot, published, source),
    };
  }
  const { report, action } = replayDaily({ date, slot, source, journal });
  if (approved) {
    const exact = verifyApproval(journal, slot, approved, source);
    if (
      action.kind !== "approved" ||
      exact.candidateFingerprint !== report.candidateFingerprint ||
      action.verdict.stage !== exact.reviewStage ||
      publicationLevels.some(
        (level) =>
          !report.receiptIds[level].every((id) =>
            approved.versions[level].processing.completionIds.includes(id),
          ),
      )
    )
      throw new Error("Stale approval cannot authorize the current draft.");
  }
  return report;
}

export function readVerifiedPlan(options: Options) {
  const { date, work, output } = options;
  publicationDate.parse(date);
  const folder = basename(resolve(work));
  if (publicationDate.safeParse(folder).success && folder !== date)
    throw new Error("Journal directory does not match the requested date.");
  const { journal, digest } = readJournal(join(work, "journal.json"));
  verifyJournal(journal, date);
  const published = readPublishedDay(output, date);
  const articles = slots.map((slot) => {
    const article = published?.edition.articles.find((a) =>
      a.id.endsWith("-" + slot),
    );
    if (!journal.checkpoints[slot + ".source"]) {
      if (article)
        throw new Error("Published article has no matching source checkpoint.");
      return { slot, status: "not-started" as const };
    }
    return inspectSlot(journal, options, slot, article);
  });
  const targets = articles.flatMap((article) => {
    if (
      !("revisions" in article) ||
      article.status !== "stalled" ||
      article.reviewFingerprint !== article.candidateFingerprint
    )
      return [];
    return publicationLevels
      .filter((level) =>
        article.unresolved.some((i) => i.levels.includes(level)),
      )
      .map((level) => {
        const plan = planTargetedRepair(article, level, "targeted-plan-v1");
        return {
          slot: article.slot,
          level,
          parent: plan.parent,
          repairKey: plan.repairKey,
          keepLevels: plan.keepLevels,
          invalidatesOnChange: plan.invalidatesOnChange,
          requiresNewReview: plan.requiresNewReview,
        };
      });
  });
  const report = {
    date,
    targets,
    journalSha256: digest,
    version: journal.version,
    offlineOnly: journal.version === 1 || !!journal.migratedFrom,
    budget: {
      attempts: journal.attempts,
      inputCharacters: journal.inputCharacters,
      receiptCount: journal.calls.length,
      recordedTokens: journal.calls.reduce(
        (n, c) => n + c.inputTokens + c.outputTokens,
        0,
      ),
      requestLimit: dailyLimits.requests,
      inputLimit: dailyLimits.input,
      remainingAttempts: dailyLimits.requests - journal.attempts,
      addedAttempts: 0,
      authorizedRequests: 0,
    },
    articles,
  };
  return { report, journal };
}

// No client, dotenv, write, access check or publisher is reachable here.
export function inspectDaily(options: Options) {
  return readVerifiedPlan(options).report;
}

// Only the read-only CLI probes stalled drafts. Do not copy proposals,
// sentences or teaching fields into the inspection artifact or journal.
export function inspectSavedRepairs(options: Options) {
  const { date, output } = options;
  const { report, journal } = readVerifiedPlan(options);
  const repairEvidence = report.targets.map(({ slot, level, parent }) => {
    const source = sourceForReplay(journal, output, date, slot);
    const replay = replayDaily({ date, slot, journal, source });
    const plan = planTargetedRepair(replay.report, level, "targeted-plan-v1");
    const { sourceText } = source;
    const draft = replay.versions[level].content;
    const context = {
      sourceText,
      draft,
      level,
      parent,
      issues: plan.issues.map((i) => i.issue),
    };
    const prior = replay.lastDensity[level];
    const ids = new Set(plan.issues.flatMap((i) => i.paragraphIds));
    const blocks = parseSource(sourceText);
    const flags = (content: typeof draft) =>
      new Map(
        dailyRepetitionChecks(content, blocks).map((i) => [
          i.paragraphId,
          i.reason,
        ]),
      );
    const density = [];
    if (prior) {
      const beforeFlags = flags(prior.before),
        afterFlags = flags(prior.after);
      for (const [index, row] of prior.before.paragraphs.entries()) {
        if (!ids.has(row.id)) continue;
        const after = prior.after.paragraphs[index];
        if (after.id !== row.id)
          throw new Error("Unmatched density comparison.");
        density.push({
          paragraphId: row.id,
          changed:
            JSON.stringify(row.segments) !== JSON.stringify(after.segments),
          beforeWords: learningParagraphWords(row),
          afterWords: learningParagraphWords(after),
          beforeFlag: beforeFlags.get(row.id) ?? null,
          afterFlag: afterFlags.get(row.id) ?? null,
        });
      }
    }
    // Re-test the previous expansion with the current selector and the other
    // two levels held fixed. No mutation, new candidate, or inferred approval.
    const expansion = () => {
      const counts = replay.report.wordCounts;
      if (!prior || prior.stage !== replay.report.stages[level] || !counts)
        return;
      const index = publicationLevels.indexOf(level);
      const before = learningEnglishWords(prior.before, sourceText);
      const after = counts[index];
      const limits = {
        ...dailyRepairWordLimits(index, counts.with(index, before), false),
        issues: [],
        densityOnly: true,
      };
      if (before >= limits.minimum || after <= before) return;
      const summary = {
        before,
        after,
        minimum: limits.minimum,
        maximum: growthCeiling(before, limits),
      };
      try {
        const selected = selectDensityGrowth(
          sourceText,
          prior.before,
          prior.after,
          limits,
          before,
        );
        return {
          ...summary,
          status: "preview",
          selected: learningEnglishWords(selected, sourceText),
        };
      } catch (error) {
        return {
          ...summary,
          status:
            error instanceof Error &&
            error.message.startsWith("No valid inline expansion")
              ? "no-valid-combination"
              : "blocked",
        };
      }
    };
    const probe = () => {
      try {
        const card = planCardSense(context);
        const patch = card && localCardSensePatch(context, card);
        if (!card || !patch) return;
        const updated = applyCardSensePatch(context, card, patch);
        const prose = (c: typeof draft) =>
          JSON.stringify(
            c.paragraphs.map((p) => p.segments.map((s) => s.text)),
          );
        return {
          status: "preview" as const,
          candidateFingerprint: dailyVersionsFingerprint(sourceText, {
            ...replay.versions,
            [level]: { content: updated },
          }),
          cardDelta: updated.terms.length - draft.terms.length,
          textPreserved: prose(updated) === prose(draft),
          paragraphs: [
            ...new Set(
              card.targets.flatMap((t) =>
                t.occurrences.map((o) => o.paragraphId),
              ),
            ),
          ],
        };
      } catch (error) {
        // An optional preview cannot change the verified rejection.
        return {
          status: "blocked" as const,
          reason:
            error instanceof UnsafeCardSplit ? error.reason : "unverified",
        };
      }
    };
    return {
      slot,
      level,
      parent,
      density,
      expansion: expansion(),
      card: probe(),
    };
  });
  return { ...report, repairEvidence };
}

export function migrateDailyCopy(
  options: Options,
  destination: string,
  expectedDigest: string,
) {
  const { report, journal } = readVerifiedPlan(options);
  if (expectedDigest !== report.journalSha256)
    throw new Error("Journal changed since inspection. Refusing migration.");
  const root = resolve(destination);
  const target = join(realpathSync(dirname(root)), basename(root));
  if (
    publicationDate.safeParse(basename(root)).success &&
    basename(root) !== options.date
  )
    throw new Error("Migration destination has another date.");
  for (const dir of [options.output, options.work]) {
    const path = relative(realpathSync(dir), target);
    if (path !== ".." && !path.startsWith(".." + sep))
      throw new Error(
        "Migration requires a new private directory outside the evidence and public feed.",
      );
  }
  const copy = asWorkingJournal(journal, options.date, report.journalSha256);
  copy.migratedFrom ??= report.journalSha256;
  for (const article of report.articles) {
    if ("revisions" in article) copy.progress[article.slot] = article;
  }
  const bytes = serializeJournal(copy);
  mkdirSync(target, { mode: 0o700 });
  writeFileSync(join(target, "journal.json"), bytes, {
    flag: "wx",
    mode: 0o600,
  });
  return inspectDaily({ ...options, work: target });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        date: { type: "string" },
        work: { type: "string" },
        output: { type: "string" },
        "copy-to": { type: "string" },
        "expect-sha256": { type: "string" },
      },
    });
    const date = publicationDate.parse(values.date);
    const options = {
      date,
      work: resolve(values.work ?? `.local/daily-publisher-openai/${date}`),
      output: resolve(values.output ?? ".local/daily-feed"),
    };
    const report = values["copy-to"]
      ? migrateDailyCopy(
          options,
          values["copy-to"],
          values["expect-sha256"] ?? "",
        )
      : inspectSavedRepairs(options);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(
      JSON.stringify({
        status: "blocked",
        reason:
          error instanceof Error && error.name === "Error"
            ? error.message
            : "Invalid inspection arguments, journal, feed or checkpoint.",
      }),
    );
    process.exitCode = 1;
  }
}
