import { z } from "zod";
import { termSchema } from "../src/lib/schemas";
import {
  V2_POLICY,
  V2_LEVELS,
  candidateProposalV2Schema,
  verifiedCandidateV2Schema,
  learningPlanV2Schema,
  distinctCountsV2,
  type VerifiedCandidateV2,
} from "../src/lib/daily-v2";
import {
  countLearningEnglishV2,
  locateQuoteV2,
  fingerprintV2,
  overlapsV2,
  type LearningSourceV2,
} from "../src/lib/daily-counting";

export type CandidatePoolV2 = {
  source: LearningSourceV2;
  candidates: VerifiedCandidateV2[];
  rejected: { index: number; reason: string }[];
};
const normalized = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

/** Proposals cannot set IDs, costs or approval. Every accepted value is bound
 * to an exact local source range; bad proposals are reported individually. */
export async function buildCandidatePoolV2(
  source: LearningSourceV2,
  inputs: unknown[],
): Promise<CandidatePoolV2> {
  if (inputs.length > 256)
    throw Error("V2 candidate pool exceeds 256 proposals.");
  const candidates: VerifiedCandidateV2[] = [],
    rejected: CandidatePoolV2["rejected"] = [];
  const occupied = new Set<string>();
  for (const [index, input] of inputs.entries()) {
    try {
      const p = candidateProposalV2Schema.parse(input);
      if (
        p.syntax === "connector" ||
        (V2_POLICY.excludedSurfaces as readonly string[]).includes(
          normalized(p.quote),
        )
      )
        throw Error("Grammatical connector or excluded simple expression.");
      const sourceRange = locateQuoteV2(source, p);
      const id = `e_${source.sourceHash.slice(0, 12)}_${sourceRange.paragraphId}_${sourceRange.start}_${sourceRange.end}`;
      if (occupied.has(id))
        throw Error("Duplicate source occurrence; no second budget credit.");
      const conceptId = `c_${(await fingerprintV2([normalized(p.lemma), p.partOfSpeech, normalized(p.meaningZh)].join("\u001f"))).slice(0, 20)}`;
      const surface = source.blocks
        .find((b) => b.id === p.paragraphId)!
        .original.slice(sourceRange.start, sourceRange.end);
      const cost = countLearningEnglishV2(source, [
        { id, conceptId, surface, sourceRange },
      ]).learningWords;
      if (!cost)
        throw Error(
          "Expression contains no learning words after entity exclusions.",
        );
      const { quote: _quote, occurrenceIndex: _occurrence, ...fields } = p;
      void _quote;
      void _occurrence;
      candidates.push(
        verifiedCandidateV2Schema.parse({
          ...fields,
          id,
          conceptId,
          sourceRange,
          surface,
          learningWordCost: cost,
        }),
      );
      occupied.add(id);
    } catch (error) {
      rejected.push({
        index,
        reason:
          error instanceof z.ZodError
            ? "Candidate fields do not match the V2 proposal schema."
            : error instanceof Error
              ? error.message
              : "Invalid V2 candidate.",
      });
    }
  }
  return {
    source,
    candidates: candidates.sort(
      (a, b) =>
        a.sourceRange.paragraphId.localeCompare(b.sourceRange.paragraphId) ||
        a.sourceRange.start - b.sourceRange.start ||
        a.id.localeCompare(b.id),
    ),
    rejected,
  };
}

