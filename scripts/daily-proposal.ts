import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  publicationDate,
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import {
  dailyRetentionPolicy,
  hasDistinctDailyRetention,
} from "../src/lib/daily-retention";
import { generationSchema, type Generation } from "../src/lib/schemas";
import {
  contentChanges,
  progressFingerprint,
  type Level,
} from "./daily-candidate";
import { sourceForReplay, type Slot } from "./daily-checkpoints";
import {
  applyCardSensePatch,
  planCardSense,
  localCardSensePatch,
  cardPatchSchema,
} from "./daily-card-sense";
import { applyBoundProsePatch, bindProsePatch } from "./daily-revision";
import { dailyVersionsFingerprint } from "./daily-editorial";
import { planTargetedRepair, replayDaily } from "./daily-replay";
import { readVerifiedPlan } from "./inspect-daily";

type Options = {
  date: string;
  work: string;
  output: string;
  slot: Slot;
  level: Level;
  expected: string;
};
const envelopeSchema = z.strictObject({
  binding: z.unknown(),
  patch: z.unknown(),
});
const prosePatchSchema = generationSchema
  .pick({ paragraphs: true, terms: true })
  .strict();

// Private, offline preview. It never writes a checkpoint, resets the ordinary
// round limit, attaches a prior review, or constructs a public article.
export function proposeDailyRepair(options: Options, edits?: unknown) {
  const { date, slot, level, output, expected } = options;
  const { report, journal } = readVerifiedPlan(options);
  if (report.journalSha256 !== expected)
    throw new Error("Journal changed since inspection.");
  const record = report.articles.find((a) => a.slot === slot);
  if (!record || !("revisions" in record) || record.status !== "stalled")
    throw new Error(
      "Only a stalled, unpublished candidate can be proposed for repair.",
    );
  const source = sourceForReplay(journal, output, date, slot);
  const { versions, lastDensity } = replayDaily({
    date,
    slot,
    journal,
    source,
  });
  const target = planTargetedRepair(record, level, "targeted-plan-v1");
  const scope = new Set(target.issues.flatMap((i) => i.paragraphIds));
  if (
    !scope.size ||
    target.issues.some((i) => !i.paragraphIds.length || i.levels.length !== 1)
  )
    throw new Error("Cannot establish a precise repair scope.");
  const context = {
    sourceText: source.sourceText,
    parent: target.parent,
    level,
    draft: versions[level].content,
    issues: target.issues.map((i) => i.issue),
  };
  const card = planCardSense(context);
  const before = card ?? bindProsePatch(context, scope);
  const binding = {
    date,
    slot,
    journalSha256: expected,
    repairKey: target.repairKey,
    ...before,
  };
  const envelope =
    edits === undefined ? undefined : envelopeSchema.parse(edits);
  if (
    envelope &&
    (JSON.stringify(envelope.binding) !== JSON.stringify(binding) ||
      envelope.patch === undefined)
  )
    throw new Error(
      "Stale proposal. Verify the journal, source, parent and before values.",
    );
  const density = lastDensity[level];
  const densityDiff = density
    ? [...scope].map((paragraphId) => ({
        paragraphId,
        stage: density.stage,
        before: density.before.paragraphs.find((p) => p.id === paragraphId)!
          .segments,
        after: density.after.paragraphs.find((p) => p.id === paragraphId)!
          .segments,
      }))
    : undefined;
  const base = {
    date,
    slot,
    level,
    kind: card ? "card-sense" : "prose",
    parent: target.parent,
    roundsUsed: record.round,
    issues: context.issues,
    binding,
    densityDiff,
    budget: report.budget,
    authorizedRequests: 0,
    review: null,
    requiresIndependentReview: true,
    parentReceiptIds: versions[level].processing.completionIds,
    changedPaths: undefined as string[] | undefined,
    candidateFingerprint: undefined as string | undefined,
    replacement: undefined as
      | z.infer<typeof cardPatchSchema>
      | z.infer<typeof prosePatchSchema>
      | undefined,
  };
  const requested = envelope
    ? envelope.patch
    : card
      ? localCardSensePatch(context, card)
      : undefined;
  if (requested === undefined)
    return { ...base, status: "needs-edit" as const };
  let replacement:
    z.infer<typeof cardPatchSchema> | z.infer<typeof prosePatchSchema>;
  let updated: Generation;
  if (card) {
    replacement = cardPatchSchema.parse(requested);
    updated = applyCardSensePatch(context, card, replacement);
  } else {
    replacement = prosePatchSchema.parse(requested);
    updated = applyBoundProsePatch(
      context,
      bindProsePatch(context, scope),
      replacement,
      { issues: context.issues, minimum: dailyRetentionPolicy.minimumWords },
      scope,
    );
  }
  if (
    !card &&
    [...scope].some(
      (id) =>
        JSON.stringify(
          updated.paragraphs.find((p) => p.id === id)?.segments,
        ) ===
        JSON.stringify(
          context.draft.paragraphs.find((p) => p.id === id)?.segments,
        ),
    )
  )
    throw new Error("A prose proposal must address every named paragraph.");
  if (progressFingerprint(updated) === progressFingerprint(context.draft))
    throw new Error("Unchanged proposal cannot resolve a rejected review.");
  const proposed = { ...versions, [level]: { content: updated } };
  const counts = publicationLevels.map((l) =>
    validateDailyLearningVersion(proposed[l].content, context.sourceText),
  );
  if (counts.some((n) => n < dailyRetentionPolicy.minimumWords))
    throw new Error("The candidate lost learning expressions.");
  return {
    ...base,
    replacement,
    changedPaths: contentChanges(context.draft, updated, level),
    candidateFingerprint: dailyVersionsFingerprint(
      context.sourceText,
      proposed,
    ),
    wordCounts: counts,
    status: hasDistinctDailyRetention(counts)
      ? ("pending-review" as const)
      : ("needs-density" as const),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        date: { type: "string" },
        slot: { type: "string" },
        level: { type: "string" },
        work: { type: "string" },
        output: { type: "string" },
        "expect-sha256": { type: "string" },
        edits: { type: "string" },
      },
    });
    const date = publicationDate.parse(values.date);
    const options = {
      date,
      slot: z.enum(["1", "2"]).parse(values.slot),
      level: z.enum(publicationLevels).parse(values.level),
      work: resolve(values.work ?? `.local/daily-publisher-openai/${date}`),
      output: resolve(values.output ?? ".local/daily-feed"),
      expected: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(values["expect-sha256"]),
    };
    const value = values.edits
      ? JSON.parse(readFileSync(values.edits, "utf8"))
      : undefined;
    console.log(JSON.stringify(proposeDailyRepair(options, value), null, 2));
  } catch (e) {
    console.error(
      JSON.stringify({
        status: "blocked",
        reason:
          e instanceof Error && e.name === "Error"
            ? e.message
            : "Invalid proposal, evidence or arguments.",
      }),
    );
    process.exitCode = 1;
  }
}
