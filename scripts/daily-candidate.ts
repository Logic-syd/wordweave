import { chooseDailyDraft } from "./daily-draft-choice";
import editorialEdits from "../src/content/daily-editorial-edits.json";
import {
  issuesForLevel,
  densityOnlyRepair,
  type Revision,
} from "./daily-revision";
import {
  dailyRetentionPolicy,
  dailyRepairWordLimits,
  needsDailyDensityRepair,
} from "../src/lib/daily-retention";
import {
  publicationLevels,
  validateDailyLearningVersion,
  type DailyArticle,
} from "../src/lib/daily-publication";
import { type Generation } from "../src/lib/schemas";
import { sha256 } from "./daily-journal";

export type Level = (typeof publicationLevels)[number];
export type Versions = DailyArticle["versions"];
export type Review = DailyArticle["review"]["result"];

// This needs to be identical for new generation and for reconstruction of
// the pre-journal-v2 base, including fallback choice and local corrections.
export function selectedDailyContent(
  day: string,
  slot: number,
  sourceText: string,
  retention: Level,
  polished: Generation,
  base: Generation,
) {
  const selection = chooseDailyDraft(sourceText, retention, polished, base);
  const edited = structuredClone(selection.content);
  for (const edit of editorialEdits.filter(
    (edit) =>
      edit.date === day && edit.slot === slot && edit.retention === retention,
  )) {
    const paragraph = edited.paragraphs.find((p) => p.id === edit.paragraphId);
    const segment = paragraph?.segments.find(
      (s) => s.type === "text" && s.text.includes(edit.before),
    );
    if (
      !segment ||
      segment.type !== "text" ||
      segment.text.includes(edit.after)
    )
      throw new Error(
        "The documented editorial correction no longer matches its draft; review it explicitly.",
      );
    segment.text = segment.text.replace(edit.before, edit.after);
  }

  validateDailyLearningVersion(edited, sourceText);
  return { content: edited, usedBase: selection.usedBase };
}

export function passedReview(review: Review) {
  return (
    review.approved &&
    review.issues.length === 0 &&
    Math.min(review.fidelity, review.naturalness, review.learningValue) >= 4
  );
}

export function revisionForLevel(
  review: Review,
  retention: Level,
  currentCounts: number[],
): Revision | undefined {
  const reviewed = passedReview(review);
  const issues = issuesForLevel(review.issues, retention);

  const index = publicationLevels.indexOf(retention);
  const densityIssue = needsDailyDensityRepair(index, currentCounts);
  if (!issues.length && (reviewed || review.issues.length > 0) && !densityIssue)
    return;
  const densityOnly = densityOnlyRepair(
    issues,
    densityIssue,
    reviewed,
    review.issues.length,
  );
  const { minimum, maximum } = dailyRepairWordLimits(
    index,
    currentCounts,
    !densityOnly,
  );
  const feedback = issues.length
    ? issues
    : [
        densityIssue
          ? `英文保留量需调整：low/medium/high 实际为 ${currentCounts.join("/")}，相邻档位至少增加 ${Math.round((dailyRetentionPolicy.separation - 1) * 100)}%。超出本档目标时减少英文，不要抬高后续所有档位。`
          : "审校评分未达标，请修正忠实度、中文自然度和学习表达，保留原文事实与限制。",
      ];

  // Property order is part of the v3/v4 key.
  return { issues: feedback, minimum, maximum, densityOnly };
}

export function contentChanges(
  before: Generation,
  after: Generation,
  level: Level,
) {
  const paths: string[] = [];
  const walk = (left: unknown, right: unknown, path: string) => {
    if (left === right) return;
    if (
      left &&
      right &&
      typeof left === "object" &&
      typeof right === "object"
    ) {
      const a = left as Record<string, unknown>,
        b = right as Record<string, unknown>;
      for (const field of new Set([...Object.keys(a), ...Object.keys(b)]))
        walk(a[field], b[field], path + "." + field);
    } else paths.push(path);
  };
  walk(before.title, after.title, level + ".title");
  for (const key of ["paragraphs", "terms"] as const) {
    const a = new Map<string, unknown>(
      before[key].map((item) => [item.id, item]),
    );
    const b = new Map<string, unknown>(
      after[key].map((item) => [item.id, item]),
    );
    for (const id of new Set([...a.keys(), ...b.keys()]))
      walk(a.get(id), b.get(id), level + "." + key + "." + id);
  }
  return paths;
}

// Cosmetic differences do not constitute a repair. This is a conservative
// stopping rule only. A changed value still needs an independent review.
export function progressFingerprint(content: Generation) {
  const text = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
  const terms = new Map(content.terms.map((t) => [t.id, t]));
  return sha256(
    JSON.stringify([
      text(content.title),
      content.paragraphs.map((p) => [
        text(p.segments.map((s) => s.text).join("")),
        p.segments.flatMap((s) => {
          if (s.type !== "term") return [];
          const term = terms.get(s.termId)!;
          return [
            [
              text(s.text),
              text(s.meaning),
              text(s.sentence),
              text(s.currentForm ?? ""),
              text(s.grammarNote ?? ""),
              term.lemma,
              term.partOfSpeech,
              term.category,
              Object.values(term.grammar).map(text),
              text(term.meaning),
              text(term.explanation),
              text(term.example),
              text(term.exampleTranslation),
            ],
          ];
        }),
      ]),
    ]),
  );
}

export { locateIssues } from "./daily-targets";
