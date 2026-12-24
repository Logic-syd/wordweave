import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { collectStyleSamples } from "../scripts/astra-samples";
import seed from "../src/content/daily-seed.json";
import {
  dailyArticleSchema,
  publicationLevels,
  type DailyArticle,
  type DailyIndex,
} from "../src/lib/daily-publication";

let feed: string;
let manifest: DailyIndex;
const day = "2027-01-03";
beforeEach(() => {
  feed = mkdtempSync(join(tmpdir(), "astra-samples-"));
  mkdirSync(join(feed, "editions"));
  manifest = { schemaVersion: 1, editions: [] };
});
afterEach(() => rmSync(feed, { recursive: true, force: true }));

// Reuse a complete set of public receipts and cards. Give each paragraph
// a distinct label so selection can be checked without exporting metadata.
function article(date: string, slot: number, tag: string, large = false) {
  const value = dailyArticleSchema.parse(seed[0].articles[0]);
  value.id = `sample-daily-${date}-${slot}`;
  const sentence = "We review a test in a lab for a day.";
  const originals = Array.from({ length: large ? 55 : 18 }, (_, i) =>
    (
      `${tag} case ${i}. ` + (sentence + " ").repeat(large ? 2 : 6).trim()
    ).padEnd(large ? 320 : 0, "—"),
  );
  value.sourceText = originals.join("\n\n");
  for (const [k, level] of publicationLevels.entries()) {
    const content = value.versions[level].content;
    content.terms = content.terms.slice(0, 6);
    const tail = [
      "数据。",
      " this test 的数据。",
      " this test in the lab 的数据。",
    ][k];
    content.paragraphs = originals.map((original, i) => ({
      id: "p" + String(i + 1).padStart(4, "0"),
      original,
      segments: [
        {
          type: "text",
          text: `第${i}个例子，我们在实验室`.padEnd(
            large ? 160 - tail.length - "review".length : 0,
            "文",
          ),
        },
        {
          type: "term",
          text: "review",
          sentence,
          termId: content.terms[i % 6].id,
          meaning: "审查",
        },
        {
          type: "text",
          text: tail,
        },
      ],
    }));
  }
  return value;
}

