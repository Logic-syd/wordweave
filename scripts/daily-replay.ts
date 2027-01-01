import {
  publicationLevels,
  editorialReviewSchema,
  learningEnglishWords,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";
import { generationSchema, type Generation } from "../src/lib/schemas";
import {
  contentChanges,
  locateIssues,
  passedReview,
  progressFingerprint,
  revisionForLevel,
  type Level,
  type Review,
} from "./daily-candidate";
import {
  lastReceipt,
  replayDrafts,
  sourceIdentity,
  type Context,
} from "./daily-checkpoints";
import {
  applyDailyEditorialCorrections,
  dailyVersionsFingerprint,
} from "./daily-editorial";
import { receiptFor, sha256 } from "./daily-journal";
import { savedReviews } from "./daily-resume";
import {
  dailyRevisionStage,
  verifyRevisionScope,
  type Revision,
} from "./daily-revision";

import {
  planCardSense,
  localCardSensePatch,
  applyCardSensePatch,
} from "./daily-card-sense";
import { localDensityCut } from "./daily-density";
import { dailyRepetitionChecks } from "./daily-overlap";
import { parseSource } from "../src/lib/markdown";
import { assertSourceFileIndex, isSourceFileIndex } from "./daily-compact";

import { scopedRevision, TooManyScopedEdits } from "./daily-scoped-revision";
import { reviewRequest } from "./daily-review-v9";
import { correctionChecks, type Correction } from "./daily-correction-guard";
import type { TermEvidence } from "./daily-terminology";
import {
  usesCompactReview,
  guardedCompactMode,
  sharedMode,
  termMode,
  usesGroupReview,
  usesScopedReview,
  usesStructuredReview,
} from "./daily-shared";
type Request = ReturnType<typeof reviewRequest>;
type StructuredReport = Omit<
  ReturnType<Request["read"]>,
  "result" | "expanded"
> & {
  stage: string;
  fingerprint: string;
  receiptId: string;
  scores: number[];
  remaining?: Request["remaining"];
};
type Verdict = {
  stage: string;
  fingerprint: string;
  receiptId: string;
  result: Review;
  locations: ReturnType<typeof locateIssues>;
};
type Step = {
  round: number;
  stage: string;
  parent: string;
  fingerprint: string;
  changedPaths: string[];
  contract: string;
  receiptIds: string[];
  level?: Level;
  reviewStage?: string;
  kind: "density" | "editorial" | "local" | "card-sense";
  origin?: "model" | "local";
  preserve?: string[];
  paragraphIds?: string[];
};
type Stop =
  | "unchanged"
  | "cycle"
  | "repeated-issue"
  | "repair-limit"
  | "source-copy"
  | "needs-candidates"
  | "unconfirmed-request"
  | "validation-limit"
  | "ambiguous-card"
  | "source-review"
  | "terminology-residual"
  | "needs-evidence"
  | "scope-only"
  | "retention";
type Action =
  | { kind: "scoped"; stage: string; batch: ReturnType<typeof scopedRevision> }
  | { kind: "draft"; stage: string }
  | { kind: "review"; stage: string; request?: Request }
  | {
      kind: "revise";
      stage: string;
      level: Level;
      revision: Revision;
      parent: string;
    }
  | { kind: "local"; stage: string; level: Level; content: Generation }
  | { kind: "approved"; verdict: Verdict }
  | { kind: "stalled"; reason: Stop };

function issueKeys(verdict: Verdict) {
  const keys = verdict.result.issues
    .map((issue) =>
      issue
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[\s\p{P}]+/gu, ""),
    )
    .filter(Boolean);
  if (!keys.length && !passedReview(verdict.result))
    keys.push("unspecified-low-score");
  return keys;
}

