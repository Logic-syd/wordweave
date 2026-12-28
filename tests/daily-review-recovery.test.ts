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

function fixture() {
  const rows = [...phrases, ...phrases];
  const markdown = rows
    .map(([text]) => "The team checks " + text + " before every release.")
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
        const chinese = "团队在每次发布前都会检查" + anchor + "。";
        return {
          id,
          chinese,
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
