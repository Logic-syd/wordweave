import { expressionMeanings } from "./expression-meanings";
import { learningWord } from "./learning-words";
import { toString } from "mdast-util-to-string";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { SourceBlock } from "../../src/lib/markdown";
import type { Generation, Segment, Term } from "../../src/lib/schemas";
import type { Retention } from "./protocol";
import {
  requestJson,
  requestQueue,
  TranslationError,
} from "./translation-network";

export const FREE_TRANSLATION_ENDPOINT =
  "https://translate.googleapis.com/translate_a/single";
const parser = unified().use(remarkParse);
const expressionPatterns = [
  /\b(?:critical thinking|healthy skepticism|healthy scepticism|cognitive load|confirmation bias|attention span|make sense of|jump to conclusions|take for granted|in the long run|comfort zone|learning curve|trial and error|point of view|rule of thumb)\b/gi,
  /\bavoid(?:s|ed|ing)? unnecessary (?:re-renders|renders|requests|work|updates|complexity)\b/gi,
  /\bintroduc(?:e|es|ed|ing) (?:a )?breaking changes?\b/gi,
  /\b(?:take|takes|taking) (?:advantage of|into account)\b/gi,
  /\b(?:keep|keeps|keeping) (?:in mind|track of)\b/gi,
  /\b(?:trade[- ]offs?|backward compatibility|backwards compatibility|breaking changes?|race conditions?|state updates?|side effects?|event loop|call stack|memory leaks?|garbage collection|dependency injection|error handling|type safety|type inference|type checking|runtime errors?|compile time|run time|build time|source code|open source|pull requests?|code review|unit tests?|integration tests?|end-to-end tests?|test coverage|design patterns?|data structures?|time complexity|space complexity|performance bottlenecks?|rendering performance|user experience|edge cases?|use cases?|single source of truth|separation of concerns|higher[- ]order functions?|pure functions?|immutable data|mutable state|asynchronous operations?|concurrent requests?|lazy loading|code splitting|tree shaking|server[- ]side rendering|client[- ]side rendering|static analysis|continuous integration|continuous deployment|version control|distributed systems?|load balancing|rate limiting|request lifecycle|connection pooling|database transactions?|database queries|query optimization|access control|security vulnerabilities|environment variables|configuration files?|command line|standard library|public API|return values?|default values?|function calls?|function parameters?|optional parameters?|reference types?|primitive types?|strict mode|object references?|event handlers?|event listeners?|callback functions?|promise chains?|async functions?|nested loops?|infinite loops?|network requests?|HTTP requests?|response headers?|request headers?|response body|request body|cache invalidation|data fetching|data flow|state management|business logic|technical debt|best practices|common pitfalls|root cause|implementation details|under the hood|out of the box|in practice|in contrast|as a result|in other words|on the other hand|in terms of|at the same time|for instance|for example)\b/gi,
];

type Candidate = {
  text: string;
  sentence: string;
  lemma: string;
  meanings: string[];
  partOfSpeech: Term["partOfSpeech"];
};
export type FreeGeneration = Generation & {
  referenceTerms?: Record<string, Extract<Segment, { type: "term" }>[]>;
};
export function selectExpressions(
  block: SourceBlock,
  retention: Retention,
): Candidate[] {
  // Protected code/link contents are excluded from rules and never become terms.
  const prose = toString(parser.parse(block.masked)).replace(
    /⟦PROTECTED_\d+_\d+⟧/g,
    " ",
  );
  const plainOriginal = toString(parser.parse(block.original));
  const sentences = Array.from(
    new Intl.Segmenter("en", { granularity: "sentence" }).segment(
      plainOriginal,
    ),
    (part) => part.segment.trim(),
  );
  const found: (Candidate & {
    start: number;
    end: number;
    score: number;
  })[] = [];
  for (const pattern of expressionPatterns) {
    pattern.lastIndex = 0;
    for (const match of prose.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (found.some((other) => start < other.end && end > other.start))
        continue;
      const sentence = sentences.find((part) => part.includes(match[0]));
      if (!sentence || sentence.length > 1200) continue;
      const meanings = expressionMeanings(match[0]);
      if (!meanings.length) continue;
      found.push({
        text: match[0],
        start,
        end,
        sentence,
        lemma: match[0].toLowerCase(),
        meanings,
        partOfSpeech: "phrase",
        score: 100,
      });
    }
  }
  for (const match of prose.matchAll(/\b[A-Za-z]{4,25}\b/g)) {
    const start = match.index,
      end = start + match[0].length;
    if (found.some((other) => start < other.end && end > other.start)) continue;
    const word = learningWord(match[0]);
    if (!word) continue;
    const sentence = sentences.find((part) => part.includes(match[0]));
    if (!sentence || sentence.length > 1200) continue;
    // A mid-sentence capital is more likely a name than a learning word.
    if (/^[A-Z]/.test(match[0]) && !sentence.startsWith(match[0])) continue;
    found.push({
      ...word,
      text: match[0],
      start,
      end,
      sentence,
      score: Math.min(word.rank, 10000) / 1000,
    });
  }
  const unique = [
    ...new Map(
      found
        .sort((a, b) => b.score - a.score || a.start - b.start)
        .map((item) => [item.lemma, item]),
    ).values(),
  ];
  // Consider alternatives before applying the display budget after translation.
  return unique.slice(0, { low: 6, medium: 12, high: 18 }[retention]);
}

