import { DailyFault, guardDaily, dailyPolicy } from "./daily-fault";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import {
  publicationDate,
  publicationLevels,
  validateDailyArticle,
  type DailyArticle,
} from "../src/lib/daily-publication";
import {
  approvalStage,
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
import {
  usesCompactReview,
  sharedMode,
  usesScopedReview,
  usesStructuredReview,
} from "./daily-shared";
import { savedReviews } from "./daily-resume";

type Options = { date: string; work: string; output: string };
const slots = ["1", "2"] as const;
const checkpoint =
  /^[12]\.(?:source|(?:low|medium|high)(?:\.polish-v1|\.polish\.forms-[a-f0-9]{12}|\.(?:revision-v[23456]|local-v1)-[a-f0-9]{20})?|medium\.(?:chunk-size|validated-v1-[a-f0-9]{16})|shared\.forms-[a-f0-9]{12}|review-v[4567]-[a-f0-9]{20}|approved-v1-[a-f0-9]{20}-[a-f0-9]{12})$/;
const call =
  /^[12]\.(?:source|medium|(?:low|medium|high)\.(?:polish(?:\.forms)?|revision-v[23456]-[a-f0-9]{20})|review-v[4567]-[a-f0-9]{20})$/;

export function verifySharedJournal(journal: Journal, date: string) {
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
  if (
    journal.version === 2 &&
    journal.unconfirmed &&
    (!usesScopedReview(journal.checkpoints[sharedMode]) ||
      Object.keys(journal.unconfirmed).length >
        journal.attempts - journal.calls.length ||
      Object.entries(journal.unconfirmed).some(
        ([slot, stage]) =>
          !stage?.startsWith(slot + ".") ||
          !journal.checkpoints[slot + ".source"],
      ))
  )
    throw new Error("Invalid unconfirmed request reservation.");
  const keys = Object.keys(journal.checkpoints);
  const structured =
    journal.version === 2 &&
    usesStructuredReview(journal.checkpoints[sharedMode]);
  const shared =
    structured ||
    (journal.version === 2 && journal.checkpoints[sharedMode] === true);
  const scopedKey = (k: string) =>
    usesScopedReview(journal.checkpoints[sharedMode]) &&
    /^[12]\.revision-scoped-v1-[a-f0-9]{20}$/.test(k);
  const reviewKey = (k: string) =>
    structured && /^[12]\.review-v9-[a-f0-9]{20}$/.test(k);
  if (
    structured &&
    [...keys, ...journal.calls.map((c) => c.stage)].some(
      (k) => k.includes(".review-") && !reviewKey(k),
    )
  )
    throw new Error("Mixed structured and legacy review contracts.");
  const sharedKey = (k: string) =>
    shared && /^[12]\.base-v1-[a-f0-9]{20}$/.test(k);
  // Explicit source correction copies retain the rejected source's spent
  // calls. A retired receipt can never be a checkpoint or an active stage.
  const retired = new Set<string>();
  for (const slot of slots) {
    const prefix = "retired-v1-" + slot + "-";
    const calls = journal.calls.filter((c) => c.stage.startsWith(prefix));
    if (!calls.length) continue;
    const source = journal.checkpoints[slot + ".source"];
    const hash = calls[0].stage.slice(prefix.length, prefix.length + 64);
    const head = prefix + hash + "-";
    if (
      journal.version !== 2 ||
      !usesCompactReview(journal.checkpoints[sharedMode]) ||
      !source ||
      typeof source !== "object" ||
      !("sha256" in source) ||
      source.sha256 === hash ||
      !/^[a-f0-9]{64}$/.test(hash) ||
      calls.length < 2 ||
      !journal.calls.some(
        (c) => c.stage.startsWith(slot + ".base-v1-") && !c.incomplete,
      ) ||
      calls.some(({ stage, incomplete }, i) => {
        if (incomplete || retired.has(stage)) return true;
        retired.add(stage);
        const kind = i === calls.length - 1 ? "review-v9-" : "base-v1-";
        return (
          !stage.startsWith(head + kind) ||
          !/^[a-f0-9]{20}$/.test(stage.slice(head.length + kind.length))
        );
      })
    )
      throw new Error("Invalid archived translation receipts.");
  }
  if (
    keys.some(
      (k) =>
        k !== "style-examples-v1" &&
        !(shared && k === sharedMode) &&
        !sharedKey(k) &&
        !reviewKey(k) &&
        !scopedKey(k) &&
        !checkpoint.test(k),
    ) ||
    journal.calls.some(
      (c) =>
        !sharedKey(c.stage) &&
        !reviewKey(c.stage) &&
        !scopedKey(c.stage) &&
        !call.test(c.stage) &&
        !retired.has(c.stage),
    )
  )
    throw new Error("Unsupported daily checkpoint or receipt contract.");
  if (journal.version === 1 && !keys.some((k) => k.endsWith(".source")))
    throw new Error("Legacy journal has no verifiable dated source.");
}

export function verifySlotSource(journal: Journal, slot: Slot) {
  if (journal.checkpoints[slot + ".source"]) return;
  if (
    Object.keys(journal.checkpoints).some((k) => k.startsWith(slot + ".")) ||
    journal.calls.some(
      (c) => c.stage.startsWith(slot + ".") && c.stage !== slot + ".source",
    ) ||
    (journal.version === 2 && journal.progress[slot])
  )
    throw new DailyFault(
      "source-integrity",
      "Missing source for a saved article.",
    );
}

export function verifyJournal(journal: Journal, date: string) {
  verifySharedJournal(journal, date);
  for (const slot of slots) verifySlotSource(journal, slot);
}

function verifyApproval(
  journal: Journal,
  slot: Slot,
  article: DailyArticle,
  source: Source,
  structuredVerdict?: {
    stage: string;
    result: DailyArticle["review"]["result"];
  },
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
  const exact =
    structuredVerdict ?? savedReviews(journal.checkpoints, slot, fp).at(-1);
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
          : c.stage.startsWith(slot + ".base-v1-") ||
            (usesScopedReview(journal.checkpoints[sharedMode]) &&
              c.stage.startsWith(slot + ".revision-scoped-v1-")) ||
            c.stage === slot + ".medium" ||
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
  if (
    approved &&
    journal.checkpoints[sharedMode] &&
    (approvals[0][0] !== approvalStage(date, slot, source.sourceText) ||
      approved.title !==
        (source.title ?? approved.versions.medium.content.title))
  )
    throw new Error("Prepared approval differs from reviewed content.");
  const structured = usesStructuredReview(journal.checkpoints[sharedMode]);
  if (published && !structured) {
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
  if (
    published &&
    (!approved || JSON.stringify(approved) !== JSON.stringify(published))
  )
    throw new Error("Published article differs from the saved approval.");
  if (approved) {
    const exact = verifyApproval(
      journal,
      slot,
      approved,
      source,
      structured && action.kind === "approved" ? action.verdict : undefined,
    );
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
  if (published)
    return {
      slot,
      status: "published" as const,
      source: report.source,
      sourceFingerprint: report.sourceFingerprint,
      candidateFingerprint: report.candidateFingerprint,
      reviewFingerprint: report.reviewFingerprint,
      reviewStage: report.reviewStage,
    };
  return report;
}

// Forensics and migration stay strict. Only live resumption can quarantine
// unpublished slots, and must consume the blocked set before any model call.
export function readVerifiedPlan(options: Options) {
  return readPlan(options);
}

export function readResumePlan(options: Options) {
  const blocked = new Map<Slot, DailyFault>();
  const { report, journal } = readPlan(options, blocked);
  return { report, blocked, protocol: journal.checkpoints[sharedMode] };
}

function readPlan(options: Options, blocked?: Map<Slot, DailyFault>) {
  const { date, work, output } = options;
  publicationDate.parse(date);
  const folder = basename(resolve(work));
  if (publicationDate.safeParse(folder).success && folder !== date)
    throw new Error("Journal directory does not match the requested date.");
  const { journal, digest } = readJournal(join(work, "journal.json"));
  verifySharedJournal(journal, date);
  const published = readPublishedDay(output, date);
  const articles = slots.map((slot) => {
    const article = published?.edition.articles.find((a) =>
      a.id.endsWith("-" + slot),
    );
    const inspect = () => {
      verifySlotSource(journal, slot);
      if (!journal.checkpoints[slot + ".source"]) {
        if (article)
          throw new Error(
            "Published article has no matching source checkpoint.",
          );
        return { slot, status: "not-started" as const };
      }
      return inspectSlot(journal, options, slot, article);
    };
    if (!blocked || journal.version !== 2 || journal.migratedFrom)
      return inspect();
    if (article) return guardDaily("published", inspect);
    const savedApproval = Object.keys(journal.checkpoints).some((k) =>
      k.startsWith(slot + ".approved-"),
    );
    try {
      return guardDaily(savedApproval ? "approval" : "replay", inspect);
    } catch (error) {
      if (
        !(error instanceof DailyFault) ||
        dailyPolicy[error.code].scope !== "slot"
      )
        throw error;
      blocked.set(slot, error);
      return { slot, status: "blocked" as const };
    }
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
    scopedRevision: usesScopedReview(journal.checkpoints[sharedMode]),
    structuredReview: usesStructuredReview(journal.checkpoints[sharedMode]),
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
      : inspectDaily(options);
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
