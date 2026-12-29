import { expect, it, vi } from "vitest";
import { licensedSource, type Context } from "../scripts/daily-checkpoints";
import { asWorkingJournal, sha256 } from "../scripts/daily-journal";
import { revisionForLevel } from "../scripts/daily-candidate";
import {
  planReviewEdits,
  checkEdits,
  coveredBySync,
} from "../scripts/daily-edit-scope";
import type { DailyModel } from "../scripts/daily-model";
import { generationSchema } from "../src/lib/schemas";
import {
  dailyRevisionStage,
  reviseDailyVersion,
} from "../scripts/daily-revision";
import { replayDaily } from "../scripts/daily-replay";
import { sharedChunks, sharedMode } from "../scripts/daily-shared";
import { publicationLevels } from "../src/lib/daily-publication";
import { date, pass, reject } from "./fixtures/daily-recovery";
import { phrases } from "./fixtures/daily-phrases";

function fixture(sense = false, extra = false, training = false) {
  const rows = [...phrases, ...phrases];
  if (sense) {
    rows[0] = ["colonial powers", "殖民统治"];
    rows[1] = ["colonial powers", "殖民强国"];
  }
  if (training) rows[0] = ["model training", "模型训练"];
  const markdown = rows
    .map(([text], i) =>
      training && i === 0
        ? "Engineers start model training. They check the result."
        : sense && i < 2
          ? "Many countries became independent from their colonial powers."
          : "The team checks " +
            text +
            " before every release." +
            (extra && i === 34 ? " Engineers document every result." : ""),
    )
    .join("\n\n");
  const source = licensedSource({
    markdown,
    sha256: sha256(markdown),
    attribution: {
      title: "Synthetic fixture",
      url: "https://web.dev/articles/synthetic",
      author: "Synthetic",
      license: "CC BY 4.0",
    },
  });
  const journal = asWorkingJournal(
    {
      version: 1,
      attempts: 0,
      calls: [],
      inputCharacters: 0,
      checkpoints: { [sharedMode]: true },
    },
    date,
  );
  const context: Context = { source, date, journal, slot: "1" };
  const checkpoints = journal.checkpoints;
  function record(stage: string, value?: unknown) {
    journal.calls.push({
      stage,
      id: "mock-" + ++journal.attempts,
      completedAt: date + "T00:00:00.000Z",
      model: "mock",
      inputTokens: 1,
      outputTokens: 1,
    });
    if (value) checkpoints[stage] = value;
  }
  for (const { stage, blocks } of sharedChunks(context)) {
    record(stage, {
      title: "发布检查",
      paragraphs: blocks.map(({ id }) => {
        const [text, anchor] = rows[Number(id.slice(1)) - 1];
        const chinese =
          training && id === "p0001"
            ? "工程师开始模型训练。"
            : sense && Number(id.slice(1)) <= 2
              ? "许多国家脱离" + anchor + "取得独立。"
              : "团队在每次发布前都会检查" + anchor + "。";
        return {
          id,
          chinese:
            chinese +
            (training && id === "p0001" ? "他们检查结果。" : "") +
            (extra && id === "p0035" ? "工程师记录每项结果。" : ""),
          candidates: [
            {
              anchor,
              text,
              lemma: text,
              category: "technical",
              sentence: "wws_" + id + "_0",
              partOfSpeech: "noun",
              explanation: anchor,
              exampleTranslation: chinese,
            },
          ],
        };
      }),
    });
  }
  const initial = replayDaily(context);
  const term = initial.versions.low.content.terms[0];
  const paragraph = initial.versions.low.content.paragraphs.find((p) =>
    p.segments.some((s) => s.type === "term" && s.termId === term.id),
  )!;
  const issue = (level: string) =>
    `[card-sense] ${level} ${paragraph.id} ${term.id} ${term.grammar.currentForm} 词义超出英文范围。改成新文本。`;
  function review(issues: string[]) {
    record(initial.report.nextStage!, { ...reject(issues[0]), issues });
  }
  function restore() {
    for (const level of publicationLevels) {
      const { action } = replayDaily(context);
      expect(action.kind).toBe("local");
      if (action.kind !== "local") throw Error("missing local repair");
      expect(action.level).toBe(level);
      checkpoints[action.stage] = action.content;
    }
    return replayDaily(context);
  }
  return {
    context,
    initial,
    term,
    paragraph,
    issue,
    review,
    restore,
    record,
    checkpoints,
  };
}

