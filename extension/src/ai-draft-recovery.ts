import {
  DraftEnvelopeError,
  normalizeDraftEnvelope as normalizeEnvelope,
} from "../../src/lib/draft-recovery";
import type { Generation } from "../../src/lib/schemas";
import type { LearningDraft } from "../../src/lib/learning-draft";
import {
  hasBrokenLinkBoundaries,
  type SourceBlock,
} from "../../src/lib/markdown";
import { TranslationError } from "./translation-network";
import { parallelSource } from "./translation-prose";

export { restoreHeadingLevels } from "../../src/lib/draft-recovery";

export function normalizeDraftEnvelope(value: unknown, blocks: SourceBlock[]) {
  try {
    return normalizeEnvelope(value, blocks);
  } catch (error) {
    if (error instanceof DraftEnvelopeError)
      throw new TranslationError(error.message, true);
    throw error;
  }
}

// Web text like "1. For Linux ..." is escaped during extraction so it
// remains a paragraph. Restore just that single escape, never the number.
export function restoreEscapedNumbering(
  generation: Generation,
  blocks: SourceBlock[],
) {
  for (const [i, paragraph] of generation.paragraphs.entries()) {
    const source = blocks[i];
    const first = paragraph.segments[0];
    if (
      source?.kind !== "paragraph" ||
      source.id !== paragraph.id ||
      first?.type !== "text" ||
      paragraph.translationStatus === "refused"
    )
      continue;
    const number = source.original.match(/^(\d{1,9})\\\.(?=[ \t])/)?.[1];
    if (number && first.text.match(/^(\d{1,9})\.(?=[ \t])/)?.[1] === number)
      first.text = number + "\\." + first.text.slice(number.length + 1);
  }
}

// Only called after the draft parser has verified all row IDs and order.
// Only broken links switch to parallel display. For other marker errors,
// send the unchanged masked row and keep working link pairs intact.
export function planDraftRetry(
  value: LearningDraft,
  blocks: SourceBlock[],
  failed: ReadonlySet<string>,
) {
  const rows = value.paragraphs;
  const retry = new Map<string, SourceBlock>();
  const parallelIds: string[] = [];
  const sources = blocks.map((block, i) => {
    if (!failed.has(block.id)) return block;
    let source = block;
    if (hasBrokenLinkBoundaries(block, rows[i].translation)) {
      try {
        source = parallelSource(block);
        parallelIds.push(block.id);
      } catch {
        // Removing the delimiters could expose a URL. Keep the masked row
        // intact for its single retry, without resending healthy siblings.
      }
    }
    retry.set(block.id, source);
    return source;
  });
  if (!retry.size) return;
  const requested = [...retry.values()];
  return {
    sources,
    requested,
    parallelIds,
    needsRetry: ({ id }: { id: string }) => retry.has(id),
    merge(response: LearningDraft): LearningDraft {
      const replacements = response.paragraphs;
      if (
        replacements.length !== requested.length ||
        replacements.some((row, i) => row.id !== requested[i].id)
      )
        throw new Error("补译段落数量、顺序或 ID 不符");
      let next = 0;
      return {
        ...value,
        paragraphs: rows.map((row, i) =>
          retry.has(blocks[i].id) ? replacements[next++] : row,
        ),
      };
    },
  };
}
