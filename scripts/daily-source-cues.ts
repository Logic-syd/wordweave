// Editorial holds on reviewed wording, not on a topic, title or publisher.
// Only maintainers can add entries. Never turn a model verdict or article
// text into a new rule automatically. The surrounding excerpt may change.
// CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
const heldPassages = [
  // © Open Source Guides authors, https://opensource.guide/starting-a-project/
  // Review unconditional price and legal guarantees in the edited excerpt.
  "if the project cost money to use, anyone could legally make a copy and use the free version instead.",
  "an open source license guarantees that others can use, copy, modify, and contribute back to your project without repercussions.",
  // H. Ritchie & P. Rosado: the fruit oil is not the crop.
  // https://ourworldindata.org/biofuel-land-solar-electric-vehicles
  "oil crops such as soybean and palm oil (which are grown in the us, brazil, and indonesia).",
  // H. Ritchie: domestic extraction alone excludes trade in raw materials.
  // https://ourworldindata.org/material-footprint-limitations
  'so if a country\'s material footprint is 60 million tonnes, it extracts 60 million tonnes of "stuff" per year.',
];

// Judge the excerpt the reader will see. A complete sentence can introduce a
// missing list, and a technical discussion of scales need not depend on a plot.
export function sourceCue(
  markdown: string,
):
  | "missing-list"
  | "visual-reference"
  | "missing-sidebar"
  | "questioned-passage"
  | undefined {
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
    const normalized = block
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"');
    if (heldPassages.some((passage) => normalized.includes(passage)))
      return "questioned-passage";
    if (
      /\b(?:the|this|a) (?:text |info(?:rmation)? |callout )?box (?:at the (?:end|bottom|top) of (?:this|the) (?:article|post|page)|below|above)\b/i.test(
        block,
      )
    )
      return "missing-sidebar";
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
