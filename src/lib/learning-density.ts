import type { Settings } from "./schemas";

export const retentionInterval = { low: 35, medium: 20, high: 12 } as const;

export function shortExpressionLimit(
  letters: number,
  retention: Settings["retention"],
) {
  if (letters > 120) return;
  return retention === "high" ? 3 : 2;
}

export function expressionBudget(
  wordCount: number,
  retention: Settings["retention"],
  offset = 0,
) {
  const interval = retentionInterval[retention];
  const target =
    Math.ceil((offset + wordCount) / interval) - Math.ceil(offset / interval);
  return { wordCount, interval, target };
}

const brands =
  /\b(?:React|PostgreSQL|Next\.js|Node\.js|GitHub|DeepSeek|OpenAI|TypeScript|JavaScript|Microsoft|Apple|Google)\b/g;
const marker = /⟦PROTECTED_\d+_\d+⟧/g;
const word =
  /\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['’‘‐‑-]\p{Script=Latin}[\p{Script=Latin}\p{M}]*)*/gu;
export function wordCount(text: string) {
  return (
    text.replace(marker, " ").replace(brands, " ").match(word)?.length ?? 0
  );
}

// Each slot belongs to a position in the original article. A viewport jump,
// a different provider chunk size or a retry must not reset the interval.
export function proseBudget(
  prose: string,
  retention: Settings["retention"],
  offset = 0,
) {
  const budget = expressionBudget(wordCount(prose), retention, offset);
  const letters =
    prose.replace(marker, "").match(/\p{Script=Latin}/gu)?.length ?? 0;
  const limit = shortExpressionLimit(letters, retention);
  if (limit) budget.target = Math.min(budget.target, limit);
  return budget;
}
