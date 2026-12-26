import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { readable } from "../../src/lib/translation-source";
import manifest from "../manifest.json";
import { supportedLanguagePairs, type LanguagePair } from "../src/languages";
import type { ArticleDetail } from "../src/protocol";
import { AI_PROVIDERS } from "../src/providers";
import { translateArticle, type AIConnection } from "../src/translation";
import { cases, fixtureReply, type QualityCase } from "./cases";

export const directions = supportedLanguagePairs.map((pair) => ({
  ...pair,
  name:
    pair.sourceLanguage === "en"
      ? "英译中"
      : pair.targetLanguage === "en"
        ? "德译英"
        : "德译中",
  samples: cases.filter(
    (c) =>
      c.sourceLanguage === pair.sourceLanguage &&
      c.targetLanguage === pair.targetLanguage,
  ),
}));
export function direction(pair: LanguagePair) {
  return directions.find(
    (d) =>
      d.sourceLanguage === pair.sourceLanguage &&
      d.targetLanguage === pair.targetLanguage,
  )!.name;
}

// Never pair an older test set with a revised rubric. Software version may differ.
export const suite = createHash("sha256")
  .update(JSON.stringify(cases))
  .digest("hex")
  .slice(0, 16);
const count = z.number().int().nonnegative();
const card = z.strictObject({
  form: z.string().min(1),
  meaning: z.string().min(1),
  sentence: z.string().min(1),
  explanation: z.string(),
});
const rowSchema = z.strictObject({
  id: z.string(),
  text: z.string(),
  plain: z.string(),
  cards: z.array(card),
  failed: z.boolean(),
  issues: z.array(z.string()),
});
type Row = z.infer<typeof rowSchema>;
export const runSchema = z
  .strictObject({
    suite: z.literal(suite),
    // Older captures remain usable for comparison but cannot certify a build.
    engine: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    runId: z.uuid(),
    version: z.string(),
    created: z.iso.datetime(),
    kind: z.enum(["fixture", "live", "demo"]),
    provider: z.enum(["openai", "deepseek", "google"]),
    model: z.string().nullable(),
    retention: z.literal("medium"),
    requests: count,
    inputTokens: count.nullable(),
    outputTokens: count.nullable(),
    durationMs: count,
    groups: z.array(
      z.strictObject({
        language: z.string(),
        requests: count,
        durationMs: count,
        draft: z
          .strictObject({
            candidates: count,
            selected: count,
            supplemented: count,
          })
          .nullable(),
      }),
    ),
    rows: z.array(rowSchema).length(cases.length),
  })
  .refine(
    (r) =>
      r.rows.every(
        (row, i) =>
          row.id === cases[i].id &&
          (row.failed
            ? !row.cards.length && !row.text && !row.plain
            : !!row.plain.trim() && !!row.text.trim()),
      ),
    "题目、顺序或译文状态与本题库不符",
  );
export type Run = z.infer<typeof runSchema>;
type Transport = {
  ai: AIConnection | undefined;
  fetcher: typeof fetch;
  usage: () => Pick<Run, "requests" | "inputTokens" | "outputTokens">;
};

