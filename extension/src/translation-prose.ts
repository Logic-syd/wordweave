import {
  assertNoGeneratedMarkup,
  type SourceBlock,
} from "../../src/lib/markdown";

// Shared by free and AI paths. URLs and code must not turn a numeric label
// into a billable translation, and German umlauts are valid source letters.
export function hasSourceProse(masked: string): boolean {
  return /\p{Script=Latin}/u.test(masked.replace(/⟦PROTECTED_\d+_\d+⟧/g, " "));
}

/** Input is already masked: code, link destinations and HTML are protected.
 * Remove only redundant prose escapes, before a translator can turn `\.` into
 * `\。`. Keep literal backslash pairs and escapes that prevent Markdown syntax.
 * Never run this on the returned translation or on the original DOM. */
export function translationProse(masked: string): string {
  return masked.replace(
    /\\\\|\\[.!?,;:-]/g,
    (escape: string, index: number) => {
      if (escape === "\\\\") return escape;
      const punctuation = escape[1];
      const before = masked.slice(
        masked.lastIndexOf("\n", index - 1) + 1,
        index,
      );
      const after = masked.slice(index + 2);
      // An escaped leading number must not become an ordered Markdown list.
      if (punctuation === "." && /^[ \t]*\d{1,9}$/.test(before)) return escape;
      // A literal ! immediately before a link must not turn it into an image.
      if (punctuation === "!" && /^(?:\[|⟦PROTECTED_)/.test(after))
        return escape;
      // Only join hyphenated words; leave literal list markers untouched.
      if (
        punctuation === "-" &&
        !(/[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(after))
      )
        return escape;
      return punctuation;
    },
  );
}

// Keep link text in its sentence, but leave the actual anchors in the page.
// Only the two delimiters of each known link may disappear. Code, images and
// other opaque values stay masked and subject to the normal validation.
export function parallelSource(block: SourceBlock): SourceBlock {
  const protectedParts = { ...block.protected };
  let masked = block.masked;
  for (const { open, close } of block.linkBoundaries ?? []) {
    masked = masked.replace(open, "").replace(close, "");
    delete protectedParts[open];
    delete protectedParts[close];
  }
  // Removing brackets must not expose an automatic link or new markup.
  assertNoGeneratedMarkup(masked);
  return {
    id: block.id,
    kind: block.kind,
    wordOffset: block.wordOffset,
    masked,
    protected: protectedParts,
    original: masked.replace(
      /⟦PROTECTED_\d+_\d+⟧/g,
      (token) => protectedParts[token],
    ),
  };
}
