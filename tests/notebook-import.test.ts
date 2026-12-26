import { describe, expect, it } from "vitest";
import {
  NOTEBOOK_LIMIT,
  notebookSenseKey,
  notebookTransfer,
  type NotebookEntry,
} from "../src/lib/notebook-transfer";
import {
  parseNotebook,
  planNotebookImport,
  planNotebookSync,
} from "../src/lib/notebook-import";
import type { VocabularyView } from "../src/lib/types";

const word: NotebookEntry = {
  id: "1".repeat(32),
  language: "en",
  lemma: "Release",
  partOfSpeech: "noun",
  meaning: "发布",
  form: "releases",
  sentence: "Two releases went live.",
  savedAt: 1710000000000,
};

function favorite(patch: Partial<VocabularyView> = {}): VocabularyView {
  return {
    id: "local-word-web-only",
    language: word.language,
    lemma: word.lemma,
    meaning: word.meaning,
    partOfSpeech: word.partOfSpeech,
    example: "Do not send this example by default.",
    exampleTranslation: "",
    explanation: "Private explanation",
    grammar: {
      article: "",
      plural: "",
      infinitive: "",
      currentForm: "",
      note: "",
    },
    user: {
      status: "KNOWN",
      favorite: true,
      category: null,
      exposureCount: 6,
      reviewCount: 4,
      knownStreak: 2,
      dueAt: "2026-04-04T00:00:00Z",
    },
    appearances: [
      {
        articleId: "private-article",
        sourceId: "private-paragraph",
        title: "Private title",
        href: "https://private.invalid",
        form: word.form,
        sentence: word.sentence,
        savedAt: word.savedAt,
      },
    ],
    ...patch,
  };
}

describe("notebook v1", () => {
  it("keeps the existing extension ID input, and only transfers the allowed fields", () => {
    const raw = {
      ...word,
      lemma: "　Ｒｅｌｅａｓｅ  ",
      url: "https://private.invalid",
      secret: "omit",
    };
    expect(notebookSenseKey(raw)).toBe('["en","release","noun","发布"]');
    expect(notebookTransfer([{ ...raw, lemma: word.lemma }])).toEqual({
      version: 1,
      entries: [word],
    });
    expect(
      parseNotebook({
        version: 1,
        entries: [{ ...word, href: "/not-allowed", user: { favorite: false } }],
      }),
    ).toEqual({ entries: [word], invalid: 0 });
  });
  it("rejects malformed or unknown formats", () => {
    for (const raw of [
      null,
      [],
      { version: 2, entries: [] },
      { version: 1, entries: {} },
      { version: 1, entries: Array(32769) },
    ])
      expect(() => parseNotebook(raw)).toThrow();
  });
  it("skips invalid rows and respects Unicode, field sizes and timestamps", () => {
    const ok = { ...word, sentence: "😀".repeat(200) };
    const empty = { ...word, sentence: "" };
    const broken = [
      { id: "__proto__" },
      { language: "fr" },
      { savedAt: -1 },
      { meaning: "  " },
      { lemma: "a".repeat(141) },
      { partOfSpeech: "script" },
      { sentence: "😀".repeat(201) },
    ];
    const batch = parseNotebook({
      version: 1,
      entries: [ok, ...broken.map((p) => ({ ...word, ...p })), null, empty],
    });
    expect(batch).toEqual({ entries: [ok, empty], invalid: 8 });
  });
  it("compares both web collections, collapses duplicates, but preserves distinct senses and languages", () => {
    const german: NotebookEntry = {
      ...word,
      language: "de",
      lemma: "das Haus",
      meaning: "房子",
    };
    const others: NotebookEntry[] = [
      { ...word, meaning: "发行版" },
      { ...word, partOfSpeech: "verb" },
      { ...word, language: "de" },
    ];
    const plan = planNotebookImport(
      {
        entries: [word, german, ...others, { ...others[0], lemma: "release" }],
        invalid: 1,
      },
      [{ ...word, lemma: "  release " }],
      [{ ...german, lemma: "Haus" }],
    );
    expect(plan).toEqual({ additions: others, duplicates: 3, invalid: 1 });
  });
});

