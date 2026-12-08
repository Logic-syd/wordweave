import { expect, it } from "vitest";
import seed from "../src/content/daily-seed.json";
import type { DailyArticle } from "../src/lib/daily-publication";
import { validateDailyArticle } from "../src/lib/daily-publication";
import {
  applyDailyEditorialCorrections,
  dailyVersionsFingerprint,
} from "../scripts/daily-editorial";

it("allows semantic editing before density repair but never publishes indistinguishable levels", () => {
  const article = structuredClone(seed[0].articles[0]) as DailyArticle;
  article.versions.high = structuredClone(article.versions.medium);
  const paragraph = article.versions.medium.content.paragraphs.find((p) =>
    p.segments.some((s) => s.type === "text" && s.text.includes("，")),
  )!;
  const index = paragraph.segments.findIndex(
    (s) => s.type === "text" && s.text.includes("，"),
  );
  const before = paragraph.segments[index].text;
  const records = [
    {
      date: "2026-12-08",
      slot: 2,
      expectedFingerprint: dailyVersionsFingerprint(
        article.sourceText,
        article.versions,
      ),
      reason: "Semantic patch before the independently required density repair",
      edits: [
        {
          level: "medium",
          paragraphId: paragraph.id,
          segmentIndex: index,
          before,
          after: before.replace("，", "；"),
        },
      ],
    },
  ];
  const fixed = applyDailyEditorialCorrections(
    "2026-12-08",
    2,
    article.sourceText,
    article.versions,
    records,
  );
  expect(
    fixed.medium.content.paragraphs.find((p) => p.id === paragraph.id)!
      .segments[index].text,
  ).toBe(before.replace("，", "；"));
  expect(() => validateDailyArticle({ ...article, versions: fixed })).toThrow(
    "retention",
  );
});

it("binds documented edits to exact drafts and invalidates their previous review fingerprint", () => {
  const article = structuredClone(seed[0].articles[0]) as DailyArticle;
  const before = structuredClone(article.versions);
  const paragraph = article.versions.high.content.paragraphs.find((p) =>
    p.segments.some((s) => s.type === "text" && s.text.includes("，")),
  )!;
  const index = paragraph.segments.findIndex(
    (s) => s.type === "text" && s.text.includes("，"),
  );
  const text = paragraph.segments[index].text;
  const fingerprint = dailyVersionsFingerprint(
    article.sourceText,
    article.versions,
  );
  const edits = [
    {
      date: "2026-12-01",
      slot: 2,
      expectedFingerprint: fingerprint,
      reason: "Fixture editorial correction",
      edits: [
        {
          level: "high",
          paragraphId: paragraph.id,
          segmentIndex: index,
          before: text,
          after: text.replace("，", "；"),
        },
      ],
    },
  ];
  const fixed = applyDailyEditorialCorrections(
    "2026-12-01",
    2,
    article.sourceText,
    article.versions,
    edits,
  );
  expect(article.versions).toEqual(before);
  expect(dailyVersionsFingerprint(article.sourceText, fixed)).not.toBe(
    fingerprint,
  );
  expect(fixed.high.content.terms).toEqual(before.high.content.terms);
  expect(fixed.high.content.paragraphs.map((p) => p.original)).toEqual(
    before.high.content.paragraphs.map((p) => p.original),
  );
  expect(
    applyDailyEditorialCorrections(
      "2026-12-02",
      2,
      article.sourceText,
      article.versions,
      edits,
    ),
  ).toBe(article.versions);
  expect(
    applyDailyEditorialCorrections(
      "2026-12-01",
      1,
      article.sourceText,
      article.versions,
      edits,
    ),
  ).toBe(article.versions);
  expect(
    applyDailyEditorialCorrections(
      "2026-12-01",
      2,
      article.sourceText,
      fixed,
      edits,
    ),
  ).toBe(fixed);
  edits[0].edits[0].before = "A different draft";
  expect(() =>
    applyDailyEditorialCorrections(
      "2026-12-01",
      2,
      article.sourceText,
      article.versions,
      edits,
    ),
  ).toThrow("exact text segment");
});

it("lets an exact human correction translate an unsuitable term back to Chinese without preserving an unused card or approval", () => {
  const article = structuredClone(seed[0].articles[0]) as DailyArticle;
  const p = article.versions.high.content.paragraphs.find((p) =>
    p.segments.some(
      (s) => s.type === "term" && s.text.split(/\s+/).length === 1,
    ),
  )!;
  const index = p.segments.findIndex(
    (s) => s.type === "term" && s.text.split(/\s+/).length === 1,
  );
  const segment = p.segments[index];
  if (segment.type !== "term") throw new Error("Fixture requires a term");
  const fingerprint = dailyVersionsFingerprint(
    article.sourceText,
    article.versions,
  );
  const fixed = applyDailyEditorialCorrections(
    "2026-12-06",
    2,
    article.sourceText,
    article.versions,
    [
      {
        date: "2026-12-06",
        slot: 2,
        expectedFingerprint: fingerprint,
        reason: "Exact fixture correction; still needs new model review",
        edits: [
          {
            level: "high",
            paragraphId: p.id,
            segmentIndex: index,
            before: segment.text,
            after: segment.meaning,
          },
        ],
      },
    ],
  );
  expect(
    fixed.high.content.paragraphs.find((x) => x.id === p.id)!.segments[index],
  ).toEqual({ type: "text", text: segment.meaning });
  expect(dailyVersionsFingerprint(article.sourceText, fixed)).not.toBe(
    fingerprint,
  );
  expect(
    article.versions.high.content.paragraphs.find((x) => x.id === p.id)!
      .segments[index].type,
  ).toBe("term");
  const used = new Set(
    fixed.high.content.paragraphs.flatMap((p) =>
      p.segments.flatMap((s) => (s.type === "term" ? [s.termId] : [])),
    ),
  );
  expect(fixed.high.content.terms.every((t) => used.has(t.id))).toBe(true);
});
