import { expect, it } from "vitest";
import { parseSource } from "../src/lib/markdown";
import { selectCandidate } from "../scripts/weekly-reading";
import {
  excerptReview,
  translationPreflight,
} from "../scripts/weekly-preflight";

// #18, 2027-01-01. Public CC BY 4.0 excerpts in a synthetic body.
// Open Source Guides authors, https://opensource.guide/how-to-contribute/
// Hannah Ritchie, Our World in Data,
// https://ourworldindata.org/the-world-has-become-more-resilient-to-disasters-but-investment-is-needed-to-save-more-lives
// https://creativecommons.org/licenses/by/4.0/
const lead =
  "Finally, open source projects use the following tools to organize discussion. Reading through the archives will give you a good picture of how the community thinks and works.";
const list = "- Review proposed changes.\n- Discuss issues with maintainers.";
const context =
  "Poorer countries tend to have higher death rates from disasters. (Note that this is on a logarithmic scale.)";

function guide(count: number, intro = lead, items = list) {
  const paragraphs = Array.from(
    { length: count },
    (_, n) =>
      `In case ${n}, community members read the documentation and share the evidence so that the maintainers can review their feedback together.`,
  );
  return {
    url: "https://opensource.guide/how-to-contribute/",
    title: "Community guide",
    author: "Sample author",
    license: "CC BY 4.0",
    markdown: [...paragraphs, intro, items].join("\n\n"),
  };
}

it("Q76 excludes a list lead at block 55 when the list is block 56", () => {
  const candidate = guide(54);
  const excerpt = selectCandidate(candidate, "tech");
  expect(excerpt.markdown).toBe(candidate.markdown.split("\n\n" + lead)[0]);
  expect(translationPreflight(excerpt, "tech").blocks).toBe(54);
  expect(excerptReview(excerpt.markdown)).toBeUndefined();
});

it("Q76 preserves a complete list including its lead inside the limit", () => {
  const candidate = guide(53);
  const excerpt = selectCandidate(candidate, "tech");
  expect(excerpt.markdown).toBe(candidate.markdown);
  expect(excerptReview(excerpt.markdown)).toBeUndefined();
});

it("Q76 avoids stranding a list introduction at the word limit", () => {
  const large =
    "- " +
    "Detailed guidance makes a project more accessible. ".repeat(120).trim();
  const candidate = guide(50, "Follow these steps:", large);
  expect(parseSource(selectCandidate(candidate, "tech").markdown)).toHaveLength(
    50,
  );
});

it.each([
  [lead, "missing-list"],
  ["You can use the following three methods.", "missing-list"],
  ["The following steps: run the test, then read the output.", undefined],
  ["The following year the team built two tools.", undefined],
  ["One caveat: we use the following tools to check the data.", "missing-list"],
  ["The following tools are available — a pencil and a ruler.", undefined],
  ["The team chose the following methods (interviews and surveys).", undefined],
  ["The menu ‘Change country’ is an example of a translated label.", undefined],
  ["Use the following tools.\n\n- A recorder.\n- A player.", undefined],
  [context, undefined],
  [
    "Read the values from the chart below to calculate the result.",
    "visual-reference",
  ],
  ["A logarithmic scale makes ratios easier to compare.", undefined],
  [
    "There are three key reasons why these figures are conservative.\n\nAnother reason is the cost.",
    "missing-list",
  ],
  [
    "There are three reasons to read this.\n\n- First.\n- Second.\n- Third.\n\nAnother reason is cost.",
    undefined,
  ],
  [
    "This page uses the same layout and illustration as before.",
    "visual-reference",
  ],
  [
    "To explore data for other countries use the option ‘Change country’.",
    "visual-reference",
  ],
  [
    "The vertical scale measures land prices, and darker shades denote higher prices.",
    "visual-reference",
  ],
  ["Find a demo based on a web worker:\n\n- script.js\n- worker.js", undefined],
] as const)(
  "Q76 distinguishes a missing dependency from independent text (%#)",
  (text, reason) => {
    expect(excerptReview(text)).toBe(reason);
  },
);
