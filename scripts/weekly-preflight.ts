import { z } from "zod";
import { englishProseWordCount, parseSource } from "../src/lib/markdown";
import { licensedSource } from "./daily-checkpoints";
import { compactRequest } from "./daily-compact";
import { digest, type QueuedSource, type Section } from "./daily-queue";
import { fullRequestBlocks, sharedChunks } from "./daily-shared";

export const evidence = z.object({
  pageSha256: z.string().regex(/^[0-9a-f]{64}$/),
  licenseNotice: z.string().trim().min(1).max(500),
});

export function licenseSource(url: string) {
  return url.startsWith("https://opensource.guide/")
    ? "https://opensource.guide/notices/"
    : url;
}

// Use the publisher's chunker and both request formats. No model or journal.
// In compact requests a missing text field means a lossless join of sentences.
export function translationPreflight(source: QueuedSource, section: Section) {
  const blocks = parseSource(source.markdown);
  const chunks = sharedChunks({
    slot: section === "tech" ? "1" : "2",
    source: licensedSource(source),
  });
  let offset = 0;
  for (const chunk of chunks) {
    for (const inputs of [
      fullRequestBlocks(chunk.blocks),
      compactRequest(chunk.blocks).blocks,
    ]) {
      if (
        inputs.length !== chunk.blocks.length ||
        inputs.some((input, i) => {
          const block = blocks[offset + i];
          const text =
            input.text ?? input.sentences.map((s) => s.text).join(" ");
          return (
            !block ||
            input.id !== block.id ||
            input.kind !== block.kind ||
            text !== block.masked ||
            chunk.blocks[i].original !== block.original
          );
        })
      )
        throw new Error("Translation input differs from the selected excerpt.");
    }
    offset += chunk.blocks.length;
  }
  if (!offset || offset !== blocks.length)
    throw new Error("Missing translation blocks.");
  return {
    words: englishProseWordCount(blocks),
    blocks: blocks.length,
    chunks: chunks.length,
  };
}

// Keep deduplication identical for discovery and a read-only batch audit.
export function selectionHistory() {
  const urls = new Set<string>(),
    texts = new Set<string>(),
    titles = new Set<string>();
  function remember(source: QueuedSource) {
    const { url, title } = source.attribution;
    const key = title
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const hash = digest(source.markdown.replace(/\s+/g, " ").toLowerCase());
    if (urls.has(url) || texts.has(hash) || titles.has(key)) return false;
    urls.add(url);
    texts.add(hash);
    titles.add(key);
    return true;
  }
  return { urls, remember };
}

// A cue is a request for editorial inspection, not proof of an error.
// Only inspect the final extracted text. No historical read path calls this.
export function excerptReview(markdown: string) {
  // The collectors omit illustrations and sidebars. Inspect every paragraph
  // of the sized excerpt, including material outside the editor's samples.
  for (const block of markdown.split("\n\n")) {
    if (/^\s*[(\[]\s*(?:[A-Za-z]\.?){1,5}\s*$/.test(block))
      return "orphan-fragment";
    if (
      /\b(?:the|this|a) (?:text |info(?:rmation)? |callout )?box (?:at the (?:end|bottom|top) of (?:this|the) (?:article|post|page)|below|above)\b/i.test(
        block,
      )
    )
      return "missing-sidebar";
    if (
      /\b(?:each (?:box|dot|line|bar|circle) represents|(?:the|this) shaded (?:zone|region|area) (?:shows|indicates|represents)|the (?:vertical|horizontal) scales? (?:vary|shows?|starts?)|(?:using|on) the timeline (?:above|below|you can))\b/i.test(
        block,
      )
    )
      return "visual-reference";
    if (
      /\bthis (?:page|screen|interface)\b/i.test(block) &&
      /\b(?:illustration|screenshot|mockup|diagram|iconography)\b/i.test(block)
    )
      return "visual-reference";
  }
  if (/(?:[:：]|\.{3}|…)\s*$/.test(markdown)) return "unfinished-ending";
  if (
    /\[(?:\^?\d{1,3}|citation needed)\]|\b(?:see|refer to) (?:footnote|note|reference) \d+\b/i.test(
      markdown,
    )
  )
    return "unresolved-reference";
  if (
    /\b(?:this|that|the next|the preceding) (?:shape|diagram|map|chart|timeline|illustration|graph|screenshot)\b/i.test(
      markdown,
    ) ||
    /\b(?:timeline|chart|diagram|map|graph|illustration|screenshot|figure) (?:shows?|illustrates?|depicts?)\b/i.test(
      markdown,
    ) ||
    /\b(?:see|look at|as shown in) (?:the |this )?(?:chart|diagram|graph|screenshot|figure|table) (?:\d+|above|below)\b/i.test(
      markdown,
    )
  )
    return "visual-reference";
}

// Reserve positions follow regular positions in *one* ranked section.
// Fill gaps in place. If no spare can cover a gap, don't shift later dates.
export function placeInOrder<T>(rows: (T | undefined)[], regular: number) {
  const spare = rows
    .slice(regular)
    .filter((row): row is T => row !== undefined);
  const dated = rows.slice(0, regular).map((row) => row ?? spare.shift());
  return { dated, spare };
}

// Rebind the ranking to preflighted local snapshots. A changed, duplicate,
// or cross-section choice cannot be frozen or promoted as a reserve.
export function bindRanking(pool: QueuedSource[]) {
  const byHash = new Map(pool.map((row) => [row.sha256, structuredClone(row)]));
  return (selected: QueuedSource[], regular: number) => {
    const rows = selected.map((row) => {
      const original = byHash.get(row.sha256);
      if (
        !original ||
        digest(JSON.stringify([row.attribution, row.markdown])) !== row.sha256
      )
        return;
      byHash.delete(row.sha256);
      return original;
    });
    const { dated, spare } = placeInOrder(rows, regular);
    const ready: QueuedSource[] = [];
    for (const row of dated) {
      if (!row) return ready;
      ready.push(row);
    }
    return [...ready, ...spare];
  };
}
