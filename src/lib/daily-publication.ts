import { z } from "zod";
import {
  dailyRetentionPolicy,
  hasDistinctDailyRetention,
} from "./daily-retention";
import { generationSchema, type Generation, type Settings } from "./schemas";
import {
  assertNoGeneratedMarkup,
  englishProseWordCount,
  isLiteral,
  parseSource,
  sourceContainsSentence,
} from "./markdown";

export const publicationDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const n = Date.parse(`${value}T00:00:00Z`);
    return (
      Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === value
    );
  });
export const publicationLevels = ["low", "medium", "high"] as const;
export const dailySampleId = z
  .string()
  .regex(/^sample-daily-\d{4}-\d{2}-\d{2}-[12]$/);
const receiptSchema = z.object({
  provider: z.enum(["deepseek", "openai"]),
  model: z.string().min(1).max(120),
  completedAt: z.iso.datetime(),
  completionIds: z.array(z.string().regex(/\S/).max(200)).min(1).max(50),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
});
export const editorialReviewSchema = z.object({
  approved: z.boolean(),
  fidelity: z.number().min(0).max(5),
  naturalness: z.number().min(0).max(5),
  learningValue: z.number().min(0).max(5),
  issues: z.array(z.string().max(800)).max(12),
});
const processedVersion = z.object({
  content: generationSchema,
  processing: receiptSchema,
});
export const attributionSchema = z.object({
  url: z
    .string()
    .regex(
      /^https:\/\/(?:web\.dev\/(?:articles|blog)\/[a-zA-Z0-9_-]+|opensource\.guide\/[a-z0-9-]+\/|ourworldindata\.org\/[a-z0-9-]+)$/,
    ),
  title: z.string().trim().min(1).max(160),
  author: z.string().trim().min(1).max(500),
  license: z.literal("CC BY 4.0"),
  publishedAt: publicationDate.optional(),
  updatedAt: publicationDate.optional(),
});
export type Attribution = z.infer<typeof attributionSchema>;

