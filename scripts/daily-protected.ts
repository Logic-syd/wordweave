import type { Generation } from "../src/lib/schemas";
import type { SourceBlock } from "../src/lib/markdown";

/** Normalize exact, unchanged literals to the source's placeholders.
 * This does not invent missing markup or accept changed/extra markup: the
 * existing restoreAndValidate check still verifies token counts and literals.
 */
export function maskDailyProtectedText(
  paragraphs: Generation["paragraphs"],
  blocks: SourceBlock[],
): Generation["paragraphs"] {
  return paragraphs.map((paragraph) => {
    const block = blocks.find((item) => item.id === paragraph.id);
    if (!block || !Object.keys(block.protected).length) return paragraph;
    const text = paragraph.segments.map((segment) => segment.text).join("");
    const slots = new Map<string, string[]>();
    for (const [token, literal] of Object.entries(block.protected)) {
      if (!slots.has(literal)) slots.set(literal, []);
      if (!text.includes(token)) slots.get(literal)!.push(token);
    }
    const pattern = new RegExp(
      [...slots.keys()]
        .sort((a, b) => b.length - a.length)
        .map((literal) => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "g",
    );
    return {
      ...paragraph,
      segments: paragraph.segments.map((segment) =>
        segment.type === "text"
          ? {
              ...segment,
              text: segment.text.replace(
                pattern,
                (literal) => slots.get(literal)?.shift() ?? literal,
              ),
            }
          : segment,
      ),
    };
  });
}
