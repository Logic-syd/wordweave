import { z } from "zod";
import { englishProseWordCount, parseSource } from "../src/lib/markdown";

export const dailySourceSchema = z.object({
  title: z.string().min(1).max(120),
  markdown: z.string().min(4000).max(20000),
});

export function validateDailySource(markdown: string) {
  const blocks = parseSource(markdown);
  const words = englishProseWordCount(blocks);
  // Match the final publication contract: 1,000 prose words are sufficient.
  // The prompt still targets 1,200–1,500; do not discard a valid long article
  // just because it falls below that editorial target.
  if (words < 1000 || words > 1700)
    throw new Error(
      `The draft has ${words} English prose words; write 1,200–1,500 words (accepted range: 1,000–1,700).`,
    );
  if (
    blocks.length < 8 ||
    blocks.length > 55 ||
    blocks.some((block) => block.kind === "html")
  )
    throw new Error("Use 8–55 Markdown blocks, with no HTML.");
  const prose = blocks
    .filter((block) => block.kind !== "code")
    .map((block) => block.original)
    .join(" ");
  if (/\p{Script=Han}/u.test(prose) || /https?:\/\/|!\[/.test(prose))
    throw new Error(
      "The draft must be English prose without external links or images; references are added by the publisher.",
    );
}