/** Split at sentence/word boundaries without losing or silently truncating text. */
export function splitTranslationText(text: string, max = 1400): string[] {
  const result: string[] = [];
  let remaining = text;
  while (remaining.length > max) {
    const window = remaining.slice(0, max + 1);
    const sentence = [...window.matchAll(/[.!?]\s+/g)].at(-1);
    let end = sentence
      ? sentence.index! + sentence[0].length
      : window.lastIndexOf(" ");
    if (end < max / 3) end = max;
    // The fallback must not split an opaque code/link protection marker.
    const markerStart = remaining.lastIndexOf("ZXQWW", end);
    const markerEnd =
      markerStart >= 0 ? remaining.indexOf("QXZ", markerStart) + 3 : 0;
    if (markerStart >= 0 && markerStart < end && markerEnd > end)
      end = markerStart || markerEnd;
    result.push(remaining.slice(0, end));
    remaining = remaining.slice(end);
  }
  if (remaining) result.push(remaining);
  return result;
}

function googleText(value: unknown): string {
  if (!Array.isArray(value) || !Array.isArray(value[0]) || !value[0].length)
    throw new TranslationError(
      "免费翻译返回格式不兼容，请稍后重试。不会自动切换到付费 AI。",
    );
  const lines = value[0] as unknown[];
  if (lines.some((line) => !Array.isArray(line) || typeof line[0] !== "string"))
    throw new TranslationError(
      "免费翻译返回格式不兼容，请稍后重试。不会自动切换到付费 AI。",
    );
  const text = (lines as string[][]).map((line) => line[0]).join("");
  if (!text.trim())
    throw new TranslationError("免费翻译返回了空内容。请稍后重试。");
  return text;
}

