import { build } from "esbuild";
import { createHash, webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { highlightKey } from "../extension/src/notebook-shared";
import { translateArticle } from "../extension/src/translation";
import { TranslationError } from "../extension/src/translation-network";
import type {
  ExtensionResponse,
  NotebookSnapshot,
} from "../extension/src/protocol";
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
  continuation?: boolean;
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
  paragraphFailure?: boolean;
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
        getBytesInUse: vi.fn(async (keys?: string | string[] | null) => {
          const names = keys == null ? Object.keys(store) : [keys].flat();
          let bytes = 0;
          for (const key of new Set(names)) {
            if (Object.hasOwn(store, key))
              bytes += new TextEncoder().encode(
                key + JSON.stringify(store[key]),
              ).byteLength;
          }
          return bytes;
        }),
      },
    },
    permissions: {
      onAdded: {
        addListener: (listener: () => void) => {
          permissionsAdded.push(listener);
        },
      },
      onRemoved: {
        addListener: (listener: () => void) => {
          permissionsRemoved.push(listener);
        },
      },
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
      registerContentScripts: vi.fn(
        async (values: chrome.scripting.RegisteredContentScript[]) => {
          scripts.push(...values);
        },
      ),
      unregisterContentScripts: vi.fn(async () => {
        scripts = [];
      }),
    },
    tabs: {
      create: vi.fn(async (options: { url: string }) => options),
      get: vi.fn(async (id: number) => ({
        id,
        url: "https://developer.example/react",
      })),
      query: vi.fn(async () => [
        { id: 7, url: "https://developer.example/react" },
      ]),
      sendMessage: vi.fn(async () => ({ ok: true })),
    },
  };
  runInNewContext(workerCode, {
    chrome,
    fetch,
    Error,
    __testTranslationError: TranslationError,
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
    permissionsRemoved: () =>
      permissionsRemoved.forEach((listener) => listener()),
    permissionsAdded: () => permissionsAdded.forEach((listener) => listener()),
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
  const prepare = (config = aiConfig, requestId = "save-1") => ({
    type: "ww:config:prepare",
    requestId,
    config,
  });
  const finish = (granted: boolean, requestId = "save-1") => ({
    type: "ww:config:permission",
    requestId,
    granted,
  });

  it.each([
    ["deepseek", "https://api.deepseek.com/v1"],
    ["openai", "https://api.openai.com/v1"],
    ["anthropic", "https://api.anthropic.com/v1"],
    ["xai", "https://api.x.ai/v1"],
    ["custom", "https://custom.fixture.invalid/v1"],
  ])(
    "saves %s from the grant event after the popup disappears, without returning or sending the key",
    async (provider, baseUrl) => {
      const worker = createWorker();
      const staged = success(
        await worker.send(
          prepare({
            ...aiConfig,
            aiProvider: provider,
            aiBaseUrl: baseUrl,
          } as typeof aiConfig),
          uiSender,
        ),
      );
      expect(staged).toMatchObject({
        hasApiKey: false,
        translationMode: "free",
      });
      expect(JSON.stringify(staged)).not.toContain(apiKey);
      expect(JSON.stringify(worker.store)).not.toContain(apiKey);
      expect(worker.sessionStore[credentialKey]).toBeUndefined();
      expect(JSON.stringify(worker.sessionStore[pendingKey])).toContain(apiKey);
      worker.granted.add(`${new URL(baseUrl).origin}/*`);
      worker.permissionsAdded(); // The popup never sends a permission result.
      await vi.waitFor(() =>
        expect(worker.sessionStore[credentialKey]).toMatchObject({
          aiApiKey: apiKey,
          aiBaseUrl: baseUrl,
        }),
      );
      await vi.waitFor(() =>
        expect(worker.sessionStore[pendingKey]).toBeUndefined(),
      );
      const saved = success(
        await worker.send({ type: "ww:config:get" }, uiSender),
      );
      expect(saved).toMatchObject({
        hasApiKey: true,
        translationMode: "ai",
        aiProvider: provider,
        aiBaseUrl: baseUrl,
      });
      expect(JSON.stringify(saved)).not.toMatch(
        /aiApiKey|accessToken|personal-ai-key/,
      );
      expect(JSON.stringify(worker.store)).not.toContain(apiKey);
      expect(worker.fetch).not.toHaveBeenCalled();
      expect(worker.discoverModels).not.toHaveBeenCalled();
      expect(worker.translate).not.toHaveBeenCalled();
      expect(success(await worker.send(finish(true), uiSender))).toEqual(saved);
    },
  );

  it("handles an early/already-held grant and keeps a saved key private on a later preference-only save", async () => {
    const worker = createWorker({ granted: ["https://api.deepseek.com/*"] });
    worker.permissionsAdded();
    expect(
      success(await worker.send({ type: "ww:config:get" }, uiSender)),
    ).toMatchObject({ hasApiKey: false, translationMode: "free" });
    const saved = success(await worker.send(prepare(), uiSender));
    expect(saved).toMatchObject({ hasApiKey: true });
    const update: Record<string, unknown> = { ...aiConfig, retention: "high" };
    delete update.aiApiKey;
    const result = success(
      await worker.send(prepare(update as typeof aiConfig, "save-2"), uiSender),
    );
    expect(result).toMatchObject({ hasApiKey: true, retention: "high" });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    expect(worker.discoverModels).not.toHaveBeenCalled();
  });

  it("resumes after worker suspension, but a browser restart cannot recover a session key", async () => {
    const worker = createWorker();
    await worker.send(prepare(), uiSender);
    const resumed = createWorker({
      store: structuredClone(worker.store),
      sessionStore: structuredClone(worker.sessionStore),
      granted: ["https://api.deepseek.com/*"],
    });
    await vi.waitFor(() =>
      expect(resumed.sessionStore[credentialKey]).toMatchObject({
        aiApiKey: apiKey,
      }),
    );
    expect(resumed.sessionStore[pendingKey]).toBeUndefined();
    const restarted = createWorker({
      store: structuredClone(resumed.store),
      granted: ["https://api.deepseek.com/*"],
    });
    expect(
      success(await restarted.send({ type: "ww:config:get" }, uiSender)),
    ).toMatchObject({ hasApiKey: false });
  });

  it.each(["denied", "expired", "cleared", "free", "revoked"])(
    "discards a %s staged credential and cannot revive it from a later grant",
    async (reason) => {
      const worker = createWorker();
      await worker.send(prepare(), uiSender);
      if (reason === "denied") await worker.send(finish(false), uiSender);
      if (reason === "expired")
        (worker.sessionStore[pendingKey] as { expiresAt: number }).expiresAt =
          Date.now() - 1;
      if (reason === "cleared")
        await worker.send({ type: "ww:key:clear" }, uiSender);
      if (reason === "free")
        await worker.send(
          { type: "ww:config:set", config: freeConfig },
          uiSender,
        );
      if (reason === "revoked") {
        worker.permissionsRemoved();
        await vi.waitFor(() =>
          expect(worker.sessionStore[pendingKey]).toBeUndefined(),
        );
      }
      worker.granted.add("https://api.deepseek.com/*");
      worker.permissionsAdded();
      expect(
        success(await worker.send({ type: "ww:config:get" }, uiSender)),
      ).toMatchObject({ translationMode: "free", hasApiKey: false });
      expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
      expect(JSON.stringify(worker.store)).not.toContain(apiKey);
      expect(worker.fetch).not.toHaveBeenCalled();
    },
  );

  it("validates destination before staging and only the latest request can be completed or cancelled", async () => {
    const worker = createWorker();
    for (const msg of [prepare(), finish(true)])
      expect(await worker.send(msg)).toMatchObject({ ok: false, status: 403 });
    expect(
      await worker.send(
        prepare({ ...aiConfig, aiProvider: "openai" } as typeof aiConfig),
        uiSender,
      ),
    ).toMatchObject({ ok: false });
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    await worker.send(prepare(), uiSender);
    const next = {
      ...aiConfig,
      aiProvider: "openai",
      aiBaseUrl: "https://api.openai.com/v1",
      aiApiKey: "new-fixture-private-key",
    };
    await worker.send(prepare(next, "save-2"), uiSender);
    await worker.send(finish(false), uiSender);
    worker.granted.add("https://api.deepseek.com/*");
    worker.permissionsAdded();
    expect(success(await worker.send(finish(true), uiSender))).toMatchObject({
      hasApiKey: false,
    });
    expect(worker.sessionStore[credentialKey]).toBeUndefined();
    worker.granted.add("https://api.openai.com/*");
    worker.permissionsAdded();
    await vi.waitFor(() =>
      expect(worker.sessionStore[credentialKey]).toMatchObject({
        aiApiKey: next.aiApiKey,
        aiProvider: "openai",
      }),
    );
    expect(JSON.stringify(worker.store)).not.toContain(next.aiApiKey);
  });

  it("fails closed if the staged key cannot be stored, without changing active configuration", async () => {
    const worker = createWorker({ failSessionStorage: () => true });
    expect(await worker.send(prepare(), uiSender)).toMatchObject({ ok: false });
    worker.granted.add("https://api.deepseek.com/*");
    worker.permissionsAdded();
    expect(
      success(await worker.send({ type: "ww:config:get" }, uiSender)),
    ).toMatchObject({ hasApiKey: false, translationMode: "free" });
    expect(JSON.stringify(worker.sessionStore)).not.toContain(apiKey);
    expect(JSON.stringify(worker.store)).not.toContain(apiKey);
  });

  it("checks actual host access and preserves the existing credential when a replacement is denied", async () => {
    const worker = createWorker({ granted: ["https://api.deepseek.com/*"] });
    success(await worker.send(prepare(), uiSender));
    const replacement = {
      ...aiConfig,
      aiProvider: "openai",
      aiBaseUrl: "https://api.openai.com/v1",
      aiApiKey: "replacement-fixture-secret",
    };
    success(await worker.send(prepare(replacement, "save-2"), uiSender));
    const notGranted = success(
      await worker.send(finish(true, "save-2"), uiSender),
    );
    expect(notGranted).toMatchObject({
      aiProvider: "deepseek",
      hasApiKey: true,
    });
    expect(worker.sessionStore[credentialKey]).toMatchObject({
      aiApiKey: apiKey,
    });
    success(await worker.send(finish(false, "save-2"), uiSender));
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    worker.granted.add("https://api.openai.com/*");
    worker.permissionsAdded();
    expect(
      success(await worker.send({ type: "ww:config:get" }, uiSender)),
    ).toMatchObject({ aiProvider: "deepseek", hasApiKey: true });
    expect(JSON.stringify(worker.sessionStore)).not.toContain(
      replacement.aiApiKey,
    );
    expect(worker.fetch).not.toHaveBeenCalled();
  });
});

