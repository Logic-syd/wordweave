import {
  DEFAULT_CONFIG,
  DEFAULT_REPEAT,
  MAX_BLOCKS,
  MAX_CHARACTERS,
  MAX_PAGE_BATCHES,
  normalizeAIBaseUrl,
  aiPermissionPattern,
  type ArticleInput,
  type ExtensionConfig,
  type ExtensionConfigUpdate,
  type PublicExtensionConfig,
  type ExtensionMessage,
  type ContentMessage,
  type ExtensionResponse,
  type JobRecord,
  type Retention,
  type TranslationMode,
} from "./protocol";
import {
  listNotebook,
  mergeNotebook,
  notebookCard,
  notebookIdentities,
  notebookPriorityFor,
  savedHighlightKeys,
  notebookSource,
  type NotebookSource,
} from "./notebook-store";
import { NOTEBOOK_PREFIX, NOTEBOOK_HIGHLIGHT_KEY } from "./notebook-shared";
import type { NotebookPriority } from "./notebook-priority";
import { discoverModels } from "./translation";
import { TranslationError } from "./translation-network";
import { translateJobArticle } from "./retry-article";
import {
  APPEARANCE_KEY,
  readAppearance,
  validAppearancePatch,
  type Appearance,
} from "./appearance";
import { translationLanguages, type LanguagePair } from "./languages";
import { inferAIProvider, isAIProvider, validateProvider } from "./providers";
import {
  initializeLauncher,
  launcherState,
  setLauncher,
  prepareLauncher,
  finishLauncherPermission,
} from "./launcher";

const CONFIG_KEY = "wordweave.config";
const CREDENTIAL_KEY = "wordweave.ai.session";
const PENDING_AI_KEY = "wordweave.ai.pending";
// The old article library is left untouched; translations use a separate evictable cache.
const CACHE_KEY = "wordweave.translation.cache";
const MAX_BYTES = 3 * 1024 * 1024;
const workerId = crypto.randomUUID();
type LocalJob = JobRecord &
  Partial<LanguagePair> & {
    input: ArticleInput;
    retention: Retention;
    translationMode: TranslationMode;
    fingerprint: string;
    providerSignature: string;
    /** Only follow-up jobs share cache capacity. Independent starts keep their own slot. */
    readingGroupId?: string;
    touched: number;
    workerId: string;
    runToken: string | null;
  };
type TranslationCache = { version: 1; jobs: LocalJob[] };
type ObjectValue = Record<string, unknown>;
class RequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
const storageReady = Promise.all([
  chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }),
  chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }),
]);
initializeLauncher(storageReady);
const running = new Map<string, Promise<void>>();
const activeJobs = new Map<string, LocalJob>();
const aiRequests = new Set<AbortController>();
const stoppedMessage =
  "AI 设置已更改或 Key 已清除，翻译已停止。已完成的段落已保留。";
const liveResults = new Map<
  string,
  Pick<JobRecord, "article" | "progress" | "revision">