it(
  "Q25 restores exact shared Chinese anchors, binds every edit and requires a fresh full review",
  { timeout: 30000 },
  () => {
    const f = fixture();
    f.review(publicationLevels.map(f.issue));
    const attempts = f.context.journal.attempts;
    const { report, versions, action } = f.restore();
    expect(f.context.journal.attempts).toBe(attempts);
    expect(report.candidateFingerprint).not.toBe(
      f.initial.report.candidateFingerprint,
    );
    expect(action).toEqual({
      kind: "review",
      stage: "1.review-v7-" + report.candidateFingerprint,
    });
    expect(report.requiresIndependentReview).toBe(true);
    expect(report.recheck).toEqual(
      publicationLevels.map((level) => ({
        level,
        paragraphIds: [f.paragraph.id],
        reason: "card-sense",
      })),
    );
    for (const level of publicationLevels) {
      const { content, processing } = versions[level];
      expect(processing).toEqual(f.initial.versions[level].processing);
      expect(content.terms).toEqual(
        f.initial.versions[level].content.terms.filter(
          (t) => t.id !== f.term.id,
        ),
      );
      expect(
        content.paragraphs
          .find((p) => p.id === f.paragraph.id)!
          .segments.map((s) => s.text)
          .join(""),
      ).toBe(f.term.exampleTranslation);
    }
    f.record(report.nextStage!, pass);
    expect(replayDaily(f.context).action.kind).toBe("approved");
    f.checkpoints[report.stages.low] = f.initial.versions.low.content;
    expect(() => replayDaily(f.context)).toThrow(/anchor repair/);
  },
);

it(
  "Q25 keeps unrelated prose issues in the same round and preserves the original verdict",
  { timeout: 30000 },
  () => {
    const f = fixture();
    const prose = "high p0003 漏掉了原文的限制";
    const issues = [f.issue("low、medium、high"), prose];
    f.review(issues);
    const { action, report } = f.restore();
    expect(action).toMatchObject({
      kind: "revise",
      level: "high",
      revision: { issues: [prose] },
      parent: report.candidateFingerprint,
    });
    expect(report.reviews[0].result.issues).toEqual(issues);
  },
);

it(
  "Q25 refuses partial, mismatched and ambiguous targets",
  { timeout: 30000 },
  () => {
    for (const kind of ["partial", "wrong", "ambiguous", "incidental"]) {
      const f = fixture();
      const issue = f.issue(
        kind === "partial" ? "low、medium" : "low、medium、high",
      );
      f.review([
        kind === "incidental"
          ? f.issue("low") + " medium 和 high 无此问题。"
          : kind === "wrong"
            ? issue.replace(f.term.grammar.currentForm!, "wrong phrase")
            : kind === "ambiguous"
              ? issue + " p0002"
              : issue,
      ]);
      expect(replayDaily(f.context).action.kind).not.toBe("local");
    }
  },
);

it(
  "Q25 resumes a historical paid revision without resetting its validation limit",
  { timeout: 30000 },
  () => {
    const f = fixture();
    const issues = publicationLevels.map(f.issue);
    f.review(issues);
    const { report, versions } = f.initial;
    const revision = revisionForLevel(
      { ...reject(issues[0]), issues },
      "low",
      report.wordCounts!,
    )!;
    const stage = dailyRevisionStage(
      "1",
      "low",
      f.context.source.sourceText,
      versions.low.content,
      revision,
      report.candidateFingerprint,
    );
    f.record(stage);
    expect(replayDaily(f.context).action).toMatchObject({
      kind: "revise",
      stage,
    });
    f.record(stage);
    expect(replayDaily(f.context).action).toEqual({
      kind: "stalled",
      reason: "validation-limit",
    });
  },
);

