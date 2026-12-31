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
