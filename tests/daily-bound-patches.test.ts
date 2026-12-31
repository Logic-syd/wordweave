// Synthetic private drafts. No request or journal creation is needed for patch tests.
import { afterEach, beforeEach, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import {
  syntheticFixture,
  cardIssue,
  eight,
  proseIssue,
} from "./fixtures/daily-recovery";
import {
  applyCardSensePatch,
  planCardSense,
  viewportSizePatch,
} from "../scripts/daily-card-sense";
import {
  bindProsePatch,
  applyBoundProsePatch,
} from "../scripts/daily-revision";
import { learningEnglishWords } from "../src/lib/daily-publication";

let root: string;
let f: ReturnType<typeof syntheticFixture>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "synthetic-guarded-target-"));
  f = syntheticFixture(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function setup() {
  const a = f.article("1");
  const draft = a.versions.medium.content;
  const card = draft.paragraphs[22].segments[0];
  if (card.type !== "term") throw Error();
  const term = draft.terms.find((t) => t.id === card.termId)!;
  term.explanation = "浏览器可见的区域。";
  draft.terms.push({ ...term, id: "other", lemma: "viewport" });
  draft.paragraphs[22].segments.push({
    ...card,
    termId: "other",
    text: "viewport",
  });
  draft.paragraphs[9].segments.push({
    ...card,
    sentence: draft.paragraphs[9].original!.split(". ")[0] + ".",
  });
  const context = {
    sourceText: a.source.markdown,
    parent: a.fingerprint(),
    level: "medium" as const,
    draft,
    issues: [cardIssue],
  };
  const plan = planCardSense(context)!;
  const patch = viewportSizePatch(plan)!;
  return { a, context, plan, patch };
}

it("R01/R02 binds a pure card patch to exact occurrences of one sense, even alongside viewport", () => {
  const { context, plan, patch } = setup();
  const before = structuredClone(context.draft);
  expect(patch.paragraphs).toEqual([]);
  const result = applyCardSensePatch(context, plan, patch);
  expect(plan.targets[0].occurrences).toHaveLength(2);
  expect(context.draft).toEqual(before);
  expect(result.terms.at(-1)).toEqual(before.terms.at(-1));
  expect(result.paragraphs[22].segments.at(-1)).toEqual(
    before.paragraphs[22].segments.at(-1),
  );
  for (const { paragraphId, segmentIndex, before: segment } of plan.targets[0]
    .occurrences) {
    const row = result.paragraphs.find((p) => p.id === paragraphId)!;
    expect(row.segments[segmentIndex]).toEqual({
      ...segment,
      meaning: "视口尺寸",
    });
  }
  expect(learningEnglishWords(result, context.sourceText)).toEqual(
    learningEnglishWords(before, context.sourceText),
  );
});

it.each([
  "source",
  "parent",
  "before",
  "occurrence",
  "unknown",
  "unrelated",
  "prose",
  "example",
  "changed-after-binding",
] as const)("R03 rejects %s without modifying the parent", (kind) => {
  const { context, plan, patch } = setup();
  switch (kind) {
    case "source":
      plan.sourceFingerprint = "0".repeat(64);
      break;
    case "parent":
      plan.parent = "1".repeat(20);
      break;
    case "before":
      plan.targets[0].before.explanation = "不同";
      break;
    case "occurrence":
      plan.targets[0].occurrences[0].segmentIndex++;
      break;
    case "unknown":
      patch.terms[0].id = "unknown";
      break;
    case "unrelated":
      patch.terms[0].id = "other";
      break;
    case "prose":
      Object.assign(patch, { paragraphs: [context.draft.paragraphs[22]] });
      break;
    case "example":
      patch.terms[0].exampleTranslation = "";
      break;
    case "changed-after-binding":
      context.draft.terms[0].meaning += "不匹配";
      break;
  }
  const before = structuredClone(f.journal);
  expect(() => applyCardSensePatch(context, plan, patch)).toThrow();
  expect(f.journal).toEqual(before);
});

it("R03 refuses to merge different senses when the same visible expression belongs to different cards", () => {
  const { context } = setup();
  const seg = context.draft.paragraphs[22].segments.at(-1)!;
  seg.text = "viewport size";
  expect(() => planCardSense(context)).toThrow(/ambiguous/i);
});

it("R08 binds exact edits to eight high paragraphs and changes nothing else", () => {
  const a = f.article("2");
  a.failedChain();
  const versions = structuredClone(a.versions);
  const draft = a.versions.high.content;
  const context = {
    sourceText: a.source.markdown,
    parent: a.fingerprint(),
    level: "high" as const,
    draft,
    issues: [proseIssue],
  };
  const scope = new Set(eight);
  const plan = bindProsePatch(context, scope);
  const paragraphs = draft.paragraphs
    .filter((p) => scope.has(p.id))
    .map((p) => ({
      ...p,
      segments: [
        {
          type: "text" as const,
          text: "为适应不同情形，团队会核对 the actual width and height，再选择设计。",
        },
      ],
    }));
  const patch = { terms: [], paragraphs };
  const limits = { issues: context.issues, minimum: 20 };
  const revised = applyBoundProsePatch(context, plan, patch, limits, scope);
  const segmentsOnly = paragraphs.map(({ id, segments }) => ({ id, segments }));
  expect(
    applyBoundProsePatch(
      context,
      plan,
      { terms: [], paragraphs: segmentsOnly },
      limits,
      scope,
    ),
  ).toEqual(revised);
  for (const metadata of [
    { original: "different" },
    { translationStatus: "refused" as const },
  ])
    expect(() =>
      applyBoundProsePatch(
        context,
        plan,
        { terms: [], paragraphs: [{ ...paragraphs[0], ...metadata }] },
        limits,
        scope,
      ),
    ).toThrow(/metadata/);
  expect(a.versions).toEqual(versions);
  expect(revised.paragraphs.map((p) => p.id)).toEqual(
    draft.paragraphs.map((p) => p.id),
  );
  for (const p of draft.paragraphs) {
    const after = revised.paragraphs.find((x) => x.id === p.id)!;
    expect(after.original).toEqual(p.original);
    if (scope.has(p.id))
      expect(after.segments).toEqual(
        paragraphs.find((x) => x.id === p.id)!.segments,
      );
    else expect(after).toEqual(p);
  }
  const altered = structuredClone(plan);
  altered.before[0].segments[0].text = "stale";
  for (const stale of [
    altered,
    { ...plan, parent: "0".repeat(20) },
    { ...plan, sourceFingerprint: "0".repeat(64) },
  ])
    expect(() =>
      applyBoundProsePatch(context, stale, patch, limits, scope),
    ).toThrow();
  expect(() =>
    applyBoundProsePatch(
      context,
      plan,
      { ...patch, paragraphs: [...paragraphs, draft.paragraphs[4]] },
      limits,
      scope,
    ),
  ).toThrow();
  expect(() =>
    applyBoundProsePatch(
      context,
      plan,
      { ...patch, terms: [draft.terms[0]] },
      limits,
      scope,
    ),
  ).toThrow();
  expect(a.versions).toEqual(versions);
});

it("R03 does not mistake a paragraph ID, a level or a partial name for a card identifier", () => {
  const { context } = setup();
  const other = context.draft.paragraphs[22].segments.at(-1)!;
  if (other.type !== "term") throw new Error();
  const definition = context.draft.terms.at(-1)!;
  for (const id of ["p0023", "medium"]) {
    other.termId = definition.id = id;
    expect(planCardSense(context)?.targets[0].before.lemma).toBe(
      "viewport size",
    );
  }
  context.draft.paragraphs[22].segments.shift();
  expect(() => planCardSense(context)).toThrow(/ambiguous/i);
});
it("R03 rejects a single card instruction that points to a different or missing occurrence", () => {
  const { context } = setup();
  context.issues = ["[card-sense] medium p0023 p0017 viewport size 词义不准确"];
  expect(() => planCardSense(context)).toThrow(/ambiguous/);
});
it("R02 requires an actual viewport dimension, matching example, and nonblank meaning", () => {
  const { context, plan, patch } = setup();
  for (const delta of [
    { meaning: "尺寸" },
    { meaning: "屏幕尺寸" },
    { exampleTranslation: "本文介绍尺寸。" },
    { explanation: "此处仅指可见区域。" },
  ]) {
    expect(() =>
      applyCardSensePatch(context, plan, {
        paragraphs: [],
        terms: [{ ...patch.terms[0], ...delta }],
      }),
    ).toThrow();
  }
});

it("R08 round-trips eight synthetic details with numbers, conditions, uncertainty and negation", () => {
  const a = f.article("2");
  const draft = a.versions.high.content;
  const scope = new Set(eight);
  const paragraphs = draft.paragraphs
    .filter((p) => scope.has(p.id))
    .map((p, i) => {
      const amount = 12 + i;
      const source = `If the network fails, customers may not be able to transfer ${amount} euros because banks cannot confirm the payment.`;
      a.source.markdown = a.source.markdown.replace(p.original!, source);
      p.original = source;
      p.segments = [
        {
          type: "text",
          text: `如果网络中断，银行无法确认付款，客户可能无法转账 ${amount} 欧元。Customers may not be able to transfer ${amount} euros.`,
        },
      ];
      return {
        id: p.id,
        segments: [
          {
            type: "text" as const,
            text: `如果网络中断，由于银行无法确认付款，客户可能无法 transfer ${amount} euros。`,
          },
        ],
      };
    });
  const before = structuredClone(a.versions);
  const context = {
    sourceText: a.source.markdown,
    parent: a.fingerprint(),
    level: "high" as const,
    draft,
    issues: [proseIssue],
  };
  const target = bindProsePatch(context, scope);
  const result = applyBoundProsePatch(
    context,
    target,
    { terms: [], paragraphs },
    { issues: context.issues, minimum: 20 },
    scope,
  );
  expect(a.versions).toEqual(before);
  for (const p of result.paragraphs) {
    const i = eight.indexOf(p.id);
    if (i < 0)
      expect(p).toEqual(
        before.high.content.paragraphs.find((old) => old.id === p.id),
      );
    else {
      expect(p.segments).toEqual(paragraphs[i].segments);
      expect(p.original).toEqual(target.before[i].original);
      expect(p.segments[0].text.match(/\d+/g)).toEqual([String(i + 12)]);
    }
  }
});

it.each([
  "not named",
  "wrong card",
  "another occurrence outside scope",
  "changed meaning",
  "changed lemma",
  "blank explanation",
  "density only",
  "inconsistent inline gloss",
  "unrelated paragraph",
  "duplicate",
] as const)(
  "refuses a detached card edit with %s in a mixed repair",
  (kind) => {
    const a = f.article("1");
    const draft = a.versions.medium.content;
    const occurrence = draft.paragraphs[0].segments[0];
    if (occurrence.type !== "term") throw new Error();
    const term = { ...draft.terms[0], explanation: "此处指设备屏幕。" };
    const issues = [
      "medium p0008 删除英文复述",
      `[card-sense] medium p0001 ${term.id} screen 解释不准确`,
    ];
    const terms = [term];
    const scope = new Set(["p0001", "p0008"]);
    const paragraphs = [
      {
        id: "p0008",
        segments: [
          {
            type: "text" as const,
            text: "为方便读者，示例中应核对 width and height carefully。",
          },
        ],
      },
    ];
    switch (kind) {
      case "not named":
        issues[1] = "medium p0001 修改语序";
        break;
      case "wrong card":
        term.id = draft.terms[1].id;
        break;
      case "another occurrence outside scope":
        draft.paragraphs[10].segments.push({
          ...occurrence,
          sentence: draft.paragraphs[10].original!.split(". ")[0] + ".",
        });
        break;
      case "changed meaning":
        term.meaning = "窗口";
        break;
      case "changed lemma":
        term.lemma = "window";
        break;
      case "blank explanation":
        term.explanation = "  ";
        break;
      case "density only":
        break;
      case "inconsistent inline gloss":
        occurrence.meaning = "窗口";
        break;
      case "unrelated paragraph":
        paragraphs[0].id = "p0009";
        break;
      case "duplicate":
        terms.push({ ...term });
        break;
    }
    const context = {
      sourceText: a.source.markdown,
      parent: a.fingerprint(),
      level: "medium" as const,
      draft,
      issues,
    };
    const before = structuredClone(draft);
    const plan = bindProsePatch(context, scope);
    expect(() =>
      applyBoundProsePatch(
        context,
        plan,
        { paragraphs, terms },
        { issues, minimum: 20, densityOnly: kind === "density only" },
        scope,
      ),
    ).toThrow();
    expect(draft).toEqual(before);
  },
);

it("Q22 repairs a lost sixth card only if its English survives exactly once, preserving semantic edits", () => {
  const a = f.article("1");
  const draft = a.versions.medium.content;
  const first = draft.paragraphs[0];
  const card = first.segments[0];
  if (card.type !== "term") throw new Error();
  const def = draft.terms.find((t) => t.id === card.termId)!;
  def.example = card.sentence;
  def.grammar.currentForm = card.text;
  const context = {
    sourceText: a.source.markdown,
    parent: a.fingerprint(),
    level: "medium" as const,
    draft,
    issues: ["medium p0001 补足原文条件，p0002 核对否定"],
  };
  const scope = new Set(["p0001", "p0002"]);
  const plan = bindProsePatch(context, scope);
  function patch(text: string) {
    return applyBoundProsePatch(
      context,
      plan,
      {
        paragraphs: [
          { ...first, segments: [{ type: "text", text }] },
          {
            ...draft.paragraphs[1],
            segments: [{ type: "text", text: "团队没有省略核查步骤。" }],
          },
        ],
        terms: [],
      },
      { minimum: 20, issues: context.issues, densityOnly: false },
      scope,
    );
  }
  expect(() => patch("不能省略这个条件。")).toThrow(/at least six/);
  expect(() => patch("分别检查 screen 和 screen。")).toThrow(/at least six/);
  expect(() => patch("检查 screens。")).toThrow(/at least six/);
  const fixed = patch("只有在确认后才检查 screen。");
  expect(fixed.terms).toHaveLength(6);
  expect(fixed.paragraphs[0].segments).toContainEqual(card);
  expect(fixed.paragraphs[0].segments.map((s) => s.text).join("")).toBe(
    "只有在确认后才检查 screen。",
  );
  expect(fixed.paragraphs[1].segments[0].text).toBe("团队没有省略核查步骤。");
});
