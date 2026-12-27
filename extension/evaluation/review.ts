import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { cases } from "./cases";
import { direction, directions, runSchema, type Run } from "./run";
import type { ReviewItem } from "./review-page";

const planSchema = z
  .strictObject({
    runs: z.tuple([runSchema, runSchema]),
    order: z.array(z.string()).length(cases.length),
    first: z.array(z.string()),
  })
  .refine(
    ({ runs: [a, b], order, first }) =>
      a.runId !== b.runId &&
      a.kind === b.kind &&
      a.kind !== "fixture" &&
      cases.every((c) => order.includes(c.id)) &&
      new Set(first).size === first.length &&
      first.every((id) => order.includes(id)) &&
      directions.every(
        ({ samples }) =>
          samples.filter((c) => first.includes(c.id)).length ===
          Math.floor(samples.length / 2),
      ),
    "盲评批次的来源、题号或分配不完整。",
  );
type Plan = z.infer<typeof planSchema>;

function shuffle<T>(source: T[]) {
  const values = source.slice();
  for (let i = values.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

export function prepareReview(a: Run, b: Run): Plan {
  if (a.runId === b.runId || a.kind !== b.kind || a.kind === "fixture")
    throw new Error("请选择两份不同的同类采集结果。");
  // Randomize positions within each language pair, not one fixed A/B order.
  const first = directions.flatMap(({ samples }) =>
    shuffle(samples)
      .slice(0, Math.floor(samples.length / 2))
      .map((c) => c.id),
  );
  return planSchema.parse({
    runs: [a, b],
    first,
    order: shuffle(cases.map((c) => c.id)),
  });
}

export function blindData(plan: Plan) {
  const batch = createHash("sha256")
    .update(JSON.stringify(plan))
    .digest("hex")
    .slice(0, 20);
  const items: ReviewItem[] = plan.order.map((id) => {
    const i = cases.findIndex((c) => c.id === id);
    const c = cases[i];
    const variants = plan.runs.map((r) => {
      const { text, plain, cards, failed } = r.rows[i];
      // The free path prefixes its definition with a service label. Omit
      // attribution on the ballot while preserving the original in the key.
      return {
        text,
        plain,
        failed,
        cards: cards.map((c) => ({
          ...c,
          explanation: c.explanation.replace(/^(免费翻译|本地补充) · /, ""),
        })),
      };
    });
    if (!plan.first.includes(id)) variants.reverse();
    return {
      id,
      direction: direction(c),
      topic: c.topic,
      source: c.source,
      rubric: c.rubric,
      target: c.target?.[0] ?? null,
      variants,
    };
  });
  return { batch, items, demo: plan.runs[0].kind === "demo" };
}

const scoreSchema = z.strictObject({
  id: z.string(),
  side: z.enum(["甲", "乙"]),
  meaning: z.enum(["准确", "轻微", "严重", "致命"]),
  fluency: z.number().int().min(1).max(3),
  structure: z.boolean(),
  correct: z.number().int().nonnegative(),
  hit: z.union([z.literal(0), z.literal(1)]),
  note: z.string().max(500).optional(),
});
type Score = z.infer<typeof scoreSchema>;
const scoresSchema = z.strictObject({
  batch: z.string(),
  scores: z.array(scoreSchema).max(cases.length * 2),
});

function ratio(n: number, d: number) {
  return d ? n / d : null;
}
function summarize(run: Run, scores: Map<string, Score>, ids: string[]) {
  const pairs = cases.flatMap((c, i) => {
    const score = scores.get(c.id);
    return score && ids.includes(c.id) ? [{ c, row: run.rows[i], score }] : [];
  });
  const targets = pairs.filter((p) => p.c.target);
  const cards = pairs.reduce((n, p) => n + p.row.cards.length, 0);
  const correct = pairs.reduce((n, p) => n + p.score.correct, 0);
  const hits = targets.reduce((n, p) => n + p.score.hit, 0);
  const readable = pairs.filter((p) => !p.row.failed);
  const count = (level: Score["meaning"]) =>
    pairs.filter((p) => p.score.meaning === level).length;
  const idsFor = (test: (p: (typeof pairs)[number]) => boolean) =>
    pairs.filter(test).map((p) => p.c.id);
  return {
    paired: pairs.length,
    failed: pairs.length - readable.length,
    critical: count("致命"),
    major: count("严重"),
    minor: count("轻微"),
    accurate: count("准确"),
    accuracy: ratio(count("准确"), pairs.length),
    fluency: ratio(
      readable.reduce((n, p) => n + p.score.fluency, 0),
      readable.length,
    ),
    structuralFailures: pairs.filter((p) => !p.score.structure).length,
    cards,
    correct,
    precision: ratio(correct, cards),
    targets: targets.length,
    hits,
    recall: ratio(hits, targets.length),
    zeroShown: targets.filter((p) => !p.row.cards.length).length,
    // Keep diagnostics tied to the scored cases, without exposing text or notes.
    findings: {
      meaning: idsFor(({ score }) => ["严重", "致命"].includes(score.meaning)),
      minor: idsFor(({ score }) => score.meaning === "轻微"),
      structure: idsFor(({ score }) => !score.structure),
      unreadable: idsFor(({ score }) => score.fluency === 1),
      awkward: idsFor(({ score }) => score.fluency === 2),
      wrongCard: idsFor(({ row, score }) => row.cards.length !== score.correct),
      missed: idsFor(({ c, score }) => !!c.target && !score.hit),
      absent: idsFor(({ c, row }) => !!c.target && !row.cards.length),
    },
    investigate: idsFor(
      ({ row, score, c }) =>
        row.failed ||
        row.issues.length > 0 ||
        ["严重", "致命"].includes(score.meaning) ||
        !score.structure ||
        score.fluency === 1 ||
        row.cards.length !== score.correct ||
        (!!c.target && !score.hit),
    ),
  };
}

// A single-sided assessment never improves a version's denominator. Validate
// again outside the browser so edited and cross-batch files cannot skew results.
export function grade(key: unknown, submission: unknown) {
  const plan = planSchema.parse(key);
  const { batch, items, demo } = blindData(plan);
  const data = scoresSchema.parse(submission);
  if (batch !== data.batch) throw new Error("批次不一致。");
  const byVersion = [new Map<string, Score>(), new Map<string, Score>()];
  for (const s of data.scores) {
    const sample = items.find((c) => c.id === s.id);
    if (!sample) throw new Error("题号不属于本批。");
    const isFirst = s.side === "甲";
    const version = plan.first.includes(s.id) === isFirst ? 0 : 1;
    const variant = sample.variants[isFirst ? 0 : 1];
    if (byVersion[version].has(s.id))
      throw new Error("同一题同一盲号只能评分一次。");
    if (
      s.correct > variant.cards.length ||
      s.hit > s.correct ||
      (s.hit && !variant.cards.some((c) => c.form === sample.target)) ||
      (variant.failed &&
        (s.structure || s.fluency !== 1 || s.meaning !== "致命"))
    )
      throw new Error("评分与原始记录不符。");
    byVersion[version].set(s.id, s);
  }
  const paired = cases
    .filter((c) => byVersion.every((m) => m.has(c.id)))
    .map((c) => c.id);
  return {
    batch,
    demo,
    paired: paired.length,
    total: cases.length,
    submitted: data.scores.length,
    missing: cases.filter((c) => !paired.includes(c.id)).map((c) => c.id),
    versions: plan.runs.map((r, i) => ({
      runId: r.runId,
      engine: r.engine,
      invalidRows: r.rows
        .filter((row) => row.failed || row.issues.length > 0)
        .map((row) => row.id),
      provider: r.provider,
      model: r.model,
      version: r.version,
      requests: r.requests,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      durationMs: r.durationMs,
      byDirection: directions.map(({ name, samples }) => ({
        name,
        ...summarize(
          r,
          byVersion[i],
          samples.filter((s) => paired.includes(s.id)).map((s) => s.id),
        ),
      })),
    })),
  };
}

// Deliberately flawed variants for learning the scoring workflow without
// network access. No measurements or ratings are attributed to a provider.
export function demoRun(input: Run, alternative = false): Run {
  const result = structuredClone(input);
  result.kind = "demo";
  result.model = null;
  if (alternative) {
    for (const row of result.rows) {
      switch (row.id) {
        case "E1":
          row.text = row.text.replace("还谈不上", "已经可以");
          row.plain = row.plain.replace("还谈不上", "已经可以");
          break;
        case "E3":
          row.text = row.plain =
            "记下你为什么拒绝一个想法。这就是味觉复合物的形成方式。";
          break;
        case "C2":
          row.cards = [];
          row.text = row.plain;
          break;
        case "C6":
          row.text = row.text.replace("不得", "可以");
          row.plain = row.plain.replace("不得", "可以");
          break;
        case "G1":
          row.plain = row.plain.replace("poison", "present");
          row.cards[0].meaning = row.cards[0].explanation = "present";
          break;
        case "G6":
          row.text = row.text.replace("at most", "at least");
          row.plain = row.plain.replace("at most", "at least");
          break;
      }
    }
  }
  return result;
}
