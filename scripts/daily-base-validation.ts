import { z } from "zod";
import { isParagraphRefusal } from "../src/lib/model-refusal";
import {
  addExcludedEntitiesV2,
  englishTokensV2,
  locateQuoteV2,
  overlapsV2,
  type LearningSourceV2,
} from "../src/lib/daily-counting";
import {
  candidateProposalV2Schema,
  chineseBaseParagraphV2Schema,
  entityProposalV2Schema,
  type CandidateProposalV2,
  type EntityProposalV2,
  type SourceRangeV2,
  type VerifiedCandidateV2,
} from "../src/lib/daily-v2";
import { buildCandidatePoolV2 } from "./daily-plan";
import { validateBaseText } from "./daily-base-markdown";

// DailyModel sends this schema to the provider. Validate each item separately
// here so a malformed suggestion cannot discard other Chinese paragraphs.
function items(schema: z.ZodType, maxItems: number) {
  return z.array(z.unknown()).meta({ items: z.toJSONSchema(schema), maxItems });
}
const proposalSchema = candidateProposalV2Schema.extend({
  occurrenceIndex:
    candidateProposalV2Schema.shape.occurrenceIndex.removeDefault(),
});
const entitySchema = entityProposalV2Schema.extend({
  occurrenceIndex: entityProposalV2Schema.shape.occurrenceIndex.removeDefault(),
});
const suggestions = items(proposalSchema, 256).catch([]);
export const baseReplySchema = z.strictObject({
  paragraphs: items(chineseBaseParagraphV2Schema, 56).max(112),
  candidates: suggestions,
  entities: items(entitySchema, 128).catch([]),
});
export const supplementReplySchema = z.strictObject({
  candidates: suggestions,
});
export type BaseParagraph = z.infer<typeof chineseBaseParagraphV2Schema>;
const rejectionSchema = z.strictObject({
  kind: z.enum(["candidate", "entity", "paragraph"]),
  index: z.number().int().nonnegative(),
  reason: z.string().max(300),
});
export type Rejection = z.infer<typeof rejectionSchema>;
export const checkedSuggestionsSchema = z.strictObject({
  candidates: z.array(proposalSchema).max(256),
  rejected: z.array(rejectionSchema),
});
export const checkedBaseRecordSchema = checkedSuggestionsSchema.extend({
  paragraph: chineseBaseParagraphV2Schema,
  entities: z.array(entitySchema).max(128),
});
export const savedSuggestionsSchema = checkedSuggestionsSchema.extend({
  candidates: z.array(z.unknown()).max(256),
});
export type CheckedBaseRecord = z.infer<typeof checkedBaseRecordSchema>;

function validateChinese(source: LearningSourceV2, paragraph: BaseParagraph) {
  const { paragraphId, chinese } = paragraph;
  validateBaseText(source, paragraphId, chinese);
  assertOnlyVerifiedEntitiesV2(source, paragraphId, chinese);
}

export function assertOnlyVerifiedEntitiesV2(
  source: LearningSourceV2,
  paragraphId: string,
  maskedProse: string,
  occupied: readonly SourceRangeV2[] = [],
) {
  // Only verified names/units may appear in ordinary prose. A source
  // position already restored within an expression is no longer available.
  let prose = maskedProse.replaceAll(/⟦PROTECTED_V2_[^⟧]*⟧/g, "\u0000");
  const used = [...occupied];
  const entities = source.entities
    .filter((e) => e.paragraphId === paragraphId)
    .sort((a, b) => b.surface.length - a.surface.length);
  for (const entity of entities) {
    if (used.some((r) => overlapsV2(r, entity))) continue;
    const { surface } = entity;
    const start = prose.indexOf(surface);
    if (start < 0) continue;
    prose = prose.slice(0, start) + " " + prose.slice(start + surface.length);
    used.push(entity);
  }
  // Markdown readers decode numeric character references before display.
  // Do not let them introduce uncounted Latin text into a Chinese paragraph.
  prose = prose.replace(
    /&#([0-9]{1,7}|[xX][a-fA-F0-9]{1,6});/g,
    (raw, digits: string) => {
      const code = Number(/^[xX]/.test(digits) ? "0" + digits : digits);
      return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    },
  );
  if (englishTokensV2(prose).length)
    throw Error(
      "Translate remaining English or declare the exact source name.",
    );
}

function scopeOf(item: unknown) {
  return typeof item === "object" &&
    item &&
    "paragraphId" in item &&
    typeof item.paragraphId === "string"
    ? item.paragraphId
    : undefined;
}

