import { z } from "zod";
import { countLearningEnglishV2 } from "../src/lib/daily-counting";
import {
  V2_LEVELS,
  V2_POLICY,
  type LearningPlanV2,
  type VerifiedCandidateV2,
} from "../src/lib/daily-v2";
import {
  ContentRefusalError,
  isParagraphRefusal,
} from "../src/lib/model-refusal";
import { termSchema } from "../src/lib/schemas";
import type { generateDailyBaseV2 } from "./daily-base";
import { planLearningLevels, type CandidatePoolV2 } from "./daily-plan";
import { renderParagraphV2, type RenderedParagraphV2 } from "./daily-render-v2";
import { hashV2 } from "./daily-steps-v2";

export type DailyBaseV2 = Awaited<ReturnType<typeof generateDailyBaseV2>>;
export type Level = (typeof V2_LEVELS)[number];
export type Patch = { paragraphId: string; text: string };
export type Material = Pick<DailyBaseV2, "pool" | "paragraphs">;
export type Selection = ReturnType<typeof selectForLevelV2>;

export async function planMixV2(material: Material) {
  const { pool, paragraphs } = material;
  const { source } = pool;
  if (
    paragraphs.length !== source.blocks.length ||
    paragraphs.some((p, i) => p.paragraphId !== source.blocks[i].id)
  )
    throw Error("Incomplete or reordered V2 base.");
  const baseHash = await hashV2({ sourceHash: source.sourceHash, paragraphs });
  const result = planLearningLevels(pool, { baseHash });
  if (result.status !== "planned") return result;
  const base = paragraphs.map(({ paragraphId, chinese }) => {
    const row = renderParagraphV2(pool, [], { paragraphId, text: chinese }, []);
    return { paragraphId, text: row.text };
  });
  const poolHash = await hashV2({
    baseHash,
    entities: source.entities,
    candidates: pool.candidates,
  });
  return {
    status: "planned" as const,
    plan: result.plan,
    base,
    baseHash,
    poolHash,
  };
}

export function selectForLevelV2(
  pool: CandidatePoolV2,
  plan: LearningPlanV2,
  level: Level,
) {
  const spec = plan.levels[level];
  const ids = new Set(spec.selectedOccurrenceIds);
  const byParagraph = new Map<string, VerifiedCandidateV2[]>();
  for (const c of pool.candidates)
    if (ids.has(c.id)) {
      const group = byParagraph.get(c.paragraphId) ?? [];
      group.push(c);
      byParagraph.set(c.paragraphId, group);
    }
  return { spec, byParagraph };
}

// Recompute E from what will actually be read, including non-card expressions.
// Neither the provider's raw text nor a sum of card costs is a count.
export function checkRenderedLevelV2(
  pool: CandidatePoolV2,
  spec: LearningPlanV2["levels"][Level],
  paragraphs: RenderedParagraphV2[],
) {
  const expected = new Set(spec.selectedOccurrenceIds);
  const cards = new Set(spec.cardOccurrenceIds);
  const actual = paragraphs.flatMap((p) => {
    if (p.text !== p.segments.map((s) => s.text).join(""))
      throw Error("Rendered V2 paragraph differs from its segments.");
    return p.segments.flatMap((s) => {
      if (s.type === "text") return [];
      const c = pool.candidates.find((c) => c.id === s.occurrenceId);
      if (
        !c ||
        !expected.delete(c.id) ||
        c.paragraphId !== p.paragraphId ||
        c.sourceSentenceId !== s.sourceSentenceId ||
        c.conceptId !== s.conceptId ||
        c.meaningZh !== s.meaningZh ||
        c.surface !== s.text ||
        c.sourceRange.start !== s.sourceRange.start ||
        c.sourceRange.end !== s.sourceRange.end ||
        s.sourceRange.paragraphId !== p.paragraphId ||
        (s.type === "term") !== cards.delete(c.id)
      )
        throw Error("Rendered V2 occurrence differs from its plan or source.");
      return [
        {
          id: s.occurrenceId,
          conceptId: s.conceptId,
          surface: s.text,
          sourceRange: s.sourceRange,
        },
      ];
    });
  });
  const report = countLearningEnglishV2(pool.source, actual);
  if (
    expected.size ||
    cards.size ||
    report.learningWords !== spec.expectedLearningWords ||
    report.uniqueConcepts !== spec.uniqueConcepts
  )
    throw Error(
      "V2 final counts or selected occurrences do not match the plan.",
    );
  return report;
}

