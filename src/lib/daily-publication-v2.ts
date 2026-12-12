import { z } from "zod";
import {
  assertDailyIdentity,
  assertDailySourceLength,
  dailyArticleSchema,
  publicationDate,
  receiptSchema,
  validateDailyEdition,
  type DailyEdition,
} from "./daily-publication";
import {
  addExcludedEntitiesV2,
  conceptIdV2,
  countLearningEnglishV2,
  createLearningSourceV2,
  fingerprintV2,
  normalizedV2,
  occurrenceIdV2,
  quotePositionsV2,
  type LearningSourceV2,
  type RetainedOccurrenceV2,
} from "./daily-counting";
import {
  assertCardTextV2,
  plausibleEntity,
  validatePublicLayoutV2,
} from "./daily-layout-v2";
import {
  V2_COUNTER_VERSION,
  V2_LEVELS,
  V2_POLICY,
  entityProposalV2Schema,
  learningPlanV2Schema,
  verifiedCandidateV2Schema,
} from "./daily-v2";
import { termSchema } from "./schemas";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const candidate = verifiedCandidateV2Schema.shape;
const entity = z.strictObject({
  paragraphId: candidate.paragraphId,
  start: count,
  end: count.positive(),
  surface: z.string().min(1).max(100),
  kind: entityProposalV2Schema.shape.kind,
  origin: z.enum(["dictionary", "declared"]),
});
const retained = z.strictObject({
  type: z.enum(["term", "expression"]),
  text: candidate.surface,
  occurrenceId: candidate.id,
  conceptId: candidate.conceptId,
  sourceSentenceId: candidate.sourceSentenceId,
  sourceRange: candidate.sourceRange,
  meaningZh: candidate.meaningZh,
});
const text = z.string().min(1).max(50000);
const paragraph = z.strictObject({
  paragraphId: candidate.paragraphId,
  text,
  segments: z
    .array(
      z.discriminatedUnion("type", [
        z.strictObject({ type: z.literal("text"), text }),
        retained,
      ]),
    )
    .min(1)
    .max(513),
});
const card = termSchema
  .omit({ reviewVocabularyId: true })
  .extend({
    id: candidate.conceptId,
    grammar: termSchema.shape.grammar.strict(),
    occurrenceId: candidate.id,
    sourceSentenceId: candidate.sourceSentenceId,
  })
  .strict();
const processing = receiptSchema.strict();
const version = z.strictObject({
  paragraphs: z.array(paragraph).min(8).max(60),
  cards: z.array(card).max(256),
  cardCount: count,
  learningWords: count,
  expressionOccurrences: count.max(256),
  uniqueConcepts: count,
  excludedEntityWords: count,
  byParagraph: z.record(candidate.paragraphId, count),
  counterVersion: z.literal(V2_COUNTER_VERSION),
  targetDeviation: z.number().int(),
  processing,
});
export const dailyArticleV2Schema = dailyArticleSchema
  .omit({ versions: true, review: true })
  .extend({
    sourceProcessing: processing,
    policyVersion: z.literal(V2_POLICY.version),
    counterVersion: z.literal(V2_COUNTER_VERSION),
    entities: z.array(entity).max(4096),
    plan: learningPlanV2Schema,
    versions: z.strictObject({ low: version, medium: version, high: version }),
    review: z.strictObject({
      result: z.strictObject({
        approved: z.literal(true),
        score: z.number().min(4).max(5),
        issues: z.array(z.never()).max(0),
      }),
      processing,
      fingerprint: hash,
      contentHash: hash,
    }),
  })
  .strict();
export const dailyEditionV2Schema = z.strictObject({
  schemaVersion: z.literal(2),
  date: publicationDate,
  publishedAt: z.iso.datetime(),
  articles: z.array(dailyArticleV2Schema).min(1).max(2),
});
export type DailyArticleV2 = z.infer<typeof dailyArticleV2Schema>;
export type DailyEditionV2 = z.infer<typeof dailyEditionV2Schema>;
export type PublicEdition = DailyEdition | DailyEditionV2;

// The private review covers the base and candidate pool too. Bind the projection
// to that review without shipping those drafts. This is an integrity checksum,
// not a signature. Hash the schema-normalized values on both sides.
export function publicContentHashV2(
  article: Pick<
    DailyArticleV2,
    "sourceText" | "entities" | "plan" | "versions"
  > & { review: Omit<DailyArticleV2["review"], "contentHash"> },
) {
  const {
    sourceText,
    entities,
    plan,
    versions,
    review: { fingerprint, processing, result },
  } = article;
  return fingerprintV2(
    JSON.stringify({
      sourceText,
      entities,
      plan,
      versions,
      fingerprint,
      processing,
      result,
    }),
  );
}