export const dailyArticleSchema = z.object({
  id: dailySampleId,
  title: z.string().min(1).max(120),
  topic: z.string().min(1).max(160),
  sourceText: z.string().min(1000).max(22000),
  references: z
    .array(z.url().refine((url) => url.startsWith("https://")))
    .min(1)
    .max(4),
  attribution: attributionSchema.optional(),
  sourceProcessing: z.union([
    receiptSchema,
    z.object({
      provider: z.literal("open-license"),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ]),
  versions: z.object({
    low: processedVersion,
    medium: processedVersion,
    high: processedVersion,
  }),
  review: z.object({
    result: editorialReviewSchema,
    processing: receiptSchema,
  }),
});
export const dailyEditionSchema = z.object({
  schemaVersion: z.literal(1),
  date: publicationDate,
  publishedAt: z.iso.datetime(),
  // Approved articles may arrive independently; scheduled jobs still aim for two.
  articles: z.array(dailyArticleSchema).min(1).max(2),
});
export type DailyEdition = z.infer<typeof dailyEditionSchema>;
export type DailyArticle = DailyEdition["articles"][number];
export const dailyIndexSchema = z.object({
  schemaVersion: z.literal(1),
  editions: z
    .array(
      z.object({
        date: publicationDate,
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .max(4000),
});
export type DailyIndex = z.infer<typeof dailyIndexSchema>;
export const DAILY_FEED =
  "https://raw.githubusercontent.com/Logic-syd/wordweave/daily-content";
export const MAX_EDITION_BYTES = 3 * 1024 * 1024;

/** Caller selects prose blocks. Count segment boundaries exactly as in the
 * published version, even when a term is adjacent to another English word. */
export function learningParagraphWords(row: Generation["paragraphs"][number]) {
  return (
    row.segments
      .map((s) => s.text)
      .join(" ")
      .match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)?.length ?? 0
  );
}

export function learningEnglishWords(content: Generation, sourceText: string) {
  const prose = new Set(
    parseSource(sourceText)
      .filter((block) =>
        ["paragraph", "list", "blockquote"].includes(block.kind),
      )
      .map((block) => block.id),
  );
  return content.paragraphs.reduce(
    (total, p) => total + (prose.has(p.id) ? learningParagraphWords(p) : 0),
    0,
  );
}

/** A repair must pass the same structural checks before it can be checkpointed. */
export function validateDailyLearningVersion(
  content: Generation,
  sourceText: string,
) {
  const blocks = parseSource(sourceText);
  if (content.paragraphs.length !== blocks.length)
    throw new Error("Daily paragraph correspondence is incomplete.");
  const terms = new Map(content.terms.map((t) => [t.id, t]));
  if (terms.size !== content.terms.length)
    throw new Error("Daily expression IDs must be unique.");
  const used = new Set<string>();
  content.paragraphs.forEach((p, index) => {
    const block = blocks[index];
    if (
      p.id !== block.id ||
      p.original !== block.original ||
      p.translationStatus === "refused"
    )
      throw new Error("Daily translation is incomplete or misaligned.");
    const text = p.segments.map((s) => s.text).join("");
    if (!text.trim()) throw new Error("A daily paragraph cannot be empty.");
    if (isLiteral(block)) {
      if (text !== block.original)
        throw new Error("Daily literal content was changed.");
    } else {
      let unprotected = text;
      for (const literal of new Set(Object.values(block.protected))) {
        if (text.split(literal).length !== block.original.split(literal).length)
          throw new Error(
            "Daily protected code or links were lost or duplicated.",
          );
        unprotected = unprotected.replaceAll(literal, "");
      }
      assertNoGeneratedMarkup(unprotected);
      const renderedBlocks = parseSource(text);
      if (renderedBlocks.length !== 1 || renderedBlocks[0].kind !== block.kind)
        throw new Error("Daily Markdown block structure changed.");
      if (
        block.kind !== "heading" &&
        /[a-z]{15}/i.test(block.original.replace(/\s/g, "")) &&
        !/\p{Script=Han}/u.test(
          p.segments
            .filter((s) => s.type === "text")
            .map((s) => s.text)
            .join(""),
        )
      )
        throw new Error(
          `Daily learning paragraphs need a real Chinese translation. Paragraph ${p.id} must contain substantive Chinese in text segments, not only English or word-card glosses.`,
        );
    }
    for (const s of p.segments)
      if (s.type === "term") {
        if (
          !terms.has(s.termId) ||
          !sourceContainsSentence(block.original, s.sentence) ||
          !sourceContainsSentence(
            s.sentence.toLowerCase(),
            s.text.toLowerCase(),
          )
        )
          throw new Error(
            "Daily word cards do not match their original sentence.",
          );
        used.add(s.termId);
      }
  });
  if (used.size < dailyRetentionPolicy.minimumCards || used.size !== terms.size)
    throw new Error(
      "Daily expressions must appear in the article; at least six are required.",
    );
  return learningEnglishWords(content, sourceText);
}

/** Validate the restored, public artifact again, both before publishing and after fetching. */
export function validateDailyArticle(value: unknown): DailyArticle {
  const article = dailyArticleSchema.parse(value);
  if (
    (article.sourceProcessing.provider === "open-license") !==
      !!article.attribution ||
    (article.attribution && article.references[0] !== article.attribution.url)
  )
    throw new Error(
      "Licensed daily reading requires its own attribution and source link.",
    );
  const blocks = parseSource(article.sourceText);
  const words = englishProseWordCount(blocks);
  if (words < 1000 || words > 1800)
    throw new Error(
      "Daily originals must contain 1,000–1,800 English prose words.",
    );
  if (blocks.length < 8 || blocks.length > 60)
    throw new Error("Daily article structure is incomplete.");
  const counts = publicationLevels.map((level) =>
    validateDailyLearningVersion(
      article.versions[level].content,
      article.sourceText,
    ),
  );
  if (!hasDistinctDailyRetention(counts))
    throw new Error(
      "English retention must increase meaningfully across the three versions.",
    );
  const review = article.review.result;
  if (
    !review.approved ||
    Math.min(review.fidelity, review.naturalness, review.learningValue) < 4 ||
    review.issues.length
  )
    throw new Error("The independent model editorial review did not pass.");
  return article;
}

export function validateDailyEdition(value: unknown): DailyEdition {
  const edition = dailyEditionSchema.parse(value);
  const ids = new Set<string>();
  edition.articles.forEach((article) => {
    if (
      ![1, 2].some(
        (slot) => article.id === `sample-daily-${edition.date}-${slot}`,
      ) ||
      ids.has(article.id)
    )
      throw new Error("Daily article ID does not match its edition.");
    ids.add(article.id);
    validateDailyArticle(article);
  });
  if (
    edition.articles.length === 2 &&
    edition.articles[0].sourceText === edition.articles[1].sourceText
  )
    throw new Error("The two daily articles must be different.");
  return edition;
}

/** A partial day may gain its other article. Already published content and
 * its permanent IDs/timestamp must remain byte-for-byte identical as JSON. */
export function validateDailyAppend(
  previous: DailyEdition,
  value: unknown,
): DailyEdition {
  const next = validateDailyEdition(value);
  if (
    next.date !== previous.date ||
    next.publishedAt !== previous.publishedAt ||
    next.articles.length < previous.articles.length ||
    previous.articles.some(
      (article, i) =>
        JSON.stringify(article) !== JSON.stringify(next.articles[i]),
    )
  )
    throw new Error(
      "Published daily articles are immutable and cannot be silently replaced; only append a new approved article.",
    );
  return next;
}

export function publicationDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return ["year", "month", "day"]
    .map((type) => parts.find((p) => p.type === type)!.value)
    .join("-");
}
export function dayFromDailyId(id: string) {
  return dailySampleId.safeParse(id).success ? id.slice(13, 23) : null;
}
export function retentionSettings(retention: Settings["retention"]): Settings {
  return {
    retention,
    level: "A2",
    minutes: "5-8",
    newWordCount: 8,
    topic: "技术英语",
    requestedWords: "",
    reviewOnly: false,
  };
}
