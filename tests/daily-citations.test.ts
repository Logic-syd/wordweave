import { describe, expect, it } from "vitest";
import { generationSchema, type Generation } from "../src/lib/schemas";
import { parseSource, restoreAndValidate } from "../src/lib/markdown";
import { validateSourceSentences } from "../src/lib/generation-engine";
import {
  dailyCitationSources,
  resolveDailyCitations,
} from "../scripts/daily-citations";

function output(id: string, sentence: string, example = sentence): Generation {
  return generationSchema.parse({
    title: "小步评审",
    terms: [
      {
        id: "t1",
        lemma: "review",
        partOfSpeech: "verb",
        meaning: "评审",
        grammar: {},
        explanation: "检查改动。",
        example,
        exampleTranslation: "团队评审小改动。",
        category: "technical",
      },
    ],
    paragraphs: [
      {
        id,
        segments: [
          { type: "text", text: "团队可以 " },
          {
            type: "term",
            text: "review",
            termId: "t1",
            meaning: "评审",
            sentence,
          },
          { type: "text", text: " 小改动。" },
        ],
      },
    ],
  });
}

describe("daily source sentence references", () => {
  it("resolves masked Markdown references before restoring code and source validation", () => {
    const source =
      "Use `privateValue()` to **review** a change, then [read the guide](https://private.example/guide).";
    const blocks = parseSource(source);
    const refs = dailyCitationSources(blocks);
    expect(JSON.stringify(refs[0].sentences)).not.toContain("privateValue");
    expect(JSON.stringify(refs[0].sentences)).not.toContain("private.example");
    const value = output(blocks[0].id, refs[0].sentences[0].id);
    value.paragraphs[0].segments = [
      { type: "text", text: "使用 ⟦PROTECTED_0_0⟧ " },
      value.paragraphs[0].segments[1],
      { type: "text", text: " 改动，然后 ⟦PROTECTED_0_1⟧。" },
    ];
    const restored = restoreAndValidate(
      resolveDailyCitations(value, refs),
      blocks,
    );
    validateSourceSentences(restored);
    expect(restored.paragraphs[0].segments[1]).toMatchObject({
      sentence: source,
    });
    expect(restored.terms[0].example).toBe(source);
    expect(JSON.stringify(restored)).not.toContain("daily_sentence_");
    expect(JSON.stringify(restored)).not.toContain("⟦PROTECTED_");
  });

  it("restores only formatting-equivalent quotes without changing meaning or mutating output", () => {
    const blocks = parseSource(
      "Teams don't **review**\u00a0every change together.",
    );
    const value = output(
      blocks[0].id,
      "Teams don’t review every change together.",
    );
    const before = JSON.stringify(value);
    const resolved = resolveDailyCitations(value, dailyCitationSources(blocks));
    expect(JSON.stringify(value)).toBe(before);
    expect(resolved.paragraphs[0].segments[1]).toMatchObject({
      sentence: blocks[0].masked,
    });
    validateSourceSentences(restoreAndValidate(resolved, blocks));
  });

  it("rejects cross-paragraph references even when both paragraphs contain review", () => {
    const blocks = parseSource(
      "Teams review small changes.\n\nManagers review the release plan.",
    );
    const refs = dailyCitationSources(blocks);
    expect(() =>
      resolveDailyCitations(
        output(blocks[0].id, refs[1].sentences[0].id),
        refs,
      ),
    ).toThrow("another paragraph");
  });

  it("rejects unknown references and does not infer a sentence from the learning term", () => {
    const blocks = parseSource("Teams review small changes.");
    const refs = dailyCitationSources(blocks);
    for (const sentence of [
      "daily_sentence_p0001_99",
      "Invented teams review every release.",
      "",
    ]) {
      const value = output(blocks[0].id, sentence || "placeholder");
      if (!sentence && value.paragraphs[0].segments[1].type === "term")
        value.paragraphs[0].segments[1].sentence = "";
      expect(() => resolveDailyCitations(value, refs)).toThrow();
    }
  });

  it("does not repair dropped negation, paraphrases or capitalization with a different meaning", () => {
    const blocks = parseSource(
      "Teams cannot review every change together.\n\nUS engineers review the plan.",
    );
    const refs = dailyCitationSources(blocks);
    expect(() =>
      resolveDailyCitations(
        output(blocks[0].id, "Teams can review every change together."),
        refs,
      ),
    ).toThrow("does not match");
    expect(() =>
      resolveDailyCitations(
        output(blocks[0].id, "Teams cannot inspect every change together."),
        refs,
      ),
    ).toThrow("does not match");
    expect(() =>
      resolveDailyCitations(
        output(blocks[1].id, "us engineers review the plan."),
        refs,
      ),
    ).toThrow("does not match");
  });

  it("keeps valid legacy source quotations and resolves examples only from known IDs", () => {
    const blocks = parseSource("Teams review small changes.");
    const refs = dailyCitationSources(blocks);
    const value = output(
      blocks[0].id,
      blocks[0].original,
      refs[0].sentences[0].id,
    );
    expect(resolveDailyCitations(value, refs).terms[0].example).toBe(
      blocks[0].original,
    );
    value.terms[0].example = "daily_sentence_missing_0";
    expect(() => resolveDailyCitations(value, refs)).toThrow(
      "example sentence",
    );
  });
});
