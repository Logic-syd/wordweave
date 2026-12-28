import {
  englishPolicy,
  recoverRepeatedEnglish,
} from "../../src/lib/english-translation";
import {
  englishDraftFormat,
  supportsEnglishDraftSchema,
} from "./openai-draft-format";
import {
  type DraftPolicy,
  type LearningDraft,
  type DraftInput,
  assembleDraft,
  draftInputs,
  isLearningDraft,
  readLearningDraft,
} from "../../src/lib/learning-draft";
import { localSuggestions } from "./draft-supplement";
import { draftRequest } from "../../src/lib/draft-request";
import { germanPolicy, checkLegacyGerman } from "./german-draft";
import {
  chatReply,
  claudeReply,
  parseModelJson,
} from "../../src/lib/model-reply";
import { isContentRefusal } from "../../src/lib/model-refusal";
import {
  normalizeDraftEnvelope,
  planDraftRetry,
  restoreEscapedNumbering,
  restoreHeadingLevels,
} from "./ai-draft-recovery";
import {
  citationSources,
  readable,
  shortExpressionLimit,
} from "../../src/lib/translation-source";
import { z } from "zod";
import {
  translationLanguages,
  hasTargetProse,
  targetName,
  type LanguagePair,
} from "./languages";
import {
  keepGermanExpression,
  selectGermanTerms,
  deduplicateGermanGlosses,
} from "./german-words";
import type { NotebookPriority } from "./notebook-priority";
import {
  chunkBlocks,
  isLiteral,
  parseSource,
  restoreAndValidate,
  MarkdownStructureError,
  hasBrokenLinkBoundaries,
  protectedTokenError,
  type SourceBlock,
} from "../../src/lib/markdown";
import {
  generationSchema,
  settingsSchema,
  type Generation,
  type Segment,
} from "../../src/lib/schemas";
import type { OccurrenceView, Word } from "../../src/lib/types";
import {
  MAX_BLOCKS,
  MAX_CHARACTERS,
  MAX_PAGE_BATCHES,
  type ArticleDetail,
  type ArticleInput,
  type Retention,
} from "./protocol";
import { wordCount } from "../../src/lib/learning-density";
import { freeTranslation } from "./free-translation";
import { keepAIExpression } from "../../src/lib/english-policy";
import { hasSourceProse, translationProse } from "./translation-prose";
import {
  CitationError,
  resolveAICitations,
  citationMatchesSource,
  citationContainsForm,
} from "./ai-citations";
import {
  conflictingLegacyTerms,
  englishMeanings,
  localDraftWord,
  preferredExpression,
  preferredLocalCandidates,
  retainLearningExpressions,
  retentionDensity,
  verifiedFormLemma,
} from "./learning-retention";
import {
  inferAIProvider,
  validateProvider,
  type AIProvider,
} from "./providers";
import {
  requestJson,
  requestQueue,
  TranslationError,
} from "./translation-network";

export type AIConnection = {
  baseUrl: string;
  apiKey: string;
  model?: string;
  provider?: AIProvider;
};
function providerOf(connection: AIConnection) {
  return validateProvider(
    connection.provider ?? inferAIProvider(connection.baseUrl),
    connection.baseUrl,
  );
}
function authHeaders(connection: AIConnection): Record<string, string> {
  return providerOf(connection) === "anthropic"
    ? { "x-api-key": connection.apiKey, "anthropic-version": "2023-06-01" }
    : { Authorization: `Bearer ${connection.apiKey}` };
}
type DraftStats = {
  candidates: number;
  selected: number;
  supplemented: number;
};
export type TranslationContext = Partial<LanguagePair> & {
  id: string;
  mode: "free" | "ai";
  retention: Retention;
  ai?: AIConnection;
  /** Background-only. Already validated rows of the same job on manual retry. */
  completedSourceIds?: ReadonlySet<string>;
  /** In-memory only. Never serialize this lookup into prompts, jobs or pages. */
  notebookPriority?: NotebookPriority;
  /** A reader has already received the first screen of this article. */
  continuation?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: {
    stage: string;
    completed: number;
    total: number;
  }) => void;
  /** In-process test diagnostics only, once per validated AI chunk. */
  onDraftStats?: (stats: DraftStats) => void;
  onCandidateRejected?: DraftPolicy["onCandidateRejected"];
  onDraftIssue?: (
    blockId: string,
    reason: "markdown-structure" | "protected-marker",
  ) => void;
  onPartial?: (article: ArticleDetail) => void | Promise<void>;
};
const inputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    sourceUrl: z
      .url()
      .max(4000)
      .refine((value) => /^https?:\/\//i.test(value)),
    blocks: z
      .array(
        z.object({
          id: z.string().regex(/^[a-zA-Z0-9_-]{1,50}$/),
          markdown: z.string().min(1).max(MAX_CHARACTERS),
          wordOffset: z
            .int()
            .min(0)
            .max(MAX_PAGE_BATCHES * MAX_CHARACTERS)
            .optional(),
        }),
      )
      .min(1)
      .max(MAX_BLOCKS),
  })
  .superRefine((input, ctx) => {
    if (
      input.blocks.reduce((sum, block) => sum + block.markdown.length, 0) >
      MAX_CHARACTERS
    )
      ctx.addIssue({
        code: "custom",
        message: "正文超过 20,000 字符，请选取较短内容。",
      });
    if (
      new Set(input.blocks.map((block) => block.id)).size !==
      input.blocks.length
    )
      ctx.addIssue({ code: "custom", message: "段落 ID 重复。" });
  });