// The Dec 31 human-rights article confused an actor with its action. One
// reviewed occurrence can appear in three versions. Identical words at a
// different source position must keep their own independently bound sense.
function correctedSense(levels: string[]) {
  const f = fixture(true);
  expect(f.term.grammar.currentForm).toBe("colonial powers");
  f.review(
    levels.map((level) => f.issue(level) + " 指殖民宗主国，而非“殖民统治”。"),
  );
  const pending = replayDaily(f.context);
  if (pending.action.kind !== "revise") throw Error("missing sense repair");
  const level = pending.action.level;
  const fixed = structuredClone(pending.versions[level].content);
  const target = fixed.terms.find((t) => t.id === f.term.id)!;
  target.meaning = "殖民宗主国";
  target.explanation = "对殖民地实行统治的国家。";
  target.exampleTranslation = "许多国家脱离殖民宗主国取得独立。";
  const occurrence = fixed.paragraphs[0].segments.find(
    (s) => s.type === "term",
  )!;
  if (occurrence.type === "term") occurrence.meaning = target.meaning;
  f.record(pending.action.stage, fixed);
  return { ...f, target, level, fixed };
}

it.each(
  [["high"], ["low", "medium"], ["low", "medium", "high"]].map((levels) => ({
    levels,
  })),
)(
  "Q34 synchronizes a verified sense once for $levels and rechecks every changed level",
  ({ levels }) => {
    const f = correctedSense(levels);
    const attempts = f.context.journal.attempts;
    for (const level of publicationLevels.filter((l) => l !== f.level)) {
      const { action } = replayDaily(f.context);
      expect(action.kind).toBe("local");
      if (action.kind !== "local") throw Error("missing synchronization");
      expect(action.level).toBe(level);
      f.checkpoints[action.stage] = action.content;
    }
    const { action, versions, report } = replayDaily(f.context);
    expect(action.kind).toBe("review");
    expect(report.recheck.map((r) => r.level).sort()).toEqual(
      [...publicationLevels].sort(),
    );
    expect(report.requiresIndependentReview).toBe(true);
    expect(f.context.journal.attempts).toBe(attempts);
    for (const level of publicationLevels) {
      const { content } = versions[level];
      expect(content.terms.find((t) => t.id === f.term.id)).toEqual(f.target);
      expect(content.paragraphs[0].segments).toEqual(
        f.fixed.paragraphs[0].segments,
      );
      expect(content.paragraphs.slice(1)).toEqual(
        f.initial.versions[level].content.paragraphs.slice(1),
      );
      expect(content.terms.filter((t) => t.id !== f.term.id)).toEqual(
        f.initial.versions[level].content.terms.filter(
          (t) => t.id !== f.term.id,
        ),
      );
    }
    f.record(report.nextStage!, pass);
    expect(replayDaily(f.context).action.kind).toBe("approved");
  },
);

it("Q34 rejects modified local teaching fields even after a restart", () => {
  const f = correctedSense(["high"]);
  const { action } = replayDaily(f.context);
  if (action.kind !== "local") throw Error("missing synchronization");
  action.content.terms[0].meaning = "forged";
  f.checkpoints[action.stage] = action.content;
  expect(() => replayDaily(f.context)).toThrow(/local repair/i);
});

function reducedHigh(extra: boolean) {
  const f = fixture(false, extra);
  f.review(["high p0021 p0022 两处应改用中文表达。"]);
  const { action, versions } = replayDaily(f.context);
  if (action.kind !== "revise") throw Error("missing prose edit");
  const content = structuredClone(versions.high.content);
  for (const [i, [form, anchor]] of phrases.slice(0, 2).entries()) {
    const p = content.paragraphs[20 + i];
    expect(p.segments[0].type).toBe("text");
    p.segments[0].text = p.segments[0].text.replace(form, anchor);
  }
  f.record(action.stage, content);
  return f;
}

it("Q33 checks density after a prose fix before another review or any paid expansion", () => {
  const f = reducedHigh(true);
  const attempts = f.context.journal.attempts;
  const { action, report } = replayDaily(f.context);
  expect(report.retentionSeparated).toBe(false);
  expect(action.kind).toBe("local");
  if (action.kind !== "local") throw Error("expected local refill");
  f.checkpoints[action.stage] = action.content;
  const next = replayDaily(f.context);
  expect(next.report.retentionSeparated).toBe(true);
  expect(next.report.recheck.at(-1)).toEqual({
    level: "high",
    paragraphIds: ["p0035"],
    reason: "density",
  });
  expect(next.action.kind).toBe("review");
  expect(f.context.journal.attempts).toBe(attempts);
  f.record(next.report.nextStage!, pass);
  expect(replayDaily(f.context).action.kind).toBe("approved");
});

it("Q33 stops before spending when every verified replacement is exhausted", () => {
  const f = reducedHigh(false);
  expect(replayDaily(f.context).action).toEqual({
    kind: "stalled",
    reason: "needs-candidates",
  });
});

