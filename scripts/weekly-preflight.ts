import { markdownPassages, parseSource } from "../src/lib/markdown";
import { digest, type QueuedSource } from "./daily-queue";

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
  return passageReview(markdown);
}

// Exact duplicates need no product name or adjacency. Compare entire
// substantial passages, not recurring fragments, and keep numbers and
// punctuation significant. A prose introduction may recur in a list.
function repeated(seen: Set<string>, passage: string) {
  const key = passage.replace(/\s+/g, " ").trim();
  const words = key.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length < 12 || new Set(words).size < 8) return false;
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}

// Inspect visible prose only. An ordinary bar or physical measurement
// alone is not evidence that the author is decoding a missing graphic.
function proseReview(value: string) {
  const text = value.replace(/[*_~]/g, "").replace(/\s+/g, " ");
  if (
    /\b(?:height|length|width)s? of (?:each|every|the|these|those|this) bars? (?:represents?|depicts?|corresponds? to|(?:is|are) (?:directly )?proportional to (?:the )?(?:amount|number|proportion|percentage|share|rate|count|total|volume|quantity|value))\b/i.test(
      text,
    )
  )
    return "visual-reference";

  // Require a short noun subject. In "knowing what it is requires…",
  // the two predicates belong to different clauses.
  // A dangling "being" phrase needs a second signal: the same subject
  // restarts immediately in lower case after a full stop.
  if (
    /\b(?:the|an?|this|each|every) [a-z][a-z-]+(?: [a-z][a-z-]+)? (?:is|was) (?:learns|predicts|performs|understands|recogni[sz]es|requires|provides|computes|enables|detects|determines)\b/i.test(
      text,
    )
  )
    return "malformed-clause";
  for (const match of text.matchAll(
    /\b([A-Za-z][a-z]+s) being [^.!?]{1,60}\. ([a-z]+s)\b/g,
  ))
    if (match[1].toLowerCase() === match[2]) return "malformed-clause";
}

function passageReview(markdown: string) {
  const paragraphs = new Set<string>();
  const items = new Set<string>();
  for (const block of parseSource(markdown)) {
    if (block.kind !== "paragraph" && block.kind !== "list") continue;
    const cue = proseReview(block.masked);
    if (cue) return cue;
    const prose = !Object.keys(block.protected).length;
    if (
      block.kind === "paragraph" &&
      prose &&
      repeated(paragraphs, block.original)
    )
      return "repeated-paragraph";
    if (block.kind !== "list") continue;
    let previous: { name: string; words: Set<string> } | undefined;
    for (const { start, end, text } of markdownPassages(block.original)) {
      // Only the opening paragraph of a list item can carry its label.
      const line = block.original.lastIndexOf("\n", start - 1) + 1;
      if (
        !/^\s*(?:[-+*]|\d{1,9}[.)])[ \t]+$/.test(
          block.original.slice(line, start),
        )
      ) {
        previous = undefined;
        continue;
      }
      if (/^([A-Z][A-Za-z0-9]{2,})[ \t]+\1\b/.test(text))
        return "repeated-list-name";

      if (
        prose &&
        !/^(?:~~~|```)/.test(block.original.slice(start, end)) &&
        repeated(items, text)
      )
        return "repeated-list-item";

      // Repeated sentence frames alone are common. Require a distinctive
      // shared label (two capitals) and substantial vocabulary overlap.
      const name = text.match(
        /^([A-Z][A-Za-z0-9]*(?:[ \t]+[A-Z][A-Za-z0-9]*)*)\b/,
      )?.[1];
      if (!name || !/[A-Z]/.test(name.slice(1))) {
        previous = undefined;
        continue;
      }
      const words = new Set(text.toLowerCase().match(/[a-z]{4,}/g) ?? []);
      if (previous?.name === name) {
        let shared = 0;
        for (const word of words) if (previous.words.has(word)) shared++;
        if (
          shared >= 12 &&
          2 * shared >= 0.7 * (words.size + previous.words.size)
        )
          return "repeated-list-item";
      }
      previous = { name, words };
    }
  }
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
