import { beforeAll, expect, it } from "vitest";
import { toPublicArticleV2 } from "../scripts/daily-public-v2";
import seed from "../src/content/daily-seed.json";
import {
  assertDailyAppend,
  validateDailyEdition,
} from "../src/lib/daily-publication";
import {
  publicContentHashV2,
  validateDailyArticleV2,
  validatePublicEdition,
  type DailyArticleV2,
  type DailyEditionV2,
} from "../src/lib/daily-publication-v2";
import {
  getPublishedSample,
  registerPublicEdition,
} from "../src/lib/published-catalog";
import { V2_LEVELS } from "../src/lib/daily-v2";
import {
  makeEditionV2,
  reviewedFixtureV2,
} from "./fixtures/daily-publication-v2";

const day = "2026-12-10";
let edition: DailyEditionV2;
beforeAll(async () => {
  edition = await makeEditionV2(day, 2);
}, 20000);

it("accepts each historical V1 issue and does not apply the new counter to it", async () => {
  for (const old of seed)
    expect(await validatePublicEdition(old)).toEqual(validateDailyEdition(old));
  expect(() => validateDailyEdition(edition)).toThrow();
  for (const schemaVersion of [undefined, 0, "2", 3])
    await expect(
      validatePublicEdition({ ...edition, schemaVersion }),
    ).rejects.toThrow();
});

it("projects only reviewed material, binds the approval and removes private draft data", async () => {
  const { input, metadata } = await reviewedFixtureV2(day);
  const a = edition.articles[0];
  expect(a.review.fingerprint).toBe(input.fingerprint);
  for (const field of [
    "source",
    "base",
    "pool",
    "poolHash",
    "excludedOccurrenceIds",
    "revisions",
  ])
    expect(a).not.toHaveProperty(field);
  expect(JSON.stringify(a)).not.toContain("chineseAnchor");
  expect(a.versions.medium).toMatchObject({
    learningWords: 171,
    cardCount: 10,
    targetDeviation: 1,
  });
  await expect(
    toPublicArticleV2(
      { ...input, review: { ...input.review, approved: false } },
      metadata,
    ),
  ).rejects.toThrow();
  await expect(
    toPublicArticleV2(input, {
      ...metadata,
      sourceText: metadata.sourceText + " more",
    }),
  ).rejects.toThrow(/changed after review/);
  input.versions.high.cards[0].explanation = "未经审核的修改";
  await expect(toPublicArticleV2(input, metadata)).rejects.toThrow(
    /changed after review/,
  );
});

it("keeps the same English budget when a level has fewer than six eligible cards", async () => {
  const article = structuredClone(edition.articles[0]);
  const low = article.versions.low;
  const last = low.cards.pop()!;
  article.plan.levels.low.cardOccurrenceIds.pop();
  low.cardCount--;
  for (const p of low.paragraphs)
    for (const s of p.segments)
      if (s.type === "term" && s.occurrenceId === last.occurrenceId)
        s.type = "expression";
  article.review.contentHash = await publicContentHashV2(article);
  const checked = await validateDailyArticleV2(article);
  expect(checked.versions.low).toMatchObject({
    learningWords: 59,
    cardCount: 5,
  });
});

function expression(a: DailyArticleV2) {
  const found = a.versions.low.paragraphs
    .flatMap((p) => p.segments)
    .find((s) => s.type === "expression");
  if (!found || found.type === "text")
    throw Error("Fixture must have a non-card expression.");
  return found;
}