async function verifiedSource(article: DailyArticleV2) {
  assertDailySourceLength(article.sourceText);
  const original = await createLearningSourceV2(article.sourceText);
  if (!article.plan.baseHash || original.sourceHash !== article.plan.sourceHash)
    throw Error("V2 source or base does not match the reviewed plan.");
  const proposals = article.entities
    .filter((e) => e.origin === "declared")
    .map((e) => {
      const block = original.blocks.find((b) => b.id === e.paragraphId);
      const sentence = block?.sentences.find(
        (s) => s.start <= e.start && s.end >= e.end,
      );
      if (!sentence || !plausibleEntity({ quote: e.surface, kind: e.kind }))
        throw Error("Invalid V2 entity declaration.");
      const location = {
        paragraphId: e.paragraphId,
        sourceSentenceId: sentence.id,
        quote: e.surface,
        kind: e.kind,
      };
      const occurrenceIndex = quotePositionsV2(original, location, {
        allowHeading: true,
      }).indexOf(e.start);
      return { ...location, occurrenceIndex };
    });
  const source = addExcludedEntitiesV2(original, proposals);
  if (
    JSON.stringify(source.entities.map((e) => entity.parse(e))) !==
    JSON.stringify(article.entities)
  )
    throw Error("V2 entity ranges must match the source and dictionary.");
  return source;
}

async function checkLevel(
  article: DailyArticleV2,
  source: LearningSourceV2,
  level: (typeof V2_LEVELS)[number],
) {
  const v = article.versions[level],
    spec = article.plan.levels[level];
  const remaining = new Set(spec.selectedOccurrenceIds);
  const plannedCards = new Set(spec.cardOccurrenceIds);
  const cards = new Map(v.cards.map((c) => [c.occurrenceId, c]));
  if (
    cards.size !== v.cardCount ||
    cards.size !== v.cards.length ||
    new Set(v.cards.map((c) => c.id)).size !== cards.size
  )
    throw Error("Duplicate or missing V2 cards.");
  const actual: RetainedOccurrenceV2[] = [];
  for (const [index, p] of v.paragraphs.entries()) {
    const block = source.blocks[index];
    if (!block || block.id !== p.paragraphId)
      throw Error("Misaligned V2 paragraphs.");
    for (const segment of p.segments) {
      if (segment.type === "text") continue;
      const {
        occurrenceId: id,
        conceptId,
        sourceRange: r,
        sourceSentenceId,
        text: surface,
      } = segment;
      const sentence = block.sentences.find((s) => s.id === sourceSentenceId);
      if (
        !remaining.delete(id) ||
        id !== occurrenceIdV2(source.sourceHash, r) ||
        r.paragraphId !== p.paragraphId ||
        !sentence ||
        r.start < sentence.start ||
        r.end > sentence.end ||
        (segment.type === "term") !== plannedCards.delete(id) ||
        (V2_POLICY.excludedSurfaces as readonly string[]).includes(
          normalizedV2(surface),
        )
      )
        throw Error(
          "V2 expression does not match its plan or source sentence.",
        );
      const occurrence = { id, conceptId, sourceRange: r, surface };
      if (!countLearningEnglishV2(source, [occurrence]).learningWords)
        throw Error(
          "A V2 expression cannot consist entirely of excluded words.",
        );
      actual.push(occurrence);
      if (segment.type === "term") {
        const c = cards.get(id);
        if (
          !c ||
          c.id !== conceptId ||
          c.sourceSentenceId !== sourceSentenceId ||
          c.example !== sentence.text ||
          (await conceptIdV2(c.lemma, c.partOfSpeech, segment.meaningZh)) !==
            conceptId
        )
          throw Error(
            "V2 card must match the original expression and sentence.",
          );
        assertCardTextV2(p.paragraphId, sentence.text, [
          c.meaning,
          c.explanation,
          c.exampleTranslation,
        ]);
        cards.delete(id);
      }
    }
  }
  if (remaining.size || plannedCards.size || cards.size)
    throw Error("Missing V2 expressions or misplaced cards.");
  const report = countLearningEnglishV2(source, actual);
  if (
    report.learningWords !== spec.expectedLearningWords ||
    report.uniqueConcepts !== spec.uniqueConcepts ||
    report.learningWords !== v.learningWords ||
    report.uniqueConcepts !== v.uniqueConcepts ||
    report.expressionOccurrences !== v.expressionOccurrences ||
    report.excludedEntityWords !== v.excludedEntityWords ||
    JSON.stringify(report.byParagraph) !== JSON.stringify(v.byParagraph) ||
    v.targetDeviation !== report.learningWords - V2_POLICY.levels[level].target
  )
    throw Error(
      "V2 published learning counts differ from the actual segments.",
    );
  await validatePublicLayoutV2(source, v.paragraphs);
}

async function checkArticle(article: DailyArticleV2) {
  const source = await verifiedSource(article);
  for (const level of V2_LEVELS) await checkLevel(article, source, level);
  if ((await publicContentHashV2(article)) !== article.review.contentHash)
    throw Error("V2 public content no longer matches the reviewed projection.");
}

export async function validateDailyArticleV2(value: unknown) {
  const article = dailyArticleV2Schema.parse(value);
  await checkArticle(article);
  return article;
}

export async function validateDailyEditionV2(
  value: unknown,
): Promise<DailyEditionV2> {
  const edition = dailyEditionV2Schema.parse(value);
  assertDailyIdentity(edition);
  for (const article of edition.articles) await checkArticle(article);
  return edition;
}

export async function validatePublicEdition(
  value: unknown,
): Promise<PublicEdition> {
  if (
    value &&
    typeof value === "object" &&
    "schemaVersion" in value &&
    value.schemaVersion === 2
  )
    return validateDailyEditionV2(value);
  return validateDailyEdition(value);
}