describe("optional page launcher", () => {
  const prepare = {
    type: "ww:launcher:prepare",
    requestId: "click-1",
    tabId: 7,
  };
  const pendingKey = "wordweave.launcher.pending";
  const permissionResult = (granted: boolean, requestId = "click-1") => ({
    type: "ww:launcher:permission",
    requestId,
    granted,
  });

  it("finishes from the browser grant event after the popup has gone, injecting the original tab without another click", async () => {
    const worker = createWorker();
    expect(success(await worker.send(prepare, uiSender))).toEqual({
      enabled: false,
    });
    expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
    worker.granted.add("https://*/*");
    worker.permissionsAdded(); // No popup callback or second set message.
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: true,
    });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["content.js"],
    });
    expect(worker.chrome.tabs.sendMessage).toHaveBeenCalledWith(7, {
      type: "ww:launcher:show",
      enabled: true,
    });
    expect(worker.sessionStore[pendingKey]).toBeUndefined();
    expect(worker.translate).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
    worker.permissionsAdded();
    expect(
      success(await worker.send(permissionResult(true), uiSender)),
    ).toEqual({ enabled: true });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("handles a grant arriving before intent and reuses an existing grant without a second activation", async () => {
    const worker = createWorker({ granted: ["https://*/*"] });
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: false,
    });
    expect(success(await worker.send(prepare, uiSender))).toEqual({
      enabled: true,
    });
    expect(
      success(await worker.send(permissionResult(true), uiSender)),
    ).toEqual({ enabled: true });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("resumes a pending opt-in after worker restart without depending on the popup", async () => {
    const worker = createWorker();
    await worker.send(prepare, uiSender);
    const restarted = createWorker({
      store: structuredClone(worker.store),
      sessionStore: structuredClone(worker.sessionStore),
      granted: ["https://*/*"],
    });
    expect(success(await restarted.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: true,
    });
    expect(restarted.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
    expect(restarted.translate).not.toHaveBeenCalled();
  });

  it.each(["denied", "expired", "disabled"])(
    "does not activate a %s request when a later permission event arrives",
    async (reason) => {
      const worker = createWorker();
      await worker.send(prepare, uiSender);
      if (reason === "denied")
        await worker.send(permissionResult(false), uiSender);
      if (reason === "expired")
        (worker.sessionStore[pendingKey] as { expiresAt: number }).expiresAt =
          Date.now() - 1;
      if (reason === "disabled")
        await worker.send(
          { type: "ww:launcher:set", enabled: false },
          uiSender,
        );
      worker.granted.add("https://*/*");
      worker.permissionsAdded();
      expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
        enabled: false,
      });
      expect(worker.chrome.scripting.executeScript).not.toHaveBeenCalled();
      expect(worker.sessionStore[pendingKey]).toBeUndefined();
    },
  );

  it("rejects page opt-ins and forged grants; stale callbacks cannot cancel a newer user request", async () => {
    const worker = createWorker();
    for (const message of [prepare, permissionResult(true)])
      expect(await worker.send(message)).toMatchObject({
        ok: false,
        status: 403,
      });
    expect(
      await worker.send({ ...prepare, tabId: -1 }, uiSender),
    ).toMatchObject({ ok: false, status: 400 });
    await worker.send(prepare, uiSender);
    expect(
      success(await worker.send(permissionResult(true), uiSender)),
    ).toEqual({ enabled: false });
    await worker.send({ ...prepare, requestId: "click-2" }, uiSender);
    await worker.send(permissionResult(false), uiSender);
    worker.granted.add("https://*/*");
    worker.permissionsAdded();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: true,
    });
    expect(worker.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
  });

  it("requires explicit UI opt-in and permission, registers persistently, and stops injection when disabled", async () => {
    const worker = createWorker();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: false,
    });
    expect(
      worker.chrome.scripting.registerContentScripts,
    ).not.toHaveBeenCalled();
    expect(
      await worker.send({ type: "ww:launcher:set", enabled: true }),
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      await worker.send({ type: "ww:launcher:set", enabled: true }, uiSender),
    ).toMatchObject({ ok: false });
    worker.granted.add("https://*/*");
    expect(
      success(
        await worker.send({ type: "ww:launcher:set", enabled: true }, uiSender),
      ),
    ).toEqual({ enabled: true });
    expect(worker.chrome.scripting.registerContentScripts).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          matches: ["https://*/*"],
          js: ["content.js"],
          allFrames: false,
          persistAcrossSessions: true,
        }),
      ],
    );
    expect(worker.translate).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
    const restarted = createWorker({
      store: structuredClone(worker.store),
      granted: ["https://*/*"],
    });
    expect(success(await restarted.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: true,
    });
    expect(
      restarted.chrome.scripting.registerContentScripts,
    ).toHaveBeenCalledTimes(1);
    expect(
      success(
        await worker.send(
          { type: "ww:launcher:set", enabled: false },
          uiSender,
        ),
      ),
    ).toEqual({ enabled: false });
    expect(
      worker.chrome.scripting.unregisterContentScripts,
    ).toHaveBeenCalledTimes(1);
    expect(worker.chrome.tabs.sendMessage).toHaveBeenLastCalledWith(7, {
      type: "ww:launcher:show",
      enabled: false,
    });
  });

  it("hides the launcher and unregisters its script when the user revokes site access", async () => {
    const worker = createWorker({
      store: { "wordweave.launcher.enabled": true },
      granted: ["https://*/*"],
    });
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: true,
    });
    worker.granted.clear();
    worker.permissionsRemoved();
    expect(success(await worker.send({ type: "ww:launcher:get" }))).toEqual({
      enabled: false,
    });
    expect(
      worker.chrome.scripting.unregisterContentScripts,
    ).toHaveBeenCalledTimes(1);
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
    conditions: ["worker"],
    target: "chrome116",
    plugins: [
      {
        name: "controlled-translation",
        setup(plugin) {
          plugin.onResolve(
            { filter: /\/translation(?:-network)?(?:\.ts)?$/ },
            () => ({
              path: "translation-fixture",
              namespace: "worker-test",
            }),
          );
          plugin.onLoad({ filter: /.*/, namespace: "worker-test" }, () => ({
            loader: "js",
            contents: `
        export const translateArticle = (...args) => globalThis.__testTranslate(...args);
        export const TranslationError = globalThis.__testTranslationError;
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
      expect(await worker.send(set({ mode: "dark" }), sender)).toMatchObject(
        denied,
      );
      expect(
        await worker.send({ type: "ww:config:get" }, sender),
      ).toMatchObject(denied);
    }
    for (const sender of infoPages)
      expect(
        await worker.send({ type: "ww:preferences:get" }, sender),
      ).toMatchObject(denied);
    for (const sender of [
      librarySender,
      { ...popup, id: "another-extension" },
      { ...pageSender, frameId: 1 },
    ]) {
      expect(await worker.send(get, sender)).toMatchObject(denied);
      expect(await worker.send(set({ theme: "mist" }), sender)).toMatchObject(
        denied,
      );
    }
    expect(success(await worker.send(get, popup))).toEqual(defaults);
    expect(worker.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    { saved: null, expected: defaults },
    { saved: "pine", expected: defaults },
    {
      saved: {
        theme: "url(https://example.invalid)",
        mode: "dark",
        aiApiKey: apiKey,
      },
      expected: { theme: "sakura", mode: "dark" },
    },
    {
      saved: { theme: "graphite", mode: ["light"] },
      expected: { theme: "graphite", mode: "system" },
    },
  ])(
    "repairs only invalid fields from local storage (case %#)",
    async ({ saved, expected }) => {
      const worker = createWorker({ store: { [key]: saved } });
      expect(success(await worker.send(get))).toEqual(expected);
      expect(worker.fetch).not.toHaveBeenCalled();
    },
  );

  it("rejects malformed, empty or mixed-validity patches without saving or broadcasting", async () => {
    const saved = { theme: "pine", mode: "light" };
    const worker = createWorker({ store: { [key]: saved } });
    for (const patch of [
      undefined,
      null,
      [],
      {},
      "mist",
      { theme: "constructor" },
      { mode: "auto", theme: "mist" },
      { mode: "dark", theme: null },
      { theme: "mist", css: "background:red" },
      { mode: "dark", aiApiKey: apiKey },
    ]) {
      expect(await worker.send(set(patch), uiSender)).toMatchObject({
        ok: false,
        status: 400,
      });
    }
    expect(success(await worker.send(get))).toEqual(saved);
    expect(worker.store[key]).toEqual(saved);
    expect(worker.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it("merges popup and options changes, including concurrent edits, across worker restarts", async () => {
    const worker = createWorker();
    const first = { theme: "mist", mode: "light" };
    expect(success(await worker.send(set(first), popup))).toEqual(first);
    expect(
      success(await worker.send(set({ theme: "pine" }), uiSender)),
    ).toEqual({
      theme: "pine",
      mode: "light",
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
    expect(success(await restarted.send(set(defaults), uiSender))).toEqual(
      defaults,
    );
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
    sendMessage.mockRejectedValueOnce(
      new Error("Receiving end does not exist."),
    );
    const appearance = { theme: "pine", mode: "system" };
    expect(success(await worker.send(set({ theme: "pine" }), popup))).toEqual(
      appearance,
    );
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect(query).toHaveBeenCalledWith({});
    for (const id of [7, 22])
      expect(sendMessage).toHaveBeenCalledWith(id, {
        type: "ww:appearance:changed",
        appearance,
      });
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

describe("private local notebook", () => {
  const notebook = {
    id: extensionId,
    url: `chrome-extension://${extensionId}/notebook.html`,
  };
  const list = { type: "ww:notebook:list" };
  const remove = (id: string) => ({ type: "ww:notebook:remove", id });
  const read = async (worker: Worker) =>
    success<NotebookSnapshot>(await worker.send(list, notebook));
  const merge = (entries: unknown) => ({ type: "ww:notebook:merge", entries });
  const imported = {
    id: "0".repeat(32),
    language: "en",
    lemma: "batch state updates",
    form: "batches state updates",
    meaning: "批量处理状态更新",
    partOfSpeech: "phrase",
    sentence: "React batches state updates.",
    savedAt: 12,
  };
  const hash = (fields: string[]) =>
    createHash("sha256")
      .update(JSON.stringify(fields))
      .digest("hex")
      .slice(0, 32);
  const card = (job: Job) => {
    const occurrence = job.article!.version!.occurrences[0];
    const ref = {
      jobId: job.id,
      occurrenceId: occurrence.id,
      vocabularyId: occurrence.vocabularyId,
    };
    return {
      mark: highlightKey(occurrence),
      state: { type: "ww:notebook:state", ...ref },
      set: (saved: boolean) => ({ type: "ww:notebook:set", ...ref, saved }),
    };
  };

  const saveFromPage = async (
    worker: Worker,
    markdown: string,
    title = startMessage.input.title,
  ) => {
    const job = await startAndComplete(worker, {
      ...startMessage,
      input: { ...startMessage.input, title, blocks: [{ id: "b0", markdown }] },
    });
    success(await worker.send(card(job).set(true)));
  };

  it("shares one attested phrase alias without merging lexical senses or removing ambiguous saves", async () => {
    const trade = {
      ...imported,
      form: "trade-off",
      lemma: "trade-off",
      meaning: "权衡",
    };
    const worker = createWorker({
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        const occurrence = article.version!.occurrences[0];
        occurrence.form = trade.form;
        occurrence.meaning = trade.meaning;
        occurrence.word.lemma = trade.lemma;
        occurrence.word.partOfSpeech = input.title;
        return article;
      },
    });
    const open = async (title: string) =>
      card(
        await startAndComplete(worker, {
          ...startMessage,
          input: { ...startMessage.input, title },
        }),
      );
    const noun = await open("noun");
    const phrase = await open("phrase");
    const verb = await open("verb");
    success(await worker.send(noun.set(true)));
    expect(success(await worker.send(phrase.state))).toEqual({ saved: true });
    expect(success(await worker.send(verb.state))).toEqual({ saved: false });
    const check = {
      type: "ww:notebook:marks",
      jobIds: [phrase.state.jobId, verb.state.jobId],
    };
    expect(success(await worker.send(check))).toEqual([phrase.mark]);
    success(await worker.send(phrase.set(true)));
    expect((await read(worker)).entries.map((row) => row.partOfSpeech)).toEqual(
      ["noun"],
    );
    success(await worker.send(phrase.set(false)));
    expect((await read(worker)).entries).toHaveLength(0);
    success(await worker.send(phrase.set(true)));
    expect(success(await worker.send(noun.state))).toEqual({ saved: true });
    success(
      await worker.send(
        merge(
          ["noun", "verb"].map((partOfSpeech) => ({ ...trade, partOfSpeech })),
        ),
        notebook,
      ),
    );
    success(await worker.send(phrase.set(false)));
    expect(success(await worker.send(phrase.state))).toEqual({ saved: false });
    expect(success(await worker.send(check))).toEqual([verb.mark]);
    success(await worker.send(phrase.set(false)));
    expect(
      (await read(worker)).entries.map((row) => row.partOfSpeech).sort(),
    ).toEqual(["noun", "verb"]);
  });

  // Both phrases align unambiguously, but this ten-word paragraph has one
  // slot. Without a saved word, the normal planner picks the second phrase.
  const sharedText =
    "We use code review and continuous integration for each release.";
  const savedText = "Our team now relies on code review for every change.";
  const savedEntry = {
    ...imported,
    form: "code review",
    lemma: "code review",
    meaning: "代码审查",
    sentence: "Confidential code review notes must stay in the notebook.",
  };
  const priorityWorker = (store: Store = {}) => {
    const requests: string[] = [];
    const worker = createWorker({
      store,
      translate: (input, context) =>
        translateArticle(
          input,
          context as Parameters<typeof translateArticle>[1],
          async (url) => {
            const text = new URL(String(url)).searchParams.get("q")!;
            requests.push(text);
            return Response.json([
              [
                [
                  text === savedText
                    ? "我们的团队现在每次改动都依靠代码审查。"
                    : "每次发布我们都采用代码审查和持续集成。",
                ],
              ],
            ]);
          },
        ),
    });
    const run = async (title: string, expected: string) => {
      const job = await startAndComplete(worker, {
        ...startMessage,
        input: {
          ...startMessage.input,
          title,
          blocks: [{ id: "b0", markdown: sharedText }],
        },
      });
      expect(
        job.article!.version!.occurrences.map((o) => [o.form, o.sentence]),
      ).toEqual([[expected, sharedText]]);
      return job;
    };
    return { worker, run, requests };
  };

  it("prioritizes new saves on fresh translations, reuses cached articles and forgets removals", async () => {
    const { worker, run, requests } = priorityWorker();
    const before = await run("before", "continuous integration");
    await saveFromPage(worker, savedText, "save");
    expect((await run("before", "continuous integration")).id).toBe(before.id);
    const next = await run("after", "code review");
    expect(success(await worker.send(card(next).state))).toEqual({
      saved: true,
    });
    success(await worker.send(card(next).set(false)));
    await run("removed", "continuous integration");
    expect(requests).toEqual([sharedText, savedText, sharedText, sharedText]);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("indexes imports once, respects the local switch and never copies saved context into jobs", async () => {
    const { worker, run, requests } = priorityWorker();
    await run("empty", "continuous integration");
    success(await worker.send(merge([savedEntry]), notebook));
    const local = worker.chrome.storage.local;
    const reads = () =>
      local.get.mock.calls.filter(
        ([keys]) =>
          Array.isArray(keys) &&
          keys.some((key) => key.startsWith("wordweave.notebook.v1.")),
      ).length;
    local.get.mockClear();
    await local.set({ "wordweave.priority.enabled": false });
    await run("disabled", "continuous integration");
    expect(reads()).toBe(0);
    await local.set({ "wordweave.priority.enabled": true });
    const job = await run("enabled", "code review");
    await run("another", "code review");
    expect(reads()).toBe(1);
    expect(JSON.stringify([job, worker.store[cacheKey]])).not.toContain(
      "Confidential",
    );
    expect(requests).toEqual(Array(4).fill(sharedText));
    const restarted = priorityWorker(structuredClone(worker.store));
    await restarted.run("restart", "code review");
    const id = (await read(restarted.worker)).entries[0].id;
    success(await restarted.worker.send(remove(id), notebook));
    await restarted.run("removed", "continuous integration");
  });

  it("limits highlights to validated jobs on this page and never persists bookmark flags", async () => {
    const { worker, requests, run } = priorityWorker();
    const first = await run("before", "continuous integration");
    const second = await run("second", "continuous integration");
    const query = {
      type: "ww:notebook:marks",
      jobIds: [first.id, second.id, first.id, "evicted"],
    };
    const markKeys = [card(first).mark, card(second).mark];
    expect(success(await worker.send(query))).toEqual([]);
    const cachedBefore = structuredClone(worker.store[cacheKey]);
    success(await worker.send(card(first).set(true)));
    expect(
      success(await worker.send({ ...query, entries: [savedEntry] })),
    ).toEqual(markKeys);
    const get = { type: "ww:job:get", id: first.id, includeHighlights: true };
    const result = success<Job & { savedHighlights?: string[] }>(
      await worker.send(get),
    );
    expect(result.savedHighlights).toEqual(markKeys.slice(0, 1));
    expect(success(await worker.send(get, uiSender))).not.toHaveProperty(
      "savedHighlights",
    );
    expect(
      success(await worker.send({ ...get, afterRevision: result.revision })),
    ).not.toHaveProperty("savedHighlights");
    expect(worker.store[cacheKey]).toEqual(cachedBefore);
    for (const from of [
      otherPage(),
      uiSender,
      notebook,
      { ...pageSender, frameId: 1 },
    ])
      expect(await worker.send(query, from)).toMatchObject({
        ok: false,
        status: 403,
      });
    for (const jobIds of [null, ["bad id"], Array(21).fill(first.id)])
      expect(await worker.send({ ...query, jobIds })).toMatchObject({
        ok: false,
        status: 400,
      });
    success(
      await worker.send(remove((await read(worker)).entries[0].id), notebook),
    );
    expect(success(await worker.send(query))).toEqual([]);
    expect(requests).toEqual([sharedText, sharedText]);
  });

  it("keeps highlighting independent from priority, with the original sense only and no saved example", async () => {
    const { worker, run, requests } = priorityWorker({
      "wordweave.priority.enabled": false,
    });
    const job = await run("existing", "continuous integration");
    const occurrence = job.article!.version!.occurrences[0];
    const query = { type: "ww:notebook:marks", jobIds: [job.id] };
    const row = {
      ...savedEntry,
      form: occurrence.form,
      lemma: occurrence.word.lemma,
      partOfSpeech: occurrence.word.partOfSpeech,
    };
    success(
      await worker.send(
        merge([
          { ...row, meaning: "另一个意思" },
          { ...row, language: "de", meaning: occurrence.meaning },
        ]),
        notebook,
      ),
    );
    expect(success(await worker.send(query))).toEqual([]);
    success(
      await worker.send(
        merge([{ ...row, meaning: occurrence.meaning }]),
        notebook,
      ),
    );
    expect(success(await worker.send(query))).toEqual([
      highlightKey(occurrence),
    ]);
    await worker.chrome.storage.local.set({
      "wordweave.highlight.enabled": false,
    });
    expect(success(await worker.send(query))).toEqual([]);
    expect(success(await worker.send(card(job).state))).toEqual({
      saved: true,
    });
    await worker.chrome.storage.local.set({
      "wordweave.highlight.enabled": true,
    });
    const cold = priorityWorker(structuredClone(worker.store));
    expect(success(await cold.worker.send(query))).toEqual([
      highlightKey(occurrence),
    ]);
    expect(cold.requests).toEqual([]);
    expect(requests).toEqual([sharedText]);
  });

  it("falls back on a notebook storage error and rebuilds on the next new article", async () => {
    const { worker, run, requests } = priorityWorker();
    success(await worker.send(merge([savedEntry]), notebook));
    const get = worker.chrome.storage.local.get;
    const readStorage = get.getMockImplementation()!;
    let unavailable = true;
    get.mockImplementation(async (keys) => {
      if (
        unavailable &&
        Array.isArray(keys) &&
        keys.some((key) => key.startsWith("wordweave.notebook.v1."))
      )
        throw new Error("Cannot read notebook buckets");
      return readStorage(keys);
    });
    const job = await run("unavailable", "continuous integration");
    const result = success(
      await worker.send({
        type: "ww:job:get",
        id: job.id,
        includeHighlights: true,
      }),
    );
    expect(result).toMatchObject({
      savedHighlights: [],
      status: "succeeded",
      article: job.article,
    });
    unavailable = false;
    await run("available", "code review");
    expect(requests).toEqual([sharedText, sharedText]);
  });

  it("only lets the top-level notebook merge valid batches and rejects them as a whole", async () => {
    const worker = createWorker();
    for (const sender of [
      pageSender,
      librarySender,
      uiSender,
      { ...notebook, frameId: 1 },
      { ...notebook, id: "b".repeat(32) },
      { ...notebook, url: pageSender.url + "/notebook.html" },
    ])
      expect(await worker.send(merge([imported]), sender)).toMatchObject({
        ok: false,
        status: 403,
      });
    for (const invalid of [
      null,
      { language: "fr" },
      { id: "../config" },
      { meaning: " " },
      { partOfSpeech: "script" },
      { sentence: "😀".repeat(201) },
      { savedAt: -1 },
      {
        form: "太".repeat(250),
        meaning: "长".repeat(300),
        sentence: "词".repeat(200),
      },
    ])
      expect(
        await worker.send(
          merge([imported, invalid && { ...imported, ...invalid }]),
          notebook,
        ),
      ).toMatchObject({ ok: false });
    for (const invalid of [null, {}, Array(32769)])
      expect(await worker.send(merge(invalid), notebook)).toMatchObject({
        ok: false,
      });
    expect(success(await worker.send(merge([]), notebook))).toEqual({
      added: 0,
      duplicates: 0,
    });
    expect((await read(worker)).entries).toEqual([]);
    expect(worker.chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it("merges multiple buckets in one write using locally hashed senses and drops metadata and unsafe contexts", async () => {
    const worker = createWorker();
    const batch = merge([
      {
        ...imported,
        title: "hidden",
        aiApiKey: apiKey,
        user: { status: "KNOWN" },
      },
      { ...imported, lemma: "Ｂatch  state updates", savedAt: 40 },
      {
        ...imported,
        meaning: "分组更新",
        sentence: "[click](https://private.invalid)",
      },
      { ...imported, lemma: "react", sentence: "Read `privateMethod()` here." },
      {
        ...imported,
        lemma: "test",
        sentence: "See https://private.invalid/secret.",
      },
    ]);
    const results = await Promise.all([
      worker.send(batch, notebook),
      worker.send(batch, notebook),
    ]);
    expect(results.map((value) => success(value))).toEqual([
      { added: 4, duplicates: 1 },
      { added: 0, duplicates: 5 },
    ]);
    const writes = worker.chrome.storage.local.set.mock.calls;
    expect(writes).toHaveLength(1);
    expect(Object.keys(writes[0][0]).length).toBeGreaterThan(1);
    const saved = await read(worker);
    expect(saved.entries).toHaveLength(4);
    expect(saved.entries).toContainEqual({
      ...imported,
      id: hash(["en", imported.lemma, imported.partOfSpeech, imported.meaning]),
    });
    expect(new Set(saved.entries.map((entry) => entry.id)).size).toBe(4);
    expect(JSON.stringify(saved.entries)).not.toMatch(
      /hidden|aiApiKey|KNOWN|private|secret/,
    );
    expect(worker.fetch).not.toHaveBeenCalled();
    expect(worker.translate).not.toHaveBeenCalled();
    const first = card(await startAndComplete(worker));
    expect(success(await worker.send(first.state))).toEqual({ saved: true });
    success(await worker.send(first.set(true)));
    expect(await read(worker)).toEqual(saved);
  });

  it("keeps a legacy phrase saved with a short headword reachable without rewriting old buckets", async () => {
    const phrase = "Ohne Freigabe";
    const source = "Ohne Freigabe darf das Update nicht starten.";
    const meaning = "未经批准";
    const legacy = {
      ...imported,
      id: hash(["de", "freigabe", "noun", meaning]),
      language: "de",
      form: phrase,
      lemma: "Freigabe",
      partOfSpeech: "noun",
      meaning,
      sentence: source,
    };
    const bucket = "wordweave.notebook.v1." + legacy.id.slice(0, 2);
    const worker = createWorker({
      store: { [bucket]: [legacy] },
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        const item = article.version!.occurrences[0];
        article.language = item.word.language = "de";
        item.form = phrase;
        item.word.lemma = input.title === "Old" ? "Freigabe" : phrase;
        item.word.partOfSpeech = input.title === "Old" ? "noun" : "phrase";
        item.meaning = item.word.meaning = meaning;
        item.sentence = source;
        return article;
      },
    });
    const jobFor = async (title: string) =>
      card(
        await startAndComplete(worker, {
          ...startMessage,
          input: {
            ...startMessage.input,
            title,
            blocks: [{ id: "b0", markdown: source }],
          },
        }),
      );
    const current = await jobFor("New");
    const cached = await jobFor("Old");
    for (const ref of [current, cached]) {
      expect(success(await worker.send(ref.state))).toEqual({ saved: true });
      success(await worker.send(ref.set(true)));
    }
    const fixed = { ...legacy, lemma: phrase, partOfSpeech: "phrase" };
    expect((await read(worker)).entries).toEqual([fixed]);
    expect(worker.store[bucket]).toEqual([legacy]);
    expect(
      success(await worker.send(merge([legacy, fixed]), notebook)),
    ).toEqual({ added: 0, duplicates: 2 });
    success(await worker.send(current.set(false)));
    expect((await read(worker)).entries).toEqual([]);
    success(await worker.send(cached.set(true)));
    const id = hash(["de", "ohne freigabe", "phrase", meaning]);
    expect((await read(worker)).entries).toMatchObject([
      { ...fixed, id, savedAt: expect.any(Number) },
    ]);
    expect(success(await worker.send(current.state))).toEqual({ saved: true });
    success(await worker.send(remove(id), notebook));
    expect(
      success(await worker.send(merge([legacy, fixed]), notebook)),
    ).toEqual({ added: 1, duplicates: 1 });
    expect((await read(worker)).entries).toEqual([{ ...fixed, id }]);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("recognizes an irregular verb in an older phrase backup without conflating unrelated entries", async () => {
    const worker = createWorker();
    const old = {
      ...imported,
      form: "took a risk",
      lemma: "take",
      partOfSpeech: "verb",
      sentence: "She took a risk.",
      meaning: "冒了险",
    };
    const fixed = { ...old, lemma: old.form, partOfSpeech: "phrase" };
    expect(success(await worker.send(merge([old, fixed]), notebook))).toEqual({
      added: 1,
      duplicates: 1,
    });
    expect((await read(worker)).entries).toEqual([
      { ...fixed, id: hash(["en", fixed.lemma, "phrase", fixed.meaning]) },
    ]);
  });

  it("preserves old German IDs, recognizes article variants and removes the same sense from a card", async () => {
    const id = (lemma: string) => hash(["de", lemma, "noun", "房子"]);
    const legacy = {
      ...imported,
      id: id("das haus"),
      language: "de",
      lemma: "das Haus",
      form: "Häuser",
      partOfSpeech: "noun",
      meaning: "房子",
      sentence: "Die Häuser sind alt.",
    };
    const worker = createWorker({
      store: { ["wordweave.notebook.v1." + legacy.id.slice(0, 2)]: [legacy] },
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        const occurrence = article.version!.occurrences[0];
        article.language = occurrence.word.language = "de";
        occurrence.word.lemma = input.title;
        occurrence.form = "Haus";
        occurrence.meaning = occurrence.word.meaning = legacy.meaning;
        occurrence.word.partOfSpeech = "noun";
        return article;
      },
    });
    const first = card(
      await startAndComplete(worker, {
        ...startMessage,
        input: { ...startMessage.input, title: "Haus" },
      }),
    );
    const request = merge([
      { ...legacy, id: imported.id, lemma: "Haus", savedAt: 42 },
    ]);
    expect(success(await worker.send(request, notebook))).toEqual({
      added: 0,
      duplicates: 1,
    });
    expect(success(await worker.send(first.state))).toEqual({ saved: true });
    success(await worker.send(first.set(true)));
    expect((await read(worker)).entries).toEqual([legacy]);
    success(await worker.send(first.set(false)));
    expect((await read(worker)).entries).toEqual([]);
    expect(success(await worker.send(request, notebook))).toEqual({
      added: 1,
      duplicates: 0,
    });
    const second = card(
      await startAndComplete(worker, {
        ...startMessage,
        input: { ...startMessage.input, title: "das Haus" },
      }),
    );
    expect(success(await worker.send(second.state))).toEqual({ saved: true });
    success(await worker.send(second.set(true)));
    expect((await read(worker)).entries).toMatchObject([
      { id: id("haus"), savedAt: 42 },
    ]);
    success(await worker.send(second.set(false)));
    expect((await read(worker)).entries).toEqual([]);
  });

  it("preserves existing buckets if a multi-row merge exceeds budget or storage fails", async () => {
    const worker = createWorker();
    success(await worker.send(merge([imported]), notebook));
    const saved = await read(worker);
    const batch = merge([
      { ...imported, lemma: "new expression" },
      { ...imported, lemma: "other expression" },
    ]);
    const storage = worker.chrome.storage.local;
    storage.set.mockClear();
    storage.getBytesInUse.mockResolvedValueOnce(saved.maxBytes - 300);
    expect(await worker.send(batch, notebook)).toMatchObject({ ok: false });
    expect(storage.set).not.toHaveBeenCalled();
    expect(await read(worker)).toEqual(saved);
    storage.set.mockRejectedValueOnce(new Error("QUOTA_BYTES"));
    expect(await worker.send(batch, notebook)).toMatchObject({ ok: false });
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect(await read(worker)).toEqual(saved);
    expect(success(await worker.send(batch, notebook))).toEqual({
      added: 2,
      duplicates: 0,
    });
  });

  it("saves one compact card across concurrent clicks, repeated articles, cache clearing and worker restarts", async () => {
    const legacy = { words: [{ favorite: true, lemma: "legacy" }] };
    const worker = createWorker({ store: { [legacyLibraryKey]: legacy } });
    const first = card(await startAndComplete(worker));
    expect(success(await worker.send(first.state))).toEqual({ saved: false });
    expect((await read(worker)).entries).toEqual([]);
    const replies = await Promise.all([
      worker.send(first.set(true)),
      worker.send(first.set(true)),
    ]);
    for (const reply of replies)
      expect(success(reply)).toEqual({ saved: true });
    const saved = await read(worker);
    expect(saved.entries).toEqual([
      {
        id: expect.any(String),
        savedAt: expect.any(Number),
        language: "en",
        lemma: "batch state updates",
        form: "batch state updates",
        meaning: "批量处理状态更新",
        partOfSpeech: "phrase",
        sentence: startMessage.input.blocks[0].markdown,
      },
    ]);
    expect(saved.bytes).toBeGreaterThan(0);
    expect(saved.maxBytes).toBe(4 * 1024 * 1024);
    const keys = Object.keys(worker.store).filter((key) =>
      key.startsWith("wordweave.notebook."),
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(saved.bytes).toBe(
      await worker.chrome.storage.local.getBytesInUse(keys),
    );
    expect(JSON.stringify(keys.map((key) => worker.store[key]))).not.toMatch(
      /developer\.example|React state|sourceBlocks|aiApiKey|一组更新合并处理|original|favorite/,
    );
    const second = card(
      await startAndComplete(worker, {
        ...startMessage,
        input: { ...startMessage.input, title: "Revisited" },
      }),
    );
    expect(second.state.vocabularyId).not.toBe(first.state.vocabularyId);
    expect(success(await worker.send(second.state))).toEqual({ saved: true });
    success(await worker.send(second.set(true)));
    expect(await read(worker)).toEqual(saved);
    const restarted = createWorker({ store: structuredClone(worker.store) });
    expect(success(await restarted.send(first.state))).toEqual({ saved: true });
    success(await restarted.send({ type: "ww:cache:clear" }, uiSender));
    expect(await read(restarted)).toEqual(saved);
    expect(await restarted.send(first.set(false))).toMatchObject({ ok: false });
    success(await restarted.send(remove(saved.entries[0].id), notebook));
    expect((await read(restarted)).entries).toEqual([]);
    expect(restarted.store[legacyLibraryKey]).toEqual(legacy);
    expect(worker.fetch).not.toHaveBeenCalled();
    expect(restarted.fetch).not.toHaveBeenCalled();
    expect(restarted.translate).not.toHaveBeenCalled();
  });

  it("only accepts IDs belonging to the caller's translated article and gates the notebook separately", async () => {
    const worker = createWorker();
    const { state, set } = card(await startAndComplete(worker));
    for (const invalid of [
      { occurrenceId: "invented" },
      { vocabularyId: "invented" },
      { jobId: "invented" },
      { saved: "yes" },
      { occurrenceId: "../config" },
    ])
      expect(await worker.send({ ...set(true), ...invalid })).toMatchObject({
        ok: false,
      });
    for (const sender of [
      otherPage(),
      { ...pageSender, frameId: 2 },
      uiSender,
      notebook,
    ]) {
      for (const action of [state, set(true)])
        expect(await worker.send(action, sender)).toMatchObject({ ok: false });
    }
    expect((await read(worker)).entries).toEqual([]);
    success(await worker.send(set(true)));
    const [entry] = (await read(worker)).entries;
    for (const sender of [pageSender, uiSender, librarySender]) {
      for (const action of [list, remove(entry.id)])
        expect(await worker.send(action, sender)).toMatchObject({ ok: false });
    }
    expect(
      await worker.send({ type: "ww:config:get" }, notebook),
    ).toMatchObject({ ok: false });
    expect(await worker.send(remove("../../config"), notebook)).toMatchObject({
      ok: false,
    });
    expect(success(await worker.send(state))).toEqual({ saved: true });
    expect(success(await worker.send(set(false)))).toEqual({ saved: false });
    expect((await read(worker)).entries).toEqual([]);
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("keeps old entries when the 4 MiB budget or browser quota blocks a new meaning", async () => {
    const worker = createWorker({
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        if (input.title === "Second sense") {
          const occurrence = article.version!.occurrences[0];
          occurrence.meaning = occurrence.word.meaning = "分批更新状态";
        }
        return article;
      },
    });
    const first = card(await startAndComplete(worker));
    success(await worker.send(first.set(true)));
    const second = card(
      await startAndComplete(worker, {
        ...startMessage,
        input: { ...startMessage.input, title: "Second sense" },
      }),
    );
    const saved = await read(worker);
    const bytes = worker.chrome.storage.local.getBytesInUse;
    const usual = bytes.getMockImplementation()!;
    bytes.mockResolvedValue(saved.maxBytes);
    expect(await worker.send(second.set(true))).toMatchObject({ ok: false });
    bytes.mockImplementation(usual);
    expect(await read(worker)).toEqual(saved);
    worker.chrome.storage.local.set.mockRejectedValueOnce(
      new Error("QUOTA_BYTES"),
    );
    expect(await worker.send(second.set(true))).toMatchObject({ ok: false });
    expect(await read(worker)).toEqual(saved);
    success(await worker.send(second.set(true)));
    expect((await read(worker)).entries).toHaveLength(2);
  });

  it("only keeps visible context around the selected term, excluding code and link destinations", async () => {
    const worker = createWorker();
    const markdown =
      "See [the guide](https://example.org/private?access=test) and `privateMethod()` to batch state updates. More at https://private.example/ref.";
    await saveFromPage(worker, markdown);
    const [entry] = (await read(worker)).entries;
    expect(entry.sentence).toContain("the guide");
    expect(entry.sentence).toContain("batch state updates");
    expect(JSON.stringify(entry)).not.toMatch(
      /https|example\.org|private|access=test|\x60/,
    );
  });

  it("separates English and German entries but deduplicates inflections with the same lemma and meaning", async () => {
    const worker = createWorker({
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        const occurrence = article.version!.occurrences[0];
        const language = input.title === "English" ? "en" : "de";
        article.language = occurrence.word.language = language;
        occurrence.form = input.blocks[0].markdown.split(" ")[0];
        occurrence.word.lemma = language === "en" ? "test" : "Test";
        occurrence.meaning = occurrence.word.meaning = "测试";
        occurrence.word.partOfSpeech = "noun";
        return article;
      },
    });
    for (const [title, markdown] of [
      ["English", "Tests can catch regressions."],
      ["German", "Tests helfen bei der Fehlersuche."],
      ["German", "Test der neuen Software."],
    ]) {
      success(
        await worker.send({
          type: "ww:preferences:set",
          sourceLanguage: title === "English" ? "en" : "de",
        }),
      );
      await saveFromPage(worker, markdown, title);
    }
    const { entries } = await read(worker);
    expect(entries.map((entry) => entry.language).sort()).toEqual(["de", "en"]);
    expect(entries.find((entry) => entry.language === "de")).toMatchObject({
      lemma: "Test",
      form: "Tests",
    });
  });

  it("bounds long contexts by Unicode code points without losing the clicked expression", async () => {
    const worker = createWorker();
    const markdown = `microbatch state updates ${"😀".repeat(300)} to batch state updates efficiently ${"😀".repeat(300)}.`;
    await saveFromPage(worker, markdown);
    const [entry] = (await read(worker)).entries;
    expect([...entry.sentence].length).toBeLessThanOrEqual(200);
    expect(entry.sentence).toContain("to batch state updates efficiently");
    expect(entry.sentence).not.toContain("microbatch");
    expect(entry.sentence).not.toMatch(/[\ud800-\udfff\ufffd]/u);
  });

  it("rejects oversized entries without leaving any partial record", async () => {
    const worker = createWorker({
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        article.version!.occurrences[0].meaning = "过长".repeat(400);
        return article;
      },
    });
    const { set } = card(await startAndComplete(worker));
    expect(await worker.send(set(true))).toMatchObject({
      ok: false,
      error: expect.stringContaining("内容过长"),
    });
    expect(await read(worker)).toMatchObject({ entries: [], bytes: 0 });
  });

  it("keeps the first card usable after 22 reading windows and evicts them as one cache entry", async () => {
    const worker = createWorker();
    const first = await startAndComplete(worker);
    let last = first;
    for (let i = 1; i < 22; i++) {
      const request = {
        ...startMessage,
        previousJobId: last.id,
        input: {
          ...startMessage.input,
          blocks: [{ id: `b${i}`, markdown: `Paragraph number ${i}.` }],
        },
      };
      last = await startAndComplete(worker, request);
    }
    const resumed = createWorker({ store: worker.store });
    const independent = (index: number) =>
      startAndComplete(resumed, {
        ...startMessage,
        input: { ...startMessage.input, title: `Independent request ${index}` },
      });
    for (let i = 1; i < 20; i++) await independent(i);
    expect(success(await resumed.send(card(first).set(true)))).toEqual({
      saved: true,
    });
    expect(success(await resumed.send(card(last).state))).toEqual({
      saved: true,
    });

    await independent(20);
    for (const job of [first, last])
      expect(
        await resumed.send({ type: "ww:job:get", id: job.id }),
      ).toMatchObject({
        ok: false,
        status: 404,
      });
    expect((await read(resumed)).entries).toHaveLength(1);
  });

  it("can save a displayed word while later paragraphs are still translating", async () => {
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
    const { id } = success<Job>(await worker.send(startMessage));
    try {
      const partial = success<Job>(
        await worker.send({ type: "ww:job:get", id }),
      );
      expect(partial.status).toBe("running");
      success(await worker.send(card(partial).set(true)));
    } finally {
      finish();
    }
    const ready = card(await completed(worker, id));
    expect(success(await worker.send(ready.state))).toEqual({ saved: true });
  });

  it("keeps verified cards when another paragraph fails, including after a cold start", async () => {
    const worker = createWorker({
      translate: async (input, context) => {
        context.onPartial?.(fixtureArticle(input, context));
        throw new Error("another paragraph failed");
      },
    });
    const { id } = success<Job>(await worker.send(startMessage));
    const get = { type: "ww:job:get", id };
    await vi.waitFor(async () =>
      expect(success<Job>(await worker.send(get)).status).toBe("failed"),
    );
    const visible = success<Job>(await worker.send(get));
    const ref = card(visible);
    const restarted = createWorker({ store: structuredClone(worker.store) });
    expect(success(await restarted.send(ref.state))).toEqual({ saved: false });
    expect(success(await restarted.send(get))).toEqual(visible);
    expect(
      (await restarted.send({ ...ref.set(true), vocabularyId: "fake" })).ok,
    ).toBe(false);
    expect((await read(restarted)).entries).toHaveLength(0);
    success(await restarted.send(ref.set(true)));
    success(await restarted.send(ref.set(true)));
    expect((await read(restarted)).entries).toHaveLength(1);
    expect(restarted.translate).not.toHaveBeenCalled();
  });

  it("recovers a visible card if the worker stops mid-translation, without trusting the page", async () => {
    const worker = createWorker({
      translate: async (input, context) => {
        context.onPartial?.(fixtureArticle(input, context));
        return new Promise(() => {});
      },
    });
    const { id } = success<Job>(await worker.send(startMessage));
    const visible = success<Job>(await worker.send({ type: "ww:job:get", id }));
    expect(visible.status).toBe("running");
    const ref = card(visible);
    const writes = worker.chrome.storage.session.set.mock.calls.length;
    await worker.send({
      type: "ww:job:get",
      id,
      afterRevision: visible.revision,
    });
    expect(worker.chrome.storage.session.set).toHaveBeenCalledTimes(writes);
    const restarted = createWorker({
      store: structuredClone(worker.store),
      sessionStore: structuredClone(worker.sessionStore),
    });
    expect(success(await restarted.send(ref.state))).toEqual({ saved: false });
    expect(await restarted.send(ref.set(true), otherPage())).toMatchObject({
      status: 403,
    });
    for (const forged of [{ occurrenceId: "fake" }, { vocabularyId: "fake" }])
      expect(
        await restarted.send({ ...ref.set(true), ...forged }),
      ).toMatchObject({ status: 404 });
    expect((await read(restarted)).entries).toHaveLength(0);
    success(await restarted.send({ ...ref.set(true), meaning: "fake" }));
    expect((await read(restarted)).entries[0].meaning).toBe("批量处理状态更新");
    expect(
      success(
        await restarted.send({
          type: "ww:notebook:marks",
          jobIds: [ref.state.jobId],
        }),
      ),
    ).toEqual([ref.mark]);
    success(await restarted.send({ type: "ww:cache:clear" }, uiSender));
    expect(restarted.sessionStore).toEqual({});
    expect(await restarted.send(ref.set(false))).toMatchObject({ status: 404 });
    expect((await read(restarted)).entries).toHaveLength(1);
    expect(restarted.translate).not.toHaveBeenCalled();
  });

  it("keeps an interrupted tab's card valid until the replacement result is saved", async () => {
    // A worker suspended mid-request has a session card checkpoint but no
    // completed paragraphs on disk. A normal failed job now reuses its rows.
    const interrupted = createWorker({
      translate: async (input, context) => {
        context.onPartial?.(fixtureArticle(input, context));
        return new Promise(() => {});
      },
    });
    const { id } = success<Job>(await interrupted.send(startMessage));
    const get = { type: "ww:job:get", id };
    const ref = card(success<Job>(await interrupted.send(get)));
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = createWorker({
      store: structuredClone(interrupted.store),
      sessionStore: structuredClone(interrupted.sessionStore),
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        const first = article.version!.occurrences[0];
        article.version!.occurrences.push({
          ...first,
          vocabularyId: "replacement-sense",
          meaning: "另一种含义",
        });
        first.id = "other-occurrence";
        context.onPartial?.(article);
        await pending;
        return article;
      },
    });
    expect(success<Job>(await worker.send(get)).status).toBe("failed");
    const otherTab = { ...pageSender, tab: { ...pageSender.tab, id: 8 } };
    success(await worker.send({ type: "ww:job:retry", id }, otherTab));
    try {
      const partial = success<Job>(await worker.send(get, otherTab));
      expect(partial.status).toBe("running");
      expect(card(partial).state.occurrenceId).toBe("other-occurrence");
      expect(success(await worker.send(ref.set(true)))).toEqual({
        saved: true,
      });
      const marks = { type: "ww:notebook:marks", jobIds: [id] };
      const expected = [card(partial).mark, ref.mark];
      expect(success(await worker.send(marks))).toEqual(expected);
      expect(
        success(await worker.send({ ...get, includeHighlights: true })),
      ).toMatchObject({
        savedHighlights: expected,
      });
      const restarted = createWorker({
        store: structuredClone(worker.store),
        sessionStore: structuredClone(worker.sessionStore),
      });
      expect(success(await restarted.send(marks))).toEqual(expected);
    } finally {
      finish();
    }
    const final = await completed(worker, id);
    expect(worker.sessionStore).toEqual({});
    expect(await worker.send(ref.set(false))).toMatchObject({ status: 404 });
    expect(success(await worker.send(card(final).state))).toEqual({
      saved: true,
    });
  });

  it("still translates and saves when the session checkpoint cannot be written", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = createWorker({
      failSessionStorage: () => true,
      translate: async (input, context) => {
        const article = fixtureArticle(input, context);
        context.onPartial?.(article);
        await pending;
        return article;
      },
    });
    const { id } = success<Job>(await worker.send(startMessage));
    try {
      const visible = success<Job>(
        await worker.send({ type: "ww:job:get", id }),
      );
      success(await worker.send(card(visible).set(true)));
    } finally {
      finish();
    }
    expect(
      success(await worker.send(card(await completed(worker, id)).state)),
    ).toEqual({ saved: true });
    expect(worker.translate).toHaveBeenCalledTimes(1);
  });
});

describe("local worker translation cache", () => {
  const nextBatch = (previousJobId: string) => ({
    ...startMessage,
    previousJobId,
    input: {
      ...startMessage.input,
      blocks: [{ id: "b2", markdown: "React schedules another render." }],
    },
  });

  it("resumes reading after worker sleep and coalesces duplicate requests for the next batch", async () => {
    const granted = ["https://api.deepseek.com/*"];
    const worker = createWorker({ granted });
    success(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    );
    const first = await startAndComplete(worker, {
      ...startMessage,
      translationMode: "ai",
    });
    const resumed = createWorker({
      granted,
      store: worker.store,
      sessionStore: worker.sessionStore,
    });
    const next = { ...nextBatch(first.id), translationMode: "ai" };
    const [a, b] = await Promise.all([resumed.send(next), resumed.send(next)]);
    const id = success<Job>(a).id;
    expect(id).not.toBe(first.id);
    expect(success<Job>(b).id).toBe(id);
    await completed(resumed, id);
    expect(resumed.translate).toHaveBeenCalledTimes(1);
    expect(worker.translate.mock.calls[0][1].continuation).toBe(false);
    expect(resumed.translate.mock.calls[0][1].continuation).toBe(true);
    expect(resumed.translate.mock.calls[0][0].blocks).toEqual(
      next.input.blocks,
    );
  });

  it.each(["blocks", "characters"])(
    "starts a fresh cache entry after the exact %s limit",
    async (limit) => {
      const worker = createWorker();
      const first = await startAndComplete(worker);
      const remaining =
        limit === "blocks"
          ? Array.from({ length: 79 }, (_, i) => ({
              id: `b${i + 1}`,
              markdown: `Paragraph ${i}.`,
            }))
          : [
              {
                id: "b1",
                markdown: "x".repeat(
                  20_000 - startMessage.input.blocks[0].markdown.length,
                ),
              },
            ];
      const exact = {
        ...nextBatch(first.id),
        input: { ...startMessage.input, blocks: remaining },
      };
      const second = await startAndComplete(worker, exact);
      const third = await startAndComplete(worker, nextBatch(second.id));
      const cache = worker.store[cacheKey] as {
        jobs: (Job & { readingGroupId?: string })[];
      };
      expect(
        cache.jobs.find((job) => job.id === second.id)?.readingGroupId,
      ).toBe(first.id);
      expect(
        cache.jobs.find((job) => job.id === third.id)?.readingGroupId,
      ).toBe(third.id);
    },
  );

  it("still enforces the 3 MiB byte limit within a group of small inputs", async () => {
    const worker = createWorker({
      translate: async (input, context) => ({
        ...fixtureArticle(input, context),
        sourceText: "x".repeat(1_600_000),
      }),
    });
    const first = await startAndComplete(worker);
    await startAndComplete(worker, nextBatch(first.id));
    expect(
      await worker.send({ type: "ww:job:get", id: first.id }),
    ).toMatchObject({ ok: false, status: 404 });
    expect(
      new TextEncoder().encode(JSON.stringify(worker.store[cacheKey]))
        .byteLength,
    ).toBeLessThanOrEqual(3 * 1024 * 1024);
  });

  it("stops automatic batches after changing the AI model, key or destination", async () => {
    const worker = createWorker({
      granted: ["https://api.deepseek.com/*", "https://api.openai.com/*"],
    });
    success(
      await worker.send({ type: "ww:config:set", config: aiConfig }, uiSender),
    );
    const first = await startAndComplete(worker, {
      ...startMessage,
      translationMode: "ai",
    });
    const next = { ...nextBatch(first.id), translationMode: "ai" };
    for (const config of [
      { ...aiConfig, aiModel: "fixture-model-b" },
      { ...aiConfig, aiApiKey: "replacement-key" },
      {
        ...aiConfig,
        aiProvider: "openai",
        aiBaseUrl: "https://api.openai.com/v1",
        aiApiKey: "openai-fixture",
      },
    ]) {
      success(await worker.send({ type: "ww:config:set", config }, uiSender));
      expect(await worker.send(next)).toMatchObject({
        ok: false,
        status: 409,
        error: expect.stringContaining("重新识别正文"),
      });
    }
    expect(worker.translate).toHaveBeenCalledTimes(1);
    expect(worker.discoverModels).not.toHaveBeenCalled();
    expect(worker.fetch).not.toHaveBeenCalled();
  });

  it("rejects malformed, other-page and cleared reading checkpoints before starting a batch", async () => {
    const worker = createWorker();
    const first = await startAndComplete(worker);
    const next = nextBatch(first.id);
    const other = otherPage();
    expect(await worker.send(nextBatch(""))).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await worker.send(
        { ...next, input: { ...next.input, sourceUrl: other.url } },
        other,
      ),
    ).toMatchObject({ ok: false, status: 403 });
    success(await worker.send({ type: "ww:cache:clear" }, uiSender));
    expect(await worker.send(next)).toMatchObject({ ok: false, status: 404 });
    expect(worker.translate).toHaveBeenCalledTimes(1);
  });

  it("does not skip over a running or failed batch when continuing to read", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = createWorker({
      translate: async () => {
        await pending;
        throw new Error("Translation failed");
      },
    });
    const { id } = success<Job>(await worker.send(startMessage));
    expect(await worker.send(nextBatch(id))).toMatchObject({
      ok: false,
      status: 409,
    });
    finish();
    await vi.waitFor(async () =>
      expect(
        success<Job>(await worker.send({ type: "ww:job:get", id })).status,
      ).toBe("failed"),
    );
    expect(await worker.send(nextBatch(id))).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(worker.translate).toHaveBeenCalledTimes(1);
  });

  it("checks source offsets before insertion and separates density windows in the cache", async () => {
    const worker = createWorker();
    const startAt = (wordOffset: unknown) =>
      worker.send({
        ...startMessage,
        input: {
          ...startMessage.input,
          blocks: [{ ...startMessage.input.blocks[0], wordOffset }],
        },
      });
    for (const invalid of [-1, 0.1, "10", null, 400_001])
      expect(await startAt(invalid)).toMatchObject({ ok: false, status: 400 });
    expect(worker.translate).not.toHaveBeenCalled();
    const first = success<Job>(await startAt(0));
    await completed(worker, first.id);
    const later = success<Job>(await startAt(10));
    await completed(worker, later.id);
    expect(success<Job>(await startAt(10)).id).toBe(later.id);
    expect(first.id).not.toBe(later.id);
    expect(worker.translate).toHaveBeenCalledTimes(2);
    expect(worker.translate.mock.calls[1][0].blocks[0]).toMatchObject({
      wordOffset: 10,
    });
  });

  it("continues after a completely untranslated window only for isolated paragraph failures", async () => {
    const worker = createWorker({
      translate: async (input, context) => {
        if (!context.continuation)
          throw new TranslationError("链接边界损坏", false, "paragraph");
        return fixtureArticle(input, context);
      },
    });
    const { id } = success<Job>(await worker.send(startMessage));
    const get = { type: "ww:job:get", id };
    await vi.waitFor(async () =>
      expect(success<Job>(await worker.send(get))).toMatchObject({
        status: "failed",
        paragraphFailure: true,
      }),
    );
    expect(success<Job>(await worker.send(get)).article).toBeUndefined();
    const next = nextBatch(id);
    const other = otherPage();
    expect(
      await worker.send(
        {
          ...next,
          input: { ...next.input, sourceUrl: other.url },
        },
        other,
      ),
    ).toMatchObject({ ok: false, status: 403 });
    const resumed = await startAndComplete(worker, next);
    expect(resumed.id).not.toBe(id);
    expect(resumed.paragraphFailure).toBeUndefined();
    expect(worker.translate).toHaveBeenCalledTimes(2);
  });

  it.each([401, 429])(
    "halts automatic follow-up after HTTP %i even with a bad paragraph",
    async (status) => {
      const calls: string[] = [];
      const worker = createWorker({
        translate: (input, context) =>
          translateArticle(
            input,
            context as Parameters<typeof translateArticle>[1],
            async (url) => {
              const text = new URL(String(url)).searchParams.get("q")!;
              calls.push(text);
              if (text.startsWith("Invalid")) return Response.json([[[text]]]);
              return Response.json({}, { status });
            },
          ),
      });
      const { id } = success<Job>(
        await worker.send({
          ...startMessage,
          input: {
            ...startMessage.input,
            blocks: [
              {
                id: "b0",
                markdown: "Invalid output leaves this paragraph untranslated.",
              },
              { id: "b1", markdown: "The service is failing now." },
              ...Array.from({ length: 10 }, (_, n) => ({
                id: "b" + (n + 2),
                markdown: "This must not be sent " + n + ".",
              })),
            ],
          },
        }),
      );
      await vi.waitFor(async () => {
        const failed = success<Job>(
          await worker.send({ type: "ww:job:get", id }),
        );
        expect(failed.status).toBe("failed");
        expect(failed.paragraphFailure).toBeUndefined();
        expect(failed.error).toContain(String(status));
      });
      expect(await worker.send(nextBatch(id))).toMatchObject({
        ok: false,
        status: 409,
      });
      expect(calls.length).toBeLessThanOrEqual(3);
    },
  );

  it("retains 61 good free translations and fills only 3 failed links after worker restart", async () => {
    const linked = [2, 22, 51];
    const blocks = Array.from({ length: 64 }, (_, n) => ({
      id: "b" + n,
      markdown:
        "Paragraph " +
        n +
        " explains " +
        (linked.includes(n)
          ? "[code review](https://private.invalid/" + n + ")"
          : "code review") +
        " before every release.",
    }));
    let damaged = true;
    const calls: number[] = [];
    const provider: typeof fetch = async (url) => {
      const text = new URL(String(url)).searchParams.get("q")!;
      if (text.startsWith("React "))
        return Response.json([[["稍后会渲染其他内容。"]]]);
      const n = Number(/^Paragraph (\d+)/.exec(text)![1]);
      calls.push(n);
      const [open = "", close = ""] = text.match(/ZXQWW\w+QXZ/g) ?? [];
      if (damaged && linked.includes(n))
        return Response.json([
          [
            [
              open
                ? "丢失了链接。"
                : "新增[违规链接](https://unsafe.invalid)。",
            ],
          ],
        ]);
      return Response.json([
        [["本段解释发布前的" + open + "代码审查" + close + "。"]],
      ]);
    };
    const translate: Translate = (input, context) =>
      translateArticle(
        input,
        context as Parameters<typeof translateArticle>[1],
        provider,
      );
    const worker = createWorker({ translate });
    const { id } = success<Job>(
      await worker.send({
        ...startMessage,
        input: { ...startMessage.input, blocks },
      }),
    );
    const get = { type: "ww:job:get", id };
    await vi.waitFor(
      async () =>
        expect(success<Job>(await worker.send(get))).toMatchObject({
          status: "failed",
          paragraphFailure: true,
        }),
      { timeout: 5000 },
    );
    const saved = success<Job>(await worker.send(get)).article!.version!;
    expect(saved.paragraphs).toHaveLength(61);
    expect(saved.paragraphs.at(-1)?.position).toBe(63);
    expect(saved.occurrences.length).toBeGreaterThan(0);
    expect(JSON.stringify(saved)).not.toContain("unsafe.invalid");
    expect(calls).toHaveLength(67);
    const restarted = createWorker({
      store: structuredClone(worker.store),
      translate,
    });
    const followup = await startAndComplete(restarted, nextBatch(id));
    expect(followup.status).toBe("succeeded");
    damaged = false;
    calls.length = 0;
    const retry = { type: "ww:job:retry", id };
    expect(await restarted.send(retry, otherPage())).toMatchObject({
      status: 403,
    });
    await Promise.all([restarted.send(retry), restarted.send(retry)]);
    const ready = await completed(restarted, id);
    expect(ready.paragraphFailure).toBeUndefined();
    expect(calls).toEqual(linked);
    const version = ready.article!.version!;
    expect(version.paragraphs.map((p) => p.sourceId)).toEqual(
      blocks.map((b) => b.id),
    );
    expect(
      version.paragraphs.filter((p) => !linked.includes(p.position)),
    ).toEqual(saved.paragraphs);
    expect(
      version.occurrences.filter(
        (o) => !linked.includes(Number(o.sourceId.slice(1))),
      ),
    ).toEqual(saved.occurrences);
  });

  it.each([
    'google-free-v14-grammar:{"sourceLanguage":"en","targetLanguage":"zh-CN"}',
    "google-free-v5-inline-vocabulary-only",
    "google-free-v6-professional-terms",
    "google-free-v7-prose-escapes",
  ])(
    "does not reuse a completed translation from old policy %s after updating",
    async (signature) => {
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
    },
  );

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

  it("retries only missing AI rows across restarts and preserves linked translations, order and card IDs", async () => {
    // Real parser, chunker, citations and AI validation. Each row is large
    // enough to be its own request. b1 fails *after* b0 and b2 were accepted.
    const terms = ["mental model", "critical thinking", "agentic workflows"];
    const meanings = ["心智模型", "批判性思维", "智能体工作流"];
    const blocks = terms.map((term, i) => ({
      id: "b" + i,
      markdown:
        `This report explains ${term} in detail. ` +
        (i === 2 ? "" : `[Read more](https://reference.invalid/${i}) `) +
        "Check each answer carefully before making a decision. ".repeat(32),
    }));
    const requests: string[][] = [];
    let fail = true;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider: typeof fetch = async (_, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const rows: { id: string }[] = JSON.parse(messages[1].content).blocks;
      requests.push(rows.map((r) => r.id));
      if (fail && rows.some((r) => r.id === "b1")) {
        await held;
        return Response.json({}, { status: 401 });
      }
      // Omit both link markers for each linked row, exercising the internal
      // automatic single-row recovery on both sides of an explicit retry.
      const paragraphs = rows.map(({ id }) => {
        const index = Number(id.slice(1));
        const chinese =
          "这份报告详细介绍了" + meanings[index] + "。请仔细核对所有答案。";
        return {
          id,
          chinese,
          candidates: [
            {
              text: terms[index],
              lemma: terms[index],
              anchor: meanings[index],
              sentence: `wws_${id}_0`,
              category: "technical",
              partOfSpeech: "noun",
              explanation: "本段中的技术概念。",
              exampleTranslation: chinese,
            },
          ],
        };
      });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({ title: "示例", paragraphs }),
            },
          },
        ],
      });
    };
    const options = {
      granted: ["https://api.deepseek.com/*"],
      translate: (input: ArticleInput, context: TranslationContext) =>
        translateArticle(
          input,
          context as Parameters<typeof translateArticle>[1],
          provider,
        ),
    };
    const worker = createWorker({
      ...options,
      store: { [configKey]: aiConfig },
    });
    const { id } = success<Job>(
      await worker.send({
        ...startMessage,
        translationMode: "ai",
        input: { ...startMessage.input, blocks },
      }),
    );
    const get = { type: "ww:job:get", id };
    try {
      await vi.waitFor(async () => {
        const pending = success<Job>(await worker.send(get));
        expect(
          pending.article?.version?.paragraphs.map((p) => p.sourceId),
        ).toEqual(["b0", "b2"]);
      });
    } finally {
      release();
    }
    await vi.waitFor(async () =>
      expect(success<Job>(await worker.send(get)).status).toBe("failed"),
    );
    const prior = success<Job>(await worker.send(get)).article!;
    expect(prior).toMatchObject({ parallelSourceIds: ["b0"] });
    expect(prior.version!.occurrences.map((o) => o.form)).toEqual([
      terms[0],
      terms[2],
    ]);
    requests.length = 0;
    const retry = { type: "ww:job:retry", id };
    success(await worker.send(retry));
    await vi.waitFor(async () =>
      expect(success<Job>(await worker.send(get))).toMatchObject({
        status: "failed",
        article: prior,
      }),
    );
    expect(requests).toEqual([["b1"]]);
    fail = false;
    requests.length = 0;
    const restarted = createWorker({
      ...options,
      store: structuredClone(worker.store),
      sessionStore: structuredClone(worker.sessionStore),
    });
    expect(await restarted.send(retry, otherPage())).toMatchObject({
      status: 403,
    });
    expect(requests).toEqual([]);
    await Promise.all([
      restarted.send({
        ...retry,
        completedSourceIds: ["b1"],
        input: { blocks: [] },
      }),
      restarted.send(retry),
    ]);
    const article = (await completed(restarted, id)).article!;
    expect(requests).toEqual([["b1"], ["b1"]]);
    expect(article.sourceBlocks).toEqual(prior.sourceBlocks);
    expect(article).toMatchObject({ parallelSourceIds: ["b0", "b1"] });
    const { paragraphs, occurrences, coverage } = article.version!;
    expect(paragraphs.map((p) => p.id)).toEqual(
      blocks.map((_, i) => `${id}-p${i}`),
    );
    expect([paragraphs[0], paragraphs[2]]).toEqual(prior.version!.paragraphs);
    expect(occurrences.map((o) => o.form)).toEqual(terms);
    expect(coverage.newWords).toEqual(terms);
    expect([occurrences[0], occurrences[2]]).toEqual(
      prior.version!.occurrences,
    );
    const segments = paragraphs.flatMap((p) =>
      p.segments.filter((s) => s.type === "term"),
    );
    expect(new Set(segments.map((s) => s.termId)).size).toBe(3);
    expect(new Set(occurrences.map((o) => o.id)).size).toBe(3);
    segments.forEach((s, i) =>
      expect(s).toMatchObject({ occurrenceId: occurrences[i].id }),
    );
  });

  it("persists an already complete AI result on retry without buying another translation", async () => {
    let quotaExceeded = false;
    const worker = createWorker({
      store: { [configKey]: aiConfig },
      granted: ["https://api.deepseek.com/*"],
      failStorage: () => quotaExceeded,
      translate: async (input, context) => {
        const verified = fixtureArticle(input, context);
        context.onPartial?.(verified);
        quotaExceeded = true;
        return verified;
      },
    });
    const { id } = success<Job>(
      await worker.send({ ...startMessage, translationMode: "ai" }),
    );
    const get = { type: "ww:job:get", id };
    await vi.waitFor(async () =>
      expect(success<Job>(await worker.send(get)).status).toBe("failed"),
    );
    const verified = success<Job>(await worker.send(get)).article!;
    quotaExceeded = false;
    success(await worker.send({ type: "ww:job:retry", id }));
    expect((await completed(worker, id)).article).toEqual(verified);
    expect(worker.translate).toHaveBeenCalledOnce();
    expect(worker.fetch).not.toHaveBeenCalled();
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

it("persists display limits across restarts without changing translations, languages or provider settings", async () => {
  const worker = createWorker({
    store: { [configKey]: { ...freeConfig, repeatMode: "invalid" } },
  });
  const get = { type: "ww:preferences:get" };
  expect(success(await worker.send(get))).toMatchObject({
    repeatMode: "twice",
  });
  const job = await startAndComplete(worker);
  for (const repeatMode of ["once", "all", "twice", "once"]) {
    expect(
      success(await worker.send({ type: "ww:preferences:set", repeatMode })),
    ).toMatchObject({ repeatMode });
    expect((await startAndComplete(worker)).id).toBe(job.id);
  }
  expect(
    await worker.send({ type: "ww:preferences:set", repeatMode: "0" }),
  ).toMatchObject({ ok: false, status: 400 });
  success(
    await worker.send({ type: "ww:config:set", config: freeConfig }, uiSender),
  );
  success(await worker.send({ type: "ww:preferences:set", glossMode: "all" }));
  const restarted = createWorker({ store: structuredClone(worker.store) });
  expect(success(await restarted.send(get))).toMatchObject({
    repeatMode: "once",
    glossMode: "all",
  });
  expect((await startAndComplete(restarted)).id).toBe(job.id);
  expect(worker.translate).toHaveBeenCalledTimes(1);
  expect(restarted.translate).not.toHaveBeenCalled();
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