>();
const persistenceFailures = new Map<string, string>();
let storageQueue: Promise<unknown> = Promise.resolve();
let initialization: Promise<void> | undefined;
function serial<T>(action: () => Promise<T>): Promise<T> {
  const result = storageQueue.then(action, action);
  storageQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
function record(value: unknown): value is ObjectValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function retention(value: unknown): value is Retention {
  return value === "low" || value === "medium" || value === "high";
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(value))
    throw new RequestError("记录编号无效。", 400);
}
function normalizedConfig(saved: unknown): ExtensionConfig {
  const source = record(saved) ? saved : {};
  return {
    ...DEFAULT_CONFIG,
    sourceLanguage: source.sourceLanguage === "de" ? "de" : "en",
    targetLanguage:
      source.sourceLanguage === "de" && source.targetLanguage === "en"
        ? "en"
        : "zh-CN",
    // An older website-backed installation never opts a person into paid AI.
    translationMode: source.translationMode === "ai" ? "ai" : "free",
    aiProvider: isAIProvider(source.aiProvider)
      ? source.aiProvider
      : inferAIProvider(
          typeof source.aiBaseUrl === "string" ? source.aiBaseUrl : "",
        ),
    aiBaseUrl:
      typeof source.aiBaseUrl === "string"
        ? source.aiBaseUrl
        : DEFAULT_CONFIG.aiBaseUrl,
    aiApiKey: typeof source.aiApiKey === "string" ? source.aiApiKey : "",
    aiModel: typeof source.aiModel === "string" ? source.aiModel : "",
    serverUrl:
      typeof source.serverUrl === "string"
        ? source.serverUrl
        : DEFAULT_CONFIG.serverUrl,
    accessToken:
      typeof source.accessToken === "string" ? source.accessToken : "",
    retention: retention(source.retention) ? source.retention : "medium",
    repeatMode:
      source.repeatMode === "once" || source.repeatMode === "all"
        ? source.repeatMode
        : DEFAULT_REPEAT,
    glossMode:
      source.glossMode === "all" || source.glossMode === "click"
        ? source.glossMode
        : "first",
  };
}
async function config(): Promise<ExtensionConfig> {
  const [local, session] = await Promise.all([
    chrome.storage.local.get(CONFIG_KEY),
    chrome.storage.session.get(CREDENTIAL_KEY),
  ]);
  const value = normalizedConfig(local[CONFIG_KEY]);
  const secret = session[CREDENTIAL_KEY];
  value.aiApiKey =
    record(secret) &&
    secret.aiProvider === value.aiProvider &&
    secret.aiBaseUrl === value.aiBaseUrl &&
    typeof secret.aiApiKey === "string"
      ? secret.aiApiKey
      : "";
  value.accessToken = "";
  return value;
}
function publicConfig(value: ExtensionConfig): PublicExtensionConfig {
  return {
    translationMode: value.translationMode,
    aiProvider: value.aiProvider,
    aiBaseUrl: value.aiBaseUrl,
    aiModel: value.aiModel,
    ...translationLanguages(value),
    retention: value.retention,
    glossMode: value.glossMode,
    hasApiKey: !!value.aiApiKey,
  };
}
async function saveConfig(value: ExtensionConfig) {
  // Persistent preferences never contain credentials, including the obsolete website token.
  await chrome.storage.local.set({
    [CONFIG_KEY]: { ...value, aiApiKey: "", accessToken: "" },
  });
  if (value.aiApiKey)
    await chrome.storage.session.set({
      [CREDENTIAL_KEY]: {
        aiProvider: value.aiProvider,
        aiBaseUrl: value.aiBaseUrl,
        aiApiKey: value.aiApiKey,
      },
    });
  else await chrome.storage.session.remove(CREDENTIAL_KEY);
}
function assertConfigUpdate(
  update: unknown,
): asserts update is ExtensionConfigUpdate {
  if (
    !record(update) ||
    typeof update.translationMode !== "string" ||
    !["free", "ai"].includes(update.translationMode) ||
    !retention(update.retention) ||
    typeof update.glossMode !== "string" ||
    !["all", "first", "click"].includes(update.glossMode) ||
    (update.sourceLanguage !== undefined &&
      !["en", "de"].includes(String(update.sourceLanguage))) ||
    (update.targetLanguage !== undefined &&
      !["zh-CN", "en"].includes(String(update.targetLanguage))) ||
    typeof update.aiBaseUrl !== "string" ||
    update.aiBaseUrl.length > 2048 ||
    (update.aiApiKey !== undefined &&
      (typeof update.aiApiKey !== "string" || update.aiApiKey.length > 2048)) ||
    typeof update.aiModel !== "string" ||
    update.aiModel.length > 200 ||
    (update.aiProvider !== undefined &&
      update.aiProvider !== "" &&
      !isAIProvider(update.aiProvider))
  )
    throw new RequestError("插件设置无效。", 400);
}
function resolveConfigUpdate(
  update: ExtensionConfigUpdate,
  previous: ExtensionConfig,
) {
  const pair = translationLanguages({
    sourceLanguage: update.sourceLanguage ?? previous.sourceLanguage,
    targetLanguage: update.targetLanguage ?? previous.targetLanguage,
  });
  const next = normalizedConfig({
    ...update,
    ...pair,
    repeatMode: previous.repeatMode,
  });
  next.aiModel = next.aiModel.trim();
  if (next.aiBaseUrl) next.aiBaseUrl = normalizeAIBaseUrl(next.aiBaseUrl);
  const sameDestination =
    previous.aiProvider === next.aiProvider &&
    previous.aiBaseUrl === next.aiBaseUrl;
  // The UI sends a key only when the user enters a replacement.
  next.aiApiKey =
    update.aiApiKey === undefined
      ? sameDestination
        ? previous.aiApiKey
        : ""
      : update.aiApiKey.trim();
  if (
    previous.aiApiKey &&
    previous.aiApiKey === next.aiApiKey &&
    !sameDestination
  )
    throw new RequestError(
      "更换服务商后，请填写对应的新 Key，不能沿用其他服务的 Key。",
      400,
    );
  if (next.translationMode === "ai") aiConnection(next);
  return next;
}
async function applyConfigUpdate(update: ExtensionConfigUpdate) {
  const previous = await config();
  const next = resolveConfigUpdate(update, previous);
  if (next.translationMode === "ai") await aiConfigured(next);
  const credentialChanged =
    previous.aiProvider !== next.aiProvider ||
    previous.aiBaseUrl !== next.aiBaseUrl ||
    previous.aiApiKey !== next.aiApiKey;
  if (
    credentialChanged ||
    JSON.stringify(translationLanguages(previous)) !==
      JSON.stringify(translationLanguages(next)) ||
    (previous.translationMode === "ai" && next.translationMode === "free")
  )
    await stopAiRequests();
  // Erase the old credential first, so a failed replacement cannot revive it.
  if (credentialChanged) await chrome.storage.session.remove(CREDENTIAL_KEY);
  await saveConfig(next);
  return publicConfig(next);
}

// A consented save is staged only in trusted session storage before the browser
// can close the popup. It never becomes an active credential until host access
// is present, and no model/test-connection request is made during this handoff.
async function completeAiSetup(
  requestId?: string,
  granted = true,
): Promise<PublicExtensionConfig> {
  const raw = (await chrome.storage.session.get(PENDING_AI_KEY))[
    PENDING_AI_KEY
  ];
  if (!record(raw) || (requestId !== undefined && raw.requestId !== requestId))
    return publicConfig(await config());
  if (
    !granted ||
    typeof raw.expiresAt !== "number" ||
    !Number.isFinite(raw.expiresAt) ||
    raw.expiresAt <= Date.now()
  ) {
    await chrome.storage.session.remove(PENDING_AI_KEY);
    return publicConfig(await config());
  }
  try {
    identifier(raw.requestId);
    assertConfigUpdate(raw.update);
    if (raw.update.translationMode !== "ai")
      throw new RequestError("待授权的 AI 设置无效。", 400);
    const next = resolveConfigUpdate(raw.update, await config());
    if (
      !(await chrome.permissions.contains({
        origins: [aiPermissionPattern(next.aiBaseUrl)],
      }))
    )
      return publicConfig(await config());
    const saved = await applyConfigUpdate(raw.update);
    await chrome.storage.session.remove(PENDING_AI_KEY);
    return saved;
  } catch (error) {
    await chrome.storage.session.remove(PENDING_AI_KEY);
    throw error;
  }
}
async function prepareAiSetup(
  requestId: string,
  update: ExtensionConfigUpdate,
) {
  if (update.translationMode !== "ai")
    throw new RequestError("请选择 AI 翻译后保存。", 400);
  const next = resolveConfigUpdate(update, await config());
  const pendingUpdate: ExtensionConfigUpdate = {
    translationMode: "ai",
    aiProvider: next.aiProvider,
    aiBaseUrl: next.aiBaseUrl,
    aiApiKey: next.aiApiKey,
    aiModel: next.aiModel,
    ...translationLanguages(next),
    retention: next.retention,
    glossMode: next.glossMode,
  };
  await chrome.storage.session.remove(PENDING_AI_KEY);
  await chrome.storage.session.set({
    [PENDING_AI_KEY]: {
      requestId,
      expiresAt: Date.now() + 5 * 60_000,
      update: pendingUpdate,
    },
  });
  // Includes already granted access and grants that beat the prepare message.
  return completeAiSetup(requestId);
}