it("Q33 does not replace a historical review or reset an exhausted review stage", () => {
  const f = reducedHigh(true);
  const prior = replayDaily(f.context);
  const paidStage = "1.review-v7-" + prior.report.candidateFingerprint;
  f.record(paidStage);
  expect(replayDaily(f.context).action).toEqual({
    kind: "review",
    stage: paidStage,
  });
  f.record(paidStage);
  expect(replayDaily(f.context).action).toEqual({
    kind: "stalled",
    reason: "validation-limit",
  });
});

it("Q34 resumes an existing paid peer correction instead of granting a new budget", () => {
  const f = correctedSense(["low", "medium"]);
  const pending = replayDaily(f.context);
  const review = pending.report.reviews[0].result;
  const revision = revisionForLevel(
    review,
    "medium",
    pending.report.wordCounts!,
  )!;
  const stage = dailyRevisionStage(
    "1",
    "medium",
    f.context.source.sourceText,
    pending.versions.medium.content,
    revision,
    pending.report.candidateFingerprint,
  );
  f.record(stage);
  expect(replayDaily(f.context).action).toMatchObject({
    kind: "revise",
    level: "medium",
    stage,
  });
  f.record(stage);
  expect(replayDaily(f.context).action).toEqual({
    kind: "stalled",
    reason: "validation-limit",
  });
});

// A reviewer identified a broken card example in one paragraph and a
// separate prose problem elsewhere. The former used to admit a whole
// paragraph rewrite which silently deleted the model-training step.
it("Q38 locks the training step during a mixed, cross-level review", () => {
  const f = fixture(false, false, true);
  const card = f
    .issue("low、medium、high")
    .replace("词义超出英文范围。改成新文本。", "例句译文遗漏了动作。");
  f.review([card, "low p0003 漏掉了原文的限制"]);
  const { action } = replayDaily(f.context);
  expect(action).toMatchObject({
    kind: "revise",
    level: "low",
    revision: { scope: "fields-v1" },
  });
  if (action.kind !== "revise") throw Error("missing mixed repair");
  const content = structuredClone(f.initial.versions.low.content);
  const before = content.paragraphs[0].segments[0];
  expect(before.text).toBe("工程师开始");
  before.text = "工程师";
  f.record(action.stage, content);
  expect(() => replayDaily(f.context)).toThrow(/scope|locked/);
});

it("Q38 does not remove a shared card when the field review mentions an embedding", () => {
  const f = fixture();
  f.review([
    f
      .issue("low、medium、high")
      .replace(
        "词义超出英文范围。改成新文本。",
        "[fields=exampleTranslation] 例句译文有误，嵌入位置正确。",
      ),
  ]);
  expect(replayDaily(f.context).action).toMatchObject({
    kind: "revise",
    level: "low",
    revision: { scope: "fields-v1" },
  });
});

it("Q38 never opens all prose for an unlocated finding", () => {
  const f = fixture();
  f.review(["medium 个别句子不通顺"]);
  expect(replayDaily(f.context).action).toEqual({
    kind: "stalled",
    reason: "ambiguous-prose",
  });
});