export function renderLevelV2(
  material: Material,
  selection: Selection,
  patches: Patch[],
) {
  const { spec, byParagraph } = selection;
  const rows = new Map(patches.map((p) => [p.paragraphId, p]));
  if (
    rows.size !== patches.length ||
    rows.size !== byParagraph.size ||
    patches.some((p) => !byParagraph.has(p.paragraphId))
  )
    throw Error("Wrong set of V2 embedding patches.");
  const paragraphs = material.paragraphs.map(({ paragraphId, chinese }) =>
    renderParagraphV2(
      material.pool,
      byParagraph.get(paragraphId) ?? [],
      rows.get(paragraphId) ?? { paragraphId, text: chinese },
      spec.cardOccurrenceIds,
    ),
  );
  const report = checkRenderedLevelV2(material.pool, spec, paragraphs);
  return { paragraphs, ...report };
}

const chinese = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/\p{Script=Han}/u);
export const cardReplyV2Schema = z.strictObject({
  occurrenceId: z.string().min(1).max(100),
  meaning: chinese(300),
  explanation: chinese(1000),
  exampleTranslation: chinese(1200),
});
export type CardReply = z.infer<typeof cardReplyV2Schema>;

export function selectedCardsV2(pool: CandidatePoolV2, plan: LearningPlanV2) {
  const ids = new Set(
    V2_LEVELS.flatMap((level) => plan.levels[level].cardOccurrenceIds),
  );
  return pool.candidates
    .filter((c) => ids.has(c.id))
    .map((candidate) => {
      const sentence = pool.source.blocks
        .find((b) => b.id === candidate.paragraphId)!
        .sentences.find((s) => s.id === candidate.sourceSentenceId)!;
      return { candidate, sentence };
    });
}

export function buildCardV2(
  selected: ReturnType<typeof selectedCardsV2>[number],
  input: CardReply,
) {
  const { candidate: c, sentence } = selected;
  const { occurrenceId, meaning, explanation, exampleTranslation } =
    cardReplyV2Schema.parse(input);
  if (
    occurrenceId !== c.id ||
    !sentence.text.includes(c.surface) ||
    /[⟦⟧]|https?:\/\/|<\/?[a-z]/i.test(
      [meaning, explanation, exampleTranslation].join("\n"),
    )
  )
    throw Error("Invalid V2 card source or card text.");
  for (const text of [meaning, explanation, exampleTranslation])
    if (
      isParagraphRefusal(
        { id: c.paragraphId, segments: [{ type: "text", text }] },
        sentence.text,
      )
    )
      throw new ContentRefusalError();
  const term = termSchema.parse({
    id: c.conceptId,
    lemma: c.lemma,
    partOfSpeech: c.partOfSpeech,
    meaning,
    grammar: {},
    explanation,
    example: sentence.text,
    exampleTranslation,
    category: c.kind === "technical" ? "technical" : "general",
  });
  return { ...term, occurrenceId, sourceSentenceId: sentence.id };
}

export function compileVersionsV2(
  pool: CandidatePoolV2,
  plan: LearningPlanV2,
  levels: Record<Level, ReturnType<typeof renderLevelV2>>,
  replies: CardReply[],
) {
  const selected = selectedCardsV2(pool, plan);
  if (replies.length !== selected.length)
    throw Error("Unexpected V2 card count.");
  const cards = new Map(
    selected.map((s) => {
      const reply = replies.find((r) => r.occurrenceId === s.candidate.id);
      if (!reply) throw Error("Missing V2 card.");
      return [reply.occurrenceId, buildCardV2(s, reply)];
    }),
  );
  function attach(level: Level) {
    const spec = plan.levels[level];
    return {
      ...levels[level],
      cards: spec.cardOccurrenceIds.map((id) => cards.get(id)!),
      targetDeviation:
        levels[level].learningWords - V2_POLICY.levels[level].target,
    };
  }
  return { low: attach("low"), medium: attach("medium"), high: attach("high") };
}
