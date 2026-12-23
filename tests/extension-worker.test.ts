import { build } from "esbuild";
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ExtensionResponse } from "../extension/src/protocol";
import type { ArticleDetail } from "../src/lib/types";

let workerCode = "";
const extensionId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const configKey = "wordweave.config";
const cacheKey = "wordweave.translation.cache";
const legacyLibraryKey = "wordweave.local.library";
const legacyServer = "https://old-learning.example";
const legacyToken = "old-server-token-never-to-send";
const apiKey = "personal-ai-key-test-fixture";
const freeConfig = {
  translationMode: "free",
  aiBaseUrl: "https://api.deepseek.com/v1",
  aiApiKey: "",
  aiModel: "",
  retention: "medium",
  glossMode: "first",
  serverUrl: legacyServer,
  accessToken: legacyToken,
};
const aiConfig = {
  ...freeConfig,
  translationMode: "ai",
  aiApiKey: apiKey,
  aiModel: "fixture-model-a",
};
const pageSender = {
  id: extensionId,
  url: "https://developer.example/react",
  frameId: 0,
  tab: { id: 7, url: "https://developer.example/react" },
};
const uiSender = {
  id: extensionId,
  url: `chrome-extension://${extensionId}/options.html`,
};
const librarySender = {
  id: extensionId,
  url: `chrome-extension://${extensionId}/library.html?article=local_example`,
};
const startMessage = {
  type: "ww:job:start",
  retention: "medium",
  translationMode: "free",
  input: {
    title: "React state",
    sourceUrl: pageSender.url,
    blocks: [{ id: "b0", markdown: "React batches state updates." }],
  },
};
type ArticleInput = typeof startMessage.input;
type TranslationContext = {
  id: string;
  mode: "free" | "ai";
  retention: string;
  ai?: { baseUrl: string; apiKey: string; model: string };
  signal?: AbortSignal;
  onPartial?: (article: ArticleDetail) => void;
  onProgress?: (value: {
    stage: string;
    completed: number;
    total: number;
  }) => void;
};
type Store = Record<string, unknown>;
type Sender = {
  id?: string;
  url?: string;
  frameId?: number;
  tab?: { id?: number; url?: string };
};
type Handler = (
  message: unknown,
  sender: Sender,
  respond: (value: ExtensionResponse) => void,
) => boolean;
type Translate = (
  input: ArticleInput,
  context: TranslationContext,
) => Promise<ArticleDetail>;
type Job = {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed";
  article?: ArticleDetail;
  error?: string;
  revision?: number;
};

function fixtureArticle(
  input: ArticleInput,
  context: TranslationContext,
): ArticleDetail {
  const wordId = `word_${context.id}`;
  const now = new Date().toISOString();
  return {
    id: context.id,
    title: input.title,
    mode: "tech",
    language: "en",
    sourceUrl: input.sourceUrl,
    sourceText: input.blocks.map((block) => block.markdown).join("\n\n"),
    sourceBlocks: input.blocks.map((block) => ({
      id: block.id,
      kind: "paragraph",
      original: block.markdown,
      masked: block.markdown,
      protected: {},
    })),
    origin: "extension-local",
    generationStartedAt: null,
    generationError: null,
    createdAt: now,
    defaultGlossMode: "first",
    progress: null,
    version: {
      id: `version_${context.id}`,
      createdAt: now,
      settings: {
        retention: context.retention as "low" | "medium" | "high",
        level: "A2",
        minutes: "3-5",
        newWordCount: 5,
        topic: "购物",
        requestedWords: "",
        reviewOnly: false,
      },
      coverage: {
        newWords: ["batch state updates"],
        reviewWords: [],
        requestedNew: 1,
        requestedReview: 0,
        missing: [],
      },
      paragraphs: input.blocks.map((block, position) => ({
        id: `paragraph_${context.id}_${position}`,
        sourceId: block.id,
        position,
        original: block.markdown,
        segments: [{ type: "text", text: "React 会批量处理状态更新。" }],
      })),
      occurrences: [
        {
          id: `occurrence_${context.id}`,
          vocabularyId: wordId,
          sourceId: input.blocks[0].id,
          form: "batch state updates",
          meaning: "批量处理状态更新",
          sentence: input.blocks[0].markdown,
          targetKind: "new",
          word: {
            id: wordId,
            language: "en",
            lemma: "batch state updates",
            partOfSpeech: "phrase",
            meaning: "批量处理状态更新",
            grammar: {
              article: "",
              plural: "",
              infinitive: "",
              currentForm: "",
              note: "",
            },
            explanation: "一组更新合并处理。",
            example: input.blocks[0].markdown,
            exampleTranslation: "React 会批量处理状态更新。",
            user: {
              status: "NEW",
              favorite: false,
              category: "technical",
              exposureCount: 1,
              reviewCount: 0,
              knownStreak: 0,
              dueAt: null,
            },
          },
        },
      ],
    },
  };
}

