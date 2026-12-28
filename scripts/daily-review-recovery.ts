import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import {
  dailyRetentionPolicy,
  hasDistinctDailyRetention,
} from "../src/lib/daily-retention";
import { generationSchema } from "../src/lib/schemas";
import type { Level, Versions } from "./daily-candidate";
import type { locateIssues } from "./daily-targets";

// Only the untouched shared draft guarantees that segment.meaning is the
// complete original Chinese anchor. The review identifies defects, never
// supplies replacement prose. A shared card must be explicitly rejected in
// every level that uses it, in the same paragraph, under its local ID.
export function restoreSharedAnchors(
  sourceText: string,
  baseWords: number,
  versions: Versions,
  locations: ReturnType<typeof locateIssues>,
) {
  const groups = new Map<string, typeof locations>();
  for (const item of locations) {
    if (!/^\[card-sense\]/i.test(item.issue)) continue;
    // Only the explicit header assigns scope. A mention of another level
    // in the explanation is not consent to modify its card.
    const header =
      /^\[card-sense\] ((?:low|medium|high)(?:[、,，/] *(?:low|medium|high)){0,2}) (p\d{4}) (d_[a-f0-9]{24}) /.exec(
        item.issue,
      );
    if (
      !header ||
      item.issue.match(/\bd_[a-f0-9]{24}\b/g)?.length !== 1 ||
      item.paragraphIds.length !== 1 ||
      item.levels.some((level) => !header[1].includes(level))
    )
      return;
    const id = header[3];
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  }

  const rejected = new Set<string>();
  const addressed = new Set<string>();
  for (const [id, group] of groups) {
    const named = new Set(group.flatMap((item) => item.levels));
    if (named.size < 2) continue;
    const paragraphId = group[0].paragraphIds[0];
    let evidence: string | undefined;
    for (const level of publicationLevels) {
      const draft = versions[level].content;
      const term = draft.terms.find((t) => t.id === id);
      if (!term && !named.has(level)) continue;
      if (!term || !named.has(level)) return;
      const occurrences = draft.paragraphs.flatMap((p) =>
        p.segments.flatMap((s) =>
          s.type === "term" && s.termId === id ? [{ p, s }] : [],
        ),
      );
      if (occurrences.length !== 1) return;
      const [{ p, s }] = occurrences;
      const value = JSON.stringify([term, s]);
      if (
        p.id !== paragraphId ||
        term.meaning !== s.meaning ||
        term.example !== s.sentence ||
        !/\p{Script=Han}/u.test(s.meaning) ||
        (evidence && evidence !== value) ||
        !group.every(
          (item) =>
            item.paragraphIds[0] === paragraphId &&
            item.issue.split(id + " ")[1]?.startsWith(s.text + " ") &&
            item.cards.length === item.levels.length &&
            item.cards.every((c) => c.termId === id),
        )
      )
        return;
      evidence = value;
    }
    rejected.add(id);
    for (const item of group) addressed.add(item.issue);
  }
  if (!rejected.size) return;

  const edits = new Map<
    Level,
    { content: Versions[Level]["content"]; paragraphIds: string[] }
  >();
  const counts: number[] = [];
  for (const level of publicationLevels) {
    const content = structuredClone(versions[level].content);
    const paragraphIds = new Set<string>();
    for (const p of content.paragraphs) {
      p.segments = p.segments.map((s) => {
        if (s.type !== "term" || !rejected.has(s.termId)) return s;
        paragraphIds.add(p.id);
        return { type: "text", text: s.meaning };
      });
    }
    content.terms = content.terms.filter((t) => !rejected.has(t.id));
    try {
      const checked = generationSchema.parse(content);
      const words = validateDailyLearningVersion(checked, sourceText);
      if (words - baseWords < dailyRetentionPolicy.minimumWords) return;
      counts.push(words);
      if (paragraphIds.size)
        edits.set(level, { content: checked, paragraphIds: [...paragraphIds] });
    } catch {
      // Removing even one card may invalidate the draft. Keep the existing
      // repair route in that case, never relax the publication contract.
      return;
    }
  }
  if (!hasDistinctDailyRetention(counts)) return;
  return {
    edits,
    remaining: locations
      .map((item) => item.issue)
      .filter((issue) => !addressed.has(issue)),
  };
}
