import { expect, it } from "vitest";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import {
  assertReviewScope,
  resolveReview,
  reviewTargets,
} from "../scripts/daily-review-scope";
import { generationSchema } from "../src/lib/schemas";

// Q89: a "when" clause was mistranslated as "only when". The review
// cited the Chinese example while the reader showed the English card.
function sample(two = false) {
  const example =
    "But project teams thrive when you document your work in public.";
  const source = "Read this. " + example + " Keep learning.";
  const translation = "但公开记录工作，才能让项目团队蓬勃发展。";
  const terms = [
    ["project teams", "项目团队"],
    ["in public", "公开"],
  ]
    .slice(0, two ? 2 : 1)
    .map(([form, meaning], i) => ({
      id: "t" + i,
      lemma: form,
      partOfSpeech: "phrase",
      meaning,
      example,
      exampleTranslation: translation,
      explanation: meaning,
      grammar: { currentForm: form },
    }));
  const card = (i: number) => ({
    type: "term",
    termId: terms[i].id,
    text: terms[i].grammar.currentForm,
    meaning: terms[i].meaning,
    sentence: example,
  });
  const text = (value: string) => ({ type: "text", text: value });
  const level = () => ({
    content: generationSchema.parse({
      title: "团队",
      terms,
      paragraphs: [
        {
          id: "p0001",
          original: source,
          segments: [
            ...(two
              ? [text("请读。 但"), card(1), text("记录工作，才能让")]
              : [text("请读。 但公开记录工作，才能让")]),
            card(0),
            text("蓬勃发展。 继续学习。"),
          ],
        },
      ],
    }),
  });
  const versions = { low: level(), medium: level(), high: level() };
  const group = {
    basis: "meaning",
    term: null,
    reason: "原文未说这是必要条件。",
    contrast: {
      original: "project teams thrive when you document your work in public",
      rendered: "公开记录工作，才能让项目团队蓬勃发展",
    },
    locations: ["L", "M", "H"].flatMap((prefix) =>
      ["s2", "c1", ...(two ? ["c2"] : [])].map((suffix) => ({
        target: prefix + ".p0001." + suffix,
        references: ["S.p0001"],
        kind: suffix === "s2" ? "fidelity" : "card",
        field: suffix === "s2" ? null : "exampleTranslation",
      })),
    ),
  };
  const reply = {
    approved: false,
    fidelity: 3.5,
    naturalness: 4,
    learningValue: 4,
    issues: [group],
  };
  const resolve = (enabled = true) =>
    resolveReview(reviewTargets(source, versions), reply, {
      versions,
      sourceTitle: "Teams",
      grouped: true,
      embeddedEvidence: enabled,
    });
  return { versions, source, group, reply, resolve };
}
const held = { decision: "needs-evidence", scope: [] };

it.each([false, true])(
  "Q89 grounds only listed sentence and example targets (two cards=%s)",
  (two) => {
    const { resolve, group, versions, source, reply } = sample(two);
    expect(resolve(false)).toMatchObject(held);
    const review = resolve();
    expect(review.decision).toBe("scope-only");
    expect(review.result.approved).toBe(false);
    expect(review.scope.map((f) => [f.target, f.field])).toEqual(
      group.locations.map((l) => [l.target, l.field]),
    );
    const after = structuredClone(versions);
    for (const { content } of Object.values(after)) {
      for (const s of content.paragraphs[0].segments)
        if (s.type === "text") s.text = s.text.replace("才能", "有助于");
      for (const term of content.terms)
        term.exampleTranslation = term.exampleTranslation.replace(
          "才能",
          "有助于",
        );
    }
    const verify = () =>
      assertReviewScope(
        source,
        versions,
        after,
        reply,
        dailyVersionsFingerprint(source, versions),
        "Teams",
        true,
        true,
      );
    verify();
    after.high.content.terms[0].explanation = "越界";
    expect(verify).toThrow(/outside/);
  },
);

it.each([
  "missing card",
  "separate group",
  "different field",
  "other sentence",
  "other source",
  "unpaired gloss",
  "changed current form",
  "wrong example",
  "different translation",
  "different sentence text",
])("Q89 holds a Chinese example with %s", (fault) => {
  const { group, versions, reply, resolve } = sample(true);
  const term = versions.high.content.terms[0];
  const paragraph = versions.high.content.paragraphs[0];
  switch (fault) {
    case "missing card":
      group.locations.pop();
      break;
    case "separate group":
      reply.issues.push({ ...group, locations: group.locations.splice(-1) });
      break;
    case "different field":
      group.locations.at(-1)!.field = "explanation";
      break;
    case "other sentence":
      group.locations[6].target = "H.p0001.s1";
      break;
    case "other source":
      group.contrast.original = "Read this.";
      break;
    case "unpaired gloss":
      term.meaning = "项目";
      break;
    case "changed current form":
      term.grammar.currentForm = "teams";
      break;
    case "wrong example":
      term.example = term.example.slice(4);
      break;
    case "different translation":
      term.exampleTranslation = "原来如此。" + term.exampleTranslation;
      break;
    case "different sentence text":
      paragraph.segments[0].text = "请读。 然而";
      break;
  }
  expect(resolve()).toMatchObject(held);
});