it("Q38 repairs one example and a different sentence in one call, then requires a new review", async () => {
  const f = fixture(false, true, true);
  const card = f
    .issue("low")
    .replace(
      "词义超出英文范围。改成新文本。",
      "[fields=exampleTranslation] 例句译文有误。",
    );
  f.review([card, "low p0035.s2 应明确记录每项结果。"]);
  const { action, versions } = replayDaily(f.context);
  if (action.kind !== "revise") throw Error("missing mixed repair");
  const before = structuredClone(versions.low.content);
  const { id, meaning, explanation, example } = f.term;
  const exampleTranslation = "工程师启动模型训练。";
  const row = structuredClone(before.paragraphs[34]);
  const last = row.segments.at(-1)!;
  last.text = last.text.replace(
    "工程师记录每项结果。",
    "工程师逐项记录了结果。",
  );
  const reply = {
    terms: [{ id, meaning, explanation, example, exampleTranslation }],
    paragraphs: [{ id: row.id, segments: row.segments }],
  };
  type Request = (
    stage: string,
    schema: { parse: (x: unknown) => unknown },
    instruction: string,
    input: unknown,
  ) => unknown;
  const request = vi.fn<Request>((_stage, schema) => schema.parse(reply));
  const model = {
    request,
    checkpoint: (_s: string, _schema: unknown, run: () => Promise<unknown>) =>
      run(),
  } as unknown as DailyModel;
  const run = () =>
    reviseDailyVersion(
      model,
      "1",
      "low",
      f.context.source.sourceText,
      versions.low.content,
      action.revision,
      AbortSignal.timeout(10000),
      undefined,
      action.parent,
    );
  const content = generationSchema.parse(await run());
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][3]).toMatchObject({
    editableParagraphIds: ["p0035"],
    editableSentences: { p0035: [2] },
    cardTargets: [{ id, editableFields: ["exampleTranslation"] }],
  });
  expect(content.paragraphs[0]).toEqual(before.paragraphs[0]);
  expect(content.paragraphs[34]).toEqual(row);
  expect(content.terms[0]).toEqual({ ...f.term, exampleTranslation });
  expect(versions.low.content).toEqual(before);
  f.record(action.stage, content);
  const local = replayDaily(f.context);
  expect(local.action.kind).toBe("local");
  for (const level of ["medium", "high"]) {
    const next = replayDaily(f.context).action;
    if (next.kind !== "local") throw Error("missing sync");
    expect(next.level).toBe(level);
    f.checkpoints[next.stage] = next.content;
  }
  const current = replayDaily(f.context);
  expect(current.action.kind).toBe("review");
  expect(current.report.candidateFingerprint).not.toBe(
    f.initial.report.candidateFingerprint,
  );
  f.record(current.report.nextStage!, pass);
  expect(replayDaily(f.context).action.kind).toBe("approved");
  const saved = structuredClone(content);
  saved.terms[0].meaning = "越权修改释义";
  f.checkpoints[action.stage] = saved;
  expect(() => replayDaily(f.context)).toThrow(/locked/);
  f.checkpoints[action.stage] = content;
  row.segments[0].text = "改写上一句" + row.segments[0].text;
  await expect(run()).rejects.toThrow(/locked/);
  row.segments[0].text = row.segments[0].text.replace(/^改写上一句/, "");
  reply.paragraphs.push({
    id: "p0001",
    segments: before.paragraphs[0].segments,
  });
  await expect(run()).rejects.toThrow(/Unrelated edits/);
}, 30000);

function fieldRepair(mixed = false, multiCard = false) {
  const f = fixture(false, true, true);
  const draft = f.initial.versions.low.content;
  const [first, second, third] = draft.terms;
  const card = (id: string, fields: string) => {
    const row = draft.paragraphs.find((p) =>
      p.segments.some((s) => s.type === "term" && s.termId === id),
    )!;
    return `[card-sense] low ${row.id} ${id} [fields=${fields}] 修订指定字段。`;
  };
  const issues = [
    card(first.id, mixed ? "meaning,explanation" : "explanation"),
    ...(multiCard
      ? [card(second.id, "example"), card(third.id, "explanation")]
      : []),
    ...(mixed ? ["low p0035.s2 应明确记录每项结果。"] : []),
  ];
  f.review(issues);
  const { action } = replayDaily(f.context);
  if (action.kind !== "revise" || action.revision.scope !== "fields-v1")
    throw Error("missing field repair");
  const { id, segments } = structuredClone(draft.paragraphs[34]);
  const last = segments.at(-1)!;
  last.text = last.text.replace(
    "工程师记录每项结果。",
    "工程师逐项记录了结果。",
  );
  const paragraphs = mixed ? [{ id, segments }] : [];
  const request = vi.fn<DailyModel["request"]>();
  const model = {
    request,
    checkpoint: (_s: string, _schema: unknown, run: () => Promise<unknown>) =>
      run(),
  } as unknown as DailyModel;
  const run = async (terms: unknown[], rows: unknown[] = paragraphs) => {
    request.mockImplementationOnce(async (_stage, schema) =>
      schema.parse({ terms, paragraphs: rows }),
    );
    return generationSchema.parse(
      await reviseDailyVersion(
        model,
        "1",
        "low",
        f.context.source.sourceText,
        draft,
        action.revision,
        AbortSignal.timeout(10000),
        undefined,
        action.parent,
      ),
    );
  };
  return { f, draft, first, second, third, paragraphs, action, request, run };
}

