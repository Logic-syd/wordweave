import { expect, it } from "vitest";
import { licensedSource, type Context } from "../scripts/daily-checkpoints";
import { asWorkingJournal, sha256 } from "../scripts/daily-journal";
import { revisionForLevel } from "../scripts/daily-candidate";
import { dailyRevisionStage } from "../scripts/daily-revision";
import { replayDaily } from "../scripts/daily-replay";
import { sharedChunks, sharedMode } from "../scripts/daily-shared";
import { publicationLevels } from "../src/lib/daily-publication";
import { date, pass, reject } from "./fixtures/daily-recovery";
import { phrases } from "./fixtures/daily-phrases";

function fixture(sense = false, extra = false) {
  const rows = [...phrases, ...phrases];
  if (sense) {
    rows[0] = ["colonial powers", "殖民统治"];
    rows[1] = ["colonial powers", "殖民强国"];
  }
  const markdown = rows
    .map(([text], i) =>
      sense && i < 2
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
          sense && Number(id.slice(1)) <= 2
            ? "许多国家脱离" + anchor + "取得独立。"
            : "团队在每次发布前都会检查" + anchor + "。";
        return {
          id,
          chinese:
            chinese + (extra && id === "p0035" ? "工程师记录每项结果。" : ""),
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