// Echo opaque markers rather than putting the protected URLs/code into any
// request. All fixed samples currently have at most one link and one code span.
function freeFixture(url: URL) {
  const q = url.searchParams.get("q")!;
  const markers = q.match(/ZXQWW[0-9A-F]+P\d+QXZ/g) ?? [];
  const item = cases.find(
    (c) =>
      c.sourceLanguage === url.searchParams.get("sl") &&
      c.targetLanguage === url.searchParams.get("tl") &&
      c.source
        .replace("[", markers[0] + " ")
        .replace(/\]\([^)]+\)/, " " + markers[1])
        .replace(/`[^`]+`/, markers[2]) === q,
  );
  if (!item || /example\.org|npm test|git status|fetch\(\)/.test(q))
    throw new Error("Unrecognized Google fixture");
  const reply = fixtureReply(
    { id: item.id, sentences: [{ id: "unused" }], protectedTokens: markers },
    item,
  );
  return Response.json([
    [["chinese" in reply ? reply.chinese : reply.translation]],
  ]);
}

export function replayTransport(
  provider: Run["provider"],
  format: "compact" | "full" = "compact",
): Transport {
  let requests = 0;
  return {
    ai:
      provider === "google"
        ? undefined
        : {
            provider,
            apiKey: "offline-test-only",
            baseUrl: AI_PROVIDERS[provider].baseUrl,
            model: provider === "openai" ? "gpt-4.1-mini" : "deepseek-flash",
          },
    usage: () => ({ requests, inputTokens: null, outputTokens: null }),
    fetcher: async (url, init) => {
      requests++;
      if (provider === "google") return freeFixture(new URL(String(url)));
      const body = String(init?.body);
      if (/example\.org|npm test|git status|fetch\(\)/.test(body))
        throw new Error("Unmasked test fixture");
      const { blocks }: { blocks: Parameters<typeof fixtureReply>[0][] } =
        JSON.parse(JSON.parse(body).messages.at(-1).content);
      const paragraphs = blocks.map((block) => {
        const row = fixtureReply(
          block,
          cases.find((c) => c.id === block.id)!,
        );
        if (format === "full") return row;
        return {
          ...row,
          candidates: row.candidates.map(
            ({ sentence, text, anchor, partOfSpeech }) => ({
              sentence,
              text,
              anchor,
              pos: partOfSpeech,
            }),
          ),
        };
      });
      const content = JSON.stringify({ paragraphs });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content } }],
      });
    },
  };
}

function failed(id: string, reason: string): Row {
  return { id, failed: true, issues: [reason], text: "", plain: "", cards: [] };
}

// Keep target text separate from the learner's mixed text. Never compare a real
// translation to a single reference string as a measure of semantic accuracy.
export function inspect(
  article: ArticleDetail,
  samples: QualityCase[],
  fixture: boolean,
  partial = false,
): Row[] {
  const version = article.version;
  if (!version) return samples.map((c) => failed(c.id, "missing-version"));
  const orderedIds = samples
    .map((s) => s.id)
    .filter(
      (id) => !partial || version.paragraphs.some((p) => p.sourceId === id),
    );
  const free = article.origin === "extension-free";
  const byId = new Map(version.occurrences.map((o) => [o.id, o]));
  return samples.map(
    ({ id, source, target, translation, sourceLanguage }, i) => {
      const p = version.paragraphs.find((p) => p.sourceId === id);
      if (!p) return failed(id, "missing-row");
      const issues = new Set<string>();
      if (
        version.paragraphs.length !== orderedIds.length ||
        version.paragraphs[orderedIds.indexOf(id)] !== p ||
        p.position !== i ||
        p.original !== source
      )
        issues.add("source-order");
      const plain = p.segments
        .map((s) => (s.type === "term" ? s.meaning : s.text))
        .join("");
      const text = p.segments.map((s) => s.text).join("");
      if (!plain.trim() || !text.trim()) return failed(id, "empty");
      if (/⟦|⟧|PROTECTED_|ZXQWW|QXZ/.test(plain)) issues.add("marker");
      const cards: Row["cards"] = [];
      for (const segment of p.segments) {
        if (segment.type !== "term") continue;
        const occurrence =
          "occurrenceId" in segment && typeof segment.occurrenceId === "string"
            ? byId.get(segment.occurrenceId)
            : undefined;
        if (
          !occurrence ||
          occurrence.sourceId !== id ||
          occurrence.form !== segment.text ||
          occurrence.meaning !== segment.meaning ||
          occurrence.sentence !== segment.sentence ||
          occurrence.word.language !== sourceLanguage ||
          !segment.sentence.includes(segment.text) ||
          (!source.includes(segment.sentence) &&
            !readable(source).includes(segment.sentence))
        ) {
          issues.add("card-reference");
          continue;
        }
        const { form, meaning, sentence, word } = occurrence;
        cards.push({ form, meaning, sentence, explanation: word.explanation });
        if (
          fixture &&
          !free &&
          (word.lemma !== (target?.[2] ?? target?.[0]) ||
            word.example !== source ||
            word.exampleTranslation !== translation)
        )
          issues.add("card-example");
      }
      if (
        version.occurrences.filter((c) => c.sourceId === id).length !==
          cards.length ||
        version.occurrences.some(
          (c) => !samples.some((s) => s.id === c.sourceId),
        ) ||
        byId.size !== version.occurrences.length
      )
        issues.add("card-count");
      if (fixture) {
        if (plain !== translation) issues.add("draft-changed");
        if (
          target
            ? !free &&
              (cards.length !== 1 ||
                cards[0].form !== target[0] ||
                cards[0].meaning !== target[1])
            : cards.length
        )
          issues.add(target ? "target" : "padding");
      }
      return { id, plain, text, cards, failed: false, issues: [...issues] };
    },
  );
}

export async function collect(
  provider: Run["provider"],
  transport: Transport,
  kind: "fixture" | "live",
): Promise<Run> {
  const { ai, fetcher, usage } = transport;
  const start = performance.now();
  const groups: Run["groups"] = [];
  const rows: Row[] = [];
  for (const { samples, name, sourceLanguage, targetLanguage } of directions) {
    const before = usage().requests;
    const t = performance.now();
    const group: Run["groups"][number] = {
      language: name,
      requests: 0,
      durationMs: 0,
      draft: null,
    };
    // Independent one-paragraph documents share a transport call, not a budget.
    const blocks = samples.map((c) => ({
      id: c.id,
      markdown: c.source,
      wordOffset: 0,
    }));
    let partial: ArticleDetail | undefined;
    try {
      const article = await translateArticle(
        {
          title: "Translation evaluation",
          sourceUrl: "https://offline.invalid/",
          blocks,
        },
        {
          id: "evaluation",
          mode: ai ? "ai" : "free",
          ai,
          sourceLanguage,
          targetLanguage,
          retention: "medium",
          onPartial(article) {
            partial = article;
          },
          onDraftStats(stats) {
            group.draft ??= { candidates: 0, selected: 0, supplemented: 0 };
            for (const k of ["candidates", "selected", "supplemented"] as const)
              group.draft[k] += stats[k];
          },
        },
        fetcher,
      );
      rows.push(...inspect(article, samples, kind === "fixture"));
    } catch {
      // Keep every failed direction in the denominator. No provider text in diagnostics.
      rows.push(
        ...(partial
          ? inspect(partial, samples, kind === "fixture", true)
          : samples.map((c) => failed(c.id, "batch-error"))),
      );
    }
    group.requests = usage().requests - before;
    group.durationMs = Math.round(performance.now() - t);
    groups.push(group);
  }
  return runSchema.parse({
    suite,
    runId: randomUUID(),
    version: manifest.version,
    created: new Date().toISOString(),
    kind,
    provider,
    model: ai?.model ?? null,
    retention: "medium",
    ...usage(),
    durationMs: Math.round(performance.now() - start),
    groups,
    rows,
  });
}
