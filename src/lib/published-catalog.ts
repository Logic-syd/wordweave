import seed from "../content/daily-seed.json";
import {
  validateDailyEdition,
  assertDailyAppend,
  publicationLevels,
  retentionSettings,
} from "./daily-publication";
import type { DailyArticleV2, PublicEdition } from "./daily-publication-v2";
import { parseSource } from "./markdown";
import { normalizeLemma } from "./review";
import type { Generation, Settings } from "./schemas";
import type { ArticleDetail, OccurrenceView } from "./types";

const editions = new Map<string, PublicEdition>();
const versions = new Map<string, ArticleDetail>();
function senseId(lemma: string, partOfSpeech: string, meaning: string) {
  let hash = 14695981039346656037n;
  for (const char of `${normalizeLemma(lemma, "en")}\0${partOfSpeech}\0${meaning.normalize("NFKC").trim()}`)
    hash = BigInt.asUintN(
      64,
      (hash ^ BigInt(char.codePointAt(0)!)) * 1099511628211n,
    );
  return `sample-daily-word-${hash.toString(16)}`;
}
function readerContent(
  version: DailyArticleV2["versions"]["medium"],
  blocks: ReturnType<typeof parseSource>,
): Pick<Generation, "paragraphs" | "terms"> {
  const cards = new Map(version.cards.map((c) => [c.occurrenceId, c]));
  return {
    terms: version.cards.map(({ occurrenceId, sourceSentenceId, ...term }) => {
      void occurrenceId;
      void sourceSentenceId;
      return term;
    }),
    paragraphs: version.paragraphs.map((p, i) => ({
      id: p.paragraphId,
      original: blocks[i].original,
      segments: p.segments.map((s) => {
        // Only actual cards should get a gloss, click target or vocabulary ID.
        if (s.type !== "term") return { type: "text" as const, text: s.text };
        const c = cards.get(s.occurrenceId)!;
        return {
          type: "term" as const,
          text: s.text,
          termId: c.id,
          meaning: c.meaning,
          sentence: c.example,
        };
      }),
    })),
  };
}

export function registerDailyEdition(value: unknown) {
  return install(validateDailyEdition(value));
}

export async function registerPublicEdition(
  value: unknown,
): Promise<PublicEdition> {
  if (
    value &&
    typeof value === "object" &&
    "schemaVersion" in value &&
    value.schemaVersion === 2
  ) {
    const { validateDailyEditionV2 } = await import("./daily-publication-v2");
    return install(await validateDailyEditionV2(value));
  }
  return registerDailyEdition(value);
}

function install<T extends PublicEdition>(edition: T): T {
  const previous = editions.get(edition.date);
  if (previous) {
    assertDailyAppend(previous, edition);
    if (previous.articles.length === edition.articles.length) return edition;
  }
  const additions = new Map<string, ArticleDetail>();
  for (const article of edition.articles.slice(
    previous?.articles.length ?? 0,
  )) {
    const sourceBlocks = parseSource(article.sourceText);
    for (const retention of publicationLevels) {
      const version = article.versions[retention];
      const generation =
        "content" in version
          ? version.content
          : readerContent(version, sourceBlocks);
      const occurrences: OccurrenceView[] = [];
      const paragraphs = generation.paragraphs.map((p, position) => ({
        id: `${article.id}-${p.id}`,
        sourceId: p.id,
        position,
        original: p.original!,
        segments: p.segments.map((segment, index) => {
          if (segment.type === "text") return segment;
          const term = generation.terms.find((t) => t.id === segment.termId)!;
          const vocabularyId = senseId(
            term.lemma,
            term.partOfSpeech,
            term.meaning,
          );
          const id = `${article.id}-${retention}-${p.id}-${index}`;
          occurrences.push({
            id,
            vocabularyId,
            sourceId: p.id,
            form: segment.text,
            meaning: segment.meaning,
            sentence: segment.sentence,
            targetKind: "new",
            word: { ...term, id: vocabularyId, language: "en", user: null },
          });
          return { ...segment, occurrenceId: id };
        }),
      }));
      const newWords = [...new Set(occurrences.map((o) => o.word.lemma))];
      additions.set(`${article.id}:${retention}`, {
        id: article.id,
        title: article.title,
        mode: "tech",
        language: "en",
        origin: "daily-deepseek",
        sourceUrl: null,
        sourceText: article.sourceText,
        sourceBlocks,
        createdAt: edition.publishedAt,
        generationStartedAt: null,
        generationError: null,
        generationProgress: null,
        defaultGlossMode: "first",
        progress: null,
        publication: {
          date: edition.date,
          provider: "DeepSeek",
          model: article.versions[retention].processing.model,
          processedAt: article.versions[retention].processing.completedAt,
        },
        version: {
          id: `${article.id}-${retention}`,
          settings: retentionSettings(retention),
          createdAt: article.versions[retention].processing.completedAt,
          paragraphs,
          occurrences,
          coverage: {
            newWords,
            reviewWords: [],
            requestedNew: newWords.length,
            requestedReview: 0,
            missing: [],
          },
        },
      });
    }
  }
  editions.set(edition.date, edition);
  for (const [key, value] of additions) versions.set(key, value);
  return edition;
}
for (const edition of seed) registerDailyEdition(edition);

export function latestDailyEdition(day: string) {
  return (
    [...editions.values()]
      .filter((edition) => edition.date <= day)
      .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
  );
}
export function firstPublicationDate() {
  return [...editions.keys()].sort()[0] ?? null;
}
export function getPublishedSample(
  id: string,
  retention: Settings["retention"] = "medium",
) {
  const value = versions.get(`${id}:${retention}`);
  return value ? structuredClone(value) : null;
}
export function publishedVocabularyArticles() {
  return [...versions.values()];
}