async function cache(): Promise<TranslationCache> {
  const saved = (await chrome.storage.local.get(CACHE_KEY))[CACHE_KEY];
  if (!record(saved) || saved.version !== 1 || !Array.isArray(saved.jobs))
    return { version: 1, jobs: [] };
  return saved as unknown as TranslationCache;
}

// MV3 can stop the worker between displaying a paragraph and clicking a
// word. Checkpoint only cards actually sent to a reader. Session storage is
// restricted to trusted extension contexts and never used as a notebook.
const cardKey = (id: string) => `wordweave.translation.cards.${id}`;
type CardCheckpoint = { current: NotebookSource[]; previous: NotebookSource[] };
const retryCards = new WeakMap<LocalJob, NotebookSource[]>();
async function checkpointCards(job: LocalJob, current: NotebookSource[]) {
  try {
    const previous = retryCards.get(job) ?? [];
    await chrome.storage.session.set({
      [cardKey(job.id)]: { current, previous },
    });
  } catch {
    // A full session store must not interrupt translation or trigger a retry.
  }
}
async function forgetCards(id: string) {
  await chrome.storage.session.remove(cardKey(id)).catch(() => undefined);
}
async function interruptedCards(id: string): Promise<CardCheckpoint> {
  const key = cardKey(id);
  const saved = await chrome.storage.session.get(key).catch(() => undefined);
  const value = saved?.[key];
  if (
    !record(value) ||
    !Array.isArray(value.current) ||
    !Array.isArray(value.previous)
  )
    return { current: [], previous: [] };
  return { current: value.current, previous: value.previous };
}

const groupId = (job: LocalJob) => job.readingGroupId ?? job.id;

// Keep separate job IDs for word cards and retries. Together these windows
// occupy no more source text than one ordinary translation would have.
function readingGroup(
  jobs: LocalJob[],
  previous: LocalJob,
  input: ArticleInput,
  id: string,
) {
  const group = groupId(previous);
  const blocks = [...input.blocks];
  for (const job of jobs)
    if (groupId(job) === group) blocks.push(...job.input.blocks);
  return blocks.length <= MAX_BLOCKS &&
    blocks.reduce((sum, block) => sum + block.markdown.length, 0) <=
      MAX_CHARACTERS
    ? group
    : id;
}

async function persist(value: TranslationCache, keepId?: string) {
  const evicted: string[] = [];
  if (value.jobs.length > MAX_PAGE_BATCHES) {
    const priority = (job: LocalJob) =>
      job.status === "running" || job.id === keepId
        ? Number.MAX_SAFE_INTEGER
        : job.touched;
    const newest = [...value.jobs].sort((a, b) => priority(b) - priority(a));
    const keep = new Set<string>();
    for (const job of newest) {
      keep.add(groupId(job));
      if (keep.size === MAX_PAGE_BATCHES) break;
    }
    value.jobs = value.jobs.filter((job) => {
      if (keep.has(groupId(job))) return true;
      evicted.push(job.id);
      return false;
    });
  }
  // The byte limit remains absolute, even inside a single reading group.
  while (
    new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_BYTES
  ) {
    const candidate = value.jobs
      .filter((job) => job.status !== "running" && job.id !== keepId)
      .sort((a, b) => a.touched - b.touched)[0];
    if (!candidate)
      throw new RequestError("当前翻译占用的缓存过大，请选取较短正文。", 413);
    value.jobs = value.jobs.filter((job) => job.id !== candidate.id);
    evicted.push(candidate.id);
  }
  try {
    await chrome.storage.local.set({ [CACHE_KEY]: value });
  } catch {
    throw new RequestError(
      "浏览器存储空间不足或写入失败。请在设置中清除翻译缓存后重试。",
      507,
    );
  }
  for (const id of evicted) {
    liveResults.delete(id);
    persistenceFailures.delete(id);
    await forgetCards(id);
  }
}
async function initialize() {
  initialization ??= (async () => {
    await storageReady;
    const previous = normalizedConfig(
      (await chrome.storage.local.get(CONFIG_KEY))[CONFIG_KEY],
    );
    // One-time migration: retain the old key for this browser session, erase its disk copy.
    // Fail closed if either storage operation fails; never quietly retain a permanent key.
    if (previous.aiApiKey || previous.accessToken) {
      if (previous.aiApiKey)
        await chrome.storage.session.set({
          [CREDENTIAL_KEY]: {
            aiProvider: previous.aiProvider,
            aiBaseUrl: previous.aiBaseUrl,
            aiApiKey: previous.aiApiKey,
          },
        });
      await chrome.storage.local.set({
        [CONFIG_KEY]: {
          ...previous,
          aiApiKey: "",
          accessToken: "",
        },
      });
    }
    const data = await cache();
    let changed = false;
    for (const job of data.jobs) {
      if (
        ["pending", "running"].includes(job.status) &&
        job.workerId !== workerId
      ) {
        job.status = "failed";
        job.runToken = null;
        job.error =
          "插件后台已重启，未完成的翻译已停止。已有学习版已保留；请主动重试，AI 重试可能再次计费。";
        changed = true;
      }
    }
    if (changed) {
      try {
        await persist(data);
      } catch {
        for (const job of data.jobs)
          if (job.status === "failed" && job.workerId !== workerId)
            persistenceFailures.set(
              job.id,
              job.error ?? "插件后台已重启，请清理存储空间后主动重试。",
            );
      }
    }
  })();
  return initialization;
}
function aiConnection(value: ExtensionConfig) {
  const baseUrl = normalizeAIBaseUrl(value.aiBaseUrl);
  const provider = validateProvider(
    value.aiProvider ?? inferAIProvider(baseUrl),
    baseUrl,
  );
  if (
    !value.aiApiKey.trim() ||
    value.aiApiKey.length > 2048 ||
    /\s/.test(value.aiApiKey)
  )
    throw new RequestError("请在插件设置中填写你自己的 AI API Key。", 400);
  return {
    provider,
    baseUrl,
    apiKey: value.aiApiKey,
    model: value.aiModel.trim(),
  };
}
async function aiConfigured(value: ExtensionConfig) {
  const connection = aiConnection(value);
  if (
    !(await chrome.permissions.contains({
      origins: [aiPermissionPattern(connection.baseUrl)],
    }))
  )
    throw new RequestError(
      "尚未授权访问此 AI 服务，请在插件设置中保存并授权。",
      403,
    );
  return connection;
}
async function translationConfig(value: ExtensionConfig) {
  if (value.translationMode === "ai") await aiConfigured(value);
  return value;
}
async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
const notebookId = async (identity: string) =>
  (await digest(identity)).slice(0, 32);