function createWorker(
  options: {
    store?: Store;
    sessionStore?: Store;
    granted?: string[];
    translate?: Translate;
    failStorage?: () => boolean;
    failSessionStorage?: () => boolean;
  } = {},
) {
  const store = options.store ?? {};
  const sessionStore = options.sessionStore ?? {};
  const granted = new Set(options.granted ?? []);
  let scripts: chrome.scripting.RegisteredContentScript[] = [];
  const permissionsRemoved: (() => void)[] = [];
  const permissionsAdded: (() => void)[] = [];
  let handler: Handler | undefined;
  const fetch = vi.fn(async () => {
    throw new Error("Unexpected website request or unmocked transport");
  });
  const translate = vi.fn(
    options.translate ??
      (async (input, context) => {
        context.onProgress?.({ stage: "translating", completed: 1, total: 1 });
        return fixtureArticle(input, context);
      }),
  );
  const discoverModels = vi.fn<
    (
      connection: unknown,
      fetcher: typeof fetch,
      signal?: AbortSignal,
    ) => Promise<string[]>
  >(async () => ["fixture-model-a", "fixture-model-b"]);
  const setAccessLevel = vi.fn(async () => undefined);
  const get = vi.fn(async (keys?: string | string[] | Store | null) => {
    if (keys == null) return structuredClone(store);
    if (typeof keys === "string")
      return structuredClone({ [keys]: store[keys] });
    const names = Array.isArray(keys) ? keys : Object.keys(keys);
    return structuredClone(
      Object.fromEntries(names.map((key) => [key, store[key]])),
    );
  });
  const set = vi.fn(async (value: Store) => {
    if (options.failStorage?.() && cacheKey in value)
      throw new Error("QUOTA_BYTES quota exceeded");
    Object.assign(store, structuredClone(value));
  });
  const chrome = {
    runtime: {
      id: extensionId,
      getURL: (path: string) => `chrome-extension://${extensionId}/${path}`,
      onMessage: {
        addListener: (listener: Handler) => {
          handler = listener;
        },
      },
      onInstalled: { addListener: () => undefined },
      onStartup: { addListener: () => undefined },
      openOptionsPage: vi.fn(),
    },
    storage: {
      session: {
        setAccessLevel: vi.fn(async () => undefined),
        get: vi.fn(async (key: string) =>
          structuredClone({ [key]: sessionStore[key] }),
        ),
        set: vi.fn(async (value: Store) => {
          if (options.failSessionStorage?.())
            throw new Error("Session storage unavailable");
          Object.assign(sessionStore, structuredClone(value));
        }),
        remove: vi.fn(async (key: string) => {
          delete sessionStore[key];
        }),
      },
      local: {
        setAccessLevel,
        get,
        set,
        remove: async (keys: string | string[]) => {
          for (const key of typeof keys === "string" ? [keys] : keys)
            delete store[key];
        },
        getBytesInUse: async () =>
          new TextEncoder().encode(JSON.stringify(store)).length,
      },
    },
    permissions: {
      onAdded: { addListener: (listener: () => void) => { permissionsAdded.push(listener); } },
      onRemoved: { addListener: (listener: () => void) => { permissionsRemoved.push(listener); } },
      contains: vi.fn(async ({ origins }: { origins: string[] }) =>
        origins.every((origin) => granted.has(origin)),
      ),
      remove: vi.fn(async ({ origins }: { origins: string[] }) => {
        origins.forEach((origin) => granted.delete(origin));
        return true;
      }),
    },
    scripting: {
      executeScript: vi.fn(async () => []),
      getRegisteredContentScripts: vi.fn(async () => scripts),
      registerContentScripts: vi.fn(async (values: chrome.scripting.RegisteredContentScript[]) => { scripts.push(...values); }),
      unregisterContentScripts: vi.fn(async () => { scripts = []; }),
    },
    tabs: {
      create: vi.fn(async (options: { url: string }) => options),
      get: vi.fn(async (id: number) => ({ id, url: "https://developer.example/react" })),
      query: vi.fn(async () => [{ id: 7, url: "https://developer.example/react" }]),
      sendMessage: vi.fn(async () => ({ ok: true })),
    },
  };
  runInNewContext(workerCode, {
    chrome,
    fetch,
    crypto: webcrypto,
    URL,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    Response,
    Headers,
    Blob,
    structuredClone,
    setTimeout,
    clearTimeout,
    __testTranslate: translate,
    __testDiscoverModels: discoverModels,
  });
  return {
    store,
    sessionStore,
    chrome,
    fetch,
    translate,
    discoverModels,
    granted,
    permissionsRemoved: () => permissionsRemoved.forEach(listener => listener()),
    permissionsAdded: () => permissionsAdded.forEach(listener => listener()),
    send: (message: unknown, sender: Sender = pageSender) =>
      new Promise<ExtensionResponse>((resolve) => {
        if (!handler) throw new Error("Missing worker message handler");
        handler(message, sender, resolve);
      }),
  };
}
type Worker = ReturnType<typeof createWorker>;

