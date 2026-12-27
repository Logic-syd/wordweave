import { describe, expect, it } from "vitest";
import { germanExpressions, germanForm } from "../extension/src/german-words";
import { indexNotebook } from "../extension/src/notebook-priority";

const row = {
  id: "a".repeat(32),
  language: "en",
  form: "trade-off",
  lemma: "trade-off",
  partOfSpeech: "noun",
  meaning: "权衡",
  sentence: "We discuss a trade-off.",
  savedAt: 12,
};

describe("local notebook priority", () => {
  it("uses whole dictionary variants, without matching unrelated words, fragments or glosses", () => {
    const { en, de } = indexNotebook([row]);
    expect(de).toBeUndefined();
    expect(en!("Trade-offs", "权衡")).toBe(true);
    expect(en!("trade off", "权衡")).toBe(true);
    expect(en!("trade-off", "取舍")).toBe(false);
    expect(en!("trade", "权衡")).toBe(false);
    expect(en!("another trade-off", "权衡", "trade-off")).toBe(false);
    expect(en!("trade-off", "做出权衡")).toBe(false);
  });

  it("requires a verified inflection on both sides and keeps word senses separate", () => {
    const { en } = indexNotebook([
      {
        ...row,
        form: "shipped",
        lemma: "ship",
        partOfSpeech: "verb",
        meaning: "交付",
      },
      { ...row, form: "boat", lemma: "ship", meaning: "船舶" },
    ]);
    expect(en!("shipping", "交付", "ship")).toBe(true);
    expect(en!("ship", "交付")).toBe(true);
    expect(en!("ship", "船舶")).toBe(false);
    expect(en!("deliver", "交付", "ship")).toBe(false);
    expect(en!("safe to ship", "交付", "ship")).toBe(false);
  });

  it("keeps German nouns case sensitive and recognizes old articles and real plurals", () => {
    const { de, en } = indexNotebook([
      {
        ...row,
        language: "de",
        form: "Datenbanken",
        lemma: "die Datenbank",
        meaning: "数据库",
      },
      {
        ...row,
        language: "de",
        form: "der Datenschutz",
        lemma: "Datenschutz",
        meaning: "Data protection",
      },
    ]);
    expect(en).toBeUndefined();
    expect(de!("Datenbank", "数据库")).toBe(true);
    expect(de!("datenbank", "数据库", "Datenbank")).toBe(false);
    expect(de!("Datenbankzugriff", "数据库", "Datenbank")).toBe(false);
    expect(de!("Datenbank", "database")).toBe(false);
    expect(de!("Datenschutz", "data protection")).toBe(true);
  });

  it("uses the same German metadata for saved forms and source paragraph matches", () => {
    for (const form of [
      "Datenbanken",
      "datenbank",
      "Datenschutzrichtlinien",
      "Arbeitsabläufen",
      "Umgesetzt",
      "künstlichen Intelligenz",
      "Datenbankzugriff",
    ]) {
      const exact = germanExpressions(form, "en").find(
        ({ match }) => match[0] === form,
      );
      expect(germanForm(form)).toEqual(
        exact && {
          lemma: exact.lemma,
          partOfSpeech: exact.partOfSpeech,
          category: exact.category,
        },
      );
    }
  });

  it("does not construct matches from examples or malformed imported entries", () => {
    const { en } = indexNotebook([
      null,
      { ...row, partOfSpeech: "invalid" },
      { ...row, language: "fr" },
      { ...row, meaning: "" },
      { ...row, savedAt: NaN },
      { ...row, form: "" },
    ]);
    expect(en).toBeUndefined();
  });
});