it("Q40 requests and accepts just the one authorized field on a card-only repair", async () => {
  const { draft, first, request, run } = fieldRepair();
  const edit = { id: first.id, explanation: "用样本数据训练模型。" };
  const content = await run([edit]);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][5]?.schema).toMatchObject({
    additionalProperties: false,
    properties: {
      paragraphs: { maxItems: 0 },
      terms: {
        minItems: 1,
        maxItems: 1,
        items: {
          additionalProperties: false,
          required: ["id", "explanation"],
          properties: { id: { enum: [first.id] } },
        },
      },
    },
  });
  const expected = structuredClone(draft);
  expected.terms[0].explanation = edit.explanation;
  expect(content).toEqual(expected);
  expect(await run([{ ...edit, exampleTranslation: "越权改写。" }])).toEqual(
    expected,
  );
});

it("Q40 keeps distinct card permissions bound to their IDs regardless of reply order", async () => {
  const { draft, first, second, third, run, request } = fieldRepair(
    false,
    true,
  );
  const firstEdit = { id: first.id, explanation: "用样本数据训练模型。" };
  const secondEdit = { id: second.id, example: "We check it carefully." };
  const thirdEdit = { id: third.id, explanation: "第三个词卡的说明。" };
  const content = await run([
    { ...secondEdit, explanation: firstEdit.explanation },
    thirdEdit,
    { ...firstEdit, example: secondEdit.example },
  ]);
  expect(request.mock.calls[0][5]?.schema).toMatchObject({
    properties: {
      terms: {
        minItems: 3,
        maxItems: 3,
        items: {
          anyOf: [
            {
              required: ["id", "explanation"],
              properties: { id: { enum: [first.id, third.id] } },
            },
            {
              required: ["id", "example"],
              properties: { id: { enum: [second.id] } },
            },
          ],
        },
      },
    },
  });
  const expected = structuredClone(draft);
  expected.terms[0].explanation = firstEdit.explanation;
  expected.terms[1].example = secondEdit.example;
  expected.terms[2].explanation = thirdEdit.explanation;
  expect(content).toEqual(expected);
  await expect(run([firstEdit, secondEdit])).rejects.toThrow();
  await expect(run([firstEdit, firstEdit, thirdEdit])).rejects.toThrow();
  await expect(
    run([firstEdit, { ...firstEdit, id: second.id }, thirdEdit]),
  ).rejects.toThrow();
});

it("Q40 discards a stray example translation in a live mixed edit but rejects a tampered receipt", async () => {
  const { f, draft, action, first, run, request, paragraphs } =
    fieldRepair(true);
  const edit = {
    id: first.id,
    meaning: "训练模型",
    explanation: "用样本数据训练模型。",
  };
  const content = await run([
    {
      ...edit,
      example: first.example,
      exampleTranslation: "越权改写。",
    },
  ]);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][5]?.schema).toMatchObject({
    properties: {
      terms: { items: { required: ["id", "meaning", "explanation"] } },
    },
  });
  expect(content).toEqual(await run([edit]));
  await expect(run([{ id: first.id, meaning: edit.meaning }])).rejects.toThrow(
    /explanation/,
  );
  expect(content.terms[0]).toEqual({ ...first, ...edit });
  expect(content.paragraphs[34].segments).toEqual(paragraphs[0].segments);
  expect(content.paragraphs[0].segments).toContainEqual(
    expect.objectContaining({
      type: "term",
      termId: first.id,
      meaning: edit.meaning,
    }),
  );
  expect(draft.terms[0].meaning).toBe("模型训练");
  f.record(action.stage, content);
  expect(replayDaily(f.context).action.kind).toBe("local");
  content.terms[0].exampleTranslation = "越权改写。";
  expect(() => replayDaily(f.context)).toThrow(/locked/);
});

it("Q40 rejects incomplete, unrelated, identity-changing and unknown edits before projecting", async () => {
  const { draft, first, second, run } = fieldRepair();
  const before = structuredClone(draft);
  const edit = { id: first.id, explanation: "用样本数据训练模型。" };
  for (const invalid of [
    { id: first.id, example: "Unrelated." },
    { ...edit, explanation: " " },
    { ...edit, id: second.id },
    { ...edit, lemma: first.lemma },
    { ...edit, other: "unknown" },
  ])
    await expect(run([invalid])).rejects.toThrow();
  await expect(run([edit], [draft.paragraphs[0]])).rejects.toThrow();
  expect(draft).toEqual(before);
});