// Follow the actual route (including sequential density calculations), never
// checkpoint insertion order, review score, or a Cartesian product of drafts.
// Reading this function cannot spend budget, create a client or mutate a file.
export function replayDaily(context: Context) {
  const { slot, source, journal, date } = context;
  const { sourceText } = source;
  const saved = journal.checkpoints;
  const blocks = parseSource(sourceText);
  const base = replayDrafts(context);
  let versions = base.versions;
  const stages = { ...base.stages };
  let lastCall = base.lastCall;
  const seen = new Set<string>();
  const issues = new Set<string>();
  const visited = new Set<string>();
  const reviews: Verdict[] = [];
  let structured: StructuredReport | undefined;
  const mode = saved[sharedMode];
  const scoped = usesScopedReview(mode);
  const evidence: TermEvidence[] = [];
  const corrections: Correction[] = [];
  const grouped = usesGroupReview(mode);
  const previousIssues: NonNullable<Parameters<typeof reviewRequest>[6]> = [];
  const priorReviews: StructuredReport[] = [];
  const revisions: Step[] = [];
  // Keep the before/after text in memory for explicit private proposals only.
  // It is never stored in progress or included in the exported inspection.
  const lastDensity: Partial<
    Record<Level, { stage: string; before: Generation; after: Generation }>
  > = {};
  let stopped: Stop | undefined;
  let round = 0;
  const fingerprint = () => dailyVersionsFingerprint(sourceText, versions);
  const initial = base.missing ? undefined : fingerprint();
  const measured = new WeakMap<object, number>();
  const counts = () =>
    publicationLevels.map((level) => {
      const content = versions[level].content;
      const words =
        measured.get(content) ?? learningEnglishWords(content, sourceText);
      measured.set(content, words);
      return words;
    });
  const takeReceipt = (stage: string) => {
    const call = lastReceipt(journal, stage);
    const index = journal.calls.indexOf(call);
    if (index <= lastCall)
      throw new Error("Review or revision receipt does not follow its parent.");
    lastCall = index;
    visited.add(stage);
    return call;
  };
  const repetitionChecks = () =>
    base.missing
      ? []
      : publicationLevels.flatMap((level) =>
          dailyRepetitionChecks(versions[level].content, blocks).map(
            (item) => ({ level, ...item }),
          ),
        );
  const recheck = () =>
    revisions.flatMap((r) =>
      r.level && r.paragraphIds?.length
        ? [{ level: r.level, paragraphIds: r.paragraphIds, reason: r.kind }]
        : [],
    );
  const finish = (action: Action) => {
    const pending = "stage" in action ? action.stage : undefined;
    let failedStage: string | undefined;
    const unconfirmed = journal.version === 2 && journal.unconfirmed?.[slot];
    if (unconfirmed && (!scoped || unconfirmed !== pending))
      throw new Error("Unlinked request reservation.");
    // Both attempts belong to the same parent and stage across restarts.
    // An incomplete reply counts against retries but is never a verdict.
    if (
      action.kind === "review" ||
      action.kind === "revise" ||
      action.kind === "scoped" ||
      (action.kind === "draft" && action.stage.includes(".base-v1-"))
    ) {
      const attempts = journal.calls.filter((c) => c.stage === pending);
      if (attempts.length && journal.calls.indexOf(attempts[0]) <= lastCall)
        throw new Error("Unfinished stage does not follow its parent.");
      if (scoped && (unconfirmed || attempts.length === 1)) {
        // A crash between receipt and checkpoint leaves no validated output.
        // The normal bounded validation retry happens inside the same run.
        visited.add(action.stage);
        failedStage = action.stage;
        action = { kind: "stalled", reason: "unconfirmed-request" };
      } else if (attempts.length >= 2) {
        visited.add(action.stage);
        failedStage = action.stage;
        action = { kind: "stalled", reason: "validation-limit" };
      }
    }
    // An unaccounted verdict, revision or later model call may mean a missing
    // checkpoint. It must not cause another attempt or resurrect an old pass.
    for (const key of [
      ...Object.keys(saved),
      ...journal.calls.map((c) => c.stage),
    ]) {
      if (!key.startsWith(slot + ".")) continue;
      if (
        /\.(review-|revision-|local-)/.test(key) &&
        !visited.has(key) &&
        !(key === pending && !Object.hasOwn(saved, key))
      )
        throw new Error(
          "Unlinked review or revision checkpoint. Recovery stopped.",
        );
      if (key.includes(".approved-") && action.kind !== "approved")
        throw new Error("Saved approval does not match the final candidate.");
    }
    const candidateFingerprint = base.missing ? undefined : fingerprint();
    const last = reviews.at(-1);
    const current = reviews.findLast(
      (r) => r.fingerprint === candidateFingerprint,
    );
    const status =
      action.kind === "stalled"
        ? "stalled"
        : action.kind === "approved"
          ? "approved"
          : action.kind === "draft"
            ? "incomplete"
            : current || structured
              ? "rejected"
              : "pending-review";
    const report = {
      slot,
      source: source.attribution ?? { title: source.topic },
      sourceFingerprint: sourceIdentity(source),
      status,
      round,
      initialFingerprint: initial,
      candidateFingerprint,
      wordCounts: base.missing ? undefined : counts(),
      baseStages: base.stages,
      stages: { ...stages },
      reusable: Object.keys(saved)
        .filter(
          (k) => k.startsWith(slot + ".") && !/\.(review-|approved-)/.test(k),
        )
        .sort(),
      receiptIds: Object.fromEntries(
        Object.entries(versions).map(([level, v]) => [
          level,
          v.processing.completionIds,
        ]),
      ),
      reviews,
      ...(structured ? { structured } : {}),
      ...(scoped ? { priorReviews } : {}),
      revisions,
      repetitionChecks: repetitionChecks(),
      recheck: recheck(),
      reviewFingerprint: current?.fingerprint ?? structured?.fingerprint,
      reviewStage: current?.stage ?? structured?.stage,
      lastReviewFingerprint:
        last?.fingerprint ??
        structured?.fingerprint ??
        priorReviews.at(-1)?.fingerprint,
      reviewOutcome: structured
        ? structured.decision === "approved" && !structured.remaining?.length
          ? "passed"
          : "rejected"
        : !current
          ? "pending"
          : passedReview(current.result)
            ? "passed"
            : "rejected",
      retentionSeparated: base.missing
        ? undefined
        : hasDistinctDailyRetention(counts()),
      unresolved: (current ?? last)?.locations ?? [],
      stalledReason: action.kind === "stalled" ? action.reason : undefined,
      next:
        usesStructuredReview(saved[sharedMode]) && action.kind === "stalled"
          ? action.reason
          : action.kind === "stalled"
            ? "targeted-repair-then-independent-review"
            : action.kind,
      failedStage,
      nextStage: failedStage ? undefined : pending,
      requiresIndependentReview: action.kind !== "approved",
    };
    return { action, versions, report, lastDensity };
  };
  if (base.missing === slot + ".needs-candidates")
    return finish({ kind: "stalled", reason: "needs-candidates" });
  if (base.missing) return finish({ kind: "draft", stage: base.missing });

  for (round = 0; round <= 2; round++) {
    const before = versions;
    versions = applyDailyEditorialCorrections(
      date,
      Number(slot),
      sourceText,
      versions,
    );
    if (usesCompactReview(mode))
      blocks.forEach((block, index) => {
        if (isSourceFileIndex(block))
          for (const level of publicationLevels)
            assertSourceFileIndex(
              block,
              versions[level].content.paragraphs[index],
            );
      });
    const fp = fingerprint();
    if (versions !== before) {
      revisions.push({
        round,
        stage: "local-editorial",
        contract: "exact-before",
        kind: "local",
        parent: dailyVersionsFingerprint(sourceText, before),
        fingerprint: fp,
        changedPaths: publicationLevels.flatMap((l) =>
          contentChanges(before[l].content, versions[l].content, l),
        ),
        receiptIds: publicationLevels.flatMap(
          (l) => before[l].processing.completionIds,
        ),
      });
    }
    const effective = sha256(
      JSON.stringify(
        publicationLevels.map((l) => progressFingerprint(versions[l].content)),
      ),
    );
    if (seen.has(effective))
      return finish({ kind: "stalled", reason: stopped ?? "cycle" });
    seen.add(effective);
    if (usesStructuredReview(saved[sharedMode])) {
      if (journal.version !== 2 || journal.date !== date)
        throw new Error("Stale structured review date.");
      const request = reviewRequest(
        context,
        versions,
        recheck(),
        scoped ? mode : undefined,
        evidence,
        corrections,
        previousIssues,
      );
      const { stage } = request;
      const calls = journal.calls.filter((c) => c.stage === stage);
      if (
        calls.length > 2 ||
        (calls.length && journal.calls.indexOf(calls[0]) <= lastCall)
      )
        throw new Error("Invalid structured review receipt order.");
      if (repetitionChecks().some((c) => c.reason === "verbatim-source"))
        return finish({ kind: "stalled", reason: "source-copy" });
      if (!Object.hasOwn(saved, stage))
        return finish({ kind: "review", stage, request });
      const call = takeReceipt(stage);
      const { result, expanded, ...assessment } = request.read(
        saved[stage],
        call,
      );
      structured = {
        stage,
        fingerprint: fp,
        receiptId: call.id,
        scores: [result.fidelity, result.naturalness, result.learningValue],
        ...(request.remaining.length ? { remaining: request.remaining } : {}),
        ...assessment,
      };
      // Never pass structured findings to the legacy free-text planner.
      if (scoped && assessment.decision === "scope-only") {
        if (round >= 2)
          return finish({ kind: "stalled", reason: "repair-limit" });
        for (const finding of assessment.scope) {
          const key = JSON.stringify([
            ...(grouped ? [] : [finding.kind]),
            finding.target,
            finding.field,
          ]);
          if (issues.has(key))
            return finish({ kind: "stalled", reason: "repeated-issue" });
          issues.add(key);
        }
        let batch;
        try {
          batch = scopedRevision(
            context,
            versions,
            result,
            call,
            mode === termMode || grouped,
            grouped,
            mode === guardedCompactMode,
          );
        } catch (error) {
          if (error instanceof TooManyScopedEdits)
            return finish({ kind: "stalled", reason: "needs-evidence" });
          throw error;
        }
        const patch = batch.stage;
        const attempts = journal.calls.filter((c) => c.stage === patch);
        if (
          attempts.length > 2 ||
          (attempts.length && journal.calls.indexOf(attempts[0]) <= lastCall)
        )
          throw new Error("Invalid scoped revision receipt order.");
        if (!Object.hasOwn(saved, patch))
          return finish({ kind: "scoped", stage: patch, batch });
        const receipt = takeReceipt(patch);
        const next = batch.read(saved[patch], receipt);
        const child = dailyVersionsFingerprint(sourceText, next);
        for (const level of batch.levels) {
          const original = versions[level];
          const ids = original.processing.completionIds;
          next[level].processing = receiptFor([
            ...journal.calls.filter((c) => ids.includes(c.id)),
            receipt,
          ]);
          stages[level] = patch;
          revisions.push({
            round: round + 1,
            stage: patch,
            level,
            kind: "editorial",
            origin: "model",
            contract: "revision-scoped-v1",
            reviewStage: stage,
            parent: fp,
            fingerprint: child,
            changedPaths: contentChanges(
              original.content,
              next[level].content,
              level,
            ),
            paragraphIds: batch.paragraphs(level),
            receiptIds: [receipt.id],
          });
        }
        if (mode === termMode || grouped) {
          const groups = result.issues.filter((g) => "locations" in g);
          previousIssues.push(...groups);
          corrections.push(
            ...correctionChecks(
              sourceText,
              versions,
              next,
              assessment.scope,
              expanded.terminology ?? [],
              groups,
              source.attribution?.title ?? source.topic,
            ),
          );
        }
        for (const rule of expanded.terminology ?? []) {
          if (
            !evidence.some(
              (old) => JSON.stringify(old) === JSON.stringify(rule),
            )
          )
            evidence.push(rule);
        }
        priorReviews.push(structured);
        structured = undefined;
        versions = next;
        continue;
      }
      if (assessment.decision !== "approved")
        return finish({ kind: "stalled", reason: assessment.decision });
      if (request.remaining.length)
        return finish({ kind: "stalled", reason: "terminology-residual" });
      if (!hasDistinctDailyRetention(counts()))
        return finish({ kind: "stalled", reason: "retention" });
      const verdict: Verdict = {
        stage,
        fingerprint: fp,
        receiptId: call.id,
        // Keep private evidence in the checkpoint. Approval and resume must
        // compare the same public verdict, including when terminology is [].
        result: editorialReviewSchema.parse(result),
        locations: [],
      };
      reviews.push(verdict);
      return finish({ kind: "approved", verdict });
    }
    const available = savedReviews(saved, slot, fp);
    if (!available.length) {
      if (stopped) return finish({ kind: "stalled", reason: stopped });
      if (repetitionChecks().some((c) => c.reason === "verbatim-source"))
        return finish({ kind: "stalled", reason: "source-copy" });
      return finish({ kind: "review", stage: `${slot}.review-v7-${fp}` });
    }
    if (
      revisions.some(
        (r) => r.contract === "revision-v6" || r.origin === "local",
      ) &&
      available.some((r) => r.version < 7)
    )
      throw new Error(
        "A changed candidate requires an independent full-card review.",
      );
    for (const { stage, result } of available) {
      const receiptId = takeReceipt(stage).id;
      reviews.push({
        stage,
        fingerprint: fp,
        receiptId,
        result,
        locations: locateIssues(result.issues, versions),
      });
    }
    const verdict = reviews.at(-1)!;
    const review = verdict.result;
    if (passedReview(review) && hasDistinctDailyRetention(counts())) {
      if (repetitionChecks().some((c) => c.reason === "verbatim-source"))
        return finish({ kind: "stalled", reason: "source-copy" });
      return finish({ kind: "approved", verdict });
    }
    for (const k of new Set(issueKeys(verdict))) {
      if (issues.has(k)) stopped ??= "repeated-issue";
      issues.add(k);
    }
    if (round === 2)
      return finish({ kind: "stalled", reason: stopped ?? "repair-limit" });
    for (const level of publicationLevels) {
      const revision = revisionForLevel(review, level, counts());
      if (!revision) continue;
      const parent = fingerprint();
      const old = versions[level].content;
      const legacy = dailyRevisionStage(slot, level, sourceText, old, revision);
      const legacyKeys = [
        ...new Set([
          legacy,
          legacy.replace(/revision-v[34]-/, "revision-v3-"),
          legacy.replace(/revision-v[34]-/, "revision-v2-"),
          dailyRevisionStage(slot, level, sourceText, old, revision, parent, 5),
        ]),
      ].filter((k) => Object.hasOwn(saved, k));
      // Historical keys were computed without exclusions. Only new density
      // edits must leave every previously repaired semantic paragraph intact.
      const preserve = revision.densityOnly
        ? [
            ...new Set(
              revisions.flatMap((r) =>
                r.level === level && r.kind !== "density"
                  ? (r.paragraphIds ?? [])
                  : [],
              ),
            ),
          ]
        : [];
      const current = preserve.length ? { ...revision, preserve } : revision;
      const next = dailyRevisionStage(
        slot,
        level,
        sourceText,
        old,
        current,
        parent,
      );
      const context = {
        sourceText,
        parent,
        level,
        draft: old,
        issues: revision.issues,
      };
      let cardPlan: ReturnType<typeof planCardSense>;
      let local: Generation | undefined;
      if (!legacyKeys.length) {
        if (!revision.densityOnly) {
          try {
            cardPlan = planCardSense(context);
          } catch (error) {
            if (
              error instanceof Error &&
              /ambiguous word-card/i.test(error.message)
            )
              return finish({ kind: "stalled", reason: "ambiguous-card" });
            throw error;
          }
          const patch = cardPlan && localCardSensePatch(context, cardPlan);
          if (cardPlan && patch)
            local = applyCardSensePatch(context, cardPlan, patch);
        } else local = localDensityCut(sourceText, old, current);
      }
      const localKey = local
        ? `${slot}.${level}.local-v1-${sha256(JSON.stringify([next, local])).slice(0, 20)}`
        : undefined;
      const keys = [
        ...legacyKeys,
        ...[next, ...(localKey ? [localKey] : [])].filter((k) =>
          Object.hasOwn(saved, k),
        ),
      ];
      if (keys.length > 1)
        throw new Error("Ambiguous revision contracts for the same parent.");
      if (!keys.length) {
        if (stopped) return finish({ kind: "stalled", reason: stopped });
        // A newly available local fix must not orphan a request that
        // already used this parent's retry allowance. Resume that stage
        // through finish(), including its existing validation limit.
        if (localKey && local && !journal.calls.some((c) => c.stage === next))
          return finish({
            kind: "local",
            stage: localKey,
            level,
            content: local,
          });
        return finish({
          kind: "revise",
          level,
          stage: next,
          revision: current,
          parent,
        });
      }
      const stage = keys[0];
      if (visited.has(stage))
        return finish({ kind: "stalled", reason: "cycle" });
      const content = generationSchema.parse(saved[stage]);
      const words = validateDailyLearningVersion(content, sourceText);
      measured.set(content, words);
      const isLocal = stage === localKey;
      if (isLocal) {
        if (!local || JSON.stringify(content) !== JSON.stringify(local))
          throw new Error(
            "Local repair does not match verified parent and before values.",
          );
        visited.add(stage);
      }
      const changedPaths = contentChanges(old, content, level);
      if (stage === next && changedPaths.length) {
        const receipts = journal.calls.filter((c) => c.stage === stage);
        const hasValidationRetry =
          receipts.length === 2 &&
          receipts.every((c) => !c.incomplete) &&
          journal.calls.indexOf(receipts[0]) > lastCall;
        verifyRevisionScope(
          context,
          current,
          content,
          cardPlan,
          hasValidationRetry,
        );
      }
      if (revision.densityOnly)
        lastDensity[level] = { stage, before: old, after: content };
      // Editing only an explanation or example leaves inline text untouched.
      // Its occurrences still need review and protection from later cuts.
      const changedCards = new Set(
        changedPaths.flatMap((path) => {
          const [, group, id] = path.split(".");
          return group === "terms" ? [id] : [];
        }),
      );
      const paragraphIds = content.paragraphs
        .filter(
          (p, i) =>
            JSON.stringify(p) !== JSON.stringify(old.paragraphs[i]) ||
            p.segments.some(
              (segment) =>
                segment.type === "term" && changedCards.has(segment.termId),
            ),
        )
        .map((p) => p.id);
      if (
        !legacyKeys.length &&
        preserve.some((id) => paragraphIds.includes(id))
      )
        throw new Error(
          "Density repair overwrote a protected semantic revision.",
        );
      const processing = isLocal
        ? versions[level].processing
        : receiptFor([takeReceipt(stage)]);
      if (progressFingerprint(old) === progressFingerprint(content))
        stopped ??= "unchanged";
      if (changedPaths.length) {
        versions[level] = { content, processing };
        stages[level] = stage;
      }
      revisions.push({
        round: round + 1,
        stage,
        level,
        contract: stage.split(".")[2].split("-").slice(0, 2).join("-"),
        kind: revision.densityOnly
          ? "density"
          : cardPlan
            ? "card-sense"
            : "editorial",
        origin: isLocal ? "local" : "model",
        parent,
        fingerprint: fingerprint(),
        changedPaths,
        paragraphIds,
        preserve: legacyKeys.length ? undefined : current.preserve,
        reviewStage: verdict.stage,
        receiptIds: processing.completionIds,
      });
    }
  }
  throw new Error("Invalid daily revision state.");
}

export type Replay = ReturnType<typeof replayDaily>;

// A planning key, never a request. A future strategy upgrade invalidates the
// targeted repair and its covering final review only, not the source chain.
export function planTargetedRepair(
  report: Replay["report"],
  level: Level,
  contract: string,
) {
  const issues = report.unresolved.filter((i) => i.levels.includes(level));
  if (
    !report.candidateFingerprint ||
    report.candidateFingerprint !== report.reviewFingerprint ||
    !issues.length ||
    report.status === "approved"
  )
    throw new Error("No pending issue for this target.");
  const key = sha256(
    JSON.stringify([
      report.sourceFingerprint,
      report.candidateFingerprint,
      level,
      contract,
      issues,
    ]),
  );
  return {
    level,
    contract,
    parent: report.candidateFingerprint,
    issues,
    repairKey: key,
    reusable: report.reusable,
    keepLevels: publicationLevels.filter((l) => l !== level),
    invalidatesOnChange: report.reviewStage,
    requiresNewReview: true,
    authorizedRequests: 0,
  };
}
