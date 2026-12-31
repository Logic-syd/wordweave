// Judge the excerpt the reader will see. A complete sentence can introduce a
// missing list, and a technical discussion of scales need not depend on a plot.
export function sourceCue(
  markdown: string,
): "missing-list" | "visual-reference" | undefined {
  const blocks = markdown.trimEnd().split(/\r?\n\r?\n/);
  const last = blocks.at(-1) ?? "";
  const lead =
    /\bthe following (?:(?:two|three|four|five|six|seven|eight|nine|ten|\d+) )?(?:tools|steps|examples|methods|options|items|reasons|resources|questions|files)\b/i.exec(
      last,
    );
  if (lead) {
    // Look for inline answers after the introduction, not preceding punctuation.
    const rest = last.slice(lead.index + lead[0].length);
    if (
      !/(?:[:：—]|\s[-–]\s)\s*\S|\([^()]+\)|\n\s*(?:[-+*]|\d+[.)])\s/.test(rest)
    )
      return "missing-list";
  }

  for (const [index, block] of blocks.entries()) {
    // When extraction drops the entire list, "another" has no antecedent.
    if (
      /\bthere are (?:two|three|four|five|\d+) (?:key |main )?reasons\b[^.!?:]*[.:]$/i.test(
        block,
      ) &&
      /^another reason\b/i.test(blocks[index + 1] ?? "")
    )
      return "missing-list";
    if (
      /\bthis (?:page|screen|interface)\b/i.test(block) &&
      /\b(?:illustration|screenshot|mockup|diagram|iconography)\b/i.test(block)
    )
      return "visual-reference";
    if (
      /\bthe (?:vertical|horizontal) scales? (?:vary|shows?|starts?|measures?)\b/i.test(
        block,
      ) ||
      /\b(?:chart|diagram|graph|screenshot|figure|table) (?:above|below)\b/i.test(
        block,
      ) ||
      (/\b(?:explore data|shown by default)\b/i.test(block) &&
        /\b(?:option|button|menu) [‘’“”"']?change countr(?:y|ies)\b/i.test(
          block,
        ))
    )
      return "visual-reference";
  }
}
