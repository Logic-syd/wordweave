import { describe, expect, it } from "vitest";
import { prepareDraft } from "../scripts/daily-plan";
import { englishInputs } from "../src/lib/english-translation";
import { parseSource, sourceContainsSentence } from "../src/lib/markdown";
import {
  matchSourceCitation,
  restoreCitation,
} from "../src/lib/translation-source";

describe("Q23 Markdown list citations", () => {
  const phrases = ["Measure page speed.", "Notify the team."];
  it.each([
    "- Measure **page speed**.\n- Notify the team.",
    "1. Measure page speed.\n2. Notify the team.",
  ])("keeps one block but rejects citations spanning items in %s", (source) => {
    const blocks = parseSource(source);
    const inputs = englishInputs(blocks, "high");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      id: "p0001",
      text: source,
      sentences: phrases.map((text, i) => ({ id: "wws_p0001_" + i, text })),
    });
    for (const phrase of phrases)
      expect(sourceContainsSentence(source, phrase)).toBe(true);
    for (const quote of [phrases.join(""), phrases.join("\n"), source]) {
      expect(sourceContainsSentence(source, quote)).toBe(false);
      expect(matchSourceCitation(blocks[0], quote)).toBeUndefined();
    }
  });

  it("preserves nested source order and protected values without terminal punctuation", () => {
    const source =
      "> - Check `load()`\n>   - Visit [the docs](https://example.org)\n> - Repeat";
    const [block] = parseSource(source);
    const [{ sentences }] = englishInputs([block], "high");
    expect(sentences.map((s) => s.text)).toEqual([
      "Check ⟦PROTECTED_0_0⟧",
      "Visit ⟦PROTECTED_0_1⟧",
      "Repeat",
    ]);
    expect(sentences.map((s) => restoreCitation(s.text, block))).toEqual([
      "Check `load()`",
      "Visit [the docs](https://example.org)",
      "Repeat",
    ]);
  });

  it("does not join a parenthetical question to a lowercase next item", () => {
    const blocks = parseSource("- Many (most?)\n- outputs differ.");
    expect(
      englishInputs(blocks, "high")[0].sentences.map((s) => s.text),
    ).toEqual(["Many (most?)", "outputs differ."]);
  });

  it("keeps ordinary paragraphs, inline formatting and existing citation IDs stable", () => {
    const blocks = parseSource(
      "Measure **page speed**. Notify the team.\n\nMany (most?) outputs differ.",
    );
    const [first, next] = englishInputs(blocks, "high");
    expect(first.sentences.map((s) => s.text)).toEqual(phrases);
    expect(next.sentences).toEqual([
      { id: "wws_p0002_1", text: "Many (most?) outputs differ." },
    ]);
  });

  it("aligns numbered Chinese items at the original offsets and drops a stale merged citation", () => {
    const source = "1. Check schema validation.\n2. Inspect the query plan.";
    const chinese = "1. 检查结构校验。\n2. 查看查询计划。";
    const candidate = {
      text: "query plan",
      anchor: "查询计划",
      sentence: "wws_p0001_1",
      lemma: "query plan",
      partOfSpeech: "noun",
      category: "technical",
      explanation: "查询执行计划",
      exampleTranslation: "查看查询计划。",
    };
    const run = (sentence: string) =>
      prepareDraft(source, {
        title: "检查",
        paragraphs: [
          { id: "p0001", chinese, candidates: [{ ...candidate, sentence }] },
        ],
      });
    const { pool, base } = run(candidate.sentence);
    expect(base.paragraphs[0].segments).toEqual([
      { type: "text", text: chinese },
    ]);
    expect(pool).toHaveLength(1);
    expect(pool[0].term.example).toBe("Inspect the query plan.");
    expect(chinese.slice(pool[0].start, pool[0].end)).toBe(candidate.anchor);
    expect(run("wws_p0001_0").pool).toEqual([]);
  });
});