const changes: [string, (a: DailyArticleV2) => void, RegExp?][] = [
  ["unknown policy", (a) => Object.assign(a, { policyVersion: "unknown" })],
  [
    "unknown counter",
    (a) => Object.assign(a.versions.low, { counterVersion: "unknown" }),
  ],
  ["missing base", (a) => (a.plan.baseHash = null), /base/],
  ["source replaced", (a) => (a.sourceText += " text"), /source/],
  ["missing source receipt", (a) => (a.sourceProcessing.completionIds = [])],
  [
    "missing translation receipt",
    (a) => (a.versions.low.processing.completionIds = []),
  ],
  ["missing review receipt", (a) => (a.review.processing.completionIds = [])],
  ["review score", (a) => (a.review.result.score = 3)],
  ["private field", (a) => Object.assign(a, { candidates: [] })],
  ["source offsets", (a) => expression(a).sourceRange.end++, /plan or source/],
  [
    "wrong sentence",
    (a) => (expression(a).sourceSentenceId = "v2_sentence_p9999_0"),
    /source sentence/,
  ],
  ["wrong surface", (a) => (expression(a).text += "x"), /exact source range/],
  ["unplanned card", (a) => (expression(a).type = "term"), /plan/],
  [
    "unplanned plain English",
    (a) => {
      const p = a.versions.low.paragraphs[1];
      p.segments.push({ type: "text", text: " uncounted" });
      p.text += " uncounted";
    },
    /remaining English/,
  ],
  ["dictionary omission", (a) => a.entities.shift(), /entity ranges/],
  [
    "false declaration",
    (a) => a.entities.find((e) => e.origin === "declared")!.end++,
    /entity/,
  ],
  [
    "invented example",
    (a) => (a.versions.low.cards[0].example += " more"),
    /card/,
  ],
  ["wrong lemma", (a) => (a.versions.low.cards[0].lemma = "other"), /card/],
  [
    "refusal",
    (a) => (a.versions.low.cards[0].explanation = "我不能提供这些内容"),
  ],
  [
    "duplicate card",
    (a) => (a.versions.low.cards[1] = a.versions.low.cards[0]),
    /cards/,
  ],
  ["word count", (a) => a.versions.low.learningWords++, /counts/],
  ["card count", (a) => a.versions.low.cardCount++, /cards/],
  ["deviation", (a) => a.versions.low.targetDeviation++, /counts/],
  ["entity exclusions", (a) => a.versions.low.excludedEntityWords++, /counts/],
  ["paragraph credit", (a) => (a.versions.low.byParagraph.p0001 = 1), /counts/],
  [
    "missing planned expression",
    (a) => a.plan.levels.low.selectedOccurrenceIds.pop(),
  ],
  [
    "review no longer matches",
    (a) => (a.versions.low.cards[0].meaning = "另一种释义"),
    /reviewed projection/,
  ],
];
it.each(changes)(
  "rejects an invalid V2 article — %s",
  async (_, mutate, pattern) => {
    const a = structuredClone(edition.articles[0]);
    mutate(a);
    await expect(validateDailyArticleV2(a)).rejects.toThrow(pattern);
  },
);

it("validates the whole issue before registration, exposes plain expressions and only appends", async () => {
  const [a, b] = edition.articles;
  const bad = structuredClone(edition);
  bad.articles[1].versions.low.targetDeviation++;
  await expect(registerPublicEdition(bad)).rejects.toThrow(/counts/);
  expect(getPublishedSample(a.id)).toBeNull();
  const first = { ...edition, articles: [a] };
  await registerPublicEdition(first);
  const stored = getPublishedSample(a.id)!;
  expect(getPublishedSample(b.id)).toBeNull();
  const v1 = validateDailyEdition(seed[0]);
  expect(() =>
    assertDailyAppend(first, {
      ...v1,
      date: day,
      publishedAt: first.publishedAt,
    }),
  ).toThrow(/immutable/);
  for (const invalid of [
    { ...edition, publishedAt: day + "T05:00:00.000Z" },
    { ...edition, articles: [b, a] },
    { ...edition, articles: [{ ...a, title: "changed" }, b] },
  ])
    expect(() => assertDailyAppend(first, invalid)).toThrow(/immutable/);
  expect(() => assertDailyAppend(edition, first)).toThrow(/immutable/);
  await expect(
    validatePublicEdition({ ...edition, articles: [a, a] }),
  ).rejects.toThrow(/ID/);
  await expect(
    validatePublicEdition({ ...edition, articles: [a, { ...a, id: b.id }] }),
  ).rejects.toThrow(/different/);
  await registerPublicEdition(edition);
  expect(getPublishedSample(a.id)).toEqual(stored);
  expect(getPublishedSample(b.id)?.title).toBe(b.title);
  for (const level of V2_LEVELS) {
    const reader = getPublishedSample(a.id, level)!.version!;
    const raw = a.versions[level];
    expect(reader.occurrences).toHaveLength(raw.cardCount);
    expect(
      reader.paragraphs.map((p) => p.segments.map((s) => s.text).join("")),
    ).toEqual(raw.paragraphs.map((p) => p.text));
    expect(
      reader.paragraphs
        .flatMap((p) => p.segments)
        .filter((s) => s.type === "term"),
    ).toHaveLength(raw.cardCount);
  }
  expect(stored.version!.paragraphs[1].segments).toContainEqual({
    type: "text",
    text: "support engineer",
  });
}, 20000);
