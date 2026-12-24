import type { ArticleDetail, ArticleInput } from "./protocol";
import { translateArticle, type TranslationContext } from "./translation";

// Only the worker's own failed job can supply a checkpoint. The page cannot
// choose the rows to skip, supply a translation or change the job's source.
export async function translateJobArticle(
  input: ArticleInput,
  context: TranslationContext,
  previous?: ArticleDetail,
): Promise<ArticleDetail> {
  if (context.mode !== "ai" || !previous?.version)
    return translateArticle(input, context);

  const saved = previous.version;
  const { blocks } = input;
  const completedSourceIds = new Set(saved.paragraphs.map((p) => p.sourceId));
  if (
    previous.id !== context.id ||
    previous.sourceUrl !== input.sourceUrl ||
    previous.sourceText !== blocks.map((b) => b.markdown).join("\n\n") ||
    previous.sourceBlocks.length !== blocks.length ||
    previous.sourceBlocks.some((b, i) => b.id !== blocks[i].id) ||
    saved.paragraphs.length !== completedSourceIds.size ||
    saved.paragraphs.some(
      (p) =>
        blocks[p.position]?.id !== p.sourceId ||
        previous.sourceBlocks[p.position].original !== p.original,
    )
  )
    throw new Error("已保存的译文与本次原文不匹配，未发送补译请求。");
  // A local write can fail after every translation has already been validated.
  if (completedSourceIds.size === blocks.length) return previous;

  const positions = new Map(blocks.map((b, i) => [b.id, i]));
  function merge(update: ArticleDetail): ArticleDetail {
    const fresh = update.version;
    if (!fresh || update.id !== context.id)
      throw new Error("补译结果与当前任务不匹配。");
    // Both attempts used the full input for local IDs. Only the provider saw
    // a subset. Each partial update includes all completed rows of this run.
    // Term IDs alone are chunk-local (a0, a1, ... restart on each attempt).
    // The full-document occurrence IDs and paragraph IDs stay unchanged.
    const additions = fresh.paragraphs.map((p) => ({
      ...p,
      segments: p.segments.map((s) =>
        s.type === "term" ? { ...s, termId: `r${p.position}_${s.termId}` } : s,
      ),
    }));
    const paragraphs = [...saved.paragraphs, ...additions].sort(
      (a, b) => a.position - b.position,
    );
    if (
      paragraphs.some(
        (p, i) =>
          blocks[p.position]?.id !== p.sourceId ||
          p.position === paragraphs[i - 1]?.position,
      )
    )
      throw new Error("补译段落重复或与原文不匹配。");
    const occurrences = [...saved.occurrences, ...fresh.occurrences].sort(
      (a, b) => positions.get(a.sourceId)! - positions.get(b.sourceId)!,
    );
    const parallel = new Set([
      ...(previous?.parallelSourceIds ?? []),
      ...(update.parallelSourceIds ?? []),
    ]);
    return {
      ...update,
      ...(parallel.size
        ? {
            parallelSourceIds: paragraphs
              .map((p) => p.sourceId)
              .filter((id) => parallel.has(id)),
          }
        : {}),
      version: {
        ...fresh,
        paragraphs,
        occurrences,
        coverage: {
          ...fresh.coverage,
          newWords: [...new Set(occurrences.map((o) => o.word.lemma))],
        },
      },
    };
  }
  const result = merge(
    await translateArticle(input, {
      ...context,
      completedSourceIds,
      onPartial: (update) => context.onPartial?.(merge(update)),
    }),
  );
  if (result.version?.paragraphs.length !== blocks.length)
    throw new Error("补译仍缺少段落，已保留完成的译文。");
  return result;
}
