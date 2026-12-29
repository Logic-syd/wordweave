import { z } from "zod";
import { termSchema, type Generation } from "../src/lib/schemas";
import { validateDailyLearningVersion } from "../src/lib/daily-publication";
import { sha256 } from "./daily-journal";
import type { Level } from "./daily-candidate";
import { locateIssues } from "./daily-targets";

export type RepairContext = {
  sourceText: string;
  parent: string;
  level: Level;
  draft: Generation;
  issues: string[];
};

export function bindParent({
  sourceText,
  parent,
  level,
  draft,
}: RepairContext) {
  if (!/^[a-f0-9]{20}$/.test(parent))
    throw new Error("Missing parent fingerprint.");
  return {
    sourceFingerprint: sha256(sourceText),
    parent,
    level,
    draftFingerprint: sha256(JSON.stringify(draft)),
  };
}

const replacement = termSchema
  .pick({
    id: true,
    meaning: true,
    explanation: true,
    example: true,
    exampleTranslation: true,
  })
  .strict();
export const cardPatchSchema = z.strictObject({
  paragraphs: z.array(z.never()).max(0),
  terms: z.array(replacement).min(1).max(12),
});
type CardPatch = z.infer<typeof cardPatchSchema>;

export function senseOnly(issue: string) {
  if (/\[card-sense\]/i.test(issue)) return true;
  return (
    /词义|释义|词卡.*(?:解释|例句|译文|含义)|例句翻译|card (?:sense|meaning|explanation|example)/iu.test(
      issue,
    ) &&
    !/正文|语序|病句|复述|段落漏译|原句漏译|嵌入位置|没有词卡|未设词卡/.test(
      issue,
    )
  );
}

// The review narrows the location. The verified draft supplies every before
// value. No model response can select an occurrence or change this binding.
export function planCardSense(context: RepairContext) {
  const { issues, draft, level } = context;
  if (!issues.length || !issues.every(senseOnly)) return;
  const ids = new Set<string>();
  const locations = locateIssues(issues, { [level]: { content: draft } });
  for (const item of locations) {
    const matches = [...new Set(item.cards.map((c) => c.termId))];
    const identifiers = new Set(item.issue.match(/[A-Za-z0-9_-]+/g));
    const explicit = matches.filter(
      (id) => !/^(?:low|medium|high|p\d{4})$/i.test(id) && identifiers.has(id),
    );
    const candidates = explicit.length ? explicit : matches;
    if (
      item.levels.length !== 1 ||
      item.levels[0] !== level ||
      candidates.length !== 1 ||
      !item.paragraphIds.length ||
      item.paragraphIds.some(
        (pid) =>
          !item.cards.some(
            (c) => c.paragraphId === pid && c.termId === candidates[0],
          ),
      ) ||
      (/\bviewport size\b/i.test(item.issue) &&
        !item.cards.some(
          (c) =>
            c.termId === candidates[0] &&
            c.text.toLowerCase() === "viewport size",
        ))
    )
      throw new Error(
        "Missing or ambiguous word-card target. Confirm the sense before editing.",
      );
    ids.add(candidates[0]);
  }
  const targets = [...ids].map((id) => {
    const term = draft.terms.find((t) => t.id === id);
    if (!term) throw new Error("Unknown card sense.");
    const occurrences = draft.paragraphs.flatMap((p) =>
      p.segments.flatMap((s, segmentIndex) =>
        s.type === "term" && s.termId === id
          ? [{ paragraphId: p.id, segmentIndex, before: structuredClone(s) }]
          : [],
      ),
    );
    if (
      !occurrences.length ||
      new Set(occurrences.map((o) => o.before.meaning)).size !== 1
    )
      throw new Error(
        "Ambiguous word-card references. Verify each occurrence before editing.",
      );
    return { id, before: structuredClone(term), occurrences };
  });
  return { ...bindParent(context), targets };
}
export type CardPlan = NonNullable<ReturnType<typeof planCardSense>>;

// This one reviewed glossary entry is deliberately narrow. It is not a
// global substitution or an approval. It still requires a new final review.
export function viewportSizePatch(plan: CardPlan): CardPatch | undefined {
  if (
    !plan.targets.length ||
    !plan.targets.every(
      ({ before, occurrences }) =>
        before.lemma.toLowerCase() === "viewport size" &&
        occurrences.every(
          (o) => o.before.text.toLowerCase() === "viewport size",
        ) &&
        [before.meaning, occurrences[0].before.meaning].every((m) =>
          ["视口", "视口尺寸"].includes(m),
        ) &&
        [before.meaning, occurrences[0].before.meaning].includes("视口"),
    )
  )
    return;
  return {
    paragraphs: [],
    terms: plan.targets.map(({ id }) => ({
      id,
      meaning: "视口尺寸",
      explanation:
        "浏览器中用于显示网页内容的可见区域的宽度和高度，通常用 CSS 像素表示。",
      example: "The layout adapts to the viewport size.",
      exampleTranslation: "页面布局会随视口尺寸调整。",
    })),
  };
}