describe("AI settings permission handoff", () => {
  const pendingKey = "wordweave.ai.pending";
  const credentialKey = "wordweave.ai.session";
  const prepare = (config = aiConfig, requestId = "save-1") => ({ type: "ww:config:prepare", requestId, config });
  const finish = (granted: boolean, requestId = "save-1") => ({ type: "ww:config:permission", requestId, granted });

  it.each([
    ["deepseek", "https://api.deepseek.com/v1"],
    ["openai", "https://api.openai.com/v1"],
    ["anthropic", "https://api.anthropic.com/v1"],
    ["xai", "https://api.x.ai/v1"],
    ["custom", "https://custom.fixture.invalid/v1"],
  ])("saves %s from the grant event after the popup disappears, without returning or sending the key", async (provider, baseUrl) => {
    const worker = createWorker();
    const staged = success(await worker.send(prepare({ ...aiConfig, aiProvider: provider, aiBaseUrl: baseUrl } as typeof aiConfig), uiSender));
    expect(staged).toMatchObject({ hasApiKey: false, translationMode: "free" });
    expect(JSON.stringify(staged)).not.toContain(apiKey);
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    expect(worker.sessionStore[credentialKey]).toBeUndefined();
    expect(JSON.stringify(worker.sessionStore[pendingKey])).toContain(apiKey);
    worker.granted.add(`${new URL(baseUrl).origin}/*`);
    worker.permissionsAdded(); // The popup never sends a permission result.
    await vi.waitFor(() => expect(worker.sessionStore[credentialKey]).toMatchObject({ aiApiKey: apiKey, aiBaseUrl: baseUrl }));
    await vi.waitFor(() => expect(worker.sessionStore[pendingKey]).toBeUndefined());
    const saved = success(await worker.send({ type: "ww:config:get" }, uiSender));
    expect(saved).toMatchObject({ hasApiKey: true, translationMode: "ai", aiProvider: provider, aiBaseUrl: baseUrl });
    expect(JSON.stringify(saved)).not.toMatch(/aiApiKey|accessToken|personal-ai-key/);
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    expect(worker.fetch).not.toHaveBeenCalled();
    expect(worker.discoverModels).not.toHaveBeenCalled();
    expect(worker.translate).not.toHaveBeenCalled();
    expect(success(await worker.send(finish(true), uiSender))).toEqual(saved);
  });

  it("handles an early/already-held grant and keeps a saved key private on a later preference-only save", async () => {
    const worker = createWorker({ granted: ["https://api.deepseek.com/*"] });
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:config:get" }, uiSender))).toMatchObject({ hasApiKey: false, translationMode: "free" });
    const saved = success(await worker.send(prepare(), uiSender));
    expect(saved).toMatchObject({ hasApiKey: true });
    const update: Record<string, unknown> = { ...aiConfig, retention: "high" };
    delete update.aiApiKey;
    const result = success(await worker.send(prepare(update as typeof aiConfig, "save-2"), uiSender));
    expect(result).toMatchObject({ hasApiKey: true, retention: "high" });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    expect(worker.discoverModels).not.toHaveBeenCalled();
  });

  it("resumes after worker suspension, but a browser restart cannot recover a session key", async () => {
    const worker = createWorker();
    await worker.send(prepare(), uiSender);
    const resumed = createWorker({ store: structuredClone(worker.store), sessionStore: structuredClone(worker.sessionStore), granted: ["https://api.deepseek.com/*"] });
    await vi.waitFor(() => expect(resumed.sessionStore[credentialKey]).toMatchObject({ aiApiKey: apiKey }));
    expect(resumed.sessionStore[pendingKey]).toBeUndefined();
    const restarted = createWorker({ store: structuredClone(resumed.store), granted: ["https://api.deepseek.com/*"] });
    expect(success(await restarted.send({ type: "ww:config:get" }, uiSender))).toMatchObject({ hasApiKey: false });
  });

  it.each(["denied", "expired", "cleared", "free", "revoked"])("discards a %s staged credential and cannot revive it from a later grant", async (reason) => {
    const worker = createWorker();
    await worker.send(prepare(), uiSender);
    if (reason === "denied") await worker.send(finish(false), uiSender);
    if (reason === "expired") (worker.sessionStore[pendingKey] as { expiresAt: number }).expiresAt = Date.now() - 1;
    if (reason === "cleared") await worker.send({ type: "ww:key:clear" }, uiSender);
    if (reason === "free") await worker.send({ type: "ww:config:set", config: freeConfig }, uiSender);
    if (reason === "revoked") {
      worker.permissionsRemoved();
      await vi.waitFor(() => expect(worker.sessionStore[pendingKey]).toBeUndefined());
    }
    worker.granted.add("https://api.deepseek.com/*");
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:config:get" }, uiSender))).toMatchObject({ translationMode: "free", hasApiKey: false });
    expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("validates destination before staging and only the latest request can be completed or cancelled", async () => {
    const worker = createWorker();
    for (const msg of [prepare(), finish(true)]) expect(await worker.send(msg)).toMatchObject({ ok: false, status: 403 });
    expect(await worker.send(prepare({ ...aiConfig, aiProvider: "openai" } as typeof aiConfig), uiSender)).toMatchObject({ ok: false });
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    await worker.send(prepare(), uiSender);
    const next = { ...aiConfig, aiProvider: "openai", aiBaseUrl: "https://api.openai.com/v1", aiApiKey: "new-fixture-private-key" };
    await worker.send(prepare(next, "save-2"), uiSender);
    await worker.send(finish(false), uiSender);
    worker.granted.add("https://api.deepseek.com/*");
    worker.permissionsAdded();
    expect(success(await worker.send(finish(true), uiSender))).toMatchObject({ hasApiKey: false });
    expect(worker.sessionStore[credentialKey]).toBeUndefined();
    worker.granted.add("https://api.openai.com/*");
    worker.permissionsAdded();
    await vi.waitFor(() => expect(worker.sessionStore[credentialKey]).toMatchObject({ aiApiKey: next.aiApiKey, aiProvider: "openai" }));
    expect(JSON.stringify(worker.store)).not.toContain(next.aiApiKey);
  });

  it("fails closed if the staged key cannot be stored, without changing active configuration", async () => {
    const worker = createWorker({ failSessionStorage: () => true });
    expect(await worker.send(prepare(), uiSender)).toMatchObject({ ok: false });
    worker.granted.add("https://api.deepseek.com/*");
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:config:get" }, uiSender))).toMatchObject({ hasApiKey: false, translationMode: "free" });
    expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
  });

  it("checks actual host access and preserves the existing credential when a replacement is denied", async () => {
    const worker = createWorker({ granted: ["https://api.deepseek.com/*"] });
    success(await worker.send(prepare(), uiSender));
    const replacement = { ...aiConfig, aiProvider: "openai", aiBaseUrl: "https://api.openai.com/v1", aiApiKey: "replacement-fixture-secret" };
    success(await worker.send(prepare(replacement, "save-2"), uiSender));
    const notGranted = success(await worker.send(finish(true, "save-2"), uiSender));
    expect(notGranted).toMatchObject({ aiProvider: "deepseek", hasApiKey: true });
    expect(worker.sessionStore[credentialKey]).toMatchObject({ aiApiKey: apiKey });
    success(await worker.send(finish(false, "save-2"), uiSender));
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    worker.granted.add("https://api.openai.com/*");
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:config:get" }, uiSender))).toMatchObject({ aiProvider: "deepseek", hasApiKey: true });
    expect(JSON.stringify(worker.sessionStore)).not.toContain(replacement.aiApiKey);
    expect(worker.fetch).not.toHaveBeenCalled();
  });
});

describe("optional page launcher", () => {
  const prepare = { type: "ww:launcher:prepare", requestId: "click-1", tabId: 7 };
  const pendingKey = "wordweave.launcher.pending";
  const permissionResult = (granted: boolean, requestId = "click-1") => ({ type: "ww:launcher:permission", requestId, granted });

  it("finishes from the browser grant event after the popup has gone, injecting the original tab without another click", async () => {
    const worker = createWorker();
    expect(success(await worker.send(prepare, uiSender))).toEqual({ enabled: false });
    expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
    worker.granted.add("https://*/*");
    worker.permissionsAdded(); // No popup callback or second set message.
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: true });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ["content.js"] });
    expect(worker.chrome.tabs.sendMessage).toHaveBeenCalledWith(7, { type: "ww:launcher:show", enabled: true });
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    expect(worker.translate).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
    worker.permissionsAdded();
    expect(success(await worker.send(permissionResult(true), uiSender))).toEqual({ enabled: true });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("handles a grant arriving before intent and reuses an existing grant without a second activation", async () => {
    const worker = createWorker({ granted: ["https://*/*"] });
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: false });
    expect(success(await worker.send(prepare, uiSender))).toEqual({ enabled: true });
    expect(success(await worker.send(permissionResult(true), uiSender))).toEqual({ enabled: true });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("resumes a pending opt-in after worker restart without depending on the popup", async () => {
    const worker = createWorker();
    await worker.send(prepare, uiSender);
    const restarted = createWorker({ store: structuredClone(worker.store), sessionStore: structuredClone(worker.sessionStore), granted: ["https://*/*"] });
    expect(success(await restarted.send({ type: "ww:launcher:get" }))).toEqual({ enabled: true });
    expect(restarted.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
    expect(restarted.translate).not.toHaveBeenCalled();
  });

  it.each(["denied", "expired", "disabled"])("does not activate a %s request when a later permission event arrives", async (reason) => {
    const worker = createWorker();
    await worker.send(prepare, uiSender);
    if (reason === "denied") await worker.send(permissionResult(false), uiSender);
    if (reason === "expired") (worker.sessionStore[pendingKey] as { expiresAt: number }).expiresAt = Date.now() - 1;
    if (reason === "disabled") await worker.send({ type: "ww:launcher:set", enabled: false }, uiSender);
    worker.granted.add("https://*/*");
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: false });
    expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
  });

  it("rejects page opt-ins and forged grants; stale callbacks cannot cancel a newer user request", async () => {
    const worker = createWorker();
    for (const message of [prepare, permissionResult(true)])
      expect(await worker.send(message)).toMatchObject({ ok: false, status: 403 });
    expect(await worker.send({ ...prepare, tabId: -1 }, uiSender)).toMatchObject({ ok: false, status: 400 });
    await worker.send(prepare, uiSender);
    expect(success(await worker.send(permissionResult(true), uiSender))).toEqual({ enabled: false });
    await worker.send({ ...prepare, requestId: "click-2" }, uiSender);
    await worker.send(permissionResult(false), uiSender);
    worker.granted.add("https://*/*");
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: true });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("requires explicit UI opt-in and permission, registers persistently, and stops injection when disabled", async () => {
    const worker = createWorker();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: false });
    expect(worker.chrome.scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(await worker.send({ type: "ww:launcher:set", enabled: true })).toMatchObject({ ok: false, status: 403 });
    expect(await worker.send({ type: "ww:launcher:set", enabled: true }, uiSender)).toMatchObject({ ok: false });
    worker.granted.add("https://*/*");
    expect(success(await worker.send({ type: "ww:launcher:set", enabled: true }, uiSender))).toEqual({ enabled: true });
    expect(worker.chrome.scripting.registerContentScripts).toHaveBeenCalledWith([expect.objectContaining({ matches: ["https://*/*"], js: ["content.js"], allFrames: false, persistAcrossSessions: true })]);
    expect(worker.translate).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
    const restarted = createWorker({ store: structuredClone(worker.store), granted: ["https://*/*"] });
    expect(success(await restarted.send({ type: "ww:launcher:get" }))).toEqual({ enabled: true });
    expect(restarted.chrome.scripting.registerContentScripts).toHaveBeenCalledTimes(1);
    expect(success(await worker.send({ type: "ww:launcher:set", enabled: false }, uiSender))).toEqual({ enabled: false });
    expect(worker.chrome.scripting.unregisterContentScripts).toHaveBeenCalledTimes(1);
    expect(worker.chrome.tabs.sendMessage).toHaveBeenLastCalledWith(7, { type: "ww:launcher:show", enabled: false });
  });

  it("hides the launcher and unregisters its script when the user revokes site access", async () => {
    const worker = createWorker({ store: { "wordweave.launcher.enabled": true }, granted: ["https://*/*"] });
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: true });
    worker.granted.clear();
    worker.permissionsRemoved();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({ enabled: false });
    expect(worker.chrome.scripting.unregisterContentScripts).toHaveBeenCalledTimes(1);
    expect(worker.translate).not.toHaveBeenCalled();
  });
});
function success<T>(response: ExtensionResponse): T {
  expect(response).toMatchObject({ ok: true });
  if (!response.ok) throw new Error(response.error);
  return response.data as T;
}
async function completed(
  worker: Worker,
  id: string,
  sender: Sender = pageSender,
) {
  let job: Job | undefined;
  await vi.waitFor(
    async () => {
      job = success<Job>(await worker.send({ type: "ww:job:get", id }, sender));
      expect(job.status).toBe("succeeded");
    },
    { timeout: 2000, interval: 10 },
  );
  return job!;
}
async function startAndComplete(
  worker: Worker,
  message = startMessage,
  sender: Sender = pageSender,
) {
  const job = success<Job>(await worker.send(message, sender));
  return completed(worker, job.id, sender);
}
function otherPage(url = "https://developer.example/another-article") {
  return { ...pageSender, url, tab: { ...pageSender.tab, url } };
}

