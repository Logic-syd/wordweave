/** Input is already masked: code, links and HTML are opaque protected tokens.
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
