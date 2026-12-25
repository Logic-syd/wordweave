import { describe, expect, it, vi } from "vitest";
import { collect, replayTransport } from "../extension/evaluation/run";
import {
  supportedLanguagePairs,
  type LanguagePair,
} from "../extension/src/languages";
import { translateArticle } from "../extension/src/translation";
import { preferredExpression } from "../extension/src/learning-retention";
import { notebookIdentities } from "../extension/src/notebook-store";
import { draftRequest } from "../src/lib/draft-request";
import { draftInputs } from "../src/lib/learning-draft";
import { parseSource } from "../src/lib/markdown";

const [enZh, deZh, deEn] = supportedLanguagePairs;

async function fromWire(
  pair: LanguagePair,
  source: string,
  draft: string,
  candidates: unknown[],
) {
  const fetcher = vi.fn<typeof fetch>(async () => {
    const field = pair.sourceLanguage === "en" ? "chinese" : "translation";
    const content = JSON.stringify({
      paragraphs: [{ id: "p", [field]: draft, candidates }],
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const result = await translateArticle(
    {
      title: "Test",
      sourceUrl: "https://offline.invalid/",
      blocks: [{ id: "p", markdown: source }],
    },
    {
      ...pair,
      id: "cost-test",
      mode: "ai",
      retention: "medium",
      ai: {
        apiKey: "test-key",
        baseUrl: "https://api.deepseek.com",
        model: "fixture",
      },
    },
    fetcher,
  );
  expect(result.title).toBe("Test");
  expect(fetcher).toHaveBeenCalledOnce();
  const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  const prompt = request.messages[0].content;
  expect(prompt).not.toMatch(
    /exampleTranslation|partOfSpeech|lemma|category|explanation|grammar|"title"|"note"/,
  );
  expect(prompt).toContain('"pos"');
  return result.version!;
}

describe("compact draft protocol", () => {
  it.each(["openai", "deepseek"] as const)(
    "reconstructs the same 18 translations, placements, cards and citations as full replies (%s)",
    async (provider) => {
      const replay = (version: "compact" | "full") =>
        collect(provider, replayTransport(provider, version), "fixture");
      const full = await replay("full");
      const compact = await replay("compact");
      expect(compact.rows).toEqual(full.rows);
      expect(compact.rows.flatMap((r) => r.cards)).toHaveLength(14);
      expect(compact.rows.every((r) => !r.failed && !r.issues.length)).toBe(
        true,
      );
      expect(compact.requests).toBe(3);
      expect(compact.requests).toBe(full.requests);
    },
  );

  it("keeps the web request on the full contract", () => {
    const inputs = draftInputs(
      parseSource("The director leads the project."),
      "medium",
      "en",
    );
    const web = draftRequest(inputs, enZh);
    const compact = draftRequest(inputs, enZh, "compact");
    expect(web.system).toContain("exampleTranslation");
    expect(web.system).toContain("lemma");
    expect(compact.blocks).toEqual(web.blocks);
    expect(compact.system).not.toContain("exampleTranslation");
  });

  it("suggests a single complete expression from visible text only", () => {
    const hint = (source: string, target = 1) => {
      const inputs = draftInputs(
        parseSource(source, { translateLinkLabels: true }),
        "medium",
        "en",
      );
      return preferredExpression(
        { sentences: inputs[0].sentences, target },
        enZh,
      );
    };
    expect(
      hint(
        "Compare `machine learning` with [this](https://example.org/latency).",
      ),
    ).toBeUndefined();
    expect(hint("We use a shared database and manage cognitive load.")).toEqual(
      ["cognitive load", "认知负荷"],
    );
    expect(hint("We use a shared database.")).toBe("database");
    expect(hint("We use a shared database.", 0)).toBeUndefined();
    expect(hint("database")).toBeUndefined();
    expect(hint("Try machine. Learning is fun.")).toBeUndefined();
  });

  it("only hints at counted German events, without crossing placeholders", () => {
    const request = (source: string, pair: LanguagePair = deZh) =>
      draftRequest(
        draftInputs(parseSource(source), "medium", pair.sourceLanguage),
        pair,
        "compact",
      );
    const source =
      "Drei Unfälle in 2 Stunden. Sie meldete zwölf Beschwerden aus `vier Kliniken`.";
    const wire = request(source);
    expect(wire.blocks[0].events).toEqual([
      ["Drei Unfälle", "3次"],
      ["zwölf Beschwerden", "12次"],
    ]);
    expect(JSON.stringify(wire)).not.toContain("Kliniken");
    expect(
      request("Es gab 1.250 Beschwerden.").blocks[0].events,
    ).toBeUndefined();
    expect(request(source, deEn).blocks[0].events).toBeUndefined();
    expect(
      request("Zwei Verletzte und drei Helfer waren vor Ort.").blocks[0].events,
    ).toBeUndefined();
    expect(
      request("Nach 13 Ausfällen verbesserte sich die Lage.").blocks[0].events,
    ).toEqual([["13 Ausfällen", "13次"]]);
    expect(request("Am 1. Mai kamen zwei `Gäste` an.").system).not.toContain(
      "events",
    );
    expect(
      request("Zwei Einsätze aus `drei Krankenhäusern` an einem Tag.").blocks[0]
        .events,
    ).toEqual([["Zwei Einsätze", "2次"]]);
  });

  it("uses a local Chinese hint for a technical compound, not a guessed English inflection", () => {
    const [block] = draftInputs(
      parseSource("Die Schnittstelle ist aktiviert."),
      "medium",
      "de",
    );
    const request = { sentences: block.sentences, target: 1 };
    expect(preferredExpression(request, deZh)).toEqual([
      "Schnittstelle",
      "接口",
    ]);
    expect(preferredExpression(request, deEn)).toBe("Schnittstelle");
  });

  it.each([
    { note: "发动机" },
    { explanation: "发动机" },
    { grammar: { note: "发动机" } },
  ])(
    "keeps a valid span and ignores extra generated definitions (%#)",
    async (extra) => {
      const version = await fromWire(
        enZh,
        "The pilot arrived.",
        "飞行员到了。",
        [
          {
            sentence: "wws_p_0",
            text: "pilot",
            anchor: "飞行员",
            pos: "noun",
            ...extra,
          },
        ],
      );
      expect(version.occurrences[0].word.explanation).toBe("飞行员");
    },
  );

  it.each([
    [enZh, "She went home.", "她回家去了。", "went", "去了", "verb", "go"],
    [
      deZh,
      "Er hilft den Patienten.",
      "他帮助患者。",
      "Patienten",
      "患者",
      "noun",
      "Patient",
    ],
    [
      deEn,
      "Er hilft den Patienten.",
      "He helps the patients.",
      "Patienten",
      "patients",
      "noun",
      "Patient",
    ],
  ] as const)(
    "keeps inflection, meaning and old notebook identity in %j",
    async (pair, source, draft, text, anchor, pos, lemma) => {
      const span = { sentence: "wws_p_0", text, anchor };
      const compact = await fromWire(pair, source, draft, [{ ...span, pos }]);
      const old = await fromWire(pair, source, draft, [
        {
          ...span,
          lemma,
          partOfSpeech: pos,
          category: "general",
          explanation: anchor,
          exampleTranslation: draft,
        },
      ]);
      const [card] = compact.occurrences;
      expect(card).toMatchObject({
        form: text,
        meaning: anchor,
        sentence: source,
        verifiedLemma: lemma,
        word: {
          lemma,
          partOfSpeech: pos,
          exampleTranslation: draft,
          explanation: anchor,
        },
      });
      expect(notebookIdentities(card)).toEqual(
        notebookIdentities(old.occurrences[0]),
      );
      expect(card.vocabularyId).toBe(old.occurrences[0].vocabularyId);
    },
  );

  it("binds a repeated expression to its cited sentence, not the first matching gloss", async () => {
    const result = await fromWire(
      enZh,
      "The pilot arrived. The pilot spoke.",
      "飞行员到了。飞行员发言了。",
      [
        {
          sentence: "wws_p_1",
          text: "pilot",
          anchor: "飞行员",
          pos: "noun",
        },
      ],
    );
    expect(result.occurrences).toMatchObject([
      {
        form: "pilot",
        sentence: "The pilot spoke.",
        word: {
          exampleTranslation: "飞行员发言了。",
          explanation: "飞行员",
        },
      },
    ]);
    expect(result.paragraphs[0].segments.map((s) => s.text).join("")).toBe(
      "飞行员到了。pilot发言了。",
    );
  });

  it("uses only the current sentence for a linked example and restores the original code", async () => {
    const result = await fromWire(
      enZh,
      "We are ready. Read the [release notes](https://example.org/r) before running `npm test`.",
      "我们准备好了。运行⟦PROTECTED_0_2⟧前请阅读⟦PROTECTED_0_0⟧发布说明⟦PROTECTED_0_1⟧。",
      [
        {
          sentence: "wws_p_1",
          text: "release notes",
          anchor: "发布说明",
          pos: "phrase",
        },
      ],
    );
    expect(result.occurrences).toMatchObject([
      {
        form: "release notes",
        word: {
          exampleTranslation:
            "运行`npm test`前请阅读[发布说明](https://example.org/r)。",
        },
      },
    ]);
  });

  it.each([
    ["no ID", { sentence: undefined }],
    ["unknown ID", { sentence: "wws_other_0" }],
    ["wrong sentence", { sentence: "wws_p_1" }],
    ["no anchor", { anchor: undefined }],
    ["no text", { text: undefined }],
    ["invalid part of speech", { pos: "mystery" }],
    ["no part of speech", { pos: undefined }],
    ["crossed meanings", { anchor: "发动机" }],
  ])(
    "keeps the translation without a new request for %s",
    async (_, changes) => {
      const draft = "飞行员检查了发动机。我们离开了。";
      const result = await fromWire(
        enZh,
        "The pilot checked the engine. We left.",
        draft,
        [
          {
            sentence: "wws_p_0",
            text: "pilot",
            anchor: "飞行员",
            pos: "noun",
            ...changes,
          },
        ],
      );
      expect(result.occurrences).toEqual([]);
      expect(result.paragraphs[0].segments).toEqual([
        { type: "text", text: draft },
      ]);
    },
  );

  it.each([
    [
      deZh,
      "运营方已加密数据库。新规定自5月1日起生效。请阅读这份指南。",
      "指南",
      "请阅读这份指南。",
    ],
    [
      deEn,
      "The operator encrypted the database. The rule applies from May 1. Read the guide.",
      "guide",
      "Read the guide.",
    ],
  ] as const)(
    "keeps the correct citation across German dates for %j",
    async (pair, draft, anchor, exampleTranslation) => {
      const source =
        "Der Betreiber hat die Datenbank verschlüsselt. Die Regel gilt ab dem 1. Mai. Lies die Anleitung.";
      const [{ sentences }] = draftInputs(
        [{ ...parseSource(source)[0], id: "p" }],
        "medium",
        "de",
      );
      expect(sentences.map((s) => s.text)).toEqual([
        "Der Betreiber hat die Datenbank verschlüsselt.",
        "Die Regel gilt ab dem 1. Mai.",
        "Lies die Anleitung.",
      ]);
      const result = await fromWire(pair, source, draft, [
        { sentence: sentences[2].id, text: "Anleitung", pos: "noun", anchor },
      ]);
      expect(result.occurrences).toMatchObject([
        {
          form: "Anleitung",
          sentence: sentences[2].text,
          word: { exampleTranslation },
        },
      ]);
    },
  );

  it("does not copy a merged paragraph into a card", async () => {
    const result = await fromWire(
      enZh,
      "The pilot checked the engine. We left.",
      "飞行员检查了发动机后，我们离开了。",
      [{ sentence: "wws_p_0", text: "pilot", anchor: "飞行员", pos: "noun" }],
    );
    expect(result.occurrences).toEqual([]);
  });

  it("does not infer an example across a split target", async () => {
    const result = await fromWire(
      enZh,
      "The pilot checked the engine and left.",
      "飞行员检查了发动机。他离开了。",
      [{ sentence: "wws_p_0", text: "pilot", anchor: "飞行员", pos: "noun" }],
    );
    expect(result.occurrences).toEqual([]);
  });

  it.each([
    [
      enZh,
      "We have fixed the bug, but it is still not safe to ship.",
      "我们已经修复了该错误，但现在发布仍不安全。",
      "safe to ship",
      "发布仍不安全",
    ],
    [
      deZh,
      "Der Zugang ist noch nicht sicher.",
      "该入口目前还不安全。",
      "sicher",
      "还不安全",
    ],
  ] as const)(
    "never absorbs a negation outside the source term in %j",
    async (pair, source, draft, text, anchor) => {
      const result = await fromWire(pair, source, draft, [
        { sentence: "wws_p_0", text, anchor, pos: "adjective" },
      ]);
      expect(result.occurrences).toEqual([]);
      expect(result.paragraphs[0].segments).toEqual([
        { type: "text", text: draft },
      ]);
    },
  );

  it.each([
    ["适合发布", false],
    ["宜发布", false],
    ["安全发布", true],
    ["安全运输", true],
  ] as const)(
    "checks safety without forcing a software sense (%s)",
    async (anchor, keep) => {
      const source =
        anchor === "安全运输"
          ? "The crates are now safe to ship."
          : "The update is now safe to ship.";
      const draft =
        (anchor === "安全运输" ? "这批货箱现可" : "这个更新现在可以") +
        anchor +
        "。";
      const result = await fromWire(enZh, source, draft, [
        { sentence: "wws_p_0", text: "safe to ship", anchor, pos: "phrase" },
      ]);
      expect(result.occurrences.map((o) => o.meaning)).toEqual(
        keep ? [anchor] : [],
      );
      expect(
        result.paragraphs[0].segments
          .map((s) => (s.type === "term" ? s.meaning : s.text))
          .join(""),
      ).toBe(draft);
    },
  );

  it("keeps a lexical negative while retaining the main negation", async () => {
    const result = await fromWire(
      enZh,
      "We cannot ignore uncertainty.",
      "我们不能忽视不确定性。",
      [
        {
          sentence: "wws_p_0",
          text: "uncertainty",
          anchor: "不确定性",
          pos: "noun",
        },
      ],
    );
    expect(result.occurrences[0].meaning).toBe("不确定性");
  });

  it("keeps an unfamiliar term in its actual form without guessing a lemma", async () => {
    const result = await fromWire(
      enZh,
      "We tested two photobioreactors.",
      "我们测试了两台光生物反应器。",
      [
        {
          sentence: "wws_p_0",
          text: "photobioreactors",
          anchor: "光生物反应器",
          pos: "noun",
          lemma: "danger",
          exampleTranslation: "无关句子。",
        },
      ],
    );
    expect(result.occurrences).toMatchObject([
      {
        form: "photobioreactors",
        word: {
          lemma: "photobioreactors",
          exampleTranslation: "我们测试了两台光生物反应器。",
        },
      },
    ]);
  });
});
