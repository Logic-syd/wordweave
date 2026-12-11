import {
  countLearningEnglishV2,
  englishTokensV2,
  maskSourceV2,
} from "../src/lib/daily-counting";
import type { SourceRangeV2, VerifiedCandidateV2 } from "../src/lib/daily-v2";
import {
  ContentRefusalError,
  isParagraphRefusal,
} from "../src/lib/model-refusal";
import {
  editable,
  protectedLiteralsV2,
  validateBaseText,
} from "./daily-base-markdown";
import { assertOnlyVerifiedEntitiesV2 } from "./daily-base-validation";
import {
  validateExpressionMarkersV2,
  type CandidatePoolV2,
} from "./daily-plan";

type RenderedSegmentV2 =
  | { type: "text"; text: string }
  | {
      type: "term" | "expression";
      text: string;
      occurrenceId: string;
      conceptId: string;
      meaningZh: string;
      sourceSentenceId: string;
      sourceRange: SourceRangeV2;
    };
export type RenderedParagraphV2 = {
  paragraphId: string;
  text: string;
  segments: RenderedSegmentV2[];
};

const expression = /⟦EXPR:([^⟦⟧]+)⟧/g;
type Patch = { paragraphId: string; text: string };

function checkMarkers(
  pool: CandidatePoolV2,
  selected: VerifiedCandidateV2[],
  patch: Patch,
) {
  const ids = selected.map((c) => c.id);
  try {
    validateExpressionMarkersV2(pool, ids, [patch]);
  } catch (error) {
    // Include local IDs for a targeted correction. Do not copy model-provided
    // instructions, unknown marker contents, or source literals into feedback.
    const seen = new Set<string>(),
      repeated = new Set<string>();
    for (const [, id] of patch.text.matchAll(expression)) {
      if (seen.has(id)) repeated.add(id);
      seen.add(id);
    }
    const missing = ids.filter((id) => !seen.has(id));
    const duplicates = ids.filter((id) => repeated.has(id));
    throw Error(
      [
        error instanceof Error ? error.message : "Invalid expression markers.",
        missing.length ? "Missing " + missing.slice(0, 3).join(", ") : "",
        duplicates.length
          ? "Repeated " + duplicates.slice(0, 3).join(", ")
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
}

/** Render a single verified selection. The caller passes the unchanged
 * masked base for every paragraph that has no selected expressions. */
export function renderParagraphV2(
  pool: CandidatePoolV2,
  selected: VerifiedCandidateV2[],
  patch: Patch,
  cardIds: readonly string[],
): RenderedParagraphV2 {
  const { paragraphId, text } = patch;
  const { source } = pool;
  const block = source.blocks.find((b) => b.id === paragraphId);
  if (!block) throw Error("Unknown V2 paragraph.");
  if (!editable(source, block)) {
    if (selected.length || text !== maskSourceV2(block))
      throw Error("Noneditable block must retain its exact source mask.");
    return {
      paragraphId,
      text: block.original,
      segments: [{ type: "text", text: block.original }],
    };
  }
  if (typeof text !== "string" || !text.trim() || text.length > 50000)
    throw Error("Invalid V2 paragraph text.");
  if (
    isParagraphRefusal(
      { id: paragraphId, segments: [{ type: "text", text }] },
      block.original,
    )
  )
    throw new ContentRefusalError();

  if (selected.length) checkMarkers(pool, selected, patch);
  const canonical = new Map(pool.candidates.map((c) => [c.id, c]));
  const allowed = new Map<string, VerifiedCandidateV2>();
  for (const c of selected) {
    const actual = canonical.get(c.id);
    if (
      !actual ||
      actual.paragraphId !== paragraphId ||
      c.paragraphId !== paragraphId ||
      c.sourceRange.paragraphId !== paragraphId ||
      c.sourceRange.start !== actual.sourceRange.start ||
      c.sourceRange.end !== actual.sourceRange.end ||
      c.surface !== actual.surface ||
      c.conceptId !== actual.conceptId ||
      c.sourceSentenceId !== actual.sourceSentenceId
    )
      throw Error(
        "Expression does not belong to this verified paragraph selection.",
      );
    allowed.set(c.id, actual);
  }
  // Check source slices, boundaries, and overlap before materializing words.
  countLearningEnglishV2(source, [...allowed.values()]);
  const cards = new Set(cardIds);
  const segments: RenderedSegmentV2[] = [];
  let cursor = 0;
  for (const match of text.matchAll(expression)) {
    const candidate = allowed.get(match[1]);
    if (!candidate) throw Error("Unknown or unselected expression marker.");
    const before = text.slice(cursor, match.index);
    if (before) segments.push({ type: "text", text: before });
    const { id, conceptId, sourceSentenceId, surface } = candidate;
    segments.push({
      type: cards.has(id) ? "term" : "expression",
      text: surface,
      occurrenceId: id,
      conceptId,
      meaningZh: candidate.meaningZh,
      sourceSentenceId,
      sourceRange: { ...candidate.sourceRange },
    });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length)
    segments.push({ type: "text", text: text.slice(cursor) });

  // Keep spacing outside the learning segments so their text remains an exact
  // source slice. Do not insert spaces next to punctuation or into Markdown.
  for (let i = segments.length - 1; i > 0; i--) {
    const left = segments[i - 1],
      right = segments[i];
    if (
      !/[\p{L}\p{M}\p{N}⟧]$/u.test(left.text) ||
      !/^[\p{L}\p{M}\p{N}⟦]/u.test(right.text)
    )
      continue;
    if (left.type === "text") left.text += " ";
    else if (right.type === "text") right.text = " " + right.text;
    else segments.splice(i, 0, { type: "text", text: " " });
  }

  // Validate layout after inserting the real spellings. Only check ordinary
  // prose for extra English, consuming at most one copy of each entity.
  const masked = segments.map((s) => s.text).join("");
  const restored = validateBaseText(source, paragraphId, masked);
  const prose = segments
    .map((s) => (s.type === "text" ? s.text : "\u0000"))
    .join("");
  if (!/\p{Script=Han}/u.test(prose))
    throw Error("Keep Chinese prose outside learning expressions.");
  // A hyphen or apostrophe inserted between two markers could turn two
  // planned words into a single token in the actual rendered paragraph.
  const tokens = englishTokensV2(masked);
  let end = 0;
  for (const segment of segments) {
    end += segment.text.length;
    if (tokens.some((t) => t.start < end && t.end > end))
      throw Error("A word crosses a learning expression boundary.");
  }
  assertOnlyVerifiedEntitiesV2(
    source,
    paragraphId,
    prose,
    selected.map((c) => c.sourceRange),
  );
  const literals = protectedLiteralsV2(block);
  for (const segment of segments) {
    if (segment.type === "text")
      segment.text = segment.text.replace(/⟦[^⟦⟧]*⟧/g, (token) =>
        literals.get(token)!,
      );
  }
  if (segments.map((s) => s.text).join("") !== restored)
    throw Error("A protected marker crosses a learning expression.");
  return { paragraphId, text: restored, segments };
}
