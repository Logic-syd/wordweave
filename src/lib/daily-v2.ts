import { z } from "zod";

export const V2_LEVELS = ["low", "medium", "high"] as const;
export const V2_COUNTER_VERSION = "learning-en-occurrences-v2-1";
export const V2_POLICY = {
  version: "daily-embedding-v2-1",
  counterVersion: V2_COUNTER_VERSION,
  minimumWords: 20,
  separation: { numerator: 130, denominator: 100 },
  levels: {
    low: { minimum: 30, target: 60, maximum: 90, preferredCards: 6 },
    medium: { minimum: 110, target: 170, maximum: 230, preferredCards: 10 },
    high: { minimum: 250, target: 400, maximum: 550, preferredCards: 12 },
  },
  excludedSurfaces: [
    "a",
    "an",
    "the",
    "and",
    "or",
    "but",
    "of",
    "to",
    "self",
    "relax",
    "instead of",
    "said on wednesday",
  ],
} as const;

const paragraphId = z.string().regex(/^p\d{4,}$/);
const occurrenceId = z.string().regex(/^e_[a-f0-9]{12}_p\d{4,}_\d+_\d+$/);
export const sourceRangeV2Schema = z
  .object({
    paragraphId,
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
  })
  .strict()
  .refine((r) => r.end > r.start, "Source range must have positive length.");
const proposalLocation = {
  paragraphId,
  sourceSentenceId: z.string().regex(/^v2_sentence_p\d{4,}_\d+$/),
  quote: z.string().trim().min(1).max(250),
  occurrenceIndex: z.number().int().min(0).max(100).default(0),
};
export const candidateProposalV2Schema = z
  .object({
    ...proposalLocation,
    lemma: z.string().trim().min(1).max(140),
    partOfSpeech: z.enum([
      "noun",
      "verb",
      "phrase",
      "adjective",
      "adverb",
      "other",
    ]),
    meaningZh: z.string().trim().min(1).max(300),
    chineseAnchor: z.string().trim().min(1).max(500),
    kind: z.enum(["technical", "work_phrase", "general", "clause"]),
    syntax: z.enum(["noun_phrase", "verb_phrase", "clause", "connector"]),
  })
  .strict();
export const entityProposalV2Schema = z
  .object({
    ...proposalLocation,
    quote: z.string().trim().min(1).max(100),
    kind: z.enum(["brand", "person", "company", "unit", "identifier"]),
  })
  .strict();
export const chineseBaseParagraphV2Schema = z
  .object({
    paragraphId,
    chinese: z.string().min(1).max(50000),
  })
  .strict();
export const verifiedCandidateV2Schema = candidateProposalV2Schema
  .omit({ quote: true, occurrenceIndex: true })
  .extend({
    id: occurrenceId,
    conceptId: z.string().regex(/^c_[a-f0-9]{20}$/),
    sourceRange: sourceRangeV2Schema,
    surface: z.string().min(1).max(250),
    learningWordCost: z.number().int().positive(),
  })
  .strict();
export const levelPlanV2Schema = z
  .object({
    level: z.enum(V2_LEVELS),
    selectedOccurrenceIds: z.array(occurrenceId).max(256),
    cardOccurrenceIds: z.array(occurrenceId).max(256),
    expectedLearningWords: z.number().int().nonnegative(),
    uniqueConcepts: z.number().int().nonnegative(),
    belowReference: z.boolean(),
    aboveReference: z.boolean(),
  })
  .strict()
  .superRefine((level, ctx) => {
    const selected = new Set(level.selectedOccurrenceIds);
    if (selected.size !== level.selectedOccurrenceIds.length)
      ctx.addIssue({
        code: "custom",
        path: ["selectedOccurrenceIds"],
        message: "Duplicate selected occurrence.",
      });
    if (
      new Set(level.cardOccurrenceIds).size !==
        level.cardOccurrenceIds.length ||
      level.cardOccurrenceIds.some((id) => !selected.has(id))
    )
      ctx.addIssue({
        code: "custom",
        path: ["cardOccurrenceIds"],
        message: "Cards must be unique selected occurrences.",
      });
    if (
      level.uniqueConcepts > selected.size ||
      level.cardOccurrenceIds.length > level.uniqueConcepts
    )
      ctx.addIssue({
        code: "custom",
        path: ["uniqueConcepts"],
        message: "Concept and card counts exceed selected concepts.",
      });
  });
export const learningPlanV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    policyVersion: z.literal(V2_POLICY.version),
    counterVersion: z.literal(V2_COUNTER_VERSION),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    // Phase B supplies the Chinese base. The standalone planner can run without one.
    baseHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    levels: z
      .object({
        low: levelPlanV2Schema,
        medium: levelPlanV2Schema,
        high: levelPlanV2Schema,
      })
      .strict(),
  })
  .strict()
  .superRefine((plan, ctx) => {
    if (
      !distinctCountsV2(
        V2_LEVELS.map((level) => plan.levels[level].expectedLearningWords),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["levels"],
        message:
          "Three levels must satisfy the shared minimum and separation policy.",
      });
    for (const level of V2_LEVELS) {
      const value = plan.levels[level],
        reference = V2_POLICY.levels[level];
      if (value.level !== level)
        ctx.addIssue({
          code: "custom",
          path: ["levels", level, "level"],
          message: "Level label does not match its key.",
        });
      if (
        value.belowReference !==
          value.expectedLearningWords < reference.minimum ||
        value.aboveReference !== value.expectedLearningWords > reference.maximum
      )
        ctx.addIssue({
          code: "custom",
          path: ["levels", level],
          message: "Reference flags do not match the shared policy.",
        });
    }
  });

export type SourceRangeV2 = z.infer<typeof sourceRangeV2Schema>;
export type CandidateProposalV2 = z.infer<typeof candidateProposalV2Schema>;
export type EntityProposalV2 = z.infer<typeof entityProposalV2Schema>;
export type VerifiedCandidateV2 = z.infer<typeof verifiedCandidateV2Schema>;
export type LearningPlanV2 = z.infer<typeof learningPlanV2Schema>;

export function distinctCountsV2(counts: readonly number[]) {
  if (counts.length !== 3) return false;
  const [low, medium, high] = counts;
  const { numerator, denominator } = V2_POLICY.separation;
  return (
    [low, medium, high].every(
      (n) => Number.isSafeInteger(n) && n >= V2_POLICY.minimumWords,
    ) &&
    medium * denominator >= low * numerator &&
    high * denominator >= medium * numerator
  );
}