function rankOrder(pool: CandidatePoolV2) {
  const remaining = [...pool.candidates],
    chosen: VerifiedCandidateV2[] = [];
  const concepts = new Map<string, number>(),
    paragraphs = new Map<string, number>();
  const weight = { technical: 100, work_phrase: 70, general: 30, clause: 10 };
  const score = (c: VerifiedCandidateV2) =>
    weight[c.kind] +
    Math.min(c.learningWordCost, 6) * 2 -
    (concepts.get(c.conceptId) ?? 0) * 55 -
    (paragraphs.get(c.paragraphId) ?? 0) * 4;
  while (remaining.length) {
    remaining.sort(
      (a, b) =>
        Number(a.kind === "clause" || a.syntax === "clause") -
          Number(b.kind === "clause" || b.syntax === "clause") ||
        score(b) - score(a) ||
        a.paragraphId.localeCompare(b.paragraphId) ||
        a.sourceRange.start - b.sourceRange.start ||
        a.id.localeCompare(b.id),
    );
    const next = remaining.shift()!;
    if (
      chosen.some(
        (c) =>
          c.paragraphId === next.paragraphId &&
          overlapsV2(c.sourceRange, next.sourceRange),
      )
    )
      continue;
    chosen.push(next);
    concepts.set(next.conceptId, (concepts.get(next.conceptId) ?? 0) + 1);
    paragraphs.set(
      next.paragraphId,
      (paragraphs.get(next.paragraphId) ?? 0) + 1,
    );
  }
  return chosen;
}

/** Bounded joint search over nested ranked prefixes. Never spends budget on
 * a model, fabricates candidates or raises one level from another's bad output. */
export function planLearningLevels(
  pool: CandidatePoolV2,
  { baseHash = null }: { baseHash?: string | null } = {},
) {
  if (pool.candidates.length > 256)
    throw Error("V2 candidate pool exceeds 256 candidates.");
  // Recheck supplied costs and uniqueness before relying on them for a plan.
  const ids = new Set<string>();
  for (const c of pool.candidates) {
    verifiedCandidateV2Schema.parse(c);
    const r = c.sourceRange;
    const sentence = pool.source.blocks
      .find((b) => b.id === c.paragraphId)
      ?.sentences.find((s) => s.id === c.sourceSentenceId);
    if (
      c.paragraphId !== r.paragraphId ||
      !sentence ||
      r.start < sentence.start ||
      r.end > sentence.end ||
      c.id !==
        `e_${pool.source.sourceHash.slice(0, 12)}_${r.paragraphId}_${r.start}_${r.end}`
    )
      throw Error("Candidate provenance does not match the prepared source.");
    if (ids.has(c.id)) throw Error("Duplicate candidate ID.");
    ids.add(c.id);
    if (
      countLearningEnglishV2(pool.source, [c]).learningWords !==
      c.learningWordCost
    )
      throw Error("Candidate word cost does not match the source counter.");
  }
  const order = rankOrder(pool);
  const sums = [0];
  for (const c of order) sums.push(sums.at(-1)! + c.learningWordCost);
  const firstClause = order.findIndex(
    (c) => c.kind === "clause" || c.syntax === "clause",
  );
  const proseEnd = firstClause < 0 ? order.length : firstClause;
  const lowerBound = (minimum: number) => {
    let a = 0,
      b = sums.length;
    while (a < b) {
      const m = (a + b) >>> 1;
      if (sums[m] < minimum) a = m + 1;
      else b = m;
    }
    return a;
  };
  let best: { ends: number[]; loss: number } | undefined;
  const ratio = V2_POLICY.separation;
  for (let low = 1; low <= proseEnd; low++) {
    if (sums[low] < V2_POLICY.minimumWords) continue;
    for (let medium = low + 1; medium <= proseEnd; medium++) {
      if (sums[medium] * ratio.denominator < sums[low] * ratio.numerator)
        continue;
      const floor = Math.max(
        medium + 1,
        lowerBound(
          Math.ceil((sums[medium] * ratio.numerator) / ratio.denominator),
        ),
      );
      if (floor > order.length) continue;
      const ideal = Math.max(
        floor,
        Math.min(order.length, lowerBound(V2_POLICY.levels.high.target)),
      );
      for (const high of new Set([ideal, Math.max(floor, ideal - 1)])) {
        const values = [sums[low], sums[medium], sums[high]];
        if (!distinctCountsV2(values)) continue;
        const loss = V2_LEVELS.reduce(
          (n, level, i) =>
            n +
            Math.abs(values[i] - V2_POLICY.levels[level].target) /
              V2_POLICY.levels[level].target,
          0,
        );
        if (!best || loss < best.loss - 1e-12)
          best = { ends: [low, medium, high], loss };
      }
    }
  }
  if (!best)
    return {
      status: "needs_candidates" as const,
      availableLearningWords: sums.at(-1)!,
      acceptedCandidates: order.length,
      rejectedCandidates: pool.rejected.length,
      reason:
        "No feasible nested three-level plan found for the verified, non-overlapping candidates.",
    };
  const levels = Object.fromEntries(
    V2_LEVELS.map((level, i) => {
      const selected = order.slice(0, best!.ends[i]);
      const report = countLearningEnglishV2(pool.source, selected);
      const unique = new Set<string>();
      const cards = selected
        .filter((c) => {
          if (unique.has(c.conceptId)) return false;
          // A full citation can exceed the existing card contract. Preserve
          // the expression and its budget; never truncate or invent an example.
          const sentence = pool.source.blocks
            .find((b) => b.id === c.paragraphId)!
            .sentences.find((s) => s.id === c.sourceSentenceId)!;
          if (!termSchema.shape.example.safeParse(sentence.text).success)
            return false;
          unique.add(c.conceptId);
          return true;
        })
        .slice(0, V2_POLICY.levels[level].preferredCards);
      return [
        level,
        {
          level,
          selectedOccurrenceIds: selected.map((c) => c.id),
          cardOccurrenceIds: cards.map((c) => c.id),
          expectedLearningWords: report.learningWords,
          uniqueConcepts: report.uniqueConcepts,
          belowReference:
            report.learningWords < V2_POLICY.levels[level].minimum,
          aboveReference:
            report.learningWords > V2_POLICY.levels[level].maximum,
        },
      ];
    }),
  );
  const plan = learningPlanV2Schema.parse({
    schemaVersion: 2,
    policyVersion: V2_POLICY.version,
    counterVersion: V2_POLICY.counterVersion,
    sourceHash: pool.source.sourceHash,
    baseHash,
    levels,
  });
  return {
    status: "planned" as const,
    plan,
    rejectedCandidates: pool.rejected.length,
  };
}