/** The extension owns all provider credentials; no website API is consulted. */
function apiUrl(connection: AIConnection, resource: string): URL {
  let url: URL;
  try {
    url = new URL(connection.baseUrl);
  } catch {
    throw new TranslationError("请填写完整的 AI Base URL。");
  }
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    )
  )
    throw new TranslationError(
      "AI 服务必须使用 HTTPS，本机调试可使用 localhost。",
    );
  if (url.username || url.password || url.search || url.hash)
    throw new TranslationError(
      "AI Base URL 不能包含账号、密码、查询参数或片段。",
    );
  if (!connection.apiKey?.trim() || /[\r\n]/.test(connection.apiKey))
    throw new TranslationError("请先在插件设置中填写自己的 API Key。");
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${resource}`;
  return url;
}

function rejectCredentialEcho(value: unknown, connection: AIConnection) {
  if (JSON.stringify(value).includes(connection.apiKey))
    throw new TranslationError(
      "AI 服务返回了不安全的内容，已拒绝显示。请检查服务地址。",
    );
}

export async function discoverModels(
  connection: AIConnection,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const raw = await requestJson(
    fetcher,
    apiUrl(connection, "models"),
    {
      method: "GET",
      headers: authHeaders(connection),
    },
    { timeout: 30000, limit: 256 * 1024, label: "AI 模型列表", signal },
  );
  rejectCredentialEcho(raw, connection);
  const parsed = z
    .object({
      data: z.array(z.object({ id: z.string().min(1).max(200) })).max(2000),
    })
    .safeParse(raw);
  if (!parsed.success)
    throw new TranslationError(
      "无法读取模型列表，请在设置中手动填写服务商提供的模型名。",
    );
  const excluded =
    /reason|(?:^|[-_/])r\d+(?:$|[-_/])|embedding|embed|rerank|audio|speech|tts|whisper|vision|image|video|moderation/i;
  const choices = [...new Set(parsed.data.data.map((item) => item.id))].filter(
    (id) => !excluded.test(id.replace(/non[-_]reasoning/gi, "")),
  );
  // Names are hints only; the provider controls actual capabilities and pricing.
  const priority = (id: string) =>
    Number(/flash|lite|mini|fast|haiku/i.test(id)) * 2 +
    Number(/chat|instruct|text/i.test(id));
  choices.sort((a, b) => priority(b) - priority(a) || a.localeCompare(b));
  if (!choices.length)
    throw new TranslationError(
      "未找到可自动选择的普通文本模型，请在设置中手动填写模型名。",
    );
  return choices;
}

// Automatic model selection is cached per transport/account for ten minutes.
// Only a SHA-256 fingerprint is retained as the key; explicit connection tests still query the provider.
const modelChoices = new WeakMap<
  typeof fetch,
  Map<string, { expires: number; model: Promise<string>; signal?: AbortSignal }>
>();
async function automaticModel(
  connection: AIConnection,
  fetcher: typeof fetch,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  let choices = modelChoices.get(fetcher);
  if (!choices) {
    choices = new Map();
    modelChoices.set(fetcher, choices);
  }
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify([
        providerOf(connection),
        connection.baseUrl,
        connection.apiKey,
      ]),
    ),
  );
  const key = Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const cached = choices.get(key);
  signal?.throwIfAborted();
  if (cached && !cached.signal?.aborted && cached.expires > Date.now())
    return cached.model;
  if (choices.size >= 20) choices.delete(choices.keys().next().value!);
  const model = discoverModels(connection, fetcher, signal).then(
    (models) => models[0],
  );
  const entry = { expires: Date.now() + 600_000, model, signal };
  choices.set(key, entry);
  void model.catch(() => {
    if (choices.get(key) === entry) choices.delete(key);
  });
  return model;
}

function responseText(raw: unknown, provider: AIProvider) {
  if (isContentRefusal(raw))
    throw new TranslationError("AI 服务拒绝了这次翻译，已保留原文。");
  if (provider === "anthropic") {
    const value = claudeReply.parse(raw);
    if (value.stop_reason === "max_tokens")
      throw new TranslationError(
        "AI 输出达到长度上限，请选取较短的段落后重试。",
      );
    if (
      value.stop_reason !== "end_turn" ||
      value.content.some((part) => part.type !== "text")
    )
      throw new TranslationError(
        "Claude 未返回完整译文，可能拒绝了请求。原文已保留。",
      );
    const text = value.content.map((part) => part.text ?? "").join("");
    if (!text.trim())
      throw new TranslationError("Claude 返回了空内容，原文已保留。");
    if (isContentRefusal({ choices: [{ message: { content: text } }] }))
      throw new TranslationError("AI 服务拒绝了这次翻译，已保留原文。");
    return text;
  }
  const envelope = chatReply.parse(raw);
  if (envelope.choices[0].finish_reason === "length")
    throw new TranslationError("AI 输出达到长度上限，请选取较短的段落后重试。");
  if (
    envelope.choices[0].finish_reason &&
    envelope.choices[0].finish_reason !== "stop"
  )
    throw new TranslationError("AI 未返回完整译文，原文已保留。");
  return z.string().parse(envelope.choices[0].message.content);
}

function extensionPolicy(pair: LanguagePair): DraftPolicy {
  return pair.sourceLanguage === "de"
    ? germanPolicy(pair.targetLanguage)
    : { ...englishPolicy, knownMeanings: englishMeanings };
}

function validateGenerated(
  result: Generation,
  blocks: SourceBlock[],
  retention: Retention,
  pair: LanguagePair,
  assembled = false,
  priority?: NotebookPriority,
) {
  const keep =
    pair.sourceLanguage === "de" ? keepGermanExpression : keepAIExpression;
  const restored = restoreAndValidate(result, blocks);
  if (pair.sourceLanguage === "de") {
    for (const term of restored.terms) {
      const fields = [
        term.meaning,
        term.explanation,
        term.exampleTranslation,
        term.grammar.note,
      ];
      if (
        (pair.targetLanguage === "en" &&
          fields.some((s) => /[\u3400-\u9fff]/.test(s))) ||
        (pair.targetLanguage === "zh-CN" &&
          !/[\u3400-\u9fff]/.test(term.meaning))
      )
        throw new TranslationError(
          `AI 词卡未使用${targetName(pair.targetLanguage)}释义。`,
          true,
        );
    }
  }
  const appearances = new Map<string, { block: SourceBlock; form: string }[]>();
  for (const [index, paragraph] of restored.paragraphs.entries()) {
    const block = blocks[index];
    if (isLiteral(block)) continue;
    if (paragraph.translationStatus === "refused")
      throw new TranslationError("AI 未能翻译此段，已保留原文。");
    const plain = block.masked.replace(/⟦PROTECTED_\d+_\d+⟧/g, "");
    const letters = (plain.match(/\p{Script=Latin}/gu) ?? []).length;
    const termSegments = paragraph.segments.filter(
      (segment) => segment.type === "term",
    );
    if (block.kind !== "heading" && letters >= 16) {
      let prose = paragraph.segments
        .filter((segment) => segment.type === "text")
        .map((segment) => segment.text)
        .join("");
      for (const value of Object.values(block.protected))
        prose = prose.replace(value, "");
      if (!hasTargetProse(plain, prose, pair))
        throw new TranslationError(
          `AI 学习版缺少${targetName(pair.targetLanguage)}正文。`,
          true,
        );
      // Only legacy providers place terms themselves. Draft placement already
      // applies the short-sentence cap to the visible prose.
      const maximum = shortExpressionLimit(letters, retention);
      if (!assembled && maximum) {
        const isolatedWords = new Set(
          termSegments
            .filter(
              (segment) =>
                keep(segment.text, segment.sentence) &&
                !/\s/.test(segment.text.trim()),
            )
            .map((segment) => segment.termId),
        );
        if (isolatedWords.size > maximum)
          throw new TranslationError("AI 将短句拆成过多零散词语。", true);
      }
    }
    for (const segment of termSegments) {
      if (
        !citationMatchesSource(block, segment.sentence, pair.sourceLanguage) ||
        !citationContainsForm(segment.sentence, segment.text)
      )
        throw new CitationError(
          `AI 词卡原句或英文表达与原文不符（本批第 ${index + 1} 段）。原文已保留。`,
          `第 ${index + 1} 个 block 的词卡引用不符。sentence 只填本 block 的 sentences 中包含 text 的 id；text 必须逐字取自该句，保留原大小写、时态和单复数，不能用 lemma 代替实际形式。`,
        );
      // In an assembled draft the card example is copied from this exact
      // verified sentence. Only legacy replies supply an independent example.
      if (assembled) continue;
      const locations = appearances.get(segment.termId) ?? [];
      locations.push({ block, form: segment.text });
      appearances.set(segment.termId, locations);
    }
  }
  // The shared planner already selected and placed these expressions. A second
  // dictionary pass would override its budget and reinsert rejected candidates.
  if (assembled) return restored;
  // A vocabulary item's reusable example belongs to one actual appearance;
  // each occurrence above still keeps its own paragraph-specific sentence.
  for (const term of restored.terms) {
    const locations = appearances.get(term.id);
    if (
      locations &&
      !locations.some(
        ({ block, form }) =>
          citationMatchesSource(block, term.example, pair.sourceLanguage) &&
          citationContainsForm(term.example, form),
      )
    )
      throw new CitationError(
        "AI 例句不是对应段落原句，或未包含该词实际形式。",
        "有词条的 example 引用错误。example 只填实际使用此 termId 的某个 block 的 sentences id，该句必须包含那次 term 片段的 text。exampleTranslation 翻译这条完整原句。",
      );
  }
  if (pair.sourceLanguage === "de") {
    const inputs = draftInputs(blocks, retention, "de");
    result.paragraphs.forEach((paragraph, i) =>
      checkLegacyGerman(paragraph.segments, inputs[i], pair.targetLanguage),
    );
  }
  const legacy =
    pair.sourceLanguage === "en"
      ? recoverRepeatedEnglish(result, blocks, retention)
      : result;
  // Preserve source validation above, then turn basic words/compound fragments
  // back into their supplied Chinese meaning locally, without another API call.
  const used = new Set<string>();
  const supplemental: Generation["terms"] = [];
  const supplementalPrefix = `l${crypto.randomUUID().slice(0, 8)}`;
  const policy = extensionPolicy(pair);
  const sources = citationSources(blocks, pair.sourceLanguage);
  let changed = legacy !== result;
  const paragraphs = legacy.paragraphs.map((paragraph, index) => {
    const sourceSegments =
      pair.sourceLanguage === "de" && pair.targetLanguage === "zh-CN"
        ? deduplicateGermanGlosses(paragraph.segments)
        : paragraph.segments;
    if (sourceSegments !== paragraph.segments) changed = true;
    const sentences = sources[index].sentences;
    const rejected = conflictingLegacyTerms(sourceSegments, sentences, policy);
    const available = retentionDensity(blocks[index], retention).target;
    const eligible = sourceSegments.filter(
      (s): s is Extract<Segment, { type: "term" }> =>
        s.type === "term" && !rejected.has(s) && keep(s.text, s.sentence),
    );
    const preferred = new Set<Segment>(
      priority
        ? eligible.filter((s) =>
            priority(
              s.text,
              s.meaning,
              result.terms.find((t) => t.id === s.termId)?.lemma,
            ),
          )
        : [],
    );
    const selected =
      pair.sourceLanguage === "de"
        ? selectGermanTerms(
            eligible,
            sentences.map((s) => s.text).join(" "),
            result.terms,
            available,
            preferred,
          )
        : new Set<Segment>(
            eligible
              .sort(
                (a, b) => Number(preferred.has(b)) - Number(preferred.has(a)),
              )
              .slice(0, available),
          );
    const cleaned = {
      ...paragraph,
      segments: sourceSegments.reduce<Segment[]>((segments, segment) => {
        if (segment.type === "term") {
          if (selected.has(segment)) {
            used.add(segment.termId);
          } else {
            if (
              pair.targetLanguage === "zh-CN" &&
              !/[\u3400-\u9fff]/.test(segment.meaning)
            )
              throw new TranslationError("AI 普通词缺少中文译文。", true);
            segment = { type: "text", text: segment.meaning };
            changed = true;
          }
        }
        const previous = segments.at(-1);
        if (previous?.type === "text" && segment.type === "text")
          previous.text += segment.text;
        else segments.push({ ...segment });
        return segments;
      }, []),
    };
    // Do not reinsert a rejected expression or re-plan a recovered paragraph.
    if (
      pair.sourceLanguage === "de" ||
      rejected.size ||
      paragraph !== result.paragraphs[index]
    )
      return cleaned;
    const filled = retainLearningExpressions(
      blocks[index],
      cleaned.segments,
      retention,
      `${supplementalPrefix}_${index}`,
      "本地补充",
      pair,
      priority,
    );
    if (filled.terms.length) {
      changed = true;
      supplemental.push(...filled.terms);
    }
    return { ...cleaned, segments: filled.segments };
  });
  // A meaning becoming prose must pass the same code/link/structure checks.
  return changed
    ? restoreAndValidate(
        {
          ...result,
          paragraphs,
          terms: [
            ...result.terms.filter((term) => used.has(term.id)),
            ...supplemental,
          ],
        },
        blocks,
      )
    : restored;
}

function namespaceChunk(result: Generation, index: number) {
  return {
    ...result,
    terms: result.terms.map((term) => ({
      ...term,
      id: `a${index}_${term.id}`,
    })),
    paragraphs: result.paragraphs.map((paragraph) => ({
      ...paragraph,
      segments: paragraph.segments.map((segment) =>
        segment.type === "term"
          ? { ...segment, termId: `a${index}_${segment.termId}` }
          : segment,
      ),
    })),
  };
}

// The envelope, order and IDs have already passed batch checks. Only draft
// rows are self-contained: legacy replies can share a term across paragraphs.
function validateDraftRows(
  draft: LearningDraft,
  inputs: DraftInput[],
  sources: SourceBlock[],
  context: TranslationContext,
  policy: DraftPolicy,
) {
  const failed = new Set<string>();
  const accepted: Generation = {
    title: draft.title,
    paragraphs: [],
    terms: [],
  };
  let refused = false;
  let markup = false;
  for (const [i, row] of draft.paragraphs.entries()) {
    const source = sources[i];
    if (row.id !== source.id || row.id !== inputs[i].id)
      throw new Error("补译段落 ID 不符");
    // Preserve the shared 100-card limit and monotonically assigned IDs.
    // Cards from a rejected row must not enter this or any later checkpoint.
    const terms = accepted.terms.slice();
    try {
      const priority = context.notebookPriority;
      const paragraph = assembleDraft(
        row,
        inputs[i],
        terms,
        priority
          ? {
              ...policy,
              prefer: priority,
              preferredCandidates: (input, translation, proposed) =>
                preferredLocalCandidates(
                  source,
                  input,
                  translation,
                  proposed,
                  policy,
                  priority,
                ),
            }
          : policy,
      );
      if (paragraph.translationStatus === "refused") {
        refused = true;
        failed.add(row.id);
        continue;
      }
      if (
        protectedTokenError(source, row.translation) ||
        hasBrokenLinkBoundaries(source, row.translation)
      ) {
        markup = true;
        failed.add(row.id);
        context.onDraftIssue?.(row.id, "protected-marker");
        continue;
      }
      const generation = generationSchema.parse({
        title: draft.title,
        paragraphs: [paragraph],
        terms: terms.slice(accepted.terms.length),
      });
      restoreHeadingLevels(generation, [source]);
      restoreEscapedNumbering(generation, [source]);
      const checked = validateGenerated(
        generation,
        [source],
        context.retention,
        policy,
        true,
      );
      accepted.paragraphs.push(...checked.paragraphs);
      accepted.terms.push(...checked.terms);
    } catch (error) {
      // Only local assembly/validation runs here. Transport, credential and
      // storage failures must stay outside this loop and abort the request.
      if (
        !(error instanceof MarkdownStructureError) &&
        !(error instanceof TranslationError) &&
        !(error instanceof z.ZodError) &&
        !(error instanceof Error && error.constructor === Error)
      )
        throw error;
      failed.add(row.id);
      if (error instanceof MarkdownStructureError)
        context.onDraftIssue?.(row.id, "markdown-structure");
    }
  }
  return { accepted, failed, refused, markup };
}

async function aiTranslation(
  blocks: SourceBlock[],
  context: TranslationContext,
  fetcher: typeof fetch,
  onResult: (result: Generation) => Promise<void>,
  parallelSourceIds: Set<string>,
): Promise<Generation> {
  if (!context.ai)
    throw new TranslationError("请在插件设置中填写自己的 AI 服务与 API Key。");
  const pair = translationLanguages(context);
  const policy = extensionPolicy(pair);
  const connection = context.ai;
  context.signal?.throwIfAborted();
  const provider = providerOf(connection);
  const endpoint = apiUrl(
    connection,
    provider === "anthropic" ? "messages" : "chat/completions",
  );
  const prose: SourceBlock[] = [];
  const passthrough: Generation = {
    title: "AI 学习版",
    terms: [],
    paragraphs: [],
  };
  for (const block of blocks) {
    if (!isLiteral(block) && hasSourceProse(block.masked)) prose.push(block);
    else
      passthrough.paragraphs.push({
        id: block.id,
        original: block.original,
        segments: [{ type: "text", text: block.original }],
      });
  }
  const model =
    connection.model?.trim() ||
    (prose.length
      ? await automaticModel(connection, fetcher, context.signal)
      : "");
  context.signal?.throwIfAborted();
  // Start with a smaller chunk so the top of the article becomes readable sooner.
  // Subsequent viewports have already been prefetched in small windows.
  // Don't pay for a separate short first prompt on every scroll.
  const first = chunkBlocks(prose, context.continuation ? 3000 : 1000)[0];
  const chunks = first
    ? [first, ...chunkBlocks(prose.slice(first.length), 3000)]
    : [];
  const queue = requestQueue(2);
  const abort = new AbortController();
  const signal = AbortSignal.any([
    abort.signal,
    ...(context.signal ? [context.signal] : []),
  ]);
  let completed = 0;
  context.onProgress?.({
    stage: "translating",
    completed,
    total: chunks.length,
  });
  let paragraphFailure: TranslationError | undefined;
  const results = await Promise.all(
    chunks.map((chunk, index) =>
      queue(async () => {
        const strictDraft =
          provider === "openai" &&
          pair.sourceLanguage === "en" &&
          supportsEnglishDraftSchema(model);
        let draftRetry: ReturnType<typeof planDraftRetry>;
        let checkpoint: Generation | undefined;
        let validationFeedback = "";
        let result: Generation;
        let stats: DraftStats | undefined;
        while (true) {
          if (signal.aborted)
            throw new TranslationError("AI 翻译已停止，请重试。");
          const requested = draftRetry?.requested ?? chunk;
          const sources = draftRetry?.sources ?? chunk;
          const allInputs = draftInputs(
            sources,
            context.retention,
            pair.sourceLanguage,
          );
          const inputs = draftRetry
            ? allInputs.filter(draftRetry.needsRetry)
            : allInputs;
          const request = draftRequest(
            inputs,
            policy,
            strictDraft ? "compact-strict" : "compact",
          );
          const { system } = request;
          try {
            const raw = await requestJson(
              fetcher,
              endpoint,
              {
                method: "POST",
                headers: {
                  ...authHeaders(connection),
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  model,
                  ...(provider === "anthropic" ? { system } : {}),
                  messages: [
                    ...(provider === "anthropic"
                      ? []
                      : [{ role: "system", content: system }]),
                    {
                      role: "user",
                      content: JSON.stringify({
                        ...pair,
                        retention: context.retention,
                        blocks: request.blocks.map((block) => ({
                          ...block,
                          prefer: preferredExpression(block, pair),
                        })),
                        ...(validationFeedback && { validationFeedback }),
                      }),
                    },
                  ],
                  ...(provider === "anthropic"
                    ? {}
                    : {
                        response_format: strictDraft
                          ? englishDraftFormat(inputs)
                          : { type: "json_object" },
                      }),
                  ...(provider === "openai"
                    ? { max_completion_tokens: 8192, store: false }
                    : { max_tokens: 8192 }),
                  ...(endpoint.hostname === "api.deepseek.com"
                    ? { thinking: { type: "disabled" } }
                    : {}),
                }),
              },
              {
                timeout: 90000,
                limit: 1024 * 1024,
                label: "AI 翻译",
                signal,
              },
            );
            signal.throwIfAborted();
            rejectCredentialEcho(raw, connection);
            const response = normalizeDraftEnvelope(
              parseModelJson(responseText(raw, provider)),
              requested,
            );
            let draft = isLearningDraft(response, pair.sourceLanguage)
              ? readLearningDraft(response, pair.sourceLanguage)
              : undefined;
            if (draftRetry) {
              if (!draft) throw new Error("补译缺少译文底稿");
              draft = draftRetry.merge(draft);
            }
            if (!draft) {
              const legacy = resolveAICitations(
                generationSchema.parse(response),
                citationSources(chunk, pair.sourceLanguage),
              );
              if (
                legacy.paragraphs.some((p) => p.translationStatus === "refused")
              )
                throw new TranslationError("AI 未能翻译此段，已保留原文。");
              restoreHeadingLevels(legacy, sources);
              restoreEscapedNumbering(legacy, sources);
              result = validateGenerated(
                legacy,
                sources,
                context.retention,
                pair,
                false,
                context.notebookPriority,
              );
              break;
            }
            const supplemented = new Set<string>();
            const { accepted, failed, refused, markup } = validateDraftRows(
              draft,
              allInputs,
              sources,
              context,
              {
                ...policy,
                localWord: localDraftWord(pair),
                fallbackCandidates: localSuggestions(pair, supplemented),
                onCandidateRejected:
                  context.onCandidateRejected &&
                  ((id, reason) => {
                    if (!draftRetry || draftRetry.needsRetry({ id }))
                      context.onCandidateRejected?.(id, reason);
                  }),
              },
            );
            if (failed.size && !validationFeedback && !refused) {
              draftRetry = planDraftRetry(draft, chunk, failed);
              if (accepted.paragraphs.length) checkpoint = accepted;
              validationFeedback = `只补译所列段落，按原 ID 和顺序返回。请将可见文字完整译成${targetName(pair.targetLanguage)}，保护标记须各保留一次，不添加列表、标题或链接。`;
              continue;
            }
            if (failed.size) {
              const reason = refused
                ? "AI 未能翻译此段。"
                : markup
                  ? "AI 输出未通过代码或链接保护检查。"
                  : "AI 输出未通过译文或段落结构检查。";
              paragraphFailure ??= new TranslationError(
                `第 ${index + 1}/${chunks.length} 批未完成。${reason}已保留原文。`,
                false,
                "paragraph",
              );
            }
            result = accepted;
            if (context.onDraftStats && !failed.size) {
              stats = { candidates: 0, selected: 0, supplemented: 0 };
              for (const [i, row] of draft.paragraphs.entries()) {
                stats.candidates += row.candidates.length;
                for (const segment of result.paragraphs[i].segments) {
                  if (segment.type !== "term") continue;
                  const local =
                    supplemented.has(row.id) ||
                    (context.notebookPriority &&
                      !row.candidates.some(
                        (item) =>
                          item &&
                          typeof item === "object" &&
                          "text" in item &&
                          item.text === segment.text,
                      ));
                  if (local) stats.supplemented++;
                  else stats.selected++;
                }
              }
            }
            for (const id of draftRetry?.parallelIds ?? [])
              if (!failed.has(id)) parallelSourceIds.add(id);
            break;
          } catch (error) {
            if (signal.aborted) throw new TranslationError("AI 翻译已停止。");
            if (
              !validationFeedback &&
              !(error instanceof TranslationError && !error.retryable)
            ) {
              validationFeedback =
                pair.sourceLanguage === "de"
                  ? `请按原 id 顺序返回各段完整${targetName(pair.targetLanguage)} translation 和独立 candidates。每句只翻译一次，底稿中不要夹入学习词或释义。完整保留保护标记，候选 sentence 只填本段原句 id。`
                  : error instanceof CitationError
                    ? error.feedback
                    : "上次输出未通过检查。请按 id 和顺序返回各段完整中文 chinese 和独立 candidates，避免中英重复，保留所有保护标记。";
              continue;
            }
            if (checkpoint) {
              try {
                await onResult(namespaceChunk(checkpoint, index));
              } catch {
                abort.abort();
                throw new TranslationError(
                  "已通过校验的段落未能在本机显示或保存。",
                );
              }
            }
            abort.abort();
            if (error instanceof TranslationError && !error.retryable)
              throw error;
            const reason =
              error instanceof TranslationError
                ? error.message
                : error instanceof SyntaxError
                  ? "AI 返回的 JSON 未通过解析。"
                  : error instanceof z.ZodError
                    ? "AI 返回的字段未通过格式检查。"
                    : error instanceof Error &&
                        /标记|链接|代码|HTML/.test(error.message)
                      ? "AI 输出未通过代码或链接保护检查。"
                      : "AI 输出未通过段落结构检查。";
            throw new TranslationError(
              `第 ${index + 1}/${chunks.length} 批未完成。${reason}已完成的译文会保留。`,
            );
          }
        }
        // A display or storage failure must never purchase another translation.
        const named = namespaceChunk(result, index);
        try {
          if (named.paragraphs.length) await onResult(named);
          if (stats) context.onDraftStats?.(stats);
          context.onProgress?.({
            stage: "translating",
            completed: ++completed,
            total: chunks.length,
          });
        } catch {
          abort.abort();
          throw new TranslationError("译文通过校验，但未能在本机显示或保存。");
        }
        return named;
      }),
    ),
  );
  // Only a literal or a row with no source prose may use the original.
  // Never count a rejected translation as a successful paragraph.
  if (paragraphFailure) {
    if (passthrough.paragraphs.length) await onResult(passthrough);
    throw paragraphFailure;
  }
  const paragraphs = new Map(
    [...results, passthrough]
      .flatMap((result) => result.paragraphs)
      .map((paragraph) => [paragraph.id, paragraph]),
  );
  return {
    title: "AI 学习版",
    terms: results.flatMap((result) => result.terms),
    paragraphs: blocks.map((block) => paragraphs.get(block.id)!),
  };
}

async function vocabularyId(
  word: Pick<Word, "lemma" | "meaning" | "partOfSpeech">,
  sourceLanguage: string,
) {
  const key = JSON.stringify([
    sourceLanguage,
    word.lemma.normalize("NFKC").toLowerCase(),
    word.partOfSpeech,
    word.meaning.normalize("NFKC"),
  ]);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return `local-word-${Array.from(new Uint8Array(hash), (value) =>
    value.toString(16).padStart(2, "0"),
  )
    .join("")
    .slice(0, 32)}`;
}

export async function translateArticle(
  input: ArticleInput,
  context: TranslationContext,
  fetcher: typeof fetch = fetch,
): Promise<ArticleDetail> {
  translationLanguages(context);
  context.signal?.throwIfAborted();
  const valid = inputSchema.safeParse(input);
  if (!valid.success)
    throw new TranslationError(
      "正文无效或超过单次 80 段 / 20,000 字符上限，请选取较短内容。正文没有被截断。",
    );
  let offset = 0;
  const blocks = valid.data.blocks.map((block, index) => {
    if (/⟦PROTECTED_\d+_\d+⟧/.test(block.markdown))
      throw new TranslationError("原文包含保留的保护标记，请改选其他段落。");
    const parsed = parseSource(block.markdown, {
      translateLinkLabels: true,
      protectLinkAddresses: true,
    });
    if (
      parsed.length !== 1 ||
      !["paragraph", "heading", "code", "html", "thematicBreak"].includes(
        parsed[0].kind,
      )
    )
      throw new TranslationError(
        "网页段落结构不受支持，请选取普通正文或标题。",
      );
    const source = parsed[0];
    const wordOffset = block.wordOffset ?? offset;
    if (
      valid.data.blocks[index + 1]?.wordOffset === undefined &&
      index + 1 < valid.data.blocks.length
    )
      offset =
        wordOffset +
        (isLiteral(source) ? 0 : wordCount(readable(source.masked)));
    const rename = (text: string) =>
      text.replace(/⟦PROTECTED_0_(\d+)⟧/g, `⟦PROTECTED_${index}_$1⟧`);
    return {
      ...source,
      id: block.id,
      wordOffset,
      masked: translationProse(rename(source.masked)),
      protected: Object.fromEntries(
        Object.entries(source.protected).map(([token, value]) => [
          rename(token),
          value,
        ]),
      ),
      ...(source.linkBoundaries
        ? {
            linkBoundaries: source.linkBoundaries.map(({ open, close }) => ({
              open: rename(open),
              close: rename(close),
            })),
          }
        : {}),
    };
  });
  const partialParagraphs = new Map<string, Generation["paragraphs"][number]>();
  const partialTerms = new Map<string, Generation["terms"][number]>();
  const parallelSourceIds = new Set<string>();
  let emitQueue: Promise<void> = Promise.resolve();
  const emit = (generation: Generation): Promise<void> => {
    if (!context.onPartial) return Promise.resolve();
    const pending = emitQueue.then(async () => {
      context.signal?.throwIfAborted();
      generation.paragraphs.forEach((paragraph) =>
        partialParagraphs.set(paragraph.id, paragraph),
      );
      generation.terms.forEach((term) => partialTerms.set(term.id, term));
      const partial = await makeArticle(
        valid.data,
        blocks,
        {
          title: generation.title,
          terms: [...partialTerms.values()],
          paragraphs: blocks.flatMap((block) =>
            partialParagraphs.has(block.id)
              ? [partialParagraphs.get(block.id)!]
              : [],
          ),
        },
        context,
        parallelSourceIds,
      );
      context.signal?.throwIfAborted();
      await context.onPartial!(partial);
    });
    emitQueue = pending;
    return pending;
  };
  let result: Generation;
  const completed = context.completedSourceIds;
  // Filter after assigning IDs, marker indices and density to the full input.
  const pendingBlocks = completed?.size
    ? blocks.filter((block) => !completed.has(block.id))
    : blocks;
  if (context.mode === "ai")
    result = await aiTranslation(
      pendingBlocks,
      context,
      fetcher,
      emit,
      parallelSourceIds,
    );
  else {
    result = await freeTranslation(
      pendingBlocks,
      context.retention,
      fetcher,
      (completed, total) =>
        context.onProgress?.({ stage: "translating", completed, total }),
      async (generation, parallel) => {
        if (parallel) parallelSourceIds.add(generation.paragraphs[0].id);
        await emit(generation);
      },
      translationLanguages(context),
      context.notebookPriority,
    );
  }
  await emitQueue;
  context.signal?.throwIfAborted();
  return makeArticle(valid.data, blocks, result, context, parallelSourceIds);
}

async function makeArticle(
  input: ArticleInput,
  blocks: SourceBlock[],
  result: Generation,
  context: TranslationContext,
  parallelSourceIds: ReadonlySet<string>,
): Promise<ArticleDetail> {
  const positions = new Map(blocks.map((block, index) => [block.id, index]));
  const now = new Date().toISOString();
  const pair = translationLanguages(context);
  const { sourceLanguage } = pair;
  const words = new Map<string, Word>();
  await Promise.all(
    result.terms.map(async (term) => {
      words.set(term.id, {
        id: await vocabularyId(term, sourceLanguage),
        language: sourceLanguage,
        lemma: term.lemma,
        partOfSpeech: term.partOfSpeech,
        meaning: term.meaning,
        grammar: term.grammar,
        explanation: term.explanation,
        example: term.example,
        exampleTranslation: term.exampleTranslation,
        user: null,
      });
    }),
  );
  const occurrences: OccurrenceView[] = [];
  const paragraphs = result.paragraphs.map((paragraph) => {
    const position = positions.get(paragraph.id)!;
    const saveTerm = (
      segment: Extract<Segment, { type: "term" }>,
      index: number,
    ) => {
      const word = words.get(segment.termId);
      if (!word) throw new TranslationError("词卡与正文不对应，已保留原文。");
      const id = `${context.id}-o${position}-${index}`;
      occurrences.push({
        id,
        vocabularyId: word.id,
        sourceId: paragraph.id,
        form: segment.text,
        verifiedLemma: verifiedFormLemma(
          segment.text,
          word.lemma,
          sourceLanguage,
        ),
        meaning: segment.meaning,
        sentence: segment.sentence,
        targetKind: "new",
        word,
      });
      return { ...segment, occurrenceId: id };
    };
    return {
      id: `${context.id}-p${position}`,
      sourceId: paragraph.id,
      position,
      original: blocks[position].original,
      segments: paragraph.segments.map(
        (segment, index): Segment & { occurrenceId?: string } => {
          if (segment.type === "text") return segment;
          return saveTerm(segment, index);
        },
      ),
    };
  });
  const article: ArticleDetail = {
    id: context.id,
    title: input.title,
    mode: "tech",
    language: sourceLanguage,
    sourceUrl: input.sourceUrl,
    sourceText: input.blocks.map((block) => block.markdown).join("\n\n"),
    sourceBlocks: blocks,
    ...(parallelSourceIds.size
      ? { parallelSourceIds: [...parallelSourceIds] }
      : {}),
    origin: context.mode === "free" ? "extension-free" : "extension-ai",
    createdAt: now,
    generationStartedAt: null,
    generationError: null,
    generationProgress: null,
    version: {
      id: `${context.id}-v1`,
      settings: settingsSchema.parse({ retention: context.retention }),
      createdAt: now,
      coverage: {
        newWords: [...new Set(occurrences.map((item) => item.word.lemma))],
        reviewWords: [],
        requestedNew: 0,
        requestedReview: 0,
        missing: [],
      },
      paragraphs,
      occurrences,
    },
    progress: null,
    defaultGlossMode: "first",
  };
  if (context.ai && context.mode === "ai")
    rejectCredentialEcho(article, context.ai);
  return article;
}
