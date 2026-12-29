import {
  publicationLevels,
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
import { localDensityRefill } from "./daily-refill";
import {
  restoreSharedAnchors,
  sharedSenseEdits,
} from "./daily-review-recovery";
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
import {
  coveredBySync,
  planReviewEdits,
  UnclearTarget,
  applyTeaching,
} from "./daily-edit-scope";
import { localDensityCut } from "./daily-density";
import { dailyRepetitionChecks } from "./daily-overlap";
import {
  rejectedTerms,
  remainingTerms,
  termTargets,
} from "./daily-terminology";
import {
  linkedExamples,
  refreshExamples,
  remainingExamples,
  type ExampleChange,
} from "./daily-examples";
import { parseSource } from "../src/lib/markdown";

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
  | "validation-limit"
  | "ambiguous-prose"
  | "ambiguous-card";
type Action =
  | { kind: "draft"; stage: string }
  | { kind: "review"; stage: string }
  | {
      kind: "revise";
      stage: string;
      level: Level;
      revision: Revision;
      parent: string;
    }
  | { kind: "local"; stage: string; level: Level; content: Generation }
  | { kind: "approved"; verdict: Verdict }
  | {
      kind: "stalled";
      reason: "unresolved-terminology" | "unresolved-example";
      verdict?: Verdict;
    }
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
  const shared = "plan" in base ? base.plan : undefined;
  let versions = base.versions;
  const stages = { ...base.stages };
  let lastCall = base.lastCall;
  const seen = new Set<string>();
  const issues = new Set<string>();
  const visited = new Set<string>();
  const reviews: Verdict[] = [];
  const terms: ReturnType<typeof rejectedTerms> = [];
  const examples: ExampleChange[] = [];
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
    // Both attempts belong to the same parent and stage across restarts.
    // An incomplete reply counts against retries but is never a verdict.
    if (
      action.kind === "review" ||
      action.kind === "revise" ||
      (action.kind === "draft" && action.stage.includes(".base-v1-"))
    ) {
      const attempts = journal.calls.filter((c) => c.stage === pending);
      if (attempts.length && journal.calls.indexOf(attempts[0]) <= lastCall)
        throw new Error("Unfinished stage does not follow its parent.");
      if (attempts.length >= 2) {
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
    // A real historical pass can coexist with a missed error. Preserve the
    // verdict for integrity checks without making the draft publishable.
    const checking = action.kind === "approved" || action.kind === "review";
    const residual = checking ? remainingTerms(blocks, versions, terms) : [];
    const unresolved = checking
      ? [...residual, ...remainingExamples(versions, examples)]
      : [];
    if (unresolved.length) {
      action = {
        kind: "stalled",
        reason: residual.length
          ? "unresolved-terminology"
          : "unresolved-example",
        verdict: action.kind === "approved" ? action.verdict : undefined,
      };
    }
    const status =
      action.kind === "stalled"
        ? "stalled"
        : action.kind === "approved"
          ? "approved"
          : action.kind === "draft"
            ? "incomplete"
            : current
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
      revisions,
      repetitionChecks: repetitionChecks(),
      recheck: recheck(),
      reviewFingerprint: current?.fingerprint,
      reviewStage: current?.stage,
      lastReviewFingerprint: last?.fingerprint,
      reviewOutcome: !current
        ? "pending"
        : passedReview(current.result)
          ? "passed"
          : "rejected",
      retentionSeparated: base.missing
        ? undefined
        : hasDistinctDailyRetention(counts()),
      unresolved: unresolved.length
        ? locateIssues(unresolved, versions)
        : ((current ?? last)?.locations ?? []),
      stalledReason: action.kind === "stalled" ? action.reason : undefined,
      next:
        action.kind === "stalled"
          ? "targeted-repair-then-independent-review"
          : action.kind,
      failedStage,
      nextStage: failedStage || unresolved.length ? undefined : pending,
      requiresIndependentReview: action.kind !== "approved",
    };
    return { action, versions, report, lastDensity };
  };
  // Keep the paid route for a parent that already has downstream work.
  // Local steps are replayable only from exactly the same parent and verdict.
  const hasLaterWork = () =>
    journal.calls
      .slice(lastCall + 1)
      .some((c) => c.stage.startsWith(slot + ".")) ||
    Object.keys(saved).some(
      (k) =>
        k.startsWith(slot + ".") && k.includes(".local-") && !visited.has(k),
    );
  function applySharedEdit(
    verdict: Verdict,
    level: Level,
    kind: "density" | "card-sense",
    content: Generation,
    paragraphIds: string[],
  ) {
    const parent = fingerprint();
    const key = sha256(
      JSON.stringify([kind, parent, verdict.stage, verdict.result, content]),
    ).slice(0, 20);
    const stage = `${slot}.${level}.local-v2-${key}`;
    if (!Object.hasOwn(saved, stage)) {
      if (hasLaterWork()) return false;
      return finish({ kind: "local", stage, level, content });
    }
    if (JSON.stringify(saved[stage]) !== JSON.stringify(content))
      throw new Error("Local repair does not match the verified shared draft.");
    visited.add(stage);
    const { content: old, processing } = versions[level];
    versions[level] = { content, processing };
    stages[level] = stage;
    revisions.push({
      round: round + 1,
      stage,
      level,
      contract: "local-v2",
      kind,
      origin: "local",
      parent,
      fingerprint: fingerprint(),
      changedPaths: contentChanges(old, content, level),
      paragraphIds,
      reviewStage: verdict.stage,
      receiptIds: processing.completionIds,
    });
    return true;
  }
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
    let roundTerms: typeof terms = [];
    for (const { stage, result } of available) {
      const receiptId = takeReceipt(stage).id;
      roundTerms = rejectedTerms(blocks, versions, result.issues);
      terms.push(...roundTerms);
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
    let pendingReview = review;
    if (
      round === 0 &&
      !revisions.length &&
      !review.approved &&
      "baseWords" in base &&
      typeof base.baseWords === "number"
    ) {
      const restoration = restoreSharedAnchors(
        sourceText,
        base.baseWords,
        versions,
        verdict.locations,
      );
      if (restoration) {
        const key = sha256(
          JSON.stringify(["shared-anchor", verdict.stage, review]),
        ).slice(0, 20);
        const stageFor = (level: Level) => `${slot}.${level}.local-v1-${key}`;
        // Preserve the original route once a repair has started, including
        // paid attempts without a checkpoint. Only this plan can resume it.
        const started =
          journal.calls
            .slice(lastCall + 1)
            .some((c) => c.stage.startsWith(slot + ".")) ||
          Object.keys(saved).some(
            (k) => k.startsWith(slot + ".") && /\.(?:revision-|local-)/.test(k),
          );
        if (
          (!started &&
            !restoration.disputedAnchor &&
            // Only a rejected embedding may be returned to its original
            // Chinese anchor. A teaching-field issue must leave prose alone.
            review.issues.every(
              (issue) =>
                restoration.remaining.includes(issue) ||
                (!issue.includes("[fields=") &&
                  /词义超出英文范围|嵌入范围|嵌入位置/.test(issue)),
            )) ||
          [...restoration.edits.keys()].some((level) =>
            Object.hasOwn(saved, stageFor(level)),
          )
        ) {
          for (const [level, { content, paragraphIds }] of restoration.edits) {
            const stage = stageFor(level);
            if (!Object.hasOwn(saved, stage))
              return finish({ kind: "local", stage, level, content });
            if (JSON.stringify(saved[stage]) !== JSON.stringify(content))
              throw new Error(
                "Shared anchor repair differs from the reviewed draft.",
              );
            visited.add(stage);
            const parent = fingerprint();
            const { content: old, processing } = versions[level];
            versions[level] = { content, processing };
            stages[level] = stage;
            revisions.push({
              round: round + 1,
              stage,
              level,
              contract: "local-v1",
              kind: "card-sense",
              origin: "local",
              parent,
              fingerprint: fingerprint(),
              changedPaths: contentChanges(old, content, level),
              paragraphIds,
              reviewStage: verdict.stage,
              receiptIds: processing.completionIds,
            });
          }
          if (!restoration.remaining.length) continue;
          pendingReview = { ...review, issues: restoration.remaining };
        }
      }
    }
    const proseParents = new Map<Level, Generation>();
    const synchronized = new Set<string>();
    const syncedFields = new Set<string>();
    for (const level of publicationLevels) {
      // Do not pay for the same explicitly named card twice. A different
      // issue in the target version must still reach the editor.
      const remaining = pendingReview.issues.filter(
        (issue) =>
          !synchronized.has(issue) && !syncedFields.has(level + " " + issue),
      );
      if (!remaining.length && pendingReview.issues.length) continue;
      const revision = revisionForLevel(
        { ...pendingReview, issues: remaining },
        level,
        counts(),
      );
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
      let current: Revision = preserve.length
        ? { ...revision, preserve }
        : revision;
      let next = dailyRevisionStage(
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
      let mixed = false;
      let local: Generation | undefined;
      // The scope is part of the revision fingerprint. Replay saved v6 work
      // (including failed attempts) with its original key and retry budget.
      const prior = next;
      const localStage = (stage: string, value: Generation) =>
        `${slot}.${level}.local-v1-${sha256(JSON.stringify([stage, value])).slice(0, 20)}`;
      if (!legacyKeys.length) {
        if (!revision.densityOnly) {
          try {
            const scoped =
              shared &&
              !Object.hasOwn(saved, prior) &&
              !journal.calls.some((c) => c.stage === prior);
            const edits = scoped ? planReviewEdits(context) : undefined;
            cardPlan = edits ? edits.cards : planCardSense(context);
            mixed = !!edits?.prose.size;
            const patch =
              cardPlan &&
              !edits?.prose.size &&
              localCardSensePatch(context, cardPlan);
            if (patch && cardPlan) {
              local = applyCardSensePatch(
                edits?.cardContext ?? context,
                cardPlan,
                patch,
              );
            }
            if (
              edits &&
              !(local && Object.hasOwn(saved, localStage(prior, local)))
            ) {
              current = { ...current, scope: "fields-v1" };
              next = dailyRevisionStage(
                slot,
                level,
                sourceText,
                old,
                current,
                parent,
              );
              // Never re-key a repair that already spent a request. Scope
              // expansion is limited to this level's authorized prose edit.
              if (
                edits.prose.size &&
                !Object.hasOwn(saved, next) &&
                !journal.calls.some((c) => c.stage === next)
              ) {
                const extra = termTargets(blocks, old, level, roundTerms);
                if (extra.length) {
                  context.issues = [...context.issues, ...extra];
                  current = { ...current, issues: context.issues };
                  next = dailyRevisionStage(
                    slot,
                    level,
                    sourceText,
                    old,
                    current,
                    parent,
                  );
                }
              }
              if (local && patch) {
                try {
                  applyTeaching(edits, patch.terms);
                } catch {
                  local = undefined;
                } // Local glossary changed an unrequested field.
              }
            }
          } catch (error) {
            if (error instanceof UnclearTarget)
              return finish({ kind: "stalled", reason: error.reason });
            if (
              error instanceof Error &&
              /ambiguous word-card/i.test(error.message)
            )
              return finish({ kind: "stalled", reason: "ambiguous-card" });
            throw error;
          }
        } else local = localDensityCut(sourceText, old, current);
      }
      const localKey = local ? localStage(next, local) : undefined;
      const keys = [
        ...legacyKeys,
        ...[next, ...(localKey ? [localKey] : [])].filter((k) =>
          Object.hasOwn(saved, k),
        ),
      ];
      if (keys.length > 1)
        throw new Error("Ambiguous revision contracts for the same parent.");
      if (!keys.length) {
        // Recompute any English deficit after *all* semantic changes. An
        // earlier paid attempt stays bound to its original budget and key.
        if (
          shared &&
          revision.densityOnly &&
          counts()[publicationLevels.indexOf(level)] < current.minimum &&
          !journal.calls.some((c) => c.stage === next)
        )
          continue;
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
        if (shared && current.scope && mixed) proseParents.set(level, old);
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
          : cardPlan && !mixed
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
      if (
        shared &&
        cardPlan &&
        !legacyKeys.length &&
        !stopped &&
        changedPaths.length
      ) {
        for (const edit of sharedSenseEdits(
          sourceText,
          shared,
          versions,
          level,
          old,
          cardPlan.targets,
        )) {
          const applied = applySharedEdit(
            verdict,
            edit.level,
            "card-sense",
            edit.content,
            edit.paragraphIds,
          );
          if (!applied) continue;
          if (applied !== true) return applied;
          for (const item of verdict.locations) {
            if (current.scope) {
              if (
                item.levels.includes(edit.level) &&
                coveredBySync(
                  item.issue,
                  edit.level,
                  edit.ids,
                  old,
                  edit.content,
                )
              )
                syncedFields.add(edit.level + " " + item.issue);
              continue;
            }
            if (
              /^\[card-sense\]/i.test(item.issue) &&
              item.levels.length === 1 &&
              item.levels[0] === edit.level &&
              item.paragraphIds.length === 1 &&
              item.cards.length === 1 &&
              edit.ids.has(item.cards[0].termId) &&
              item.issue.split(/\s+/)[3] === item.cards[0].termId
            )
              synchronized.add(item.issue);
          }
        }
      }
    }
    // Only after all scoped and cross-level edits are verified. Preserve
    // paid checkpoints and their retry keys, even when an old review missed
    // a stale example. Each level keeps its own corrected wording.
    if (shared) {
      for (const [level, prior] of proseParents) {
        const draft = versions[level].content;
        const changes = linkedExamples(blocks, shared, level, prior, draft);
        if (!changes.length) continue;
        examples.push(...changes);
        if (stopped) continue;
        const content = refreshExamples(draft, changes);
        if (!content) continue;
        validateDailyLearningVersion(content, sourceText);
        const applied = applySharedEdit(verdict, level, "card-sense", content, [
          ...new Set(changes.map((c) => c.paragraph)),
        ]);
        if (applied && applied !== true) return applied;
      }
    }
    if (shared && !stopped && !hasDistinctDailyRetention(counts())) {
      const excluded = [
        ...reviews.flatMap((r) => r.locations.flatMap((i) => i.paragraphIds)),
        ...revisions.flatMap((r) => r.paragraphIds ?? []),
      ];
      for (const level of ["medium", "high"] as const) {
        const content = localDensityRefill(
          sourceText,
          shared,
          versions,
          level,
          excluded,
        );
        if (!content) continue;
        const ids = content.paragraphs
          .filter(
            (p, i) =>
              JSON.stringify(p) !==
              JSON.stringify(versions[level].content.paragraphs[i]),
          )
          .map((p) => p.id);
        const applied = applySharedEdit(
          verdict,
          level,
          "density",
          content,
          ids,
        );
        if (applied && applied !== true) return applied;
        break;
      }
      if (!hasDistinctDailyRetention(counts()) && !hasLaterWork())
        return finish({ kind: "stalled", reason: "needs-candidates" });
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