it("Q38 preserves untouched sentences and annotations even when another sentence in the same paragraph needs editing", () => {
  const f = fixture(false, false, true);
  const base = f.initial.versions.low.content;
  const context = {
    draft: base,
    level: "low" as const,
    parent: f.initial.report.candidateFingerprint!,
    sourceText: f.context.source.sourceText,
    issues: ["low p0001 “他们检查结果”需要修正"],
  };
  const plan = planReviewEdits(context);
  const clone = structuredClone(base);
  clone.paragraphs[0].segments.at(-1)!.text = "。他们核实了结果。";
  expect(() => checkEdits(plan, clone)).not.toThrow();
  const inline = clone.paragraphs[0].segments.findIndex(
    (s) => s.type === "term",
  );
  clone.paragraphs[0].segments[inline] = {
    type: "text",
    text: f.term.grammar.currentForm,
  };
  clone.terms.shift();
  expect(() => checkEdits(plan, clone)).toThrow(/locked/);
  for (const issue of [
    "low p0001 信息不全",
    "low p0001.s3 错误",
    "low p0001.s0 错误",
    "low p0001.s2 移到 p0049",
    "low 正文有问题",
  ])
    expect(() => planReviewEdits({ ...context, issues: [issue] })).toThrow(
      /ambiguous-prose/,
    );
});

it("Q38 preserves card fields outside a precise single-field review and rejects ambiguous bindings", () => {
  const f = fixture(false, false, true);
  const draft = f.initial.versions.low.content;
  const issue = f
    .issue("low、medium、high")
    .replace(
      "词义超出英文范围。改成新文本。",
      "[fields=meaning] 释义不清楚，解释正确。",
    );
  const context = {
    draft,
    level: "low" as const,
    parent: f.initial.report.candidateFingerprint!,
    sourceText: f.context.source.sourceText,
    issues: [issue],
  };
  const plan = planReviewEdits(context);
  const candidate = structuredClone(draft);
  const term = candidate.terms[0];
  const inline = candidate.paragraphs[0].segments.find(
    (s) => s.type === "term",
  )!;
  term.meaning = inline.meaning = "训练模型";
  expect(() => checkEdits(plan, candidate)).not.toThrow();
  for (const k of [
    "example",
    "exampleTranslation",
    "explanation",
    "lemma",
  ] as const) {
    const old = term[k];
    term[k] = "变更未授权字段";
    expect(() => checkEdits(plan, candidate)).toThrow(/locked/);
    term[k] = old;
  }
  for (const bad of [
    issue + " " + draft.terms[1].id,
    issue.replace("p0001", "p0002"),
    issue.replace("meaning", "lemma"),
    issue.replace(f.term.id, "d_" + "0".repeat(24)),
  ])
    expect(() => planReviewEdits({ ...context, issues: [bad] })).toThrow();
});

it("Q38 does not replace a failed field repair with a fresh budget", () => {
  const f = fixture(false, false, true);
  f.review([
    f.issue("low").replace("词义超出英文范围。改成新文本。", "例句译文错误。"),
  ]);
  const current = replayDaily(f.context);
  if (current.action.kind !== "revise") throw Error("missing card edit");
  expect(current.action.revision.scope).toBe("fields-v1");
  const stage = current.action.stage;
  f.record(stage);
  expect(replayDaily(f.context).action).toEqual(current.action);
  f.record(stage);
  expect(replayDaily(f.context).action).toEqual({
    kind: "stalled",
    reason: "validation-limit",
  });
});

it("Q38 syncs a grouped review once while retaining a different field on the same card", () => {
  const f = fixture(false, false, true);
  const example = f
    .issue("low、medium、high")
    .replace(
      "词义超出英文范围。改成新文本。",
      "[fields=exampleTranslation] 例句译文有误。",
    );
  const explanation = f
    .issue("high")
    .replace(
      "词义超出英文范围。改成新文本。",
      "[fields=explanation] 解释不清。",
    );
  f.review([example, explanation]);
  const { action, versions } = replayDaily(f.context);
  if (action.kind !== "revise") throw Error("missing card edit");
  expect(action.level).toBe("low");
  const revised = structuredClone(versions.low.content);
  revised.terms[0].exampleTranslation = "工程师启动了模型训练。";
  f.record(action.stage, revised);
  for (const level of ["medium", "high"]) {
    const local = replayDaily(f.context).action;
    if (local.kind !== "local") throw Error("missing sync");
    expect(local.level).toBe(level);
    f.checkpoints[local.stage] = local.content;
  }
  expect(replayDaily(f.context).action).toMatchObject({
    kind: "revise",
    level: "high",
    revision: { issues: [explanation] },
  });
});