export async function freeTranslation(
  blocks: SourceBlock[],
  retention: Retention,
  fetcher: typeof fetch,
  onProgress?: (completed: number, total: number) => void,
  onParagraph?: (result: FreeGeneration, source: SourceBlock) => Promise<void>,
): Promise<FreeGeneration> {
  const queue = requestQueue(2);
  const controller = new AbortController();
  const textCache = new Map<string, Promise<string>>();
  // A per-paragraph budget prevents the introduction from consuming all words.
  // Both dictionary selection and reference cards stay entirely local.
  const candidates = new Map<string, Candidate[]>();
  const wordLimit = { low: 1, medium: 2, high: 3 }[retention];
  for (const block of blocks) {
    const chosen =
      block.kind === "code" ? [] : selectExpressions(block, retention);
    candidates.set(block.id, chosen);
  }
  const requestTranslation = async (text: string) => {
    const parts: string[] = [];
    for (const piece of splitTranslationText(text)) {
      if (controller.signal.aborted)
        throw new TranslationError("免费翻译已停止，请重试。");
      parts.push(
        await queue(async () => {
          if (controller.signal.aborted)
            throw new TranslationError("免费翻译已停止，请重试。");
          const url = new URL(FREE_TRANSLATION_ENDPOINT);
          url.search = new URLSearchParams({
            client: "gtx",
            sl: "en",
            tl: "zh-CN",
            dt: "t",
            q: piece,
          }).toString();
          return googleText(
            await requestJson(
              fetcher,
              url,
              { method: "GET" },
              {
                timeout: 30000,
                limit: 256 * 1024,
                label: "免费翻译",
                signal: controller.signal,
              },
            ),
          );
        }),
      );
    }
    return parts.join("");
  };
  const translate = (text: string) => {
    if (!textCache.has(text)) textCache.set(text, requestTranslation(text));
    return textCache.get(text)!;
  };
  const referenceTerms: NonNullable<FreeGeneration["referenceTerms"]> = {};
  const translateProtected = async (block: SourceBlock) => {
    const heading =
      block.kind === "heading"
        ? (block.masked.match(/^#{1,6}\s+/)?.[0] ?? "")
        : "";
    const source = block.masked.slice(heading.length);
    const nonce = crypto
      .randomUUID()
      .replaceAll("-", "")
      .slice(0, 12)
      .toUpperCase();
    const placeholders = Object.keys(block.protected).map((token, i) => ({
      token,
      marker: `ZXQWW${nonce}P${i}QXZ`,
    }));
    let masked = source;
    for (const { token, marker } of placeholders)
      masked = masked.replace(token, marker);
    let translated = await translate(masked);
    let intact = true;
    for (const { token, marker } of placeholders) {
      const pattern = new RegExp(marker.split("").join("\\s*"), "gi");
      if ([...translated.matchAll(pattern)].length !== 1) {
        intact = false;
        break;
      }
      translated = translated.replace(pattern, token);
    }
    if (intact) return heading + translated;

    // The service changed an opaque marker. Discard that answer entirely.
    // Translate only surrounding text; never send protected code/link values
    // and never guess where a damaged marker belonged in translated prose.
    const pieces = source.split(/(⟦PROTECTED_\d+_\d+⟧)/g);
    if (pieces.length > 33)
      throw new TranslationError(
        "本段代码或链接过多，已保留原文；其余段落继续翻译。",
        false,
        "paragraph",
      );
    const safe: string[] = [];
    for (const piece of pieces) {
      if (Object.hasOwn(block.protected, piece) || !/[A-Za-z]/.test(piece))
        safe.push(piece);
      else safe.push(await translate(piece));
    }
    return heading + safe.join("");
  };
  const emit = async (
    paragraph: Generation["paragraphs"][number],
    block: SourceBlock,
    terms: Term[] = [],
    references: Extract<Segment, { type: "term" }>[] = [],
  ) => {
    await onParagraph?.(
      {
        title: "免费翻译",
        terms,
        paragraphs: [paragraph],
        referenceTerms: { [block.id]: references },
      },
      block,
    );
    referenceTerms[block.id] = references;
    onProgress?.(++completed, blocks.length);
    return paragraph;
  };
  let completed = 0;
  onProgress?.(0, blocks.length);
  const terms: Term[] = [];
  const settled = await Promise.allSettled(
    blocks.map(async (block, index) => {
      try {
        if (
          ["code", "html", "definition", "thematicBreak"].includes(block.kind)
        ) {
          return emit(
            {
              id: block.id,
              original: block.original,
              segments: [{ type: "text" as const, text: block.original }],
            },
            block,
          );
        }
        if (
          !/[a-zA-Z]/.test(block.masked.replace(/⟦PROTECTED_\d+_\d+⟧/g, ""))
        ) {
          return emit(
            {
              id: block.id,
              original: block.original,
              segments: [{ type: "text" as const, text: block.masked }],
            },
            block,
          );
        }
        const chinese = await translateProtected(block);
        const sourceProse = block.masked.replace(/⟦PROTECTED_\d+_\d+⟧/g, " ");
        const translatedProse = chinese.replace(/⟦PROTECTED_\d+_\d+⟧/g, " ");
        if (
          (sourceProse.match(/[A-Za-z]+/g)?.length ?? 0) >= 5 &&
          !/[\u3400-\u9fff]/.test(translatedProse)
        )
          throw new TranslationError(
            "免费服务没有返回中文译文，已保留原文。请重试。",
            false,
            "paragraph",
          );
        const glossary = (candidates.get(block.id) ?? []).flatMap(
          (candidate) => {
            const meaning = [...candidate.meanings]
              .sort((a, b) => b.length - a.length)
              .find((meaning) => {
                if (meaning.length < 2) return false;
                const start = chinese.indexOf(meaning);
                return (
                  start >= 0 &&
                  chinese.indexOf(meaning, start + meaning.length) < 0
                );
              });
            return meaning ? [{ ...candidate, meaning }] : [];
          },
        );
        const matches: {
          start: number;
          end: number;
          candidate: (typeof glossary)[number];
        }[] = [];
        for (const candidate of glossary) {
          if (matches.length >= wordLimit) break;
          // Exact and unique alignment only. Do not guess where a different sense belongs.
          if (
            !/[\u3400-\u9fff]/.test(candidate.meaning) ||
            candidate.meaning.length > 300
          )
            continue;
          const start = chinese.indexOf(candidate.meaning);
          if (
            start < 0 ||
            chinese.indexOf(
              candidate.meaning,
              start + candidate.meaning.length,
            ) >= 0
          )
            continue;
          const end = start + candidate.meaning.length;
          if (matches.some((match) => start < match.end && end > match.start))
            continue;
          matches.push({ start, end, candidate });
        }
        const segments: Segment[] = [];
        const paragraphTerms: Term[] = [];
        const createTerm = (
          candidate: Candidate,
          meaning: string,
          reference = false,
        ) => {
          const termId = `f${index}_${paragraphTerms.length}`;
          paragraphTerms.push({
            id: termId,
            lemma: candidate.lemma,
            partOfSpeech: candidate.partOfSpeech,
            meaning,
            grammar: {
              article: "",
              plural: "",
              infinitive: "",
              currentForm: "",
              note: "",
            },
            explanation: reference
              ? "词典参考 · 这个词出现在本段原文中。未确认它与中文译词的对应位置，因此单独列出；这些是词典义，请结合原句理解。"
              : "免费翻译 · 英文表达与本段中文译文匹配。释义未经过 AI 分析，请结合原句理解。",
            example: candidate.sentence,
            exampleTranslation: "",
            category: "general",
          });
          return termId;
        };
        let cursor = 0;
        for (const match of matches.sort((a, b) => a.start - b.start)) {
          if (match.start > cursor)
            segments.push({
              type: "text",
              text: chinese.slice(cursor, match.start),
            });
          const { candidate } = match;
          const termId = createTerm(candidate, candidate.meaning);
          segments.push({
            type: "term",
            text: candidate.text,
            termId,
            meaning: candidate.meaning,
            sentence: candidate.sentence,
          });
          cursor = match.end;
        }
        if (cursor < chinese.length || !segments.length)
          segments.push({ type: "text", text: chinese.slice(cursor) });
        const matched = new Set(matches.map((match) => match.candidate.lemma));
        const references = (candidates.get(block.id) ?? [])
          .filter((candidate) => !matched.has(candidate.lemma))
          .slice(0, wordLimit - matches.length)
          .map((candidate) => {
            const meaning = candidate.meanings.join("；");
            return {
              type: "term" as const,
              text: candidate.text,
              termId: createTerm(candidate, meaning, true),
              meaning,
              sentence: candidate.sentence,
            };
          });
        terms.push(...paragraphTerms);
        return await emit(
          { id: block.id, original: block.original, segments },
          block,
          paragraphTerms,
          references,
        );
      } catch (error) {
        // Invalid paragraph data must not cancel otherwise valid paragraphs.
        // Network/auth/rate-limit failures still stop queued service requests.
        if (error instanceof TranslationError && error.scope === "request")
          controller.abort();
        throw error;
      }
    }),
  );
  const failures = settled.filter((result) => result.status === "rejected");
  if (failures.length) {
    const reason = failures[0].reason;
    throw new TranslationError(
      `${failures.length} 段未完成，其余已完成的译文保留。${reason instanceof Error ? reason.message : "请重试。"}`,
      false,
      "paragraph",
    );
  }
  const paragraphs = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  return { title: "免费翻译", terms, paragraphs, referenceTerms };
}
