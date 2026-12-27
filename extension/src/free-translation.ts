import { hasSourceProse, parallelSource } from "./translation-prose";
import type { NotebookPriority } from "./notebook-priority";
import { retainLearningExpressions } from "./learning-retention";
import {
  isLiteral,
  restoreAndValidate,
  type SourceBlock,
} from "../../src/lib/markdown";
import type { Generation } from "../../src/lib/schemas";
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
  onParagraph?: (result: Generation, parallel: boolean) => Promise<void>,
  pair: Partial<LanguagePair> = {},
  priority?: NotebookPriority,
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
          try {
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
          } catch (error) {
            // Stop before releasing this queue slot. Subsequent aborts must
            // not mask the first provider error (e.g. HTTP 429).
            controller.abort(error);
            throw error;
          }
        }),
      );
    }
    return parts.join("");
  };
  const translate = (text: string) => {
    if (!textCache.has(text)) textCache.set(text, requestTranslation(text));
    return textCache.get(text)!;
  };
  const translateProtected = async (block: SourceBlock, retry = false) => {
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
    if (intact && !/ZXQWW[\s\da-f]{12,}P\s*\d+QXZ/i.test(translated))
      return heading + translated;
    if (block.linkBoundaries?.length || retry) return null;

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
  const attempt = async (
    source: SourceBlock,
    index: number,
    retry: boolean,
  ) => {
    const opaque = isLiteral(source);
    const prose = source.masked.replace(/⟦PROTECTED_\d+_\d+⟧/g, " ");
    const skip = opaque || !hasSourceProse(source.masked);
    const text = skip
      ? opaque
        ? source.original
        : source.masked
      : await translateProtected(source, retry);
    if (text === null) return null;
    if (
      !skip &&
      (retry || (prose.match(/[A-Za-z]+/g)?.length ?? 0) >= 5) &&
      !hasTargetProse(
        prose,
        text.replace(/⟦PROTECTED_\d+_\d+⟧/g, " "),
        languages,
      )
    )
      throw new TranslationError(
        `免费服务没有返回${targetName(languages.targetLanguage)}译文，已保留原文。请重试。`,
        false,
        "paragraph",
      );
    const segments = [{ type: "text" as const, text }];
    const learning = skip
      ? { segments, terms: [] }
      : retainLearningExpressions(
          source,
          segments,
          retention,
          `f${index}`,
          "免费翻译",
          languages,
          priority,
        );
    const candidate: Generation = {
      title: "免费翻译",
      terms: learning.terms,
      paragraphs: [
        {
          id: source.id,
          original: source.original,
          segments: learning.segments,
        },
      ],
    };
    try {
      return {
        candidate,
        checked: restoreAndValidate(candidate, [source]),
      };
    } catch (error) {
      // Even when every token occurs once, pairs can be reversed,
      // crossed or empty. Never emit that result, even provisionally.
      if (source.linkBoundaries?.length) return null;
      throw new TranslationError(
        error instanceof Error ? error.message : "段落结构校验失败。",
        false,
        "paragraph",
      );
    }
  };
  // The retry projects only the validation input. The original source and
  // its id remain unchanged in the article, its cards and the page.
  const sources = [...blocks];
  let completed = 0;
  onProgress?.(0, blocks.length);
  const settled = await Promise.allSettled(
    blocks.map(async (block, index) => {
      try {
        let result = await attempt(block, index, false);
        if (!result && block.linkBoundaries?.length) {
          try {
            sources[index] = parallelSource(block);
          } catch {
            // A visible URL may become an automatic link without its delimiters.
            // Keep this row untouched instead of submitting unsafe fallback text.
            throw new TranslationError(
              "无法安全拆分本段链接，已保留原文。",
              false,
              "paragraph",
            );
          }
          result = await attempt(sources[index], index, true);
        }
        if (!result)
          throw new TranslationError(
            "含链接的段落补译后仍有保护标记损坏，已保留原文。",
            false,
            "paragraph",
          );
        await onParagraph?.(result.checked, sources[index] !== block);
        onProgress?.(++completed, blocks.length);
        return result.candidate;
      } catch (error) {
        // Only a known bad paragraph may be skipped. Storage and rendering
        // errors should stop the queue just like a provider outage.
        if (!(error instanceof TranslationError && error.scope === "paragraph"))
          controller.abort(error);
        throw error;
      }
    }),
  );
  controller.signal.throwIfAborted();
  const failures = settled.filter((result) => result.status === "rejected");
  if (failures.length) {
    const reasons = [
      ...new Set(
        failures.map(({ reason }) =>
          reason instanceof Error ? reason.message : "请重试。",
        ),
      ),
    ];
    throw new TranslationError(
      `${failures.length} 段未完成，其余已完成的译文保留。${reasons.length > 1 ? "首个错误：" : ""}${reasons[0]}`,
      false,
      "paragraph",
    );
  }
  const accepted = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  return restoreAndValidate(
    {
      title: "免费翻译",
      terms: accepted.flatMap((result) => result.terms),
      paragraphs: accepted.flatMap((result) => result.paragraphs),
    },
    sources,
  );
}