it("Q38 does not grant edit permission from incidental references to other levels and paragraphs", () => {
  const f = fixture(false, false, true);
  const ctx = {
    draft: f.initial.versions.low.content,
    level: "low" as const,
    parent: f.initial.report.candidateFingerprint!,
    sourceText: f.context.source.sourceText,
  };
  for (const issue of [
    "low p0001.s1 比 high p0002.s1 少一句",
    "low p0001.s2 参考 p0003",
    "high p0003 比 low 通顺",
    "low p0003.sX 句子不通",
  ])
    expect(() => planReviewEdits({ ...ctx, issues: [issue] })).toThrow(
      /ambiguous-prose/,
    );
});

it("Q38 binds an enumerated card review by level without leaking a medium-only example to high", () => {
  const f = fixture(false, false, true);
  const id = f.term.id;
  const extra = "d_" + "4".repeat(24);
  const issue =
    "词卡 low p0001 " +
    id +
    "、medium p0001 " +
    id +
    " 和 " +
    extra +
    "、high p0001 " +
    id +
    "：英文例句有语法错误。";
  const context = {
    level: "high" as const,
    sourceText: f.context.source.sourceText,
    parent: f.initial.report.candidateFingerprint!,
    draft: f.initial.versions.high.content,
    issues: [issue],
  };
  const plan = planReviewEdits(context);
  expect([...plan.fields.keys()]).toEqual([id]);
  expect([...plan.fields.get(id)!]).toEqual(["example"]);
  expect(plan.prose.size).toBe(0);
  const after = structuredClone(context.draft);
  after.terms.find((t) => t.id === id)!.example =
    "Engineers begin model training.";
  expect(
    coveredBySync(issue, "high", new Set([id]), context.draft, after),
  ).toBe(true);
  expect(
    coveredBySync(issue, "medium", new Set([id]), context.draft, after),
  ).toBe(false);
  expect(() =>
    planReviewEdits({
      ...context,
      level: "medium",
      draft: f.initial.versions.medium.content,
    }),
  ).toThrow();
  expect(() =>
    planReviewEdits({
      ...context,
      issues: [issue.replace("high p0001", "high p0002")],
    }),
  ).toThrow();
});

it("Q42 refreshes only the translated example of a corrected sentence, with an independent review of the new fingerprint", () => {
  const f = fixture(false, false, true);
  f.review(["low p0001.s1：原文将仍待核实的结论说成了事实。"]);
  const { action, versions } = replayDaily(f.context);
  if (action.kind !== "revise") throw Error("missing prose edit");
  const paid = structuredClone(versions.low.content);
  paid.paragraphs[0].segments[0].text = "据原文称，工程师开始";
  f.record(action.stage, paid);
  const old = structuredClone(paid);
  const repaired = replayDaily(f.context);
  expect(repaired.action.kind).toBe("local");
  if (repaired.action.kind !== "local") throw Error("expected linked example");
  const { stage, content } = repaired.action;
  expect(stage).toMatch(/^1\.low\.local-v2-/);
  const expected = structuredClone(old);
  expected.terms[0].exampleTranslation = "据原文称，工程师开始模型训练。";
  expect(content).toEqual(expected);
  expect(paid).toEqual(old);
  const attempts = f.context.journal.attempts;
  f.checkpoints[stage] = content;
  const next = replayDaily(f.context);
  expect(next.action.kind).toBe("review");
  expect(next.report.candidateFingerprint).not.toBe(
    repaired.report.candidateFingerprint,
  );
  expect(next.report.revisions.at(-1)).toMatchObject({
    origin: "local",
    changedPaths: ["low.terms." + f.term.id + ".exampleTranslation"],
    paragraphIds: ["p0001"],
  });
  expect(next.versions.high.content).toEqual(f.initial.versions.high.content);
  expect(f.context.journal.attempts).toBe(attempts);
  content.terms[0].explanation = "不应一并修改的解释";
  expect(() => replayDaily(f.context)).toThrow(/local repair/i);
});
