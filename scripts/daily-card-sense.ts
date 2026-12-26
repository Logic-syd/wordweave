import { z } from "zod";
import { termSchema, type Generation, type Term } from "../src/lib/schemas";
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

const sizeDefinition = {
  meaning: "视口尺寸",
  explanation:
    "浏览器中用于显示网页内容的可见区域的宽度和高度，通常用 CSS 像素表示。",
  example: "The layout adapts to the viewport size.",
  exampleTranslation: "页面布局会随视口尺寸调整。",
};
const areaDefinition = {
  meaning: "视口",
  explanation: "浏览器中当前可以看到网页内容的区域。",
  example: "Keep the button inside the viewport.",
  exampleTranslation: "让按钮保持在视口内。",
};

// Only report fixed guard names. A diagnostic must not export draft text.
export class UnsafeCardSplit extends Error {
  constructor(
    readonly reason:
      | "forms"
      | "headword"
      | "part-of-speech"
      | "user-card"
      | "capacity"
      | "collision"
      | "existing-card"
      | "review"
      | "definition"
      | "inline"
      | "citation",
  ) {
    super("Ambiguous word-card references for viewport.");
  }
}

// Inline glosses may include a definition in the same field. Require an
// explicit headword and an affirmative browser-area or dimension qualifier.
function knownViewportGloss(value: string) {
  const meaning = value.normalize("NFKC").trim();
  const gloss = meaning.match(
    /^视口(?:的?(?:尺寸|大小))?(?:\s*[,;:(]\s*(.+))?$/u,
  );
  if (!gloss) return false;
  const note = gloss[1];
  if (!note) return true;
  if (/不|非|未|无|另指|或指|而是|也指/.test(note)) return false;
  return /(?:可见|可视|显示|呈现).*(?:区域|范围|部分|空间)|宽(?:度)?.{0,6}高(?:度)?/.test(
    note,
  );
}

// #18: one glossary ID was assigned to two different expressions. Preserve
// the original ID for its headword and allocate the other deterministically.
// Neither the reviewer nor a model patch may choose the ID or either sense.
function viewportPair(draft: Generation, term: Term, forms: Set<string>) {
  if (forms.size < 2 || !(forms.has("viewport") || forms.has("viewport size")))
    return;
  const lemma = term.lemma.toLowerCase();
  const extraId = "sense_" + sha256(term.id).slice(0, 20);
  if (forms.size !== 2 || !forms.has("viewport") || !forms.has("viewport size"))
    throw new UnsafeCardSplit("forms");
  if (!forms.has(lemma)) throw new UnsafeCardSplit("headword");
  if (!["noun", "phrase"].includes(term.partOfSpeech))
    throw new UnsafeCardSplit("part-of-speech");
  if (term.reviewVocabularyId !== undefined)
    throw new UnsafeCardSplit("user-card");
  if (draft.terms.length >= 100) throw new UnsafeCardSplit("capacity");
  if (draft.terms.some((t) => t.id === extraId))
    throw new UnsafeCardSplit("collision");
  if (
    draft.terms.some(
      (t) => t.id !== term.id && forms.has(t.lemma.toLowerCase()),
    )
  )
    throw new UnsafeCardSplit("existing-card");
  const isArea = lemma === "viewport";
  const head = { ...term, ...(isArea ? areaDefinition : sizeDefinition) };
  const extra = termSchema.parse({
    id: extraId,
    lemma: isArea ? "viewport size" : "viewport",
    partOfSpeech: "noun",
    grammar: {},
    category: term.category,
    ...(isArea ? sizeDefinition : areaDefinition),
  });
  return [head, extra];
}

function senseOnly(issue: string) {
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
  const contrasts = new Set<string>();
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
      )
    )
      throw new Error(
        "Missing or ambiguous word-card target. Confirm the sense before editing.",
      );
    const id = candidates[0];
    // A reviewer can mention “viewport size” only as a contrast to “viewport”.
    // Accept that case only if this very ID really does need splitting.
    if (
      /\bviewport size\b/i.test(item.issue) &&
      !item.cards.some(
        (c) => c.termId === id && c.text.toLowerCase() === "viewport size",
      )
    )
      contrasts.add(id);
    ids.add(id);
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
    const split = viewportPair(
      draft,
      term,
      new Set(occurrences.map((o) => o.before.text.toLowerCase())),
    );
    if (contrasts.has(id) && !split)
      throw new Error(
        "Missing or ambiguous word-card target for viewport size.",
      );
    if (split) {
      const named = issues[0]
        .match(/词卡(?:将|把)?[“"‘](viewport(?: size)?)[”"’]/i)?.[1]
        ?.toLowerCase();
      if (
        issues.length !== 1 ||
        ids.size !== 1 ||
        !named ||
        !locations[0].cards.some(
          (c) => c.termId === id && c.text.toLowerCase() === named,
        ) ||
        !/释义|释为|词义/.test(issues[0]) ||
        !issues[0].includes("视口尺寸") ||
        /例句|正文|词性|语法/.test(issues[0])
      )
        throw new UnsafeCardSplit("review");
      if (!knownViewportGloss(term.meaning))
        throw new UnsafeCardSplit("definition");
      if (!occurrences.every((o) => knownViewportGloss(o.before.meaning)))
        throw new UnsafeCardSplit("inline");
      if (
        !occurrences.every(({ before: s }) =>
          s.text.toLowerCase() === "viewport"
            ? /\bviewport\b(?![-\s]+sizes?\b)/i.test(s.sentence)
            : /\bviewport size\b/i.test(s.sentence),
        )
      )
        throw new UnsafeCardSplit("citation");
    } else if (
      !occurrences.length ||
      new Set(occurrences.map((o) => o.before.meaning)).size !== 1
    )
      throw new Error(
        "Ambiguous word-card references. Verify each occurrence before editing.",
      );
    return {
      id,
      before: structuredClone(term),
      occurrences,
      ...(split ? { split } : {}),
    };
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
      ...sizeDefinition,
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
  const split = plan.targets[0]?.split;
  if (split)
    return {
      paragraphs: [],
      terms: split.map(
        ({ id, meaning, explanation, example, exampleTranslation }) => ({
          id,
          meaning,
          explanation,
          example,
          exampleTranslation,
        }),
      ),
    };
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
  const pair = expected.targets[0]?.split;
  if (pair) {
    if (
      JSON.stringify(patch) !==
      JSON.stringify(localCardSensePatch(context, expected))
    )
      throw new Error(
        "A shared viewport card requires both verified definitions.",
      );
    const result = structuredClone(context.draft);
    const target = expected.targets[0];
    result.terms.splice(
      result.terms.findIndex((t) => t.id === target.id),
      1,
      ...pair,
    );
    for (const { paragraphId, segmentIndex } of target.occurrences) {
      const seg = result.paragraphs.find((p) => p.id === paragraphId)!.segments[
        segmentIndex
      ];
      if (seg.type !== "term" || seg.termId !== target.id)
        throw new Error("Stale word-card occurrence.");
      const definition = pair.find(
        (t) => t.lemma.toLowerCase() === seg.text.toLowerCase(),
      )!;
      seg.termId = definition.id;
      seg.meaning = definition.meaning;
    }
    validateDailyLearningVersion(result, context.sourceText);
    return result;
  }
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
