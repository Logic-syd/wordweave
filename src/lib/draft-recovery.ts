import type { SourceBlock } from "./markdown";
import type { Generation } from "./schemas";

export class DraftEnvelopeError extends Error {
  constructor() {
    super("AI 段落编号未通过检查，已保留原文。");
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Some JSON replies close the paragraphs array early, leaving a suffix of
// top-level rows. Never guess or rearrange rows. Each key and its inner id
// must match the next source block before the normal schema checks run.
export function normalizeDraftEnvelope(
  value: unknown,
  blocks: SourceBlock[],
): unknown {
  if (!record(value) || !Array.isArray(value.paragraphs)) return value;
  const rows = [...value.paragraphs];
  const expected = new Set(blocks.map((block) => block.id));
  for (const [key, row] of Object.entries(value)) {
    if (key === "title" || key === "paragraphs" || key === "terms") continue;
    if (!expected.has(key) && !(record(row) && "id" in row)) continue;
    if (key !== blocks[rows.length]?.id || !record(row) || row.id !== key)
      throw new DraftEnvelopeError();
    rows.push(row);
  }
  if (
    rows.length !== blocks.length ||
    rows.some((row, i) => !record(row) || row.id !== blocks[i].id)
  )
    throw new DraftEnvelopeError();

  // Chunk titles are optional metadata. This cannot supply a missing heading
  // row or change the title of the original source.
  const title =
    value.title == null ||
    (typeof value.title === "string" &&
      (!value.title.trim() || value.title.length > 120))
      ? "AI 学习版"
      : value.title;
  return { ...value, title, paragraphs: rows };
}

// The source Markdown defines the heading level. Do not repair body paragraphs,
// synthesize missing text or bypass the subsequent Markdown comparison.
export function restoreHeadingLevels(
  result: Generation,
  blocks: SourceBlock[],
) {
  for (const [index, paragraph] of result.paragraphs.entries()) {
    const source = blocks[index];
    if (
      source?.kind !== "heading" ||
      paragraph.id !== source.id ||
      paragraph.translationStatus === "refused"
    )
      continue;
    const prefix = source.masked.match(/^#{1,6}[ \t]+/)?.[0];
    const first = paragraph.segments[0];
    if (!prefix || !first || !paragraph.segments.some((s) => s.text.trim()))
      continue;
    if (first.type === "text") {
      first.text = prefix + first.text.replace(/^[ \t]*(?:#{1,6}[ \t]+)?/, "");
    } else {
      paragraph.segments.unshift({ type: "text", text: prefix });
    }
  }
}
