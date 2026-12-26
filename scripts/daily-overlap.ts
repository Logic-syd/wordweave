import type { Generation } from "../src/lib/schemas";
import {
  englishProseWordCount,
  parseSource,
  sourceContainsSentence,
  type SourceBlock,
} from "../src/lib/markdown";

export function englishParentheticals(text: string) {
  const annotations: string[] = [];
  for (const match of text.matchAll(/[（(]([^()（）\n]+)[）)]/gu)) {
    const body = match[1].trim();
    if (/[A-Za-z]/.test(body) && !/[\p{Script=Han}]|https?:\/\/|`/u.test(body))
      annotations.push(body);
  }
  return annotations;
}

// Only prompt the reviewer about clause-shaped annotations. A short gloss,
// an acronym, or an English phrase carrying the sentence is normal here.
// The four-word case covers subject-led "it loads content progressively".
function hasParentheticalClause(text: string) {
  return englishParentheticals(text).some((body) => {
    const words = body.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) ?? [];
    return (
      words.length >= 5 ||
      (words.length === 4 &&
        /^(?:i|we|you|he|she|it|they|this|that|there)$/i.test(words[0]))
    );
  });
}

// Verbatim source padding is checkable. A bilingual seam is a cue to the
// independent reviewer, never evidence of semantic equivalence by itself.
export function dailyRepetitionChecks(
  content: Generation,
  blocks: SourceBlock[],
) {
  const rows = new Map(content.paragraphs.map((p) => [p.id, p]));
  return blocks.flatMap((block) => {
    if (!["paragraph", "list", "blockquote"].includes(block.kind)) return [];
    const row = rows.get(block.id);
    if (!row) return [];
    let text = row.segments.map((s) => s.text).join("");
    let original = block.original;
    for (const literal of new Set(Object.values(block.protected))) {
      text = text.replaceAll(literal, " ");
      original = original.replaceAll(literal, " ");
    }
    if (!/\p{Script=Han}/u.test(text)) return [];
    const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
    const body = normalize(text),
      source = normalize(original);
    const at = body.lastIndexOf(source);
    // Avoid parsing each ordinary translation as Markdown. Formatted copies
    // can still contain the entire source after removal of emphasis markers.
    const whole =
      source.length > 0 &&
      (at >= 0 ||
        (/[*_~\\[<`]/.test(body) && sourceContainsSentence(body, source)));
    if (whole) {
      const words = englishProseWordCount([block]);
      // A quoted short example inside another sentence can be intentional.
      // Require a separate, trailing sentence for the short-copy block.
      const appended =
        at > 0 &&
        /[.!?]$/.test(source) &&
        /[。！？；;.!?]\s*["“‘(（]?$/u.test(body.slice(0, at)) &&
        /^["”’）)]?[。！？]?$/.test(body.slice(at + source.length));
      if (words >= 30 || (words >= 3 && appended))
        return [{ paragraphId: row.id, reason: "verbatim-source" }];
    }
    // Do not flag every English fragment. Review the boundary after a
    // completed Chinese assertion or a long English clause at the end.
    if (
      hasParentheticalClause(body) ||
      /[。！？；：，,;:]\s*["“‘(（]?(?:[A-Za-z]+(?:['’-][A-Za-z]+)*[\s,]+){4,}[A-Za-z]+/u.test(
        body,
      )
    )
      return [{ paragraphId: row.id, reason: "check-clause" }];
    return [];
  });
}

export function assertNoDailySourceCopy(
  content: Generation,
  source: string | SourceBlock[],
) {
  const copy = dailyRepetitionChecks(
    content,
    typeof source === "string" ? parseSource(source) : source,
  ).find((c) => c.reason === "verbatim-source");
  if (copy)
    throw new Error(
      `Paragraph ${copy.paragraphId} copies its entire English source into the translation. Replace matching Chinese phrases inline; never append the source to increase retention.`,
    );
}