beforeAll(async () => {
  const result = await build({
    entryPoints: ["extension/src/background.ts"],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "chrome116",
    plugins: [
      {
        name: "controlled-translation",
        setup(plugin) {
          plugin.onResolve({ filter: /\/translation(?:\.ts)?$/ }, () => ({
            path: "translation-fixture",
            namespace: "worker-test",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "worker-test" }, () => ({
            loader: "js",
            contents: `
        export const translateArticle = (...args) => globalThis.__testTranslate(...args);
        export const discoverModels = (...args) => globalThis.__testDiscoverModels(...args);
      `,
          }));
        },
      },
    ],
  });
  workerCode = result.outputFiles[0].text;
});

describe("extension appearance", () => {
  const key = "wordweave.appearance";
  const defaults = { theme: "sakura", mode: "system" };
  const get = { type: "ww:appearance:get" };
  const set = (patch: unknown) => ({ type: "ww:appearance:set", patch });
  const senderFor = (file: string) => ({
    id: extensionId,
    url: `chrome-extension://${extensionId}/${file}`,
  });
  const popup = senderFor("popup.html");
  const infoPages = [senderFor("privacy.html"), senderFor("usage.html")];

  it("allows top-level content and info pages to read appearance without granting settings access", async () => {
    const worker = createWorker();
    const denied = { ok: false, status: 403 };
    for (const sender of [popup, uiSender, pageSender, ...infoPages])
      expect(success(await worker.send(get, sender))).toEqual(defaults);
    for (const sender of [pageSender, ...infoPages]) {
      expect(await worker.send(set({ mode: "dark" }), sender)).toMatchObject(denied);
      expect(await worker.send({ type: "ww:config:get" }, sender)).toMatchObject(denied);
    }
    for (const sender of infoPages)
      expect(await worker.send({ type: "ww:preferences:get" }, sender)).toMatchObject(denied);
    for (const sender of [
      librarySender,
      { ...popup, id: "another-extension" },
      { ...pageSender, frameId: 1 },
    ]) {
      expect(await worker.send(get, sender)).toMatchObject(denied);
      expect(await worker.send(set({ theme: "mist" }), sender)).toMatchObject(denied);
    }
    expect(success(await worker.send(get, popup))).toEqual(defaults);
    expect(worker.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    { saved: null, expected: defaults },
    { saved: "pine", expected: defaults },
    {
      saved: { theme: "url(https://example.invalid)", mode: "dark", aiApiKey: apiKey },
      expected: { theme: "sakura", mode: "dark" },
    },
    {
      saved: { theme: "graphite", mode: ["light"] },
      expected: { theme: "graphite", mode: "system" },
    },
  ])("repairs only invalid fields from local storage (case %#)", async ({ saved, expected }) => {
    const worker = createWorker({ store: { [key]: saved } });
    expect(success(await worker.send(get))).toEqual(expected);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("rejects malformed, empty or mixed-validity patches without saving or broadcasting", async () => {
    const saved = { theme: "pine", mode: "light" };
    const worker = createWorker({ store: { [key]: saved } });
    for (const patch of [
      undefined, null, [], {}, "mist",
      { theme: "constructor" },
      { mode: "auto", theme: "mist" },
      { mode: "dark", theme: null },
      { theme: "mist", css: "background:red" },
      { mode: "dark", aiApiKey: apiKey },
    ]) {
      expect(await worker.send(set(patch), uiSender)).toMatchObject({ ok: false, status: 400 });
    }
    expect(success(await worker.send(get))).toEqual(saved);
    expect(worker.store[key]).toEqual(saved);
    expect(worker.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it("merges popup and options changes, including concurrent edits, across worker restarts", async () => {
    const worker = createWorker();
    const first = { theme: "mist", mode: "light" };
    expect(success(await worker.send(set(first), popup))).toEqual(first);
    expect(success(await worker.send(set({ theme: "pine" }), uiSender))).toEqual({
      theme: "pine", mode: "light",
    });
    const responses = await Promise.all([
      worker.send(set({ theme: "graphite" }), popup),
      worker.send(set({ mode: "dark" }), uiSender),
    ]);
    for (const response of responses) expect(response.ok).toBe(true);
    const final = { theme: "graphite", mode: "dark" };
    expect(worker.store[key]).toEqual(final);
    const restarted = createWorker({ store: structuredClone(worker.store) });
    expect(success(await restarted.send(get))).toEqual(final);
    expect(success(await restarted.send(set(defaults), uiSender))).toEqual(defaults);
  });

  it("notifies all tabs despite a missing receiver and leaves credentials and translations intact", async () => {
    const worker = createWorker({
      store: { [configKey]: aiConfig },
      granted: ["https://api.deepseek.com/*"],
    });
    await startAndComplete(worker, { ...startMessage, translationMode: "ai" });
    const local = structuredClone(worker.store);
    const session = structuredClone(worker.sessionStore);
    expect(local[cacheKey]).toBeDefined();
    expect(session["wordweave.ai.session"]).toMatchObject({ aiApiKey: apiKey });
    worker.translate.mockClear();
    const { query, sendMessage } = worker.chrome.tabs;
    query.mockResolvedValueOnce([
      { id: 7, url: pageSender.url },
      { id: 22, url: "https://another.example/" },
    ]);
    sendMessage.mockRejectedValueOnce(new Error("Receiving end does not exist."));
    const appearance = { theme: "pine", mode: "system" };
    expect(success(await worker.send(set({ theme: "pine" }), popup))).toEqual(appearance);
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect(query).toHaveBeenCalledWith({});
    for (const id of [7, 22])
      expect(sendMessage).toHaveBeenCalledWith(id, { type: "ww:appearance:changed", appearance });
    expect(worker.store).toEqual({ ...local, [key]: appearance });
    expect(worker.sessionStore).toEqual(session);
    expect(worker.translate).not.toHaveBeenCalled();
    expect(worker.discoverModels).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
  });
});

describe("local worker transport and authorization", () => {
  it("returns only credential status to every UI and preserves a key without reading it back", async () => {
    const worker = createWorker({
      store: { [configKey]: aiConfig },
      granted: ["https://api.deepseek.com/*"],
    });
    for (const sender of [
      uiSender,
      { ...uiSender, url: `chrome-extension://${extensionId}/popup.html` },
    ]) {
      const response = await worker.send({ type: "ww:config:get" }, sender);
      expect(response).toMatchObject({ ok: true, data: { hasApiKey: true } });
      expect(JSON.stringify(response)).not.toMatch(
        /aiApiKey|accessToken|personal-ai-key|old-server-token/,
      );
    }
    const settings = success<Record<string, unknown>>(
      await worker.send({ type: "ww:config:get" }, uiSender),
    );
    const response = await worker.send(
      { type: "ww:config:set", config: { ...settings, retention: "high" } },
      uiSender,
    );
    expect(response).toMatchObject({
      ok: true,
      data: { hasApiKey: true, retention: "high" },
    });
    expect(JSON.stringify(response)).not.toContain(apiKey);
    await startAndComplete(worker, { ...startMessage, translationMode: "ai" });
    expect(worker.translate.mock.calls[0][1].ai?.apiKey).toBe(apiKey);
    // Omission must never transfer a saved credential to another host.
    worker.granted.add("https://api.openai.com/*");
    expect(
      await worker.send(
        {
          type: "ww:config:set",
          config: {
            ...settings,
            aiProvider: "openai",
            aiBaseUrl: "https://api.openai.com/v1",
          },
        },
        uiSender,
      ),
    ).toMatchObject({ ok: false });
    success(await worker.send({ type: "ww:key:clear" }, uiSender));
    expect(
      await worker.send({ type: "ww:config:set", config: settings }, uiSender),
    ).toMatchObject({ ok: false });
    expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
  });

  it.each(["clear", "replace"])(
    "%s stops active AI work, keeps completed paragraphs and ignores late results",
    async (action) => {
      let finish!: () => void;
      let active!: TranslationContext;
      const worker = createWorker({
        store: { [configKey]: aiConfig },
        granted: ["https://api.deepseek.com/*"],
        translate: async (input, context) => {
          active = context;
          const partial = fixtureArticle(input, context);
          partial.title = "Completed before cancellation";
          context.onPartial?.(partial);
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          context.onPartial?.({
            ...partial,
            title: "Late result must not appear",
          });
          return { ...partial, title: "Late completion must not win" };
        },
      });
      const job = success<Job>(
        await worker.send({ ...startMessage, translationMode: "ai" }),
      );
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      const response =
        action === "clear"
          ? await worker.send({ type: "ww:key:clear" }, uiSender)
          : await worker.send(
              {
                type: "ww:config:set",
                config: { ...aiConfig, aiApiKey: "replacement-fixture-key" },
              },
              uiSender,
            );
      expect(response).toMatchObject({
        ok: true,
        data: { hasApiKey: action !== "clear" },
      });
      expect(active.signal?.aborted).toBe(true);
      expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
      const cancelled = success<Job>(
        await worker.send({ type: "ww:job:get", id: job.id }),
      );
      expect(cancelled).toMatchObject({
        status: "failed",
        article: { title: "Completed before cancellation" },
      });
      expect(cancelled.error).toContain("已停止");
      finish();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(
        success<Job>(await worker.send({ type: "ww:job:get", id: job.id })),
      ).toMatchObject({
        status: "failed",
        article: { title: "Completed before cancellation" },
      });
      expect(JSON.stringify(worker.store)).not.toContain(apiKey);
      expect(JSON.stringify(response)).not.toContain("replacement-fixture-key");
    },
  );

  it("cancels model discovery and serializes simultaneous starts with key deletion", async () => {
    const worker = createWorker({
      store: { [configKey]: aiConfig },
      granted: ["https://api.deepseek.com/*"],
    });
    let discoverySignal: AbortSignal | undefined;
    let finish!: () => void;
    worker.discoverModels.mockImplementation(
      async (_connection, _fetcher, signal) => {
        discoverySignal = signal;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return ["late-model"];
      },
    );
    const listing = worker.send({ type: "ww:models:list" }, uiSender);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const [clear, start] = await Promise.all([
      worker.send({ type: "ww:key:clear" }, uiSender),
      worker.send({ ...startMessage, translationMode: "ai" }),
    ]);
    expect(clear).toMatchObject({ ok: true });
    expect(start).toMatchObject({ ok: false });
    expect(discoverySignal?.aborted).toBe(true);
    finish();
    expect(await listing).toMatchObject({
      ok: false,
      error: expect.stringContaining("已停止"),
    });
    expect(worker.translate).not.toHaveBeenCalled();
  });

  it("defaults fresh and legacy configurations to free without contacting the website", async () => {
    for (const store of [
      {},
      {
        [configKey]: {
          serverUrl: legacyServer,
          accessToken: legacyToken,
          retention: "medium",
          glossMode: "first",
        },
      },
    ]) {
      const worker = createWorker({ store });
      expect(
        success<Record<string, unknown>>(
          await worker.send({ type: "ww:config:get" }, uiSender),
        ).translationMode,
      ).toBe("free");
      expect(await worker.send({ type: "ww:status" }, uiSender)).toMatchObject({
        ok: true,
      });
      expect(worker.translate).not.toHaveBeenCalled();
      await startAndComplete(worker);
      expect(worker.translate).toHaveBeenCalledWith(
        expect.objectContaining({ sourceUrl: pageSender.url }),
        expect.objectContaining({ mode: "free" }),
      );
      expect(worker.fetch).not.toHaveBeenCalled();
      expect(JSON.stringify(worker.store[cacheKey])).not.toContain(legacyToken);
    }
  });

  it("allows secrets/cache clearing only in trusted UI and gives pages secret-free preferences", async () => {
    const worker = createWorker({ store: { [configKey]: aiConfig } });
    for (const type of [
      "ww:config:get",
      "ww:config:set",
      "ww:key:clear",
      "ww:status",
      "ww:models:list",
      "ww:cache:clear",
    ])
      expect(
        await worker.send({ type, config: freeConfig, id: "local_example" }),
      ).toMatchObject({ ok: false, status: 403 });
    const preferences = success<Record<string, unknown>>(
      await worker.send({ type: "ww:preferences:get" }),
    );
    expect(preferences).toMatchObject({
      retention: "medium",
      glossMode: "first",
    });
    expect(JSON.stringify(preferences)).not.toMatch(
      /aiApiKey|accessToken|personal-ai-key|old-server-token/,
    );
    expect(
      await worker.send({ type: "ww:config:get" }, uiSender),
    ).toMatchObject({ ok: true, data: { hasApiKey: true } });
    expect(
      await worker.send({ type: "ww:config:get" }, librarySender),
    ).toMatchObject({ ok: false, status: 403 });
    expect(worker.chrome.storage.local.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    });
    expect(
      worker.chrome.storage.local.setAccessLevel.mock.invocationCallOrder[0],
    ).toBeLessThan(worker.chrome.storage.local.get.mock.invocationCallOrder[0]);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("removes saved credentials through trusted settings and preserves the cache across restart", async () => {
    const worker = createWorker({
      store: { [configKey]: aiConfig },
      granted: ["https://api.deepseek.com/*"],
    });
    await startAndComplete(worker, { ...startMessage, translationMode: "ai" });
    const savedLibrary = structuredClone(worker.store[cacheKey]);
    const cleared = {
      ...aiConfig,
      translationMode: "free",
      aiApiKey: "",
      accessToken: "",
    };
    expect(
      await worker.send({ type: "ww:config:set", config: cleared }),
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      await worker.send({ type: "ww:config:set", config: cleared }, uiSender),
    ).toMatchObject({ ok: true });
    expect(worker.store[cacheKey]).toEqual(savedLibrary);
    const restarted = createWorker({ store: worker.store });
    expect(
      await restarted.send({ type: "ww:config:get" }, uiSender),
    ).toMatchObject({
      ok: true,
      data: { hasApiKey: false, translationMode: "free" },
    });
    expect(
      await restarted.send({ type: "ww:models:list" }, uiSender),
    ).toMatchObject({ ok: false });
    expect(restarted.store[cacheKey]).toEqual(savedLibrary);
    expect(restarted.discoverModels).not.toHaveBeenCalled();
    expect(restarted.fetch).not.toHaveBeenCalled();
  });

  it("migrates keys out of persistent storage and distinguishes worker suspension from a browser restart", async () => {
    const worker = createWorker({
      store: { [configKey]: aiConfig, [legacyLibraryKey]: { words: ["keep"] } },
    });
    expect(
      await worker.send({ type: "ww:config:get" }, uiSender),
    ).toMatchObject({
      ok: true,
      data: { hasApiKey: true, aiProvider: "deepseek" },
    });
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    expect(JSON.stringify(worker.store)).not.toContain(legacyToken);
    expect(worker.store[legacyLibraryKey]).toEqual({ words: ["keep"] });
    expect(worker.chrome.storage.session.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: "TRUSTED_CONTEXTS",
    });
    const resumed = createWorker({
      store: worker.store,
      sessionStore: worker.sessionStore,
    });
    expect(
      await resumed.send({ type: "ww:config:get" }, uiSender),
    ).toMatchObject({ ok: true, data: { hasApiKey: true } });
    success(
      await resumed.send({ type: "ww:preferences:set", glossMode: "click" }),
    );
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    const restarted = createWorker({ store: worker.store });
    expect(
      await restarted.send({ type: "ww:config:get" }, uiSender),
    ).toMatchObject({
      ok: true,
      data: { hasApiKey: false, glossMode: "click" },
    });
    expect(
      await restarted.send({ type: "ww:models:list" }, uiSender),
    ).toMatchObject({ ok: false });
    expect(restarted.discoverModels).not.toHaveBeenCalled();
  });

  it("stores new keys only in the trusted session and rejects reusing a key at a different provider", async () => {
    const worker = createWorker({
      granted: ["https://api.deepseek.com/*", "https://api.openai.com/*"],
    });
    success(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    );
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    expect(JSON.stringify(worker.sessionStore)).toContain(apiKey);
    expect(
      await worker.send(
        {
          type: "ww:config:set",
          config: {
            ...aiConfig,
            aiProvider: "openai",
            aiBaseUrl: "https://api.openai.com/v1",
          },
        },
        uiSender,
      ),
    ).toMatchObject({ ok: false, status: 400 });
    expect(
      await worker.send(
        {
          type: "ww:config:set",
          config: {
            ...aiConfig,
            aiProvider: "openai",
            aiBaseUrl: "https://different.example/v1",
            aiApiKey: "other-key",
          },
        },
        uiSender,
      ),
    ).toMatchObject({ ok: false });
    success(
      await worker.send(
        {
          type: "ww:config:set",
          config: {
            ...aiConfig,
            translationMode: "free",
            aiApiKey: "",
            accessToken: "",
          },
        },
        uiSender,
      ),
    );
    expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
  });

  it("does not fall back to persistent credentials when session storage fails, and permits an explicit retry", async () => {
    let rejectSession = true;
    const worker = createWorker({
      granted: ["https://api.deepseek.com/*"],
      failSessionStorage: () => rejectSession,
    });
    expect(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    ).toMatchObject({ ok: false });
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
    expect(
      await worker.send({ type: "ww:config:get" }, uiSender),
    ).toMatchObject({ ok: true, data: { hasApiKey: false } });
    expect(
      await worker.send({ ...startMessage, translationMode: "ai" }),
    ).toMatchObject({ ok: false });
    expect(worker.translate).not.toHaveBeenCalled();
    rejectSession = false;
    success(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    );
    await startAndComplete(worker, { ...startMessage, translationMode: "ai" });
    expect(worker.translate).toHaveBeenCalledOnce();
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
  });

  it("requires AI permission and valid settings, and rejects stale free-mode consent", async () => {
    const worker = createWorker();
    expect(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    ).toMatchObject({ ok: false });
    worker.granted.add("https://api.deepseek.com/*");
    for (const config of [
      { ...aiConfig, aiApiKey: "" },
      { ...aiConfig, aiBaseUrl: "http://public.example/v1" },
      { ...aiConfig, aiBaseUrl: "https://user:password@api.deepseek.com/v1" },
      { ...aiConfig, aiBaseUrl: "https://api.deepseek.com/v1?token=unsafe" },
    ])
      expect(
        await worker.send({ type: "ww:config:set", config }, uiSender),
      ).toMatchObject({ ok: false });
    expect(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    ).toMatchObject({ ok: true });
    expect(await worker.send({ type: "ww:status" }, uiSender)).toMatchObject({
      ok: true,
    });
    expect(await worker.send(startMessage)).toMatchObject({ ok: false });
    expect(worker.translate).not.toHaveBeenCalled();
    expect(await worker.send({ type: "ww:models:list" })).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(
      await worker.send({ type: "ww:models:list" }, uiSender),
    ).toMatchObject({ ok: true });
    expect(worker.discoverModels).toHaveBeenCalledWith(
      {
        provider: "deepseek",
        baseUrl: aiConfig.aiBaseUrl,
        apiKey,
        model: aiConfig.aiModel,
      },
      worker.fetch,
      expect.any(AbortSignal),
    );
    await startAndComplete(worker, { ...startMessage, translationMode: "ai" });
    expect(worker.translate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        mode: "ai",
        ai: {
          provider: "deepseek",
          baseUrl: aiConfig.aiBaseUrl,
          apiKey,
          model: aiConfig.aiModel,
        },
      }),
    );
    expect(JSON.stringify(worker.store[cacheKey])).not.toContain(apiKey);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("rejects foreign senders/subframes and limits record access to the originating page", async () => {
    const worker = createWorker();
    for (const sender of [
      { ...pageSender, id: "foreign-extension" },
      { ...pageSender, frameId: 1 },
      uiSender,
    ])
      expect(await worker.send(startMessage, sender)).toMatchObject({
        ok: false,
        status: 403,
      });
    for (const sourceUrl of [
      "https://unrelated.example/article",
      "https://developer.example/another-article",
    ])
      expect(
        await worker.send({
          ...startMessage,
          input: { ...startMessage.input, sourceUrl },
        }),
      ).toMatchObject({ ok: false });
    expect(
      await worker.send({
        type: "ww:fetch",
        url: "https://attacker.example/steal",
      }),
    ).toMatchObject({ ok: false, status: 400 });
    expect(
      await worker.send({ type: "ww:job:get", id: "../../config" }),
    ).toMatchObject({ ok: false, status: 400 });
    expect(worker.translate).not.toHaveBeenCalled();
    const job = await startAndComplete(worker);
    for (const message of [
      { type: "ww:job:get", id: job.id },
      { type: "ww:job:retry", id: job.id },
    ])
      expect(await worker.send(message, otherPage())).toMatchObject({
        ok: false,
        status: 403,
      });
    for (const type of ["ww:reader:open", "ww:library:get", "ww:word:update"])
      expect(await worker.send({ type, id: job.id }, uiSender)).toMatchObject({
        ok: false,
        status: 400,
      });
    expect(worker.chrome.tabs.create).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
  });
});

describe("local worker translation cache", () => {
  it.each(["google-free-v5-inline-vocabulary-only", "google-free-v6-professional-terms", "google-free-v7-prose-escapes"])("does not reuse a completed translation from old policy %s after updating", async (signature) => {
    const worker = createWorker();
    const job = success<Job>(await worker.send(startMessage));
    await completed(worker, job.id);
    const cached = worker.store[cacheKey] as {
      jobs: (Job & { providerSignature: string; fingerprint: string })[];
    };
    const old = cached.jobs[0];
    old.providerSignature = signature;
    const bytes = await webcrypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        JSON.stringify({
          signature: old.providerSignature,
          sourceUrl: startMessage.input.sourceUrl,
          title: startMessage.input.title,
          blocks: startMessage.input.blocks,
          retention: startMessage.retention,
        }),
      ),
    );
    old.fingerprint = Buffer.from(bytes).toString("hex");
    const updated = createWorker({ store: worker.store });
    const next = success<Job>(await updated.send(startMessage));
    expect(next.id).not.toBe(job.id);
    await completed(updated, next.id);
    expect(updated.translate).toHaveBeenCalledTimes(1);
    expect(success<Job>(await updated.send(startMessage)).id).toBe(next.id);
    expect(updated.translate).toHaveBeenCalledTimes(1);
  });

  it("responds immediately, coalesces concurrent starts and reuses completed work after restart", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = createWorker({
      translate: async (input, context) => {
        await pending;
        return fixtureArticle(input, context);
      },
    });
    const [first, second] = await Promise.all([
      worker.send(startMessage),
      worker.send(startMessage),
    ]);
    const job = success<Job>(first);
    expect(job.status).toBe("running");
    expect(success<Job>(second)).toMatchObject({
      id: job.id,
      status: "running",
    });
    await vi.waitFor(() => expect(worker.translate).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(worker.store[cacheKey])).toContain(job.id);
    finish();
    await completed(worker, job.id);
    expect(success<Job>(await worker.send(startMessage))).toMatchObject({
      id: job.id,
      status: "succeeded",
    });
    const restarted = createWorker({ store: worker.store });
    expect(success<Job>(await restarted.send(startMessage))).toMatchObject({
      id: job.id,
      status: "succeeded",
    });
    expect(restarted.translate).not.toHaveBeenCalled();
  });

  it("fails interrupted jobs after restart and requires an explicit retry before translating", async () => {
    const interrupted = createWorker({
      translate: async () => new Promise<ArticleDetail>(() => undefined),
    });
    const job = success<Job>(await interrupted.send(startMessage));
    const restarted = createWorker({ store: interrupted.store });
    expect(await restarted.send({ type: "ww:status" }, uiSender)).toMatchObject(
      { ok: true },
    );
    expect(
      success<Job>(await restarted.send({ type: "ww:job:get", id: job.id }))
        .status,
    ).toBe("failed");
    expect(success<Job>(await restarted.send(startMessage))).toMatchObject({
      id: job.id,
      status: "failed",
    });
    expect(restarted.translate).not.toHaveBeenCalled();
    expect(
      success<Job>(await restarted.send({ type: "ww:job:retry", id: job.id }))
        .status,
    ).toBe("running");
    await completed(restarted, job.id);
    expect(restarted.translate).toHaveBeenCalledTimes(1);
    expect(restarted.fetch).not.toHaveBeenCalled();
  });

  it("never automatically retries provider failures on polling or repeated start", async () => {
    let fail = true;
    const worker = createWorker({
      translate: async (input, context) => {
        if (fail) throw new Error("模拟翻译服务暂时不可用");
        return fixtureArticle(input, context);
      },
    });
    const job = success<Job>(await worker.send(startMessage));
    await vi.waitFor(async () =>
      expect(
        success<Job>(await worker.send({ type: "ww:job:get", id: job.id }))
          .status,
      ).toBe("failed"),
    );
    expect(success<Job>(await worker.send(startMessage))).toMatchObject({
      id: job.id,
      status: "failed",
    });
    expect(worker.translate).toHaveBeenCalledTimes(1);
    fail = false;
    expect(
      await worker.send({ type: "ww:job:retry", id: job.id }),
    ).toMatchObject({ ok: true });
    await completed(worker, job.id);
    expect(worker.translate).toHaveBeenCalledTimes(2);
  });

  it("isolates mode/provider/model/key/retention caches and rejects retry with changed provider settings", async () => {
    const worker = createWorker({
      granted: ["https://api.deepseek.com/*", "https://other-api.example/*"],
    });
    const ids = [(await startAndComplete(worker)).id];
    for (const config of [
      aiConfig,
      { ...aiConfig, aiModel: "fixture-model-b" },
      { ...aiConfig, aiApiKey: "different-personal-key" },
      { ...aiConfig, aiBaseUrl: "https://other-api.example/v1" },
    ]) {
      expect(
        await worker.send({ type: "ww:config:set", config }, uiSender),
      ).toMatchObject({ ok: true });
      ids.push(
        (
          await startAndComplete(worker, {
            ...startMessage,
            translationMode: "ai",
          })
        ).id,
      );
    }
    ids.push(
      (
        await startAndComplete(worker, {
          ...startMessage,
          translationMode: "ai",
          retention: "high",
        })
      ).id,
    );
    expect(new Set(ids).size).toBe(6);
    expect(worker.translate).toHaveBeenCalledTimes(6);
    expect(
      await worker.send({ type: "ww:job:retry", id: ids[0] }),
    ).toMatchObject({ ok: false });
    expect(worker.translate).toHaveBeenCalledTimes(6);
    expect(JSON.stringify(worker.store[cacheKey])).not.toMatch(
      /personal-ai-key-test-fixture|different-personal-key|old-server-token/,
    );
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("preserves old articles/favorites while evicting translation cache automatically", async () => {
    const legacy = {
      version: 1,
      jobs: [{ id: "old-article" }],
      words: [{ favorite: true }],
    };
    const worker = createWorker({
      store: { [legacyLibraryKey]: structuredClone(legacy) },
    });
    const first = await startAndComplete(worker);
    for (let index = 1; index < 22; index++) {
      await startAndComplete(worker, {
        ...startMessage,
        input: {
          ...startMessage.input,
          blocks: [{ id: "b0", markdown: `Paragraph ${index}.` }],
        },
      });
    }
    expect(worker.translate).toHaveBeenCalledTimes(22);
    expect(
      await worker.send({ type: "ww:job:get", id: first.id }),
    ).toMatchObject({ ok: false, status: 404 });
    expect((worker.store[cacheKey] as { jobs: unknown[] }).jobs).toHaveLength(
      20,
    );
    expect(worker.store[legacyLibraryKey]).toEqual(legacy);
    expect(
      await worker.send({ type: "ww:cache:clear" }, uiSender),
    ).toMatchObject({ ok: true });
    expect((worker.store[cacheKey] as { jobs: unknown[] }).jobs).toHaveLength(
      0,
    );
    expect(worker.store[legacyLibraryKey]).toEqual(legacy);
  });

  it("reports partial results before completion without writing every paragraph to storage", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = createWorker({
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        context.onPartial?.(article);
        await pending;
        return article;
      },
    });
    const job = success<Job>(await worker.send(startMessage));
    let partial: Job | undefined;
    await vi.waitFor(async () => {
      partial = success<Job>(
        await worker.send({ type: "ww:job:get", id: job.id }),
      );
      expect(partial.status).toBe("running");
      expect(partial.article?.version?.paragraphs).toHaveLength(1);
    });
    expect(
      (worker.store[cacheKey] as { jobs: Job[] }).jobs[0].article,
    ).toBeUndefined();
    const reads = worker.chrome.storage.local.get.mock.calls.length;
    const unchanged = success<Job>(
      await worker.send({
        type: "ww:job:get",
        id: job.id,
        afterRevision: partial!.revision,
      }),
    );
    expect(unchanged.article).toBeUndefined();
    expect(unchanged.status).toBe("running");
    expect(worker.chrome.storage.local.get.mock.calls.length).toBe(reads);
    finish();
    const ready = await completed(worker, job.id);
    expect(ready.revision).toBeGreaterThan(partial!.revision!);
    expect(ready.article).toBeDefined();
  });

  it("does not call providers after a failed initial storage write and retains prior results on an oversized response", async () => {
    let rejectStorage = false;
    let oversized = false;
    const worker = createWorker({
      failStorage: () => rejectStorage,
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        if (oversized) article.sourceText = "x".repeat(4 * 1024 * 1024);
        return article;
      },
    });
    const first = await startAndComplete(worker);
    const before = structuredClone(worker.store[cacheKey]);
    const different = {
      ...startMessage,
      input: {
        ...startMessage.input,
        blocks: [{ id: "b0", markdown: "Different source paragraph." }],
      },
    };
    rejectStorage = true;
    expect(await worker.send(different)).toMatchObject({ ok: false });
    expect(worker.store[cacheKey]).toEqual(before);
    expect(worker.translate).toHaveBeenCalledTimes(1);
    rejectStorage = false;
    oversized = true;
    const tooLarge = success<Job>(await worker.send(different));
    await vi.waitFor(async () => {
      const failed = success<Job>(
        await worker.send({ type: "ww:job:get", id: tooLarge.id }),
      );
      expect(failed.status).toBe("failed");
      expect(failed.error).toContain("缓存过大");
    });
    expect(
      success<Job>(await worker.send({ type: "ww:job:get", id: first.id }))
        .article,
    ).toEqual(first.article);
    expect(
      new TextEncoder().encode(JSON.stringify(worker.store[cacheKey]))
        .byteLength,
    ).toBeLessThan(3 * 1024 * 1024);
  });
});

it("persists language choices, separates all three language-pair caches, and preserves them through AI settings updates", async () => {
  const worker = createWorker();
  const english = await startAndComplete(worker);
  for (const targetLanguage of ["zh-CN", "en"]) {
    expect(
      await worker.send({
        type: "ww:preferences:set",
        sourceLanguage: "de",
        targetLanguage,
      }),
    ).toMatchObject({ ok: true });
    const result = await startAndComplete(worker);
    expect(result.id).not.toBe(english.id);
    expect(worker.translate).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ sourceLanguage: "de", targetLanguage }),
    );
  }
  expect(worker.translate).toHaveBeenCalledTimes(3);
  expect(
    await worker.send({ type: "ww:config:set", config: freeConfig }, uiSender),
  ).toMatchObject({
    ok: true,
    data: { sourceLanguage: "de", targetLanguage: "en" },
  });
  expect(
    await worker.send({
      type: "ww:preferences:set",
      sourceLanguage: "en",
      targetLanguage: "en",
    }),
  ).toMatchObject({ ok: false });
  expect(await worker.send({ type: "ww:preferences:get" })).toMatchObject({
    ok: true,
    data: { sourceLanguage: "de", targetLanguage: "en" },
  });
  await worker.send({
    type: "ww:preferences:set",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
  });
  expect((await startAndComplete(worker)).id).toBe(english.id);
  expect(worker.translate).toHaveBeenCalledTimes(3);
});