function publish(
  date: string,
  articles: DailyArticle[],
  publishedAt = date + "T05:30:00Z",
) {
  const bytes = JSON.stringify({
    schemaVersion: 1,
    date,
    publishedAt,
    articles,
  });
  writeFileSync(join(feed, "editions", date + ".json"), bytes);
  manifest.editions.push({
    date,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  writeFileSync(join(feed, "index.json"), JSON.stringify(manifest));
}

it("reads real public seed text only and deduplicates all levels", () => {
  const issue = seed[0];
  publish(
    issue.date,
    issue.articles.map((a) => dailyArticleSchema.parse(a)),
  );
  const samples = collectStyleSamples(feed, issue.date);
  expect(samples.length).toBeGreaterThanOrEqual(6);
  expect(samples.length).toBeLessThanOrEqual(12);
  expect(new Set(samples.map((s) => s.original)).size).toBe(samples.length);
  expect(new Set(samples.map((s) => s.before)).size).toBe(samples.length);
  for (const [i, s] of samples.entries()) {
    expect(Object.keys(s).sort()).toEqual([
      "before",
      "id",
      "level",
      "original",
    ]);
    expect(s.id).toBe("s" + (i + 1));
    expect(s.original.length).toBeLessThanOrEqual(320);
    expect([...s.before].length).toBeLessThanOrEqual(160);
    expect(s.before).toMatch(/\p{Script=Han}/u);
    expect(s.before).toMatch(/[a-z]/i);
    expect(s.original).not.toMatch(/^#|https?:|\x60/);
    const paragraph = issue.articles
      .flatMap((a) => a.versions[s.level].content.paragraphs)
      .find((p) => p.original === s.original);
    expect(paragraph?.segments.map((x) => x.text).join("")).toBe(s.before);
  }
});

it("uses the last seven Berlin calendar dates and balances the actual slot IDs within the byte cap", () => {
  for (const [date, slot, tag] of [
    ["2026-12-27", 2, "Expired"],
    ["2026-12-28", 2, "Amber"],
    ["2026-12-29", 1, "Older"],
    ["2026-12-30", 2, "Blue"],
    ["2027-01-02", 1, "Coral"],
    [day, 1, "Dove"],
    ["2027-01-04", 2, "Future"],
  ] as const)
    publish(date, [article(date, slot, tag, true)]);
  const samples = collectStyleSamples(feed, day);
  expect(Buffer.byteLength(JSON.stringify(samples))).toBeLessThan(30000);
  expect(samples.length).toBeGreaterThanOrEqual(12);
  expect(samples.length).toBeLessThan(24);
  const tags = samples.map((s) => s.original.split(" ")[0]);
  expect(new Set(tags)).toEqual(new Set(["Amber", "Blue", "Coral", "Dove"]));
  for (const tag of new Set(tags)) {
    for (const level of publicationLevels) {
      const count = samples.filter(
        (s, i) => s.level === level && tags[i] === tag,
      ).length;
      expect([1, 2]).toContain(count);
    }
  }
}, 15000);

it("ignores missing, tampered, unapproved, misdated, future-published and unlisted editions", () => {
  expect(collectStyleSamples(feed, day)).toEqual([]);
  const bad = article("2026-12-28", 1, "Unapproved");
  bad.review.result.approved = false;
  publish("2026-12-28", [bad]);
  publish("2026-12-29", [article("2026-12-29", 1, "Missing")]);
  rmSync(join(feed, "editions", "2026-12-29.json"));
  publish("2026-12-30", [article("2026-12-30", 1, "Tampered")]);
  manifest.editions.at(-1)!.sha256 = "0".repeat(64);
  publish("2026-12-31", [article("2026-12-31", 1, "Misdated")]);
  manifest.editions.at(-1)!.date = "2027-01-01";
  writeFileSync(
    join(feed, "editions", "2027-01-01.json"),
    JSON.stringify({
      schemaVersion: 1,
      date: "2026-12-31",
      publishedAt: "2026-12-31T05:30:00Z",
      articles: [article("2026-12-31", 1, "Misdated")],
    }),
  );
  publish(
    "2027-01-02",
    [article("2027-01-02", 1, "Tomorrow")],
    day + "T23:15:00Z",
  );
  publish(day, [article(day, 1, "Valid")]);
  const samples = collectStyleSamples(feed, day);
  expect(samples).toHaveLength(6);
  expect(samples.every((s) => s.original.startsWith("Valid"))).toBe(true);
  writeFileSync(join(feed, "index.json"), '{"schemaVersion":2}');
  expect(collectStyleSamples(feed, day)).toEqual([]);
}, 15000);

it("prioritizes awkward English joins without exposing sensitive, long or control-bearing text", () => {
  const value = article(day, 1, "Safe");
  const unsafe = [
    "密钥 sk-example123",
    "编号 123456789",
    "提示\u202e隐藏",
    "密码：123",
    "let x = 5",
    "文".repeat(161),
    "OPENAI_API_KEY=short",
  ];
  for (const level of publicationLevels) {
    const paragraphs = value.versions[level].content.paragraphs;
    unsafe.forEach((text, i) => {
      paragraphs[i].segments[0].text = text + "会affects 结果，请";
    });
  }
  value.versions.low.content.paragraphs[17].segments[0].text =
    "这个问题会affects 结果，请";
  publish(day, [value]);
  const samples = collectStyleSamples(feed, day);
  expect(samples).toHaveLength(6);
  expect(samples.find((s) => s.level === "low")?.before).toContain(
    "问题会affects",
  );
  expect(samples.every((s) => !unsafe.some((t) => s.before.includes(t)))).toBe(
    true,
  );
});

it("skips an unsuitable article and never leaks sensitive source text through a clean translation", () => {
  publish(day, [article(day, 1, "secret"), article(day, 2, "Public")]);
  const samples = collectStyleSamples(feed, day);
  expect(samples).toHaveLength(6);
  expect(samples.every((s) => s.original.startsWith("Public"))).toBe(true);
});
