import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  dailyIndexSchema,
  MAX_EDITION_BYTES,
  publicationDate,
  publicationDay,
  publicationLevels,
  validateDailyEdition,
  type DailyArticle,
} from "../src/lib/daily-publication";
import { parseSource } from "../src/lib/markdown";

export type StyleSample = {
  id: string;
  level: "low" | "medium" | "high";
  original: string;
  before: string;
};
type Passage = Omit<StyleSample, "id">;

// Only the public manifest and the exact files it authenticates are eligible.
// In particular, never fall back to drafts, reserves, journals or local logs.
function readPublicFile(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_EDITION_BYTES)
    throw new Error("Invalid publication file.");
  return readFileSync(path);
}

function recentArticles(feed: string, day: string) {
  const slots: DailyArticle[][] = [[], []];
  const index = dailyIndexSchema.parse(
    JSON.parse(readPublicFile(join(feed, "index.json")).toString("utf8")),
  );
  const directory = join(feed, "editions");
  if (!lstatSync(directory).isDirectory()) return slots;
  const first = new Date(publicationDate.parse(day) + "T00:00:00Z");
  first.setUTCDate(first.getUTCDate() - 6);
  const start = first.toISOString().slice(0, 10);
  const dates = new Map<string, string>();
  for (const { date, sha256 } of index.editions) {
    if (date >= start && date <= day)
      dates.set(date, dates.has(date) ? "" : sha256);
  }
  for (const date of [...dates.keys()].sort().reverse()) {
    try {
      const bytes = readPublicFile(join(directory, date + ".json"));
      if (createHash("sha256").update(bytes).digest("hex") !== dates.get(date))
        continue;
      const edition = validateDailyEdition(JSON.parse(bytes.toString("utf8")));
      if (
        edition.date !== date ||
        publicationDay(new Date(edition.publishedAt)) > day
      )
        continue;
      for (const article of edition.articles)
        slots[Number(article.id.at(-1)) - 1].push(article);
    } catch {
      // A broken or missing edition does not disqualify other days.
    }
  }
  return slots;
}

// Discard a whole passage rather than editing the English or the published mix.
const prose =
  /^[\p{Script=Han}\p{Script=Latin}0-9 ,.!?:;‘’“”'，。！？；、：（）()…—–·%％-]+$/u;
const sensitive =
  /api[ _-]?key|password|passphrase|authorization|bearer|secret|access[_ -]?token|private[_ -]?key|credentials?|(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]+|[a-z0-9_-]{24,}|(?:\d[ ().+-]*){8}|密码|密钥|令牌|口令|机密|验证码|身份证/i;
const addressOrCode =
  /\b[a-z0-9-]+\.[a-z]{2,}\b|\b(?:mailto|javascript|data|https?):|\w+\(\)/i;
function plain(text: string) {
  if (!text.trim() || text.length > 320 || !prose.test(text)) return false;
  const normalized = text.normalize("NFKC");
  return !sensitive.test(normalized) && !addressOrCode.test(normalized);
}

function risk(text: string) {
  // Mixed inflections after Chinese modals and doubled connectors are worth
  // checking first. The score is a sampling heuristic, not a quality verdict.
  const awkward =
    /(?:能|会|可以|应该|需要)\s*[a-z]+(?:s|ed|ing)\b|(?:instead of|rather than)\s*而是/i;
  const joins = text.match(/\p{Script=Han}[a-z]|[a-z]\p{Script=Han}/giu);
  return (awkward.test(text) ? 1000 : 0) + (joins?.length ?? 0);
}

function passages(article: DailyArticle) {
  const blocks = parseSource(article.sourceText);
  return publicationLevels
    .map((level) => {
      const choices: Passage[] = [];
      const { paragraphs } = article.versions[level].content;
      for (const [i, paragraph] of paragraphs.entries()) {
        const { kind, original, protected: protectedText } = blocks[i];
        if (
          kind !== "paragraph" ||
          Object.keys(protectedText).length ||
          !/[a-z]{2}/i.test(original) ||
          !plain(original)
        )
          continue;
        const before = paragraph.segments.map((s) => s.text).join("");
        if (
          !plain(before) ||
          [...before].length > 160 ||
          !/\p{Script=Han}/u.test(before) ||
          !/[a-z]{2}/i.test(before)
        )
          continue;
        choices.push({ level, original, before });
      }
      return choices.sort((a, b) => risk(b.before) - risk(a.before));
    })
    .sort(
      (a, b) =>
        a.length - b.length ||
        (a.length ? risk(b[0].before) - risk(a[0].before) : 0),
    );
}

function key(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

export function collectStyleSamples(feed: string, day: string): StyleSample[] {
  let slots: DailyArticle[][];
  try {
    slots = recentArticles(feed, day);
  } catch {
    return [];
  }
  const samples: StyleSample[] = [];
  const seen = new Set<string>();
  function takeOne(choices: Passage[]) {
    for (const choice of choices) {
      const original = key(choice.original),
        before = key(choice.before);
      if (seen.has(original) || seen.has(before)) continue;
      const sample = { id: "s" + (samples.length + 1), ...choice };
      if (Buffer.byteLength(JSON.stringify([...samples, sample])) >= 30000)
        continue;
      samples.push(sample);
      seen.add(original);
      seen.add(before);
      return;
    }
  }

  // Alternate slots, including days that only published slot 2. Give scarce
  // levels and every selected article a first pass before filling second picks.
  const selected: Passage[][][] = [];
  while (selected.length < 4 && slots.some((slot) => slot.length)) {
    for (const slot of slots) {
      while (slot.length && selected.length < 4) {
        const choices = passages(slot.shift()!);
        const previous = samples.length;
        choices.forEach(takeOne);
        if (samples.length > previous) {
          selected.push(choices);
          break;
        }
      }
    }
  }
  for (const choices of selected) choices.forEach(takeOne);
  return samples;
}