it("stops old AI work on language changes and refuses stale language requests", async () => {
  let finish!: () => void;
  let active!: TranslationContext;
  const worker = createWorker({
    store: { [configKey]: aiConfig },
    granted: ["https://api.deepseek.com/*"],
    translate: async (input, context) => {
      active = context;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return fixtureArticle(input, context);
    },
  });
  const started = success<Job>(
    await worker.send({ ...startMessage, translationMode: "ai" }),
  );
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  expect(
    await worker.send({
      type: "ww:preferences:set",
      sourceLanguage: "de",
      targetLanguage: "en",
    }),
  ).toMatchObject({ ok: true });
  expect(active.signal?.aborted).toBe(true);
  expect(
    await worker.send({
      ...startMessage,
      translationMode: "ai",
      sourceLanguage: "en",
      targetLanguage: "zh-CN",
    }),
  ).toMatchObject({ ok: false, status: 409 });
  finish();
  await vi.waitFor(async () =>
    expect(
      success<Job>(await worker.send({ type: "ww:job:get", id: started.id }))
        .status,
    ).toBe("failed"),
  );
  expect(
    await worker.send({ type: "ww:job:retry", id: started.id }),
  ).toMatchObject({ ok: false, status: 409 });
  expect(worker.translate).toHaveBeenCalledTimes(1);
});