export async function checkSuggestions(
  source: LearningSourceV2,
  paragraphs: BaseParagraph[],
  inputs: unknown[],
  previous: VerifiedCandidateV2[] = [],
) {
  const valid: CandidateProposalV2[] = [];
  const indices: number[] = [];
  const rejected: Rejection[] = [];
  const remaining = 256 - previous.length;
  for (const [index, input] of inputs.slice(0, 256).entries()) {
    const p = proposalSchema.safeParse(input);
    if (!p.success) {
      rejected.push({
        kind: "candidate",
        index,
        reason: "Invalid candidate fields.",
      });
      continue;
    }
    const proposal = p.data;
    const base = paragraphs.find(
      (row) => row.paragraphId === proposal.paragraphId,
    );
    if (
      !base ||
      !base.chinese.includes(proposal.chineseAnchor) ||
      !/\p{Script=Han}/u.test(proposal.chineseAnchor) ||
      !/\p{Script=Han}/u.test(proposal.meaningZh) ||
      /[⟦⟧]/.test(
        proposal.chineseAnchor + proposal.meaningZh + proposal.lemma,
      ) ||
      /[_{}<>]|\b[a-z]+[A-Z]\w*\b|\b[a-z]+\.\w+/.test(proposal.quote)
    ) {
      rejected.push({
        kind: "candidate",
        index,
        reason:
          "Check the paragraph, Chinese anchor, meaning or code identifier.",
      });
      continue;
    }
    valid.push(proposal);
    indices.push(index);
  }
  if (inputs.length > 256)
    rejected.push({
      kind: "candidate",
      index: 256,
      reason: "Excess proposals omitted.",
    });
  // Verify new positions even when a duplicate appears at the boundary. An
  // invalid suggestion must not occupy a place in the capped candidate pool.
  const verified = await buildCandidatePoolV2(source, valid);
  const errors = new Map(verified.rejected.map((r) => [r.index, r.reason]));
  const position = (r: { paragraphId: string; start: number; end: number }) =>
    [r.paragraphId, r.start, r.end].join(".");
  const existing = new Set(previous.map((c) => position(c.sourceRange)));
  const candidates: CandidateProposalV2[] = [];
  for (const [i, proposal] of valid.entries()) {
    let reason = errors.get(i);
    if (!reason && existing.size) {
      if (existing.has(position(locateQuoteV2(source, proposal))))
        reason = "Duplicate source occurrence.";
    }
    if (!reason && candidates.length >= remaining)
      reason = "Candidate capacity reached.";
    if (reason) rejected.push({ kind: "candidate", index: indices[i], reason });
    else candidates.push(proposal);
  }
  return { candidates, rejected };
}

// Reject prose disguised as a name while allowing, for example, Bank of
// America. The independent language review still needs to check semantics.
function plausibleEntity({ quote, kind }: EntityProposalV2) {
  if (/[⟦⟧]/.test(quote) || !/\p{Script=Latin}/u.test(quote)) return false;
  if (kind === "unit")
    return /^(?:[KMGTP]i?B|[KMGTP]?Hz|[mun]?s|min|h|[cmk]?m|kg|px|fps|Mbps|Gbps|%|°C)$/i.test(
      quote,
    );
  if (kind === "identifier")
    return !/\s/.test(quote) && /[A-Z0-9._-]/.test(quote);
  const words = quote.split(/\s+/);
  return words.every(
    (word, i) =>
      /[A-Z0-9]/.test(word) ||
      (i > 0 &&
        i < words.length - 1 &&
        /^(of|and|the|for|&|van|de|von)$/.test(word)),
  );
}

export async function checkBaseReply(
  source: LearningSourceV2,
  requested: string[],
  reply: z.infer<typeof baseReplySchema>,
) {
  const rejected: Rejection[] = [];
  const failures: { paragraphId: string; reason: string }[] = [];
  const paragraphs: BaseParagraph[] = [];
  const entities: EntityProposalV2[] = [];
  let scoped = source;
  for (const [index, input] of reply.entities.slice(0, 128).entries()) {
    const entity = entitySchema.safeParse(input);
    if (
      entity.success &&
      requested.includes(entity.data.paragraphId) &&
      plausibleEntity(entity.data)
    ) {
      try {
        const next = addExcludedEntitiesV2(scoped, [entity.data]);
        if (next.entities.length > scoped.entities.length)
          entities.push(entity.data);
        scoped = next;
        continue;
      } catch {
        // Rejected declarations cannot change the cost of other candidates.
      }
    }
    rejected.push({
      kind: "entity",
      index,
      reason: "Invalid or unverified entity.",
    });
  }
  if (reply.entities.length > 128)
    rejected.push({
      kind: "entity",
      index: 128,
      reason: "Excess entity declarations omitted.",
    });

  for (const [index, raw] of reply.paragraphs.entries())
    if (!requested.includes(scopeOf(raw) ?? ""))
      rejected.push({
        kind: "paragraph",
        index,
        reason: "Unrequested paragraph ignored.",
      });
  let refused = false;
  for (const paragraphId of requested) {
    const rows = reply.paragraphs.filter((row) => scopeOf(row) === paragraphId);
    const parsed = chineseBaseParagraphV2Schema.safeParse(rows[0]);
    if (rows.length !== 1 || !parsed.success) {
      failures.push({
        paragraphId,
        reason: "Return this paragraph exactly once with valid fields.",
      });
      continue;
    }
    const original = source.blocks.find((b) => b.id === paragraphId)!.original;
    if (
      isParagraphRefusal(
        {
          id: paragraphId,
          segments: [{ type: "text", text: parsed.data.chinese }],
        },
        original,
      )
    ) {
      refused = true;
      continue;
    }
    try {
      validateChinese(scoped, parsed.data);
      paragraphs.push(parsed.data);
    } catch (error) {
      failures.push({
        paragraphId,
        reason:
          error instanceof Error ? error.message : "Invalid Chinese paragraph.",
      });
    }
  }

  const checked = await checkSuggestions(scoped, paragraphs, reply.candidates);
  rejected.push(...checked.rejected);
  const records = paragraphs.map((paragraph, i) => ({
    paragraph,
    entities: entities.filter((e) => e.paragraphId === paragraph.paragraphId),
    candidates: checked.candidates.filter(
      (c) => c.paragraphId === paragraph.paragraphId,
    ),
    // Keep diagnostics once per response. Never cache rejected model content.
    rejected: i === 0 ? rejected : [],
  }));
  return { records, failures, refused };
}
