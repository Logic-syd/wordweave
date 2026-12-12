import { retainLearningExpressions } from "./learning-retention";
import type { SourceBlock } from "../../src/lib/markdown";
import type { Generation, Term } from "../../src/lib/schemas";
import type { Retention } from "./protocol";
import {
  translationLanguages,
  hasTargetProse,
  targetName,
  type LanguagePair,
} from "./languages";
import {
  requestJson,
  requestQueue,
  TranslationError,
} from "./translation-network";

export const FREE_TRANSLATION_ENDPOINT =
  "https://translate.googleapis.com/translate_a/single";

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
  onParagraph?: (result: Generation, source: SourceBlock) => Promise<void>,
  pair: Partial<LanguagePair> = {},
): Promise<Generation> {
  const languages = translationLanguages(pair);
  const queue = requestQueue(2);
  const controller = new AbortController();
  const textCache = new Map<string, Promise<string>>();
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
            sl: languages.sourceLanguage,
            tl: languages.targetLanguage,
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
    for (const { token, marker } of placeholders) {
      const open = block.linkBoundaries?.some((pair) => pair.open === token);
      const close = block.linkBoundaries?.some((pair) => pair.close === token);
      masked = masked.replace(
        token,
        `${close ? " " : ""}${marker}${open ? " " : ""}`,
      );
    }
    let translated = await translate(masked);
    let intact = true;
    for (const { token, marker } of placeholders) {
      const open = block.linkBoundaries?.some((pair) => pair.open === token);
      const close = block.linkBoundaries?.some((pair) => pair.close === token);
      const pattern = new RegExp(
        `${close ? "\\s*" : ""}${marker.split("").join("\\s*")}${open ? "\\s*" : ""}`,
        "gi",
      );
      if ([...translated.matchAll(pattern)].length !== 1) {
        intact = false;
        break;
      }
      translated = translated.replace(pattern, token);
    }
    if (intact) return heading + translated;

    // Splitting around link boundaries would translate reporting verbs twice
    // or lose their sentence context. Keep the original instead of guessing.
    if (block.linkBoundaries?.length)
      throw new TranslationError(
        "免费翻译改变了链接边界标记，本段已保留原文；请重试。",
        false,
        "paragraph",
      );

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
  ) => {
    await onParagraph?.(
      {
        title: "免费翻译",
        terms,
        paragraphs: [paragraph],
      },
      block,
    );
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
          !hasTargetProse(sourceProse, translatedProse, languages)
        )
          throw new TranslationError(
            `免费服务没有返回${targetName(languages.targetLanguage)}译文，已保留原文。请重试。`,
            false,
            "paragraph",
          );
        const { segments, terms: paragraphTerms } = retainLearningExpressions(
          block,
          [{ type: "text", text: chinese }],
          retention,
          `f${index}`,
          "免费翻译",
          languages,
        );
        terms.push(...paragraphTerms);
        return await emit(
          { id: block.id, original: block.original, segments },
          block,
          paragraphTerms,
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
  return { title: "免费翻译", terms, paragraphs };
}
