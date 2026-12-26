import { publicationLevels } from "../src/lib/daily-publication";
import type { Generation } from "../src/lib/schemas";
import type { Level } from "./daily-candidate";

export function locateIssues(
  issues: string[],
  versions: Partial<Record<Level, { content: Generation }>>,
) {
  return issues.map((issue) => {
    // Broad fallback routing in legacy generation isn't proof that an issue
    // names every level. Leave unresolved locations empty for the operator.
    const named = [...issue.matchAll(/\b(low|medium|high)\b/gi)].map((m) =>
      m[0].toLowerCase(),
    );
    const levels = publicationLevels.filter((l) => named.includes(l));
    const paragraphIds = [
      ...new Set(
        [...issue.matchAll(/\bp\d{4}\b/gi)].map((m) => m[0].toLowerCase()),
      ),
    ];
    const occurrences = levels.flatMap((level) =>
      (versions[level]?.content.paragraphs ?? []).flatMap((p) => {
        if (!paragraphIds.includes(p.id)) return [];
        return p.segments.flatMap((s, segmentIndex) =>
          s.type === "term"
            ? [
                {
                  level,
                  paragraphId: p.id,
                  segmentIndex,
                  termId: s.termId,
                  text: s.text,
                },
              ]
            : [],
        );
      }),
    );
    // Match whole mentions, longest first. "viewport size" must not also
    // select a separate "viewport" sense. Preserve multiple occurrences.
    const names = [...new Set(occurrences.flatMap((c) => [c.text, c.termId]))]
      .sort((a, b) => b.length - a.length)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const mentions = new Set<string>();
    if (names.length) {
      const pattern = new RegExp(
        "(?<![a-zA-Z0-9_-])(?:" + names.join("|") + ")(?![a-zA-Z0-9_-])",
        "gi",
      );
      // Level names and paragraph locators are not evidence of a term ID.
      // Keep quoted English expressions whole even if the draft contains
      // only a shorter, unrelated expression.
      const description = issue
        .replace(/\b(?:low|medium|high|p\d{4})\b/gi, " ")
        .replace(
          /[“"‘`]([a-zA-Z][a-zA-Z'’ -]*)[”"’`]/g,
          (_, phrase: string) => {
            mentions.add(phrase.trim().toLowerCase());
            return " ";
          },
        );
      for (const match of description.matchAll(pattern))
        mentions.add(match[0].toLowerCase());
    }
    const cards = occurrences.filter(
      (c) =>
        mentions.has(c.text.toLowerCase()) ||
        mentions.has(c.termId.toLowerCase()),
    );
    return { issue, levels, paragraphIds, cards };
  });
}