describe("two-way notebook additions", () => {
  const empty = { entries: [], invalid: 0 };
  it("only sends explicitly saved favorites and keeps user state on overlap", () => {
    const active = favorite();
    const unstarred = favorite({ user: { ...active.user!, favorite: false } });
    const before = structuredClone(unstarred);
    const sample = favorite({
      id: "sample-phrase",
      lemma: "Release",
      partOfSpeech: "verb",
    });
    const incoming = { ...word, lemma: "Deployment", meaning: "部署" };
    const result = planNotebookSync(
      { entries: [word, incoming], invalid: 0 },
      [unstarred, favorite({ user: null, lemma: "Never saved" })],
      [sample, favorite({ ...sample, id: "sample-other", lemma: "release" })],
    );
    expect(result.additions).toEqual([incoming]);
    expect(result.duplicates).toBe(1);
    expect(result.outgoing).toEqual([
      {
        ...word,
        id: "0".repeat(32),
        partOfSpeech: "verb",
        sentence: "",
        form: word.lemma,
      },
    ]);
    expect(result.skipped).toBe(0);
    expect(unstarred).toEqual(before);
    expect(planNotebookSync(empty, [unstarred], []).outgoing).toEqual([]);
  });
  it("uses the same German article convention in both directions and converges after a round trip", () => {
    const remote: NotebookEntry = {
      ...word,
      language: "de",
      lemma: "das Haus",
      meaning: "房子",
    };
    const house = favorite({ language: "de", lemma: "Haus", meaning: "房子" });
    const local = [house, favorite(), favorite({ meaning: "发行版" })];
    const plan = planNotebookSync({ entries: [remote], invalid: 0 }, local, []);
    expect(plan.additions).toEqual([]);
    expect(plan.outgoing.map((w) => w.meaning)).toEqual(["发布", "发行版"]);
    const merged = parseNotebook(notebookTransfer([remote, ...plan.outgoing]));
    expect(planNotebookSync(merged, local, [])).toMatchObject({
      outgoing: [],
      additions: [],
      duplicates: 3,
      skipped: 0,
    });
  });
  it("shares at most one clipped and redacted example only after opt-in", () => {
    const source = favorite();
    source.appearances[0].sentence =
      "😀".repeat(225) +
      " releases at https://private.invalid/a and email me@example.com.";
    const [entry] = planNotebookSync(empty, [source], [], true).outgoing;
    expect(entry.sentence).toContain(word.form);
    expect(Array.from(entry.sentence).length).toBeLessThanOrEqual(200);
    expect(entry.sentence.isWellFormed()).toBe(true);
    expect(JSON.stringify(entry)).not.toMatch(
      /web-only|private|example|https|@|reviewCount|dueAt/i,
    );
    source.appearances[0].sentence = "Authorization: Bearer synthetic-fixture";
    expect(
      planNotebookSync(empty, [source], [], true).outgoing[0],
    ).toMatchObject({
      sentence: "",
      form: word.lemma,
    });
  });
  it("skips unsafe labels and invalid rows without counting duplicates as errors", () => {
    const unsafe = favorite({ meaning: "https://private.invalid/token" });
    const bad = [
      favorite({ language: "fr" }),
      favorite({ partOfSpeech: "invalid" }),
      favorite({ lemma: "apiKey = synthetic-fixture" }),
      favorite({ meaning: "EXAMPLE_API_KEY=synthetic-fixture" }),
      unsafe,
      unsafe,
    ];
    const result = planNotebookSync(empty, bad, []);
    expect(result.outgoing).toEqual([]);
    expect(result.skipped).toBe(5);
  });
  it("limits the outgoing transfer by encoded bytes and counts omitted favorites", () => {
    const bulk = Array.from({ length: 4200 }, (_, i) =>
      favorite({ lemma: "entry " + i, meaning: "义".repeat(290) }),
    );
    const result = planNotebookSync(empty, bulk, []);
    expect(result.skipped).toBeGreaterThan(0);
    expect(result.outgoing.length + result.skipped).toBe(bulk.length);
    expect(
      new TextEncoder().encode(
        JSON.stringify(notebookTransfer(result.outgoing)),
      ).length,
    ).toBeLessThanOrEqual(NOTEBOOK_LIMIT);
  });
});
