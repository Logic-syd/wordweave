import type { Attribution } from "../src/lib/daily-publication";

type SourceDates = Pick<Attribution, "publishedAt" | "updatedAt">;

// Keep undated requests byte-for-byte identical for checkpoint replay.
export function sourceDateContext(attribution?: SourceDates) {
  const { publishedAt, updatedAt } = attribution ?? {};
  if (!publishedAt && !updatedAt) return { instruction: "", data: {} };
  return {
    instruction:
      "\nsourceDates 是原站日期，publishedAt 为原文发布日期，updatedAt 仅为更新日期。按原文语境理解“去年”“目前”等相对时间，优先遵循文中明确的时间基准，不按今天或阅读版日期推算。不得把更新日当作发布日期，依据不足时保留相对表述，不臆测年份或补写日期。",
    data: {
      sourceDates: {
        ...(publishedAt ? { publishedAt } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      },
    },
  };
}

// A caption can explain how to read an omitted chart. It is never evidence
// that the surrounding argument is complete. Keep it visible to both models.
export function figureNoteContext(
  blocks: readonly { id: string; original: string }[],
) {
  const scaleNotes = blocks.flatMap(({ id, original }) => {
    const suffix =
      /\s+\((?:note that )?(?:this|the (?:chart|graph|figure|[xy]-axis)) (?:is (?:shown )?on|uses) a logarithmic scale\.?\)$/i.exec(
        original,
      );
    if (!suffix) return [];
    const claim = original.slice(0, suffix.index);
    if (
      !/[.!?]$/.test(claim) ||
      /\b(?:see|shown|chart|graph|figure|above|below|axis|curve|table|plotted)\b/i.test(
        claim,
      )
    )
      return [];
    return [id];
  });
  if (!scaleNotes.length) return { instruction: "", data: {} };
  return {
    instruction:
      "\nscaleNotes 标出句末独立的读图括注。保留正文事实和全部限定，括注译成“（原图使用对数刻度，文字版未附图。）”，不要为括注生成词卡或推断图中数值。",
    data: { scaleNotes },
  };
}
