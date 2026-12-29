import {
  plainSegments,
  protectedTokenError,
  type SourceBlock,
} from "../src/lib/markdown";
import type { Generation, Segment } from "../src/lib/schemas";
import { listBody, listPassages, isListInput } from "./daily-input-list";

type Row = Generation["paragraphs"][number];
type Item = { source: SourceBlock; before: Row; start: number; end: number };
const cards = (segments: Segment[]) =>
  segments.flatMap((s) => (s.type === "term" ? [s.termId] : []));
function slice(segments: Segment[], start: number, end: number) {
  const part: Segment[] = [];
  let offset = 0;
  for (const s of segments) {
    const left = Math.max(start - offset, 0),
      right = Math.min(end - offset, s.text.length);
    offset += s.text.length;
    if (left >= right) continue;
    if (s.type === "term" && (left || right < s.text.length))
      throw new Error("Word card spans list items.");
    part.push({ ...s, text: s.text.slice(left, right) });
  }
  return part;
}

// A paragraph ID alone cannot distinguish the two CrUX Vis entries. Only
// a single local match grants edit access. Never infer one from list order.
function target(issue: string, blockId: string, items: Item[]) {
  if (!new RegExp(`\\b${blockId}\\b`, "i").test(issue)) return;
  const ids = new Set(issue.match(/\bp\d{4}\.item\d+\b/g));
  const names = new Set(issue.replace(/\bp\d{4}\b/gi, "").match(/[\w-]+/g));
  const quotes = [...issue.matchAll(/[“「"‘]([^”」"’]{2,})[”」"’]/gu)].map(
    (m) => m[1],
  );
  const matches = items.filter(({ source, before }) =>
    ids.size
      ? ids.has(source.id)
      : cards(before.segments).some(
          (id) => !/^(?:low|medium|high|p\d{4})$/i.test(id) && names.has(id),
        ) ||
        quotes.some(
          (q) =>
            source.masked.includes(q) ||
            plainSegments(before.segments).includes(q),
        ),
  );
  if (matches.length === 1) return matches[0];
}

export function listRevisionRows(
  blocks: SourceBlock[],
  masked: Row[],
  issues: string[],
) {
  const sources: SourceBlock[] = [],
    current: Row[] = [];
  const lists = new Map<string, { row: Row; items: Item[] }>();
  const entries = new Map<string, Item>();
  for (const block of blocks) {
    const row = masked.find((p) => p.id === block.id)!;
    if (!isListInput(block.kind, block.masked)) {
      sources.push(block);
      current.push(row);
      continue;
    }
    const original = listPassages(block);
    const ranges = listPassages({
      id: block.id,
      masked: plainSegments(row.segments),
    });
    if (original.length !== ranges.length)
      throw new Error("Misaligned list item count.");
    const items = original.map(({ id, start, end }, i) => {
      const text = block.masked.slice(start, end);
      const source = {
        id,
        kind: "paragraph",
        original: text,
        masked: text,
        protected: Object.fromEntries(
          Object.entries(block.protected).filter(([token]) =>
            text.includes(token),
          ),
        ),
      };
      const range = ranges[i];
      const before = {
        id,
        segments: slice(row.segments, range.start, range.end),
      };
      if (protectedTokenError(source, plainSegments(before.segments)))
        throw new Error("Misaligned protected list item.");
      return { source, before, start: range.start, end: range.end };
    });
    lists.set(block.id, { row, items });
    const selected = new Set(
      issues.map((issue) => target(issue, block.id, items)),
    );
    for (const item of items) {
      if (!selected.has(item)) continue;
      sources.push(item.source);
      current.push(item.before);
      entries.set(item.source.id, item);
    }
  }
  if (!sources.length)
    throw new Error("No uniquely identified list item is editable.");
  // Resolve citations against item-local sources first. Splice only the
  // returned ranges. Prefixes, separators and untouched cards stay local.
  function restore(patch: Generation): Generation {
    if (!lists.size) return patch;
    const edits = new Map<string, Segment[]>();
    const paragraphs: Row[] = [];
    const protectedCards = new Set<string>();
    for (const p of patch.paragraphs) {
      const item = entries.get(p.id);
      if (!item) {
        if (lists.has(p.id) || p.id.includes(".item"))
          throw new Error("Unknown or unscoped list item.");
        paragraphs.push(p);
        continue;
      }
      const text = plainSegments(p.segments);
      const checked = listBody(
        {
          id: p.id,
          text: item.source.masked,
          protectedTokens: Object.keys(item.source.protected),
        },
        text,
      );
      if (
        edits.has(p.id) ||
        p.translationStatus === "refused" ||
        p.original !== undefined ||
        text !== checked ||
        cards(p.segments).some(
          (id) => !cards(item.before.segments).includes(id),
        )
      )
        throw new Error("Invalid list item patch.");
      edits.set(p.id, p.segments);
    }
    for (const { row, items } of lists.values()) {
      const segments: Segment[] = [];
      let offset = 0;
      for (const { source, start, end, before } of items) {
        const replacement = edits.get(source.id);
        if (!replacement) {
          for (const id of cards(before.segments)) protectedCards.add(id);
          continue;
        }
        segments.push(...slice(row.segments, offset, start), ...replacement);
        offset = end;
      }
      if (offset) {
        segments.push(...slice(row.segments, offset, Infinity));
        paragraphs.push({ ...row, segments });
      }
    }
    if (patch.terms.some((t) => protectedCards.has(t.id)))
      throw new Error("Cannot modify a locked list card.");
    return { ...patch, paragraphs };
  }
  return { sources, current, restore, hasLists: lists.size > 0 };
}
