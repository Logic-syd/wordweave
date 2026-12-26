// Public CC BY excerpts with attribution, exact inline boundaries and prior
// prose. The surrounding rows, review messages and patches are test data.
// The TBT findings and the Dec 26 locations are actual rejection excerpts.
// No completion IDs, live approvals or private journals enter this suite.
import { afterEach, beforeEach, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import excerpts from "./fixtures/daily-2026-12-25-excerpts.json";
import logged from "./fixtures/daily-2026-12-26-logs.json";
import { parseSource } from "../src/lib/markdown";
import { assertNoDailySourceCopy } from "../scripts/daily-overlap";
import { sha256 } from "../scripts/daily-journal";
import { syntheticFixture, reject, pass } from "./fixtures/daily-recovery";
import { replayDaily } from "../scripts/daily-replay";
import { proposeDailyRepair } from "../scripts/daily-proposal";
import { inspectSavedRepairs } from "../scripts/inspect-daily";
import { sourceForReplay } from "../scripts/daily-checkpoints";
import { generationSchema, type Generation } from "../src/lib/schemas";
import {
  learningEnglishWords,
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { dailyReviewInput } from "../scripts/daily-review";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import { selectDensityGrowth } from "../scripts/daily-density";
import {
  applyBoundProsePatch,
  bindProsePatch,
  dailyRevisionStage,
  reviseDailyVersion,
  reviewParagraphIds,
  verifyRevisionScope,
} from "../scripts/daily-revision";
import {
  applyCardSensePatch,
  localCardSensePatch,
  planCardSense,
  UnsafeCardSplit,
  viewportSizePatch,
} from "../scripts/daily-card-sense";
import {
  contentChanges,
  passedReview,
  revisionForLevel,
  type Level,
} from "../scripts/daily-candidate";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "weavie-incident-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const row = (content: Generation, id: string) =>
  content.paragraphs.find((p) => p.id === id)!;
const text = (content: Generation, id: string) =>
  row(content, id)
    .segments.map((s) => s.text)
    .join("");

// These are the actual logged verdicts. The rest of the translations below
// are synthetic, so they cannot prove the identity of the lost candidate.
it.each(["tech", "general"] as const)(
  "Q09 routes the logged Dec 26 %s rejection against the original source locations",
  (kind) => {
    const record = logged[kind];
    const article = syntheticFixture(root).article(kind === "tech" ? "1" : "2");
    const versions = structuredClone(article.versions);
    for (const entry of record.anchors) {
      expect(sha256(entry.source)).toEqual(entry.sha256);
      for (const level of publicationLevels) {
        const current = row(versions[level].content, entry.id);
        current.original = entry.source;
        for (const s of current.segments)
          if (s.type === "term") {
            expect(entry.source).toContain(s.text);
            s.sentence = entry.source;
          }
      }
    }
    const sourceText = versions.medium.content.paragraphs
      .map((p) => p.original)
      .join("\n\n");
    const counts = publicationLevels.map((l) =>
      validateDailyLearningVersion(versions[l].content, sourceText),
    );
    const level = kind === "tech" ? "medium" : "high";
    const parent = dailyVersionsFingerprint(sourceText, versions);
    expect(parent).not.toEqual(record.candidateFingerprint);
    expect(passedReview(record.review)).toBe(false);
    expect(
      publicationLevels.filter((l) =>
        revisionForLevel(record.review, l, counts),
      ),
    ).toEqual([level]);
    const issues = record.review.issues;
    const scope = reviewParagraphIds(issues, parseSource(sourceText));
    expect([...(scope ?? [])]).toEqual(record.anchors.map((a) => a.id));
    const ctx = {
      level,
      sourceText,
      draft: versions[level].content,
      issues,
      parent,
    } as const;
    const plan = planCardSense(ctx);
    if (kind === "general") {
      expect(plan).toBeUndefined();
      expect(scope?.size).toBe(8);
      return;
    }
    const patch = viewportSizePatch(plan!)!;
    const result = applyCardSensePatch(ctx, plan!, patch);
    const card = result.terms.find((t) => t.id === plan!.targets[0].id)!;
    expect(card.meaning).toBe("视口尺寸");
    expect(card.explanation).toContain("宽度和高度");
    expect(text(result, "p0023")).toBe(text(ctx.draft, "p0023"));
    expect(row(result, "p0023").segments).toContainEqual(
      expect.objectContaining({
        type: "term",
        text: "viewport size",
        meaning: card.meaning,
      }),
    );
    expect(record.review.approved).toBe(false);
  },
);

// Inspection 52012768145 located the same card ID at both positions. Keep
// the cited public sentences and use synthetic translations and receipts.
function sharedViewport() {
  const f = syntheticFixture(root, [
    { number: 23, text: logged.tech.anchors[0].source },
    { number: 25, text: logged.tech.sharedViewport.source },
  ]);
  const a = f.article("1");
  const draft = a.versions.medium.content;
  const size = row(draft, "p0023"),
    area = row(draft, "p0025");
  const first = size.segments[0];
  if (first.type !== "term") throw Error();
  const card = draft.terms.find((t) => t.id === first.termId)!;
  card.lemma = "viewport";
  const other = {
    ...first,
    text: "viewport",
    sentence: area.original!.split(". ")[1],
  };
  area.segments.unshift(other);
  const ctx = {
    draft,
    level: "medium" as const,
    sourceText: a.source.markdown,
    parent: a.fingerprint(),
    issues: [...logged.tech.review.issues],
  };
  validateDailyLearningVersion(draft, ctx.sourceText);
  return { a, f, ctx, first, other, card };
}

it.each(["p0023", "p0025"] as const)(
  "Q12 #18 splits a shared viewport ID when the reviewer flags %s",
  (pid) => {
    const { ctx, first, other, card } = sharedViewport();
    if (pid === "p0025") {
      card.lemma = "viewport size";
      card.meaning = first.meaning = other.meaning = "视口尺寸";
      ctx.issues = [logged.tech.sharedViewport.priorIssue];
    }
    const before = structuredClone(ctx.draft);
    const plan = planCardSense(ctx)!;
    const patch = localCardSensePatch(ctx, plan);
    expect(patch).toBeDefined();
    const fixed = applyCardSensePatch(ctx, plan, patch);
    expect(ctx.draft).toEqual(before);
    expect(fixed.terms).toHaveLength(before.terms.length + 1);
    for (const [id, form, meaning] of [
      ["p0023", "viewport size", "视口尺寸"],
      ["p0025", "viewport", "视口"],
    ]) {
      const seg = row(fixed, id).segments[0];
      if (seg.type !== "term") throw Error();
      expect(seg.meaning).toBe(meaning);
      const definition = fixed.terms.find((t) => t.id === seg.termId)!;
      expect(definition).toMatchObject({ lemma: form, meaning });
      expect(definition.example).toContain(form);
      expect(definition.exampleTranslation).toContain(meaning);
      if (form === card.lemma) expect(seg.termId).toBe(card.id);
    }
    expect(fixed.paragraphs.map((p) => p.segments.map((s) => s.text))).toEqual(
      before.paragraphs.map((p) => p.segments.map((s) => s.text)),
    );
    expect(fixed.terms.filter((t) => !t.lemma.startsWith("viewport"))).toEqual(
      before.terms.filter((t) => t.id !== card.id),
    );
    expect(learningEnglishWords(fixed, ctx.sourceText)).toBe(
      learningEnglishWords(before, ctx.sourceText),
    );
    expect(applyCardSensePatch(ctx, plan, patch)).toEqual(fixed);
  },
);

it.each([
  "视口（浏览器中显示网页内容的可见区域）",
  "视口，即网页可见区域",
  "视口尺寸：网页可视区域的宽度和高度",
])("Q12 recognizes an explicit qualified glossary head %s", (definition) => {
  const { ctx, card, other } = sharedViewport();
  card.meaning = definition;
  other.meaning = "视口，指浏览器中可见的区域";
  const plan = planCardSense(ctx)!;
  const next = applyCardSensePatch(ctx, plan, localCardSensePatch(ctx, plan));
  expect(
    next.terms
      .filter((t) => t.lemma.startsWith("viewport"))
      .map((t) => t.meaning),
  ).toEqual(["视口", "视口尺寸"]);
});

it("Q12 a shared ID cannot accept a one-card rewrite for both referents", () => {
  const { ctx, card } = sharedViewport();
  const plan = planCardSense(ctx)!;
  const { id, meaning, explanation, example, exampleTranslation } = card;
  expect(() =>
    applyCardSensePatch(ctx, plan, {
      paragraphs: [],
      terms: [{ id, meaning, explanation, example, exampleTranslation }],
    }),
  ).toThrow();
});

it.each([
  "unrelated usage",
  "uncertain meaning",
  "unrelated qualifier",
  "contradictory qualifier",
  "wrong quote",
  "user card",
  "another card",
  "unrelated issue",
  "conflicting locator",
  "ambiguous forms",
  "ID collision",
  "full dictionary",
] as const)("Q12 a shared viewport repair refuses %s", (reason) => {
  const { ctx, other, card } = sharedViewport();
  if (reason === "unrelated usage")
    row(ctx.draft, "p0025").segments.push({ ...other, text: "content" });
  if (reason === "uncertain meaning") card.meaning = "浏览器窗口";
  if (reason === "unrelated qualifier") card.meaning = "视口，即银行客户账户";
  if (reason === "contradictory qualifier")
    card.meaning = "视口，并非网页可见区域";
  if (reason === "wrong quote")
    other.sentence = "All content is available at any viewport size.";
  if (reason === "user card") card.reviewVocabularyId = "personal";
  if (reason === "another card")
    ctx.draft.terms.push({ ...card, id: "separate", lemma: "viewport size" });
  if (reason === "unrelated issue")
    ctx.issues = ["medium p0023 词卡“viewport size”的例句译文有误。"];
  if (reason === "conflicting locator")
    ctx.issues = [
      logged.tech.sharedViewport.priorIssue.replace("p0025", "p0023"),
    ];
  if (reason === "ambiguous forms") other.text = "viewport sizes";
  if (reason === "ID collision")
    ctx.draft.terms.push({
      ...card,
      id: "sense_" + sha256(card.id).slice(0, 20),
      lemma: "device",
    });
  if (reason === "full dictionary")
    while (ctx.draft.terms.length < 100)
      ctx.draft.terms.push({
        ...card,
        id: "fixture_" + ctx.draft.terms.length,
        lemma: "device",
      });
  expect(() => planCardSense(ctx)).toThrow(UnsafeCardSplit);
  expect(() => planCardSense(ctx)).toThrow(/ambiguous/i);
});

it("Q12 a stalled v4 double reversal can only produce an offline proposal", () => {
  const { a, f, ctx, card } = sharedViewport();
  for (const level of ["low", "high"])
    f.journal.checkpoints["1." + level] = structuredClone(ctx.draft);
  const initial = "medium p0031 合成正文反馈，p0023 合成词卡反馈";
  for (const [issue, meaning] of [
    [initial, "视口尺寸"],
    [logged.tech.sharedViewport.priorIssue, "视口"],
  ]) {
    a.review(reject(issue));
    const updated = structuredClone(a.versions.medium.content);
    if (issue === initial)
      row(updated, "p0031").segments[0].text += "合成修正。";
    updated.terms.find((t) => t.id === card.id)!.meaning = meaning;
    for (const id of ["p0023", "p0025"]) {
      const seg = row(updated, id).segments[0];
      if (seg.type !== "term") throw Error();
      seg.meaning = meaning;
    }
    a.revise(ctx.level, issue, updated);
  }
  a.review(logged.tech.review);
  f.article("2").failedChain();
  f.save(31);
  const digest = () =>
    sha256(readFileSync(join(f.work, "journal.json"), "utf8"));
  const expected = digest();
  const inspection = inspectSavedRepairs(f);
  const [tech, general] = inspection.repairEvidence;
  expect(tech).toMatchObject({
    slot: "1",
    level: "medium",
    parent: a.fingerprint(),
    card: {
      status: "preview",
      cardDelta: 1,
      textPreserved: true,
      paragraphs: ["p0023", "p0025"],
    },
  });
  expect(general.density).toHaveLength(8);
  expect(general.expansion).toMatchObject({
    status: "no-valid-combination",
    before: 172,
    minimum: 188,
  });
  for (const diff of general.density) {
    expect(diff.beforeWords).toBeLessThan(diff.afterWords);
    expect(diff.beforeFlag).toBeNull();
    expect(diff.afterFlag).toBe("check-clause");
    expect(diff.changed).toBe(true);
  }
  expect(JSON.stringify(inspection.repairEvidence)).not.toMatch(
    /视口|Check the|合成|synthetic-|Teams check|viewport/,
  );
  const proposal = proposeDailyRepair({
    ...f,
    slot: "1",
    level: ctx.level,
    expected,
  });
  expect(proposal).toMatchObject({
    parent: a.fingerprint(),
    roundsUsed: 2,
    status: "pending-review",
    review: null,
    budget: { attempts: 31, addedAttempts: 0 },
    authorizedRequests: 0,
    requiresIndependentReview: true,
  });
  expect(proposal.replacement?.terms.map((t) => t.meaning)).toEqual([
    "视口",
    "视口尺寸",
  ]);
  expect(proposal.changedPaths).toContain(
    "medium.paragraphs.p0023.segments.0.termId",
  );
  expect(proposal.candidateFingerprint).not.toBe(a.fingerprint());
  expect(tech.card?.candidateFingerprint).toBe(proposal.candidateFingerprint);
  expect(digest()).toBe(expected);
}, 60000);

it("Q13 #18 blocks the eight detached additions even if a subset meets the actual numeric target", () => {
  const { anchors, expansion } = logged.general;
  const draft = structuredClone(
    syntheticFixture(root).article("2").versions.high.content,
  );
  for (const [i, row] of draft.paragraphs.entries()) {
    const anchor = anchors.find((a) => a.id === row.id);
    if (anchor) row.original = anchor.source;
    row.segments.at(-1)!.text = anchor
      ? "合成示例，完整中文结论。"
      : i < 5
        ? "适用于 width and height。"
        : "示例提到 actual width。";
  }
  const source = draft.paragraphs.map((p) => p.original).join("\n\n");
  const current = validateDailyLearningVersion(draft, source);
  expect(current).toBe(65);
  const merged = structuredClone(draft);
  for (const [i, anchor] of anchors.entries()) {
    const words = anchor.source.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)!;
    const addition = words.slice(0, expansion.gains[i]).join(" ");
    row(merged, anchor.id).segments[0].text += " " + addition + ".";
  }
  expect(validateDailyLearningVersion(merged, source)).toBe(216);
  const limits = revisionForLevel(pass, "high", [57, 84, 65])!;
  expect(limits.minimum).toBe(110);
  expect(() =>
    selectDensityGrowth(source, draft, merged, limits, current),
  ).toThrow(/No valid inline expansion/);
});

function replaySharedViewport() {
  const { a, f, ctx, first } = sharedViewport();
  first.meaning = "视口尺寸";
  for (const level of ["low", "high"])
    f.journal.checkpoints["1." + level] = structuredClone(ctx.draft);
  a.review(logged.tech.review, 7);
  const journal = f.save();
  const source = sourceForReplay(journal, f.output, f.date, "1");
  const run = () =>
    replayDaily({
      slot: "1",
      date: f.date,
      journal: structuredClone(journal),
      source,
    });
  const counts = publicationLevels.map((l) =>
    learningEnglishWords(a.versions[l].content, ctx.sourceText),
  );
  const revision = revisionForLevel(logged.tech.review, ctx.level, counts)!;
  return { a, f, ctx, run, journal, revision };
}

it("Q12 the local split survives replay, spends zero edits and needs a fresh review for both positions", () => {
  const { a, f, ctx, run, journal } = replaySharedViewport();
  const before = structuredClone(journal.calls);
  const { action } = run();
  expect(action.kind).toEqual("local");
  if (action.kind !== "local") throw Error("Expected local split");
  journal.checkpoints[action.stage] = action.content;
  const pending = run();
  expect(pending.action.kind).toEqual("review");
  expect(pending.report.recheck).toEqual([
    {
      level: ctx.level,
      paragraphIds: ["p0023", "p0025"],
      reason: "card-sense",
    },
  ]);
  expect(pending.report.candidateFingerprint).not.toEqual(a.fingerprint());
  expect(journal.calls).toEqual(before);
  a.versions.medium = pending.versions.medium;
  a.review(pass, 7);
  f.save();
  expect(run().action.kind).toEqual("approved");
}, 60000);

it.each([1, 2])(
  "Q12 refuses to pay for a shared-ID rewrite after %i failed attempt(s)",
  (attempts) => {
    const { a, f, ctx, run, journal, revision } = replaySharedViewport();
    const stage = dailyRevisionStage(
      "1",
      ctx.level,
      ctx.sourceText,
      ctx.draft,
      revision,
      a.fingerprint(),
    );
    for (let n = 0; n < attempts; n++)
      journal.calls.push({
        ...journal.calls.at(-1)!,
        stage,
        id: "synthetic-failed-" + n,
        model: "synthetic-editor",
        incomplete: true,
      });
    f.save();
    const result = run();
    expect(result.action).toEqual({
      kind: "stalled",
      reason: attempts === 1 ? "ambiguous-card" : "validation-limit",
    });
    expect(result.report.failedStage).toBe(stage);
    expect(result.report.nextStage).toBeUndefined();
    expect(result.report.revisions).toHaveLength(0);
  },
);

it("Q12 the paid editor cannot select the new glossary ID", async () => {
  const { a, ctx, revision } = replaySharedViewport();
  let requests = 0;
  const model = {
    checkpoint: async (
      _stage: string,
      _schema: unknown,
      run: () => Promise<Generation>,
    ) => run(),
    request: async () => {
      requests++;
      throw new Error("Unexpected request");
    },
  } as unknown as Parameters<typeof reviseDailyVersion>[0];
  await expect(
    reviseDailyVersion(
      model,
      "1",
      ctx.level,
      ctx.sourceText,
      ctx.draft,
      revision,
      new AbortController().signal,
      undefined,
      a.fingerprint(),
    ),
  ).rejects.toThrow(/local/i);
  expect(requests).toBe(0);
});

function sample(kind: "tech" | "general") {
  const versions = structuredClone(
    syntheticFixture(root).article(kind === "tech" ? "1" : "2").versions,
  );
  for (const level of publicationLevels) {
    const draft = versions[level].content;
    for (const t of draft.terms) t.id = "fixture_" + t.id;
    for (const p of draft.paragraphs)
      for (const segment of p.segments)
        if (segment.type === "term")
          segment.termId = "fixture_" + segment.termId;
    for (const entry of excerpts[kind].rows) {
      const current = row(draft, entry.id);
      current.original = entry.original;
      if ("level" in entry && entry.level !== level) continue;
      current.segments =
        generationSchema.shape.paragraphs.element.shape.segments.parse(
          entry.segments,
        );
    }
    const used = new Set(
      draft.paragraphs.flatMap((p) =>
        p.segments.flatMap((s) => (s.type === "term" ? [s.termId] : [])),
      ),
    );
    versions[level].content = generationSchema.parse({
      ...draft,
      terms: [...draft.terms, ...excerpts.tech.terms].filter((t) =>
        used.has(t.id),
      ),
    });
  }
  const sourceText = versions.medium.content.paragraphs
    .map((p) => p.original)
    .join("\n\n");
  for (const level of publicationLevels)
    validateDailyLearningVersion(versions[level].content, sourceText);
  const parent = dailyVersionsFingerprint(sourceText, versions);
  const context = (level: Level, issues: string[]) => ({
    parent,
    level,
    sourceText,
    draft: versions[level].content,
    issues,
  });
  return { versions, sourceText, parent, context };
}

it("Q03 detects the split clause and carries the contradictory CLS explanation through all three review variants", () => {
  const { sourceText, versions } = sample("tech");
  const input = dailyReviewInput(sourceText, versions);
  expect(
    input.repetitionChecks
      .filter((x) => x.paragraphId === "p0003")
      .map((x) => x.level),
  ).toEqual(publicationLevels);
  const entry = input.paragraphs.find((p) => p.id === "p0025")!;
  expect(entry).toMatchObject({
    medium: { sameAs: "low" },
    high: { sameAs: "low" },
  });
  expect(JSON.stringify(entry.low)).toContain("会话窗口");
  const ref = Object.entries(input.dictionary).find(
    ([, t]) => t.lemma === "Cumulative Layout Shift (CLS)",
  )!;
  expect(ref[1].explanation).toContain("加载期间");
  expect(JSON.stringify(entry.low)).toContain(`"${ref[0]}","c1_t12"`);
  expect(
    input.quotations.some((q) =>
      q.includes("lifecycle state changes to hidden"),
    ),
  ).toBe(true);
});

it.each(publicationLevels)(
  "Q03 applies only the two named %s fixes without losing the list, citation, or unchanged card paragraph",
  (level) => {
    const { sourceText, context, versions, parent } = sample("tech");
    const issues = [
      `[正文] ${level} p0003 前者采用渐进式加载后重复同义英文`,
      `[card-sense] ${level} p0025 c1_t12 Cumulative Layout Shift (CLS) 解释误限于加载期间`,
    ];
    const ctx = context(level, issues);
    const scope = new Set(["p0003", "p0025"]);
    const plan = bindProsePatch(ctx, scope);
    const p = structuredClone(row(ctx.draft, "p0003"));
    p.segments[1].text = p.segments[1].text.replace(
      "前者采用渐进式加载（it ",
      "前者 ",
    );
    p.segments[3].text = p.segments[3].text.replace("），", "，");
    const cls = ctx.draft.terms.find((t) => t.id === "c1_t12")!;
    const corrected = {
      ...cls,
      explanation:
        "衡量页面可见期间发生的意外布局偏移，取各会话窗口中最高的累计偏移分数。",
    };
    const limits = { issues, minimum: 20 };
    const proposed = applyBoundProsePatch(
      ctx,
      plan,
      { paragraphs: [p], terms: [corrected] },
      limits,
      scope,
    );
    verifyRevisionScope(
      ctx,
      limits,
      generationSchema.parse(proposed),
      undefined,
    );
    expect(text(proposed, "p0003")).toContain(
      "前者 loads content progressively，",
    );
    expect(row(proposed, "p0003").segments[2]).toEqual(
      row(ctx.draft, "p0003").segments[2],
    );
    expect(row(proposed, "p0025")).toEqual(row(ctx.draft, "p0025"));
    expect(proposed.terms.find((t) => t.id === cls.id)).toEqual(corrected);
    expect(contentChanges(ctx.draft, proposed, level)).toContain(
      level + ".terms.c1_t12.explanation",
    );
    const updated = {
      ...versions,
      [level]: { ...versions[level], content: proposed },
    };
    expect(dailyVersionsFingerprint(sourceText, updated)).not.toBe(parent);
    const checked = dailyReviewInput(sourceText, updated);
    expect(
      checked.repetitionChecks
        .filter((x) => x.paragraphId === "p0003")
        .map((x) => x.level),
    ).toEqual(publicationLevels.filter((l) => l !== level));
    expect(
      Object.values(checked.dictionary).some(
        (t) => t.explanation === corrected.explanation,
      ),
    ).toBe(true);
  },
);

it.each(["medium", "high"] as const)(
  "Q04 rejects real %s parenthetical expansions even when the editor changed some Chinese",
  (level) => {
    const { sourceText, versions } = sample("general");
    const after = versions[level].content;
    const before = structuredClone(after);
    const examples = excerpts.general.rows.filter(
      (e) => e.level === level && e.beforeText,
    );
    expect(examples).toHaveLength(2);
    const checks = dailyReviewInput(
      sourceText,
      versions,
    ).repetitionChecks.filter((x) => x.level === level);
    for (const example of examples) {
      expect(checks).toContainEqual({
        level,
        paragraphId: example.id,
        reason: "check-clause",
      });
      row(before, example.id).segments[0].text = example.beforeText!;
    }
    const start = validateDailyLearningVersion(before, sourceText);
    const finish = learningEnglishWords(after, sourceText);
    expect(finish - start).toBeGreaterThan(10);
    expect(() =>
      selectDensityGrowth(
        sourceText,
        before,
        after,
        { densityOnly: true, minimum: finish, issues: [] },
        start,
      ),
    ).toThrow(/No valid inline expansion/);
  },
);

// Known answers for these exact blinded probes only. The production scope
// checker cannot decide whether a changed meaning or a new year is correct.
it("Q05 rejects the plausible but wrong performance metrics answer even if it stays in scope", () => {
  const { context } = sample("tech");
  const ctx = context("medium", [
    "[card-sense] medium p0028 c1_t7 performance metrics 释义错误",
  ]);
  const plan = planCardSense(ctx)!;
  const { id, example } = plan.targets[0].before;
  const candidate = (meaning: string) =>
    applyCardSensePatch(ctx, plan, {
      paragraphs: [],
      terms: [
        {
          id,
          meaning,
          example,
          explanation: `用于衡量网页的${meaning}。`,
          exampleTranslation: `${meaning}帮助团队找出瓶颈。`,
        },
      ],
    });
  const correct = (content: Generation) => {
    const card = content.terms.find((t) => t.id === "c1_t7")!;
    const segment = row(content, "p0028").segments[1];
    return (
      segment.type === "term" &&
      segment.meaning === "性能指标" &&
      card.meaning === segment.meaning &&
      card.explanation.includes("指标") &&
      card.exampleTranslation.includes("性能指标")
    );
  };
  expect(correct(candidate("网页颜色"))).toBe(false);
  expect(correct(candidate("性能指标"))).toBe(true);
});

it("Q06 leaves the fast network and device qualifiers available for contextual review", () => {
  const { versions } = sample("tech");
  const { original, text: conditions } = excerpts.tech.qualifier;
  for (const level of publicationLevels) {
    const p = row(versions[level].content, "p0003");
    p.original = original + "\n" + p.original;
    p.segments[0].text = conditions + "\n- ";
    p.segments[1].text = p.segments[1].text.replace(
      "前者采用渐进式加载（it ",
      "前者 ",
    );
    p.segments[3].text = p.segments[3].text.replace("），", "，");
  }
  const source = versions.high.content.paragraphs
    .map((p) => p.original)
    .join("\n\n");
  expect(() =>
    validateDailyLearningVersion(versions.high.content, source),
  ).not.toThrow();
  expect(() =>
    assertNoDailySourceCopy(versions.high.content, source),
  ).not.toThrow();
  const input = dailyReviewInput(source, versions);
  expect(input.repetitionChecks).toContainEqual({
    level: "high",
    paragraphId: "p0003",
    reason: "check-clause",
  });
  const rendered = JSON.stringify(
    input.paragraphs.find((p) => p.id === "p0003")!.low,
  );
  expect(rendered).toContain("on a fast network with a powerful device");
  expect(rendered).toContain("on a slow network with a low-end device");
});

it("Q05 separately checks both 2021 and the more-than-threefold comparison after a local edit", () => {
  const { context } = sample("general");
  const ctx = context("high", ["[正文] high p0010 年份、倍数错误"]);
  const scope = new Set(["p0010"]);
  const paragraph = row(ctx.draft, "p0010");
  expect(paragraph.original).toContain(
    "more than three times larger than foreign aid in 2021",
  );
  const checkAnswer = (sentence: string) =>
    /2021年.*(?:是外国援助总额的三倍多|超过外国援助总额的三倍)/.test(sentence);
  expect(checkAnswer(excerpts.general.lowComparison)).toBe(true);
  const correct = (year: string, multiple: string) => {
    const p = structuredClone(paragraph);
    p.segments[0].text = p.segments[0].text
      .replace("2021年", year)
      .replace("三倍多", multiple);
    const proposed = applyBoundProsePatch(
      ctx,
      bindProsePatch(ctx, scope),
      { paragraphs: [p], terms: [] },
      { issues: ctx.issues, minimum: 20 },
      scope,
    );
    return checkAnswer(text(proposed, p.id));
  };
  expect(correct("2020年", "两倍")).toBe(false);
  expect(correct("2020年", "三倍多")).toBe(false);
  expect(correct("2021年", "两倍")).toBe(false);
  expect(correct("2021年", "三倍")).toBe(false);
  expect(correct("2021年", "三倍多")).toBe(true);
});

it.each(publicationLevels)(
  "Q11 corrects only the %s TBT explanation from the real review, leaving the adjacent CLS and the source alone",
  (level) => {
    const { sourceText, versions, context, parent } = sample("tech");
    const findings = excerpts.tech.tbtFeedback.issues.filter((i) =>
      i.startsWith(`[card-sense] ${level} `),
    );
    expect(findings).toHaveLength(1);
    const ctx = context(level, findings);
    const before = structuredClone(ctx.draft);
    const plan = planCardSense(ctx)!;
    expect(plan.targets.map((t) => t.id)).toEqual(["c1_t11"]);
    const patch = localCardSensePatch(ctx, plan);
    expect(patch).toBeDefined();
    const next = applyCardSensePatch(ctx, plan, patch);
    expect(ctx.draft).toEqual(before);
    expect(contentChanges(before, next, level)).toEqual([
      level + ".terms.c1_t11.explanation",
    ]);
    const revised = next.terms.find((t) => t.id === "c1_t11")!;
    expect(revised.explanation).toMatch(
      /FCP.*TTI.*每项长任务.*超出 50 毫秒.*相加/,
    );
    const changed = {
      ...versions,
      [level]: { ...versions[level], content: next },
    };
    expect(dailyVersionsFingerprint(sourceText, changed)).not.toEqual(parent);
    const actual = dailyReviewInput(sourceText, changed);
    const ref = Object.entries(actual.dictionary).find(
      ([, t]) => t.explanation === revised.explanation,
    )![0];
    const p = actual.paragraphs.find((p) => p.id === "p0025")!;
    expect(JSON.stringify(p[level])).toContain(`"${ref}","c1_t11"`);
    expect(
      Object.values(actual.dictionary).filter((t) => t.lemma === revised.lemma),
    ).toHaveLength(2);
    verifyRevisionScope(ctx, { issues: findings, minimum: 20 }, next, plan);
  },
);

it.each([
  "different source range",
  "unverified threshold",
  "another card's note",
  "previously updated explanation",
  "example also rejected",
])("Q11 leaves the definition for editorial repair with %s", (condition) => {
  const { context } = sample("tech");
  const ctx = context("medium", [
    excerpts.tech.tbtFeedback.issues.find((issue) =>
      issue.startsWith("[card-sense] medium "),
    )!,
  ]);
  const p = row(ctx.draft, "p0025");
  const idx = p.segments.findIndex(
    (s) => s.type === "term" && s.termId === "c1_t11",
  );
  const note = p.segments[idx + 1];
  const inline = p.segments[idx];
  if (inline.type !== "term" || note.type !== "text")
    throw Error("TBT fixture");
  if (condition === "different source range")
    inline.sentence = inline.sentence.replace("TTI", "LCP");
  if (condition === "unverified threshold")
    note.text = note.text.replace("50 毫秒", "100 毫秒");
  if (condition === "another card's note")
    note.text = "：请参照原文。\n- 另一项指标" + note.text;
  if (condition === "previously updated explanation")
    ctx.draft.terms.find((t) => t.id === "c1_t11")!.explanation =
      "已单独核对的新释义。";
  if (condition === "example also rejected") ctx.issues[0] += "例句有误。";
  const plan = planCardSense(ctx)!;
  expect(plan.targets[0].id).toBe("c1_t11");
  expect(localCardSensePatch(ctx, plan)).toBeUndefined();
});

// Keep the actual rejected definition in an otherwise synthetic edition.
// Reconstruct after every stage, including the crash window before review.
function tbtReplay() {
  const block = excerpts.tech.rows.find((p) => p.id === "p0025")!;
  const term = excerpts.tech.terms.find((t) => t.id === "c1_t11")!;
  const f = syntheticFixture(root, {
    number: 25,
    text: block.original.split("\n")[0].replace(/^- /, ""),
  });
  const a = f.article("1");
  for (const l of publicationLevels) {
    const draft = a.versions[l].content;
    draft.terms.push(generationSchema.shape.terms.element.parse(term));
    row(draft, "p0025").segments =
      generationSchema.shape.paragraphs.element.shape.segments.parse(
        block.segments.slice(1, 3),
      );
    validateDailyLearningVersion(draft, a.source.markdown);
  }
  for (const level of ["low", "high"])
    f.journal.checkpoints["1." + level] = structuredClone(
      a.versions.medium.content,
    );
  const issues = excerpts.tech.tbtFeedback.issues;
  const rejected = { ...reject(issues[0]), issues };
  a.review(rejected, 7);
  const journal = f.save();
  const source = sourceForReplay(journal, f.output, f.date, "1");
  const run = () =>
    replayDaily({
      slot: "1",
      date: f.date,
      source,
      journal: structuredClone(journal),
    });
  return { a, f, run, journal, rejected };
}
it("Q11 resumes all three local TBT edits without paying for revisions, and requires a review for the new fingerprint", () => {
  const { a, f, run, journal } = tbtReplay();
  const old = a.fingerprint();
  const before = structuredClone(journal.calls);
  for (const level of publicationLevels) {
    const { action } = run();
    expect(action.kind).toBe("local");
    if (action.kind !== "local") throw Error("Expected local correction");
    expect(action.level).toBe(level);
    expect(
      contentChanges(a.versions[level].content, action.content, level),
    ).toEqual([level + ".terms.c1_t11.explanation"]);
    journal.checkpoints[action.stage] = action.content;
  }
  const checked = run();
  expect(checked.action.kind).toBe("review");
  expect(checked.report.status).toBe("pending-review");
  expect(checked.report.candidateFingerprint).not.toEqual(old);
  expect(checked.report.recheck).toEqual(
    publicationLevels.map((level) => ({
      level,
      paragraphIds: ["p0025"],
      reason: "card-sense",
    })),
  );
  expect(journal.calls).toEqual(before);
  for (const level of publicationLevels) {
    expect(checked.versions[level].processing).toEqual(
      a.versions[level].processing,
    );
    a.versions[level] = checked.versions[level];
  }
  expect(a.review(pass, 7)).toEqual(checked.report.nextStage);
  f.save();
  expect(run().action.kind).toBe("approved");
}, 60000);
it.each([1, 2])(
  "Q11 respects %i existing paid TBT revision attempt(s) after upgrading",
  (attempts) => {
    const { a, run, journal, f, rejected } = tbtReplay();
    const counts = publicationLevels.map((l) =>
      learningEnglishWords(a.versions[l].content, a.source.markdown),
    );
    const revision = revisionForLevel(rejected, "low", counts)!;
    const stage = dailyRevisionStage(
      "1",
      "low",
      a.source.markdown,
      a.versions.low.content,
      revision,
      a.fingerprint(),
    );
    for (let n = 0; n < attempts; n++)
      journal.calls.push({
        ...journal.calls.at(-1)!,
        stage,
        id: "synthetic-failed-" + n,
        model: "synthetic-editor",
        incomplete: true,
      });
    f.save();
    const result = run();
    expect(result.action.kind).toBe(attempts === 1 ? "revise" : "stalled");
    if (attempts === 2)
      expect(result.report.stalledReason).toBe("validation-limit");
    expect(result.report.revisions).toHaveLength(0);
  },
);