/** Phase-A guard for the later embedding contract. It validates structure,
 * not the correctness or naturalness of the surrounding Chinese. */
export function validateExpressionMarkersV2(
  pool: CandidatePoolV2,
  selectedIds: readonly string[],
  patches: { paragraphId: string; text: string }[],
) {
  const selected = new Set(selectedIds);
  if (selected.size !== selectedIds.length)
    throw Error("Duplicate planned expression ID.");
  const known = new Map(pool.candidates.map((c) => [c.id, c]));
  if (selectedIds.some((id) => !known.has(id)))
    throw Error("Unknown planned expression ID.");
  const seen = new Set<string>(),
    paragraphs = new Set<string>();
  const allowedParagraphs = new Set(
    selectedIds.map((id) => known.get(id)!.paragraphId),
  );
  for (const patch of patches) {
    if (!allowedParagraphs.has(patch.paragraphId))
      throw Error("Unknown or unselected embedded paragraph.");
    if (typeof patch.text !== "string" || patch.text.length > 50000)
      throw Error("Invalid embedded text size.");
    if (paragraphs.has(patch.paragraphId))
      throw Error("Duplicate embedded paragraph.");
    paragraphs.add(patch.paragraphId);
    for (const match of patch.text.matchAll(/⟦EXPR[^⟧]*(?:⟧|$)/g)) {
      const parsed = match[0].match(/^⟦EXPR:([^⟧]+)⟧$/);
      if (!parsed) throw Error("Malformed expression marker.");
      const id = parsed[1],
        c = known.get(id);
      if (!selected.has(id) || !c)
        throw Error("Unknown or unselected expression marker.");
      if (c.paragraphId !== patch.paragraphId)
        throw Error("Expression marker belongs to another paragraph.");
      if (seen.has(id)) throw Error("Duplicate expression marker.");
      seen.add(id);
    }
  }
  if (seen.size !== selected.size)
    throw Error("Missing selected expression marker.");
  return { markersValid: true, expressionOccurrences: seen.size };
}