async function providerSignature(value: ExtensionConfig) {
  return value.translationMode === "free"
    ? `google-free-v15-density:${JSON.stringify(translationLanguages(value))}`
    : digest(
        JSON.stringify({
          provider: `native-providers-v15-density:${value.aiProvider}`,
          ...translationLanguages(value),
          baseUrl: normalizeAIBaseUrl(value.aiBaseUrl),
          model: value.aiModel.trim(),
          keyHash: await digest(value.aiApiKey),
        }),
      );
}
function pageUrl(sender: chrome.runtime.MessageSender) {
  const url = new URL(sender.url ?? sender.tab?.url ?? "");
  url.hash = "";
  return url.href;
}
function sourceUrl(value: string) {
  const url = new URL(value);
  url.hash = "";
  return url.href;
}
function validateInput(
  value: unknown,
  sender: chrome.runtime.MessageSender,
): ArticleInput {
  if (
    !record(value) ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    value.title.length > 120 ||
    typeof value.sourceUrl !== "string" ||
    !Array.isArray(value.blocks) ||
    value.blocks.length < 1 ||
    value.blocks.length > MAX_BLOCKS
  )
    throw new RequestError(
      "文章参数无效：最多 80 段、20,000 个字符，标题最多 120 个字符。",
      400,
    );
  let source: URL;
  try {
    source = new URL(value.sourceUrl);
  } catch {
    throw new RequestError("无法确定文章所在网页，请刷新网页后重试。", 400);
  }
  if (
    !/^https?:$/.test(source.protocol) ||
    sourceUrl(source.href) !== pageUrl(sender) ||
    source.username ||
    source.password
  )
    throw new RequestError("文章来源必须是当前网页。", 400);
  const seen = new Set<string>();
  let length = 0;
  for (const block of value.blocks) {
    if (
      !record(block) ||
      typeof block.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,50}$/.test(block.id) ||
      seen.has(block.id) ||
      (block.wordOffset !== undefined &&
        (typeof block.wordOffset !== "number" ||
          !Number.isSafeInteger(block.wordOffset) ||
          block.wordOffset < 0 ||
          block.wordOffset > MAX_PAGE_BATCHES * MAX_CHARACTERS)) ||
      typeof block.markdown !== "string" ||
      !block.markdown.trim()
    )
      throw new RequestError("文章段落无效，请重新选择正文。", 400);
    seen.add(block.id);
    length += block.markdown.length;
  }
  if (length > MAX_CHARACTERS)
    throw new RequestError(
      "正文超过 20,000 个字符，请选中较短的一节再转换。",
      400,
    );
  return {
    title: value.title.trim(),
    sourceUrl: sourceUrl(source.href),
    blocks: value.blocks as ArticleInput["blocks"],
  };
}
function publicJob(job: LocalJob, afterRevision?: number): JobRecord {
  const persistenceError = persistenceFailures.get(job.id);
  const live = liveResults.get(job.id);
  const article = live?.article ?? job.article;
  const revision = live?.revision ?? job.revision ?? 0;
  return {
    id: job.id,
    status: persistenceError ? "failed" : job.status,
    ...(!persistenceError && job.paragraphFailure
      ? { paragraphFailure: true }
      : {}),
    translationMode: job.translationMode,
    revision,
    ...(persistenceError || job.error
      ? { error: persistenceError ?? job.error }
      : {}),
    ...((live?.progress ?? job.progress)
      ? { progress: live?.progress ?? job.progress }
      : {}),
    ...(article && revision !== afterRevision ? { article } : {}),
  };
}
function assertJobPage(
  job: LocalJob,
  sender: chrome.runtime.MessageSender,
  trusted: boolean,
) {
  if (!trusted && sourceUrl(job.input.sourceUrl) !== pageUrl(sender))
    throw new RequestError("不能从其他网页读取这次翻译。", 403);
}
function findJob(data: TranslationCache, id: string) {
  const job = data.jobs.find((item) => item.id === id);
  if (!job)
    throw new RequestError("翻译缓存已过期，请在当前网页重新翻译。", 404);
  return job;
}
function safeError(error: unknown, value: ExtensionConfig) {
  let message =
    error instanceof Error ? error.message : "翻译未完成，请稍后重试。";
  for (const secret of [value.aiApiKey, value.accessToken])
    if (secret) message = message.split(secret).join("[已隐藏]");
  return message.slice(0, 400);
}
/** Called under serial(): stop network work before awaiting any storage operation. */
async function stopAiRequests(message = stoppedMessage) {
  for (const controller of aiRequests) controller.abort();
  const stopped = [...activeJobs.values()].filter(
    (job) => job.translationMode === "ai" && job.status === "running",
  );
  for (const job of stopped) {
    Object.assign(job, liveResults.get(job.id), {
      status: "failed",
      runToken: null,
      error: message,
    });
    // Detach cancelled work immediately; a late callback must not remove a new run.
    activeJobs.delete(job.id);
    running.delete(job.id);
    persistenceFailures.set(job.id, message);
  }
  if (!stopped.length) return;
  try {
    const data = await cache();
    for (const job of stopped) {
      const index = data.jobs.findIndex((item) => item.id === job.id);
      if (index >= 0) data.jobs[index] = job;
    }
    await persist(data);
    for (const job of stopped) {
      persistenceFailures.delete(job.id);
      if (job.article) await forgetCards(job.id);
    }
  } catch {
    // Cancellation still takes effect if cache storage is full or unavailable.
    // On restart, the existing lease recovery marks these runs as failed.
  }
}
async function execute(
  job: LocalJob,
  value: ExtensionConfig,
  notebookPriority: NotebookPriority | undefined,
  controller?: AbortController,
) {
  const runToken = job.runToken;
  const signal = controller?.signal;
  try {
    const ai =
      job.translationMode === "ai" ? await aiConfigured(value) : undefined;
    signal?.throwIfAborted();
    const article = await translateJobArticle(
      job.input,
      {
        id: job.id,
        mode: job.translationMode,
        ...translationLanguages(job),
        notebookPriority,
        retention: job.retention,
        continuation: !!job.readingGroupId,
        ...(ai ? { ai, signal } : {}),
        onProgress: (progress) => {
          if (signal?.aborted) return;
          liveResults.set(job.id, { ...liveResults.get(job.id), progress });
        },
        onPartial: (article) => {
          if (signal?.aborted) return;
          const previous = liveResults.get(job.id);
          liveResults.set(job.id, {
            ...previous,
            article,
            revision: (previous?.revision ?? job.revision ?? 0) + 1,
          });
        },
      },
      job.article,
    );
    signal?.throwIfAborted();
    if (
      article.id !== job.id ||
      !article.version ||
      !Array.isArray(article.version.occurrences)
    )
      throw new RequestError("翻译返回的数据不完整，请重新尝试。");
    await serial(async () => {
      if (signal?.aborted) return;
      const data = await cache();
      const current = data.jobs.find(
        (item) =>
          item.id === job.id &&
          item.runToken === runToken &&
          item.status === "running",
      );
      if (!current) return;
      current.article = article;
      current.revision =
        (liveResults.get(job.id)?.revision ?? current.revision ?? 0) + 1;
      current.progress = liveResults.get(job.id)?.progress;
      current.status = "succeeded";
      delete current.paragraphFailure;
      current.error = undefined;
      current.runToken = null;
      current.touched = Date.now();
      await persist(data, job.id);
      Object.assign(job, current);
      liveResults.delete(job.id);
      await forgetCards(job.id);
    });
  } catch (error) {
    if (signal?.aborted) return; // Cancellation was recorded by stopAiRequests().
    try {
      await serial(async () => {
        if (signal?.aborted) return;
        const data = await cache();
        const current = data.jobs.find(
          (item) => item.id === job.id && item.runToken === runToken,
        );
        if (!current) return;
        // A later failure must not discard earlier validated paragraphs.
        // Persist once at termination, with the original failed status.
        const partial = liveResults.get(job.id);
        if (partial?.article) Object.assign(current, partial);
        current.status = "failed";
        if (error instanceof TranslationError && error.scope === "paragraph")
          current.paragraphFailure = true;
        current.runToken = null;
        current.error = safeError(error, value);
        await persist(data, job.id);
        Object.assign(job, current);
        liveResults.delete(job.id);
        if (current.article) await forgetCards(job.id);
      });
    } catch {
      // The failure must be visible now even if the disk refuses its status
      // update. A restart also recovers the persisted lease as failed.
      persistenceFailures.set(
        job.id,
        "无法保存翻译缓存：请在设置中清除缓存后主动重试。",
      );
    }
  }
}
async function launch(job: LocalJob, value: ExtensionConfig) {
  const notebookPriority = await notebookPriorityFor(
    translationLanguages(job).sourceLanguage,
  );
  const controller =
    job.translationMode === "ai" ? new AbortController() : undefined;
  if (controller) aiRequests.add(controller);
  activeJobs.set(job.id, job);
  const work = execute(job, value, notebookPriority, controller);
  running.set(job.id, work);
  void work.finally(() => {
    if (running.get(job.id) === work) running.delete(job.id);
    if (activeJobs.get(job.id) === job) activeJobs.delete(job.id);
    if (controller) aiRequests.delete(controller);
  });
}
async function startJob(
  value: ExtensionConfig,
  input: ArticleInput,
  level: Retention,
  previousJobId?: string,
) {
  const signature = await providerSignature(value);
  const fingerprint = await digest(
    JSON.stringify({
      signature,
      sourceUrl: input.sourceUrl,
      title: input.title,
      blocks: input.blocks,
      retention: level,
    }),
  );
  // Caller holds serial() across configuration read, persistence and registration.
  const data = await cache();
  // Reading can pause for minutes. A different provider, model or account
  // needs a new user action, even when both services use the same AI mode.
  const previous =
    previousJobId !== undefined ? findJob(data, previousJobId) : undefined;
  if (previous) {
    if (previous.input.sourceUrl !== input.sourceUrl)
      throw new RequestError("网页已切换，请重新识别正文。", 403);
    // A verified, isolated gap may be filled later. A service, permission or
    // storage failure must still stop all automatic follow-up requests.
    if (
      persistenceFailures.has(previous.id) ||
      (previous.status !== "succeeded" &&
        !(previous.status === "failed" && previous.paragraphFailure))
    )
      throw new RequestError("上一批未完成，请先完成上一批翻译。", 409);
    if (previous.providerSignature !== signature)
      throw new RequestError("翻译设置已更改，请重新识别正文。", 409);
  }
  const existing = data.jobs.find((entry) => entry.fingerprint === fingerprint);
  if (existing)
    return {
      id: existing.id,
      status: persistenceFailures.has(existing.id) ? "failed" : existing.status,
    };
  if (
    data.jobs.filter(
      (entry) =>
        entry.status === "running" && !persistenceFailures.has(entry.id),
    ).length >= 2
  )
    throw new RequestError("已有两篇文章正在翻译，请等待完成后再试。", 429);
  const id = `local_${crypto.randomUUID()}`;
  const job: LocalJob = {
    id,
    ...(previous
      ? { readingGroupId: readingGroup(data.jobs, previous, input, id) }
      : {}),
    status: "running",
    input,
    retention: level,
    ...translationLanguages(value),
    translationMode: value.translationMode,
    providerSignature: signature,
    fingerprint,
    touched: Date.now(),
    workerId,
    runToken: crypto.randomUUID(),
    revision: 0,
    progress: {
      stage: "preparing",
      completed: 0,
      total: input.blocks.length,
    },
  };
  data.jobs.unshift(job);
  await persist(data); // Save the attempt before any billable network call.
  await launch(job, value);
  return { id: job.id, status: job.status };
}
async function loadAppearance(): Promise<Appearance> {
  const values = await chrome.storage.local.get(APPEARANCE_KEY);
  return readAppearance(values[APPEARANCE_KEY]);
}
async function updateAppearance(patch: Partial<Appearance>) {
  const previous = await loadAppearance();
  const appearance = { ...previous, ...patch };
  if (previous.theme === appearance.theme && previous.mode === appearance.mode)
    return previous;
  await chrome.storage.local.set({ [APPEARANCE_KEY]: appearance });
  await notifyReaders({ type: "ww:appearance:changed", appearance });
  return appearance;
}
async function notifyReaders(message: ContentMessage) {
  // Only notify already-injected scripts. No URL access, injection or reload.
  const tabs = await chrome.tabs.query({}).catch(() => []);
  for (const { id } of tabs) {
    if (id === undefined) continue;
    void chrome.tabs.sendMessage(id, message).catch(() => undefined);
  }
}
// Trusted storage is not readable from a content script. Invalidate the
// visible marks without broadcasting the changed word, bucket or action.
chrome.storage.onChanged?.addListener((changes, area) => {
  if (
    area === "local" &&
    Object.keys(changes).some(
      (key) =>
        key === NOTEBOOK_HIGHLIGHT_KEY || key.startsWith(NOTEBOOK_PREFIX),
    )
  )
    void notifyReaders({ type: "ww:notebook:changed" });
});
function extensionSender(
  sender: chrome.runtime.MessageSender,
  files: readonly string[],
): boolean {
  if (!sender.url) return false;
  try {
    const url = new URL(sender.url);
    return files.some(
      (file) =>
        `${url.protocol}//${url.host}${url.pathname}` ===
        chrome.runtime.getURL(file),
    );
  } catch {
    return false;
  }
}
function pageSender(sender: chrome.runtime.MessageSender): boolean {
  return (
    sender.tab?.id !== undefined &&
    /^https?:\/\//.test(sender.url ?? "") &&
    (sender.frameId ?? 0) === 0
  );
}
async function handle(
  message: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (
    sender.id !== chrome.runtime.id ||
    !record(message) ||
    typeof message.type !== "string"
  )
    throw new RequestError("此消息来源不受信任。", 403);
  const trusted = extensionSender(sender, ["popup.html", "options.html"]);
  const page = pageSender(sender);
  const info =
    message.type === "ww:appearance:get" &&
    extensionSender(sender, ["privacy.html", "usage.html"]);
  const notebook =
    (sender.frameId ?? 0) === 0 && extensionSender(sender, ["notebook.html"]);
  const notebookAction =
    notebook &&
    [
      "ww:notebook:list",
      "ww:notebook:merge",
      "ww:notebook:remove",
      "ww:appearance:get",
    ].includes(message.type);
  if (!trusted && !page && !info && !notebookAction)
    throw new RequestError("此消息来源不受信任。", 403);
  if (
    [
      "ww:appearance:set",
      "ww:config:get",
      "ww:config:set",
      "ww:config:prepare",
      "ww:config:permission",
      "ww:key:clear",
      "ww:status",
      "ww:models:list",
      "ww:cache:clear",
      "ww:launcher:set",
      "ww:launcher:prepare",
      "ww:launcher:permission",
    ].includes(message.type) &&
    !trusted
  )
    throw new RequestError("此操作仅允许在插件页面中执行。", 403);
  await initialize();
  const msg = message as ExtensionMessage;
  switch (msg.type) {
    case "ww:notebook:list":
    case "ww:notebook:merge":
    case "ww:notebook:remove": {
      if (!notebook) throw new RequestError("请在生词本页面管理生词。", 403);
      if (msg.type === "ww:notebook:list") return serial(listNotebook);
      if (msg.type === "ww:notebook:merge")
        return serial(() => mergeNotebook(msg.entries, notebookId));
      identifier(msg.id);
      await serial(() => notebookCard([msg.id], false));
      return null;
    }
    case "ww:notebook:open":
      if (!page) throw new RequestError("请从文章页打开生词本。", 403);
      await chrome.tabs.create({ url: chrome.runtime.getURL("notebook.html") });
      return null;
    case "ww:notebook:marks": {
      if (!page) throw new RequestError("仅在当前翻译页显示收藏标记。", 403);
      if (!Array.isArray(msg.jobIds) || msg.jobIds.length > MAX_PAGE_BATCHES)
        throw new RequestError("翻译批次无效。", 400);
      for (const id of msg.jobIds) identifier(id);
      return serial(async () => {
        let data: TranslationCache | undefined;
        const cards: NotebookSource[] = [];
        for (const id of new Set(msg.jobIds)) {
          const job =
            activeJobs.get(id) ??
            (data ??= await cache()).jobs.find((item) => item.id === id);
          if (!job) continue; // An evicted batch must not invalidate the rest.
          assertJobPage(job, sender, false);
          const article = liveResults.get(id)?.article ?? job.article;
          if (article?.version) cards.push(...article.version.occurrences);
          // Another tab can still be reading the last checkpoint during a
          // retry. Use the same lifetime as notebook:state and notebook:set.
          const prior = retryCards.get(job);
          if (prior) cards.push(...prior);
          else if (!activeJobs.has(id) && job.status !== "succeeded") {
            const { current, previous } = await interruptedCards(id);
            cards.push(...current, ...previous);
          }
        }
        return savedHighlightKeys(cards);
      });
    }
    case "ww:notebook:state":
    case "ww:notebook:set": {
      if (!page) throw new RequestError("请从文章页操作词卡。", 403);
      identifier(msg.jobId);
      identifier(msg.occurrenceId);
      identifier(msg.vocabularyId);
      if (msg.type === "ww:notebook:set" && typeof msg.saved !== "boolean")
        throw new RequestError("收藏状态无效。", 400);
      return serial(async () => {
        const job =
          activeJobs.get(msg.jobId) ?? findJob(await cache(), msg.jobId);
        assertJobPage(job, sender, false);
        const article = liveResults.get(job.id)?.article ?? job.article;
        const matches = (item: NotebookSource) =>
          item.id === msg.occurrenceId &&
          item.vocabularyId === msg.vocabularyId;
        let occurrence: NotebookSource | undefined =
          article?.version?.occurrences.find(matches);
        if (!occurrence && job.status !== "succeeded") {
          const { current, previous } = await interruptedCards(job.id);
          occurrence = current.find(matches) ?? previous.find(matches);
        }
        if (!occurrence)
          throw new RequestError("词卡已失效，请重新翻译本段。", 404);
        // Ignore all page-supplied vocabulary text. Only this verified occurrence
        // can be saved, queried or removed by a content script.
        const source = notebookSource(occurrence);
        const ids = await Promise.all(
          notebookIdentities(source).map(notebookId),
        );
        return notebookCard(
          ids,
          msg.type === "ww:notebook:set" ? msg.saved : undefined,
          source,
          notebookId,
        );
      });
    }
    case "ww:appearance:get":
      return serial(loadAppearance);
    case "ww:appearance:set":
      if (!validAppearancePatch(msg.patch))
        throw new RequestError("外观设置无效。", 400);
      return serial(() => updateAppearance(msg.patch));
    case "ww:launcher:get":
      return launcherState();
    case "ww:launcher:prepare":
      identifier(msg.requestId);
      if (
        msg.tabId !== undefined &&
        (!Number.isSafeInteger(msg.tabId) || msg.tabId < 0)
      )
        throw new RequestError("网页编号无效。", 400);
      return prepareLauncher(msg.requestId, msg.tabId);
    case "ww:launcher:permission":
      identifier(msg.requestId);
      if (typeof msg.granted !== "boolean")
        throw new RequestError("授权结果无效。", 400);
      return finishLauncherPermission(msg.requestId, msg.granted);
    case "ww:launcher:set":
      if (typeof msg.enabled !== "boolean")
        throw new RequestError("悬浮按钮设置无效。", 400);
      return setLauncher(msg.enabled);
    case "ww:config:get":
      return serial(() => completeAiSetup());
    case "ww:config:prepare":
      identifier(msg.requestId);
      assertConfigUpdate(msg.config);
      return serial(() => prepareAiSetup(msg.requestId, msg.config));
    case "ww:config:permission":
      identifier(msg.requestId);
      if (typeof msg.granted !== "boolean")
        throw new RequestError("授权结果无效。", 400);
      return serial(() => completeAiSetup(msg.requestId, msg.granted));
    case "ww:config:set":
      assertConfigUpdate(msg.config);
      return serial(async () => {
        await chrome.storage.session.remove(PENDING_AI_KEY);
        return applyConfigUpdate(msg.config);
      });
    case "ww:key:clear":
      return serial(async () => {
        await chrome.storage.session.remove(PENDING_AI_KEY);
        await stopAiRequests();
        await chrome.storage.session.remove(CREDENTIAL_KEY);
        const value = await config();
        value.translationMode = "free";
        value.aiApiKey = "";
        await saveConfig(value);
        return publicConfig(value);
      });
    case "ww:preferences:get": {
      const value = await config();
      return {
        ...translationLanguages(value),
        retention: value.retention,
        glossMode: value.glossMode,
        repeatMode: value.repeatMode,
        translationMode: value.translationMode,
        localOnly: true,
      };
    }
    case "ww:preferences:set": {
      if (
        (msg.retention !== undefined && !retention(msg.retention)) ||
        (msg.repeatMode !== undefined &&
          !["once", "twice", "all"].includes(msg.repeatMode)) ||
        (msg.glossMode !== undefined &&
          !["all", "first", "click"].includes(msg.glossMode)) ||
        (msg.sourceLanguage !== undefined &&
          !["en", "de"].includes(msg.sourceLanguage)) ||
        (msg.targetLanguage !== undefined &&
          !["zh-CN", "en"].includes(msg.targetLanguage))
      )
        throw new RequestError("阅读偏好无效。", 400);
      return serial(async () => {
        const value = await config();
        const pair = translationLanguages({
          sourceLanguage: msg.sourceLanguage ?? value.sourceLanguage,
          targetLanguage: msg.targetLanguage ?? value.targetLanguage,
        });
        if (
          JSON.stringify(translationLanguages(value)) !== JSON.stringify(pair)
        )
          await stopAiRequests(
            "翻译语言已更改，旧 AI 翻译已停止。已完成内容仍保留在缓存中。",
          );
        Object.assign(value, pair);
        if (msg.retention !== undefined) value.retention = msg.retention;
        if (msg.glossMode !== undefined) value.glossMode = msg.glossMode;
        if (msg.repeatMode !== undefined) value.repeatMode = msg.repeatMode;
        await saveConfig(value);
        return {
          ...translationLanguages(value),
          retention: value.retention,
          glossMode: value.glossMode,
          repeatMode: value.repeatMode,
          translationMode: value.translationMode,
          localOnly: true,
        };
      });
    }
    case "ww:status": {
      const value = await config();
      if (value.translationMode === "ai") await aiConfigured(value);
      return {
        ok: true,
        modelConfigured: value.translationMode === "free" || !!value.aiApiKey,
        translationMode: value.translationMode,
        localOnly: true,
      };
    }
    case "ww:models:list": {
      const { connection, controller } = await serial(async () => {
        const connection = await aiConfigured(await config());
        const controller = new AbortController();
        aiRequests.add(controller);
        return { connection, controller };
      });
      try {
        controller.signal.throwIfAborted();
        const models = await discoverModels(
          connection,
          fetch,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        return { models };
      } catch (error) {
        if (controller.signal.aborted) throw new RequestError(stoppedMessage);
        throw new RequestError(
          safeError(error, { ...DEFAULT_CONFIG, aiApiKey: connection.apiKey }),
        );
      } finally {
        aiRequests.delete(controller);
      }
    }
    case "ww:cache:clear":
      if (running.size)
        throw new RequestError("正在翻译，请完成后再清除缓存。");
      await serial(async () => {
        const { jobs } = await cache();
        await persist({ version: 1, jobs: [] });
        liveResults.clear();
        persistenceFailures.clear();
        await Promise.all(jobs.map((job) => forgetCards(job.id)));
      });
      return null;
    case "ww:job:start": {
      if (!page) throw new RequestError("请从文章网页启动转换。", 403);
      if (msg.previousJobId !== undefined) identifier(msg.previousJobId);
      if (!retention(msg.retention))
        throw new RequestError("原文词保留量无效。", 400);
      return serial(async () => {
        const value = await config();
        if (
          msg.sourceLanguage !== undefined ||
          msg.targetLanguage !== undefined
        ) {
          const requested = translationLanguages(msg);
          if (
            JSON.stringify(requested) !==
            JSON.stringify(translationLanguages(value))
          )
            throw new RequestError("翻译语言已更改，请重新点击翻译。", 409);
        }
        if ((msg.translationMode ?? "free") !== value.translationMode)
          throw new RequestError("翻译方式已改变，请重新打开插件后确认。", 409);
        return startJob(
          await translationConfig(value),
          validateInput(msg.input, sender),
          msg.retention,
          msg.previousJobId,
        );
      });
    }
    case "ww:job:get": {
      identifier(msg.id);
      const job = activeJobs.get(msg.id) ?? findJob(await cache(), msg.id);
      assertJobPage(job, sender, trusted);
      if (
        msg.afterRevision !== undefined &&
        (!Number.isSafeInteger(msg.afterRevision) || msg.afterRevision < 0)
      )
        throw new RequestError("翻译进度编号无效。", 400);
      const result = publicJob(job, msg.afterRevision);
      const cards = result.article?.version?.occurrences;
      if (result.status === "running" && cards?.length) {
        await serial(async () => {
          // A terminal write or retry may have won the race with this poll.
          if (activeJobs.get(job.id) === job && job.status === "running")
            await checkpointCards(job, cards.map(notebookSource));
        });
      }
      // Annotate only this response. Reuse the verified cards rather than
      // loading the full translation cache a second time for each partial.
      if (page && msg.includeHighlights === true && cards?.length) {
        const prior = retryCards.get(job);
        const savedHighlights = await serial(() =>
          savedHighlightKeys(prior ? [...cards, ...prior] : cards),
        ).catch(() => []);
        return { ...result, savedHighlights };
      }
      return result;
    }
    case "ww:job:retry": {
      identifier(msg.id);
      return serial(async () => {
        const value = await translationConfig(await config());
        const signature = await providerSignature(value);
        const data = await cache();
        const job = findJob(data, msg.id);
        assertJobPage(job, sender, trusted);
        if (
          job.providerSignature !== signature ||
          job.translationMode !== value.translationMode
        )
          throw new RequestError(
            "翻译方式或 AI 配置已改变，请回到原网页重新打开插件并转换。",
            409,
          );
        if (job.status !== "failed" && !persistenceFailures.has(job.id))
          return { id: job.id, status: job.status };
        if (
          data.jobs.filter(
            (item) =>
              item.status === "running" && !persistenceFailures.has(item.id),
          ).length >= 2
        )
          throw new RequestError("已有两篇文章正在翻译，请稍后重试。", 429);
        // Keep verified rows on disk while retrying. Other tabs can still
        // display those rows, even if the worker stops before a new response.
        job.article = liveResults.get(job.id)?.article ?? job.article;
        if (!job.article) {
          const cards = (await interruptedCards(job.id)).current;
          if (cards.length) {
            retryCards.set(job, cards);
            await checkpointCards(job, []);
          }
        }
        job.revision =
          (liveResults.get(job.id)?.revision ?? job.revision ?? 0) + 1;
        job.status = "running";
        delete job.paragraphFailure;
        job.error = undefined;
        job.progress = undefined;
        job.workerId = workerId;
        job.runToken = crypto.randomUUID();
        job.touched = Date.now();
        await persist(data);
        liveResults.delete(job.id);
        persistenceFailures.delete(job.id);
        await launch(job, value);
        return { id: job.id, status: job.status };
      });
    }
    default:
      throw new RequestError("不支持的插件操作。", 400);
  }
}
// These listeners live outside the popup and also resume a pending save when
// the service worker wakes after suspension. Only explicit recent saves qualify.
function resumeAiSetup() {
  void initialize()
    .then(() => serial(() => completeAiSetup()))
    .catch(() => undefined);
}
chrome.permissions.onAdded.addListener(resumeAiSetup);
chrome.permissions.onRemoved.addListener(() => {
  void initialize()
    .then(() => serial(() => chrome.storage.session.remove(PENDING_AI_KEY)))
    .catch(() => undefined);
});
chrome.runtime.onStartup.addListener(resumeAiSetup);
resumeAiSetup();

chrome.runtime.onMessage.addListener(
  (message: unknown, sender, respond: (value: ExtensionResponse) => void) => {
    handle(message, sender).then(
      (data) => respond({ ok: true, data }),
      (error: unknown) =>
        respond({
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "插件操作失败，请稍后重试。",
          ...(error instanceof RequestError && error.status
            ? { status: error.status }
            : {}),
        }),
    );
    return true;
  },
);