// A review can point to an existing, qualified definition in the translation.
// Only supply a known correction when the quoted source and its own nearby
// note agree. Never derive replacement text from untrusted review messages.
export function localCardSensePatch(
  context: RepairContext,
  plan: CardPlan,
): CardPatch | undefined {
  const viewport = viewportSizePatch(plan);
  if (viewport) return viewport;
  if (plan.targets.length !== 1 || context.issues.length !== 1) return;
  const { id, before, occurrences } = plan.targets[0];
  const issue = context.issues[0];
  if (
    before.lemma !== "Total Blocking Time (TBT)" ||
    before.meaning !== "总阻塞时间（TBT）" ||
    before.explanation !== "衡量主线程阻塞并妨碍输入响应的总时长。" ||
    occurrences.length !== 1 ||
    !/解释|定义/.test(issue) ||
    !/\bFCP\b.*\bTTI\b/.test(issue) ||
    !/\b50\s*(?:毫秒|ms\b)/i.test(issue) ||
    /例句|词性|释义/.test(issue)
  )
    return;
  const { paragraphId, segmentIndex, before: inline } = occurrences[0];
  const row = context.draft.paragraphs.find((p) => p.id === paragraphId);
  const note = row?.segments[segmentIndex + 1];
  if (
    inline.text !== before.lemma ||
    inline.meaning !== before.meaning ||
    !inline.sentence.includes("between FCP and TTI") ||
    !row?.original?.includes(inline.sentence) ||
    note?.type !== "text" ||
    !/从\s*FCP\s*到\s*TTI.*每项长任务只计超过\s*50\s*毫秒的部分/.test(
      note.text.split("\n")[0],
    )
  )
    return;
  const { meaning, example, exampleTranslation } = before;
  return {
    paragraphs: [],
    terms: [
      {
        id,
        meaning,
        example,
        exampleTranslation,
        explanation:
          "从首次内容绘制（FCP）到可交互时间（TTI），把主线程上每项长任务超出 50 毫秒的时长相加，得到总阻塞时间。",
      },
    ],
  };
}

export function applyCardSensePatch(
  context: RepairContext,
  plan: CardPlan,
  value: unknown,
) {
  const expected = planCardSense(context);
  if (!expected || JSON.stringify(expected) !== JSON.stringify(plan))
    throw new Error("Card patch source, parent or before value has changed.");
  const patch = cardPatchSchema.parse(value);
  const ids = new Set(patch.terms.map((t) => t.id));
  if (
    ids.size !== plan.targets.length ||
    patch.terms.length !== ids.size ||
    plan.targets.some((t) => !ids.has(t.id))
  )
    throw new Error("Unknown, duplicate or unrelated word-card change.");
  const result = structuredClone(context.draft);
  for (const target of plan.targets) {
    const term = patch.terms.find((t) => t.id === target.id)!;
    if (
      !term.meaning.trim() ||
      !term.explanation.trim() ||
      !term.example.trim() ||
      !term.exampleTranslation.trim()
    )
      throw new Error("Incomplete card teaching fields.");
    if (
      target.before.lemma.toLowerCase() === "viewport size" &&
      (!/视口的?尺寸/.test(term.meaning) ||
        !/宽.*高|高.*宽/s.test(term.explanation) ||
        !/\bviewport size\b/i.test(term.example) ||
        !/视口的?尺寸/.test(term.exampleTranslation))
    )
      throw new Error(
        "The card must explain the viewport dimensions, including width and height.",
      );
    Object.assign(
      result.terms.find((t) => t.id === target.id)!,
      term,
    );
    for (const { paragraphId, segmentIndex } of target.occurrences) {
      const seg = result.paragraphs.find((p) => p.id === paragraphId)!.segments[
        segmentIndex
      ];
      if (seg.type !== "term" || seg.termId !== target.id)
        throw new Error("Stale word-card occurrence.");
      seg.meaning = term.meaning;
    }
  }
  validateDailyLearningVersion(result, context.sourceText);
  return result;
}
