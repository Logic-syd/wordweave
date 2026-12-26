/**
 * Local-only integration harness: distributed background bundle in a Node VM
 * with explicit Chrome API/storage mocks, real content bundle in Chromium.
 * Provider traffic goes only to owned localhost fixtures. No website/database.
 * Managed Chromium disallows unpacked extensions; no policy is bypassed.
 * This does NOT validate MV3 installation, lifecycle or native permission UI.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { chromium, expect } from "@playwright/test";
import { createXArticleScenario } from "./x-openai-article.mjs";
import { draftBlockText } from "./draft-block.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const results = path.join(root, "test-results/extension");
const extensionId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const extensionUrl = `chrome-extension://${extensionId}/`;
const secret = `fixture-only-${randomBytes(24).toString("hex")}`;
const sentence = "React batches state updates to avoid unnecessary re-renders.";
// At medium density the two repeated expressions need two real reading
// slots each. Keep the cited sentence intact and add context to both copies.
const recurringParagraph = sentence + " In the example below, we click the same small button two times in a row and wait a little while to see what the numbers look like when both changes take effect.";
const expression = "re-renders";
const notebookSeed = "Our engineers rely on code review to avoid problems when deploying new features.";
const notebookChoice = "We use code review and continuous integration for each release.";
const shipSource = "However, I wouldn't do that when deciding how to invest our money, how to advise our kids on their careers, or at work: what we should build, what changes affect what users, whether it's safe to ship.";
const professionalSource = "Part of the reason it's hard to self-correct for this is that agentic workflows are pleasant. Getting fast, pleasant, often-correct answers is refreshing in a busy day, but that's also why it's easy to relax your vigilance.";
// Captured from the real free provider during the 0.4.3 screenshot regression.
const professionalChinese = "很难自我纠正的部分原因是代理工作流程令人愉快。在忙碌的一天中获得快速、愉快且经常正确的答案会令人耳目一新，但这也是为什么你很容易放松警惕。";
const punctuationSource = "I'm a big fan of these tools. **My day-to-day work uses agents.** I'm not writing this to advocate for less agentic workflows!";
const punctuationChinese = "我是这些工具的忠实粉丝。 **我的日常工作使用智能体。** 我写这篇文章并不是为了提倡减少智能体工作流！";
const densityFixture = JSON.parse(await readFile(path.join(root, "extension/tests/fixtures/density-paragraph.json"), "utf8"));
const mode = "local-worker-content-harness";
const checks = [], providerRequests = [], pageMessages = [], accessLevels = [], unexpectedRequests = [], mockErrors = [], workers = [];
let store = {};
const sessionStore = {};
let worker, browser, context, providerServer, fixtureServer, temporary;
let providerUrl, fixtureUrl, backgroundCode, storageFile;
const germanSource = "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung.";
const openedTabs = [];
let googleMode = "valid", aiMode = "valid";
const linkRecoveryRequests = [];
const xArticle = createXArticleScenario();
let launcherPage, launcherGranted = false, permissionPromptCalls = 0;
let launcherInjections = 0;
const aiGrantedOrigins = new Set();
const hasHostAccess = ({ origins }) => origins.every((origin) =>
  ["https://translate.googleapis.com/*", "http://127.0.0.1/*"].includes(origin) ||
  aiGrantedOrigins.has(origin) || (launcherGranted && origin.startsWith("https://")),
);
let googleRequests = 0, aiRequests = 0, modelsRequests = 0;
const uiSender = { id: extensionId, url: `${extensionUrl}options.html` };
const pageSender = (url) => ({ id: extensionId, url, frameId: 0, tab: { id: 7, url } });
const clean = (value) => String(value).replaceAll(secret, "[fixture-key]").split("\n").filter((line) => line.length < 2000).join("\n");
function report(message) { checks.push(message); console.log(`✓ ${message}`); }
async function listen(server) {
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}
async function until(action, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const result = await action(); if (result) return result; await delay(50); }
  throw new Error(`Timed out: ${label}`);
}
function noPrivateInput(value) {
  for (const excluded of ["Never send or rewrite this code block", "Hidden secret fixture", "Private form content", "setCount((n) => n + 1)"])
    assert.ok(!value.includes(excluded), `Protected/excluded text reached provider: ${excluded}`);
}
function googleTranslation(source) {
  // Do not repair escaped punctuation in the fake service: doing so hid the
  // production bug where Google preserved the slash but translated the period.
  const plain = source;
  const dictionary = new Map([
    [sentence, "React 批量处理状态更新，以避免不必要的重新渲染。"],
    [recurringParagraph, "React 批量处理状态更新，以避免不必要的重新渲染。在下方的例子里，我们连按两次同一枚小按钮，稍等片刻，看看两次改动都生效时的数值。"],
    [expression, "重新渲染"], ["state updates", "状态更新"],
    [notebookSeed, "我们的工程师依靠代码审查，在部署新功能时避免问题。"],
    [notebookChoice, "每次发布我们都采用代码审查和持续集成。"],
    [shipSource, "不过，涉及理财、孩子的前途，或工作中该做什么、哪些人会受到影响、能否安全交付时，我不会这么做。"],
    [professionalSource, professionalChinese],
    [punctuationSource, punctuationChinese],
    [densityFixture.source, densityFixture.translation],
    ["batches state updates", "批量处理状态更新"], ["unnecessary re-renders", "不必要的重新渲染"],
    ["React state updates", "React 状态更新"],
    ["I missed the last bus, so I walked home in the rain. My neighbor brought me a warm bowl of soup. 😀", "我错过了末班车，只能冒雨走回家。邻居给我送来一碗热汤。😀"],
    ["That was a kind thing to do. I hope you feel better tomorrow.", "这真是件暖心的事。希望你明天感觉好一些。"],
    ["The library will stay open until midnight during exam week. Bring your student card.", "考试周期间，图书馆会开放到午夜。请带上你的学生证。"],
  ]);
  if (dictionary.has(plain.trim())) return dictionary.get(plain.trim());
  if (plain.includes(sentence)) return plain.replace(sentence, dictionary.get(sentence));
  return `测试译文：${source}`; // Preserve all protection markers verbatim.
}
function aiGeneration(paragraphs) {
  const plain = (value) => value.replace(/\\([.\-])/g, "$1");
  const used = paragraphs.some((paragraph) => plain(paragraph.source).includes(sentence));
  return {
    title: "本地 AI 测试夹具",
    terms: used ? [{
      id: "expression", lemma: expression, partOfSpeech: "phrase", meaning: "重新渲染",
      grammar: { article: "", plural: "", infinitive: "", currentForm: "", note: "" },
      explanation: "测试夹具表达说明。", example: sentence,
      exampleTranslation: "React 批量处理状态更新，以避免不必要的重新渲染。", category: "general",
    }] : [],
    paragraphs: paragraphs.map((paragraph) => ({
      id: paragraph.id,
      segments: plain(paragraph.source).includes(sentence) ? [
        { type: "text", text: "React 会批量处理状态更新，以避免不必要的 " },
        { type: "term", text: expression, termId: "expression", meaning: "重新渲染", sentence },
        { type: "text", text: "。" + plain(paragraph.source).replace(sentence, "") },
      ] : [{ type: "text", text: /^#{1,6}\s/.test(paragraph.source) ? paragraph.source : `测试解释：${paragraph.source}` }],
    })),
  };
}
async function providerFetch(input, init = {}) {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  const headers = new Headers(init.headers);
  providerRequests.push({ origin: url.origin, pathname: url.pathname, hasAuthorization: headers.has("authorization") });
  assert.equal(init.credentials, "omit"); assert.equal(init.redirect, "error");
  let target;
  if (url.origin === "https://translate.googleapis.com" && url.pathname === "/translate_a/single") {
    assert.equal(headers.has("authorization"), false, "Personal key must never be sent to Google");
    target = `${providerUrl}/google${url.search}`;
  } else if (url.origin === providerUrl && ["/v1/chat/completions", "/v1/models"].includes(url.pathname)) {
    assert.equal(headers.get("authorization"), `Bearer ${secret}`); target = url.href;
  } else if (url.href === xArticle.endpoint) {
    assert.equal(headers.get("authorization"), `Bearer ${secret}`); target = `${providerUrl}/x-openai`;
  } else {
    unexpectedRequests.push(`${url.origin}${url.pathname}`);
    throw new Error("Unexpected external/website request blocked by test transport");
  }
  return fetch(target, init);
}
async function saveStore(values, changed = values) {
  Object.assign(store, structuredClone(values));
  await writeFile(storageFile, JSON.stringify(store), { mode: 0o600 });
  worker?.localChanged?.(Object.fromEntries(Object.keys(changed).map(key => [key, { newValue: store[key] }])), "local");
}
function createWorker() {
  let listener, accessLevelSet = false;
  const permissionsAdded = [], permissionsRemoved = [];
  let registeredScripts = [];
  const timers = new Set();
  const instance = {
    grantPageAccess() { launcherGranted = true; permissionsAdded.forEach(fn => fn({ origins: ["https://*/*"] })); },
    revokePageAccess() { launcherGranted = false; permissionsRemoved.forEach(fn => fn({ origins: ["https://*/*"] })); },
    grantAiAccess(origin) { aiGrantedOrigins.add(origin); permissionsAdded.forEach(fn => fn({ origins: [origin] })); },
    revokeAiAccess(origin) { aiGrantedOrigins.delete(origin); permissionsRemoved.forEach(fn => fn({ origins: [origin] })); },
    send(message, sender = uiSender) {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Worker message timed out: ${message.type}`)), 12000);
        try {
          assert.ok(listener, "Background did not register a message listener");
          listener(structuredClone(message), structuredClone(sender), (value) => { clearTimeout(timeout); resolve(structuredClone(value)); });
        } catch (error) { clearTimeout(timeout); reject(error); }
      });
    },
    close() { for (const timer of timers) clearTimeout(timer); timers.clear(); },
  };
  const chrome = {
    runtime: {
      id: extensionId, getURL: (name) => `${extensionUrl}${name}`,
      onMessage: { addListener(fn) { listener = fn; } },
      onInstalled: { addListener() {} }, onStartup: { addListener() {} }, openOptionsPage: async () => {},
    },
    storage: { onChanged: { addListener(fn) { instance.localChanged = fn; } }, session: {
      async setAccessLevel(value) { assert.equal(value.accessLevel, "TRUSTED_CONTEXTS"); },
      async get(key) { return structuredClone({ [key]: sessionStore[key] }); },
      async set(values) { Object.assign(sessionStore, structuredClone(values)); },
      async remove(key) { delete sessionStore[key]; },
    }, local: {
      async setAccessLevel(value) { assert.equal(value.accessLevel, "TRUSTED_CONTEXTS"); accessLevelSet = true; accessLevels.push(value.accessLevel); },
      async get(keys) {
        assert.ok(accessLevelSet, "Storage must be restricted before any read");
        if (keys == null) return structuredClone(store);
        if (typeof keys === "string") return structuredClone({ [keys]: store[keys] });
        if (Array.isArray(keys)) return structuredClone(Object.fromEntries(keys.map((key) => [key, store[key]])));
        return structuredClone({ ...keys, ...Object.fromEntries(Object.keys(keys).filter((key) => key in store).map((key) => [key, store[key]])) });
      },
      set: saveStore,
      async remove(keys) {
        const changed = {};
        for (const key of [keys].flat()) { delete store[key]; changed[key] = undefined; }
        await saveStore({}, changed);
      },
      async getBytesInUse(keys) {
        const requested = keys == null ? Object.keys(store) : [keys].flat();
        return requested.filter(key => key in store).reduce((total, key) =>
          total + Buffer.byteLength(key) + Buffer.byteLength(JSON.stringify(store[key])), 0);
      },
    } },
    permissions: {
      onAdded: { addListener(listener) { permissionsAdded.push(listener); } },
      onRemoved: { addListener(listener) { permissionsRemoved.push(listener); } },
      contains: async (options) => hasHostAccess(options),
      remove: async () => true,
    },
    scripting: {
      getRegisteredContentScripts: async () => registeredScripts,
      registerContentScripts: async (scripts) => { registeredScripts.push(...scripts); },
      unregisterContentScripts: async () => { registeredScripts = []; },
      executeScript: async ({ target, files }) => {
        launcherInjections++;
        assert.equal(target.tabId, 7); assert.deepEqual(Array.from(files), ["content.js"]);
        assert.ok(launcherPage);
        await launcherPage.addScriptTag({ path: path.join(root, "extension/dist/content.js") });
        return [];
      },
    },
    tabs: {
      create: async ({ url }) => { openedTabs.push(url); return { id: 8 }; },
      query: async () => launcherPage ? [{ id: 7, url: launcherPage.url() }] : [],
      get: async (id) => { assert.equal(id, 7); return { id, url: launcherPage.url() }; },
      sendMessage: async (tabId, message) => {
        if (!launcherPage) return { ok: true };
        assert.equal(tabId, 7);
        return launcherPage.evaluate(({ message, id, base }) => new Promise(resolve => {
          for (const listener of window.__wordweaveSmokeListeners)
            listener(message, { id, url: base + "background.js" }, resolve);
        }), { message, id: extensionId, base: extensionUrl });
      },
    },
  };
  runInNewContext(backgroundCode, {
    chrome, fetch: providerFetch, crypto: webcrypto, URL, URLSearchParams, TextEncoder, TextDecoder,
    AbortController, AbortSignal, Response, Request, Headers, DOMException, structuredClone, console,
    setTimeout(fn, ms, ...args) { const timer = setTimeout(() => { timers.delete(timer); fn(...args); }, ms); timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); },
  }, { filename: "distributed-background.js" });
  workers.push(instance); return instance;
}
async function sendData(message, sender = uiSender) {
  const response = await worker.send(message, sender);
  assert.equal(response.ok, true, `Worker rejected ${message.type}: ${clean(response.error)}`);
  return response.data;
}
async function jobDone(id, sender) {
  return until(async () => {
    const value = await sendData({ type: "ww:job:get", id }, sender);
    return ["succeeded", "failed"].includes(value.status) ? value : null;
  }, `job ${id} terminal state`);
}

// Separate fixture for the deferred pairing module. The store ZIP has neither
// this markup nor the external listener. Only mount after the package tests.
async function mountPairingFixture(book, entries) {
  const bundle = await build({
    entryPoints: [path.join(root,"extension/src/notebook-transfer.ts")],
    bundle: true, write: false, format: "iife", globalName: "pairingFixture", platform: "browser",
  });
  await book.evaluate(() => {
    document.body.innerHTML = `<button id="transfer"></button><p id="transfer-status"></p>
      <dialog id="transfer-dialog"><span id="transfer-count"></span><span id="pair-code"></span>
      <button id="cancel-transfer">Cancel</button><button id="confirm-transfer">Preview</button>
      <button id="confirm-sync">Sync</button></dialog>`;
  });
  await book.addScriptTag({ content: bundle.outputFiles[0].text });
  await book.evaluate(rows => window.pairingFixture.bindNotebookTransfer()(rows), entries);
}
const notebookNavigations = book => book.evaluate(() => window.__notebookBridge.navigations);
const notebookToken = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const invalidNotebookSenders = [
  { origin: "https://other.invalid" },
  { url: "https://other.invalid/vocabulary" },
  { url: "https://weavie.netlify.app/settings" },
  { tab: { id: 700 } },
  { frameId: 1 },
  { id: extensionId },
];
async function openNotebookGrant(book, count, webVocabulary, sync = false) {
  const before = await notebookNavigations(book);
  const dialog = book.locator("#transfer-dialog");
  await book.locator("#transfer").click();
  await expect(dialog).toBeVisible();
  await expect(book.locator("#transfer-count")).toContainText(String(count));
  assert.deepEqual(await notebookNavigations(book), before, "Opening the confirmation must not grant access");
  let pin;
  if (sync) {
    const code = dialog.locator("#pair-code");
    await expect(code).toHaveText(/^\d{6}$/);
    pin = (await code.textContent()).trim();
  }
  await book.locator(sync ? "#confirm-sync" : "#confirm-transfer").click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await notebookNavigations(book)).length).toBe(before.length + 2);
  const [blank, target] = (await notebookNavigations(book)).slice(-2);
  assert.deepEqual(blank, { id: target.id, url: "about:blank" });
  const url = new URL(target.url);
  const token = url.hash.split(".")[1];
  assert.match(token, notebookToken);
  assert.equal(target.url, `${webVocabulary}#ww-notebook=${extensionId}.${token}`);
  const message = { type: "ww:notebook:claim", token };
  const sender = { origin: url.origin, url: webVocabulary, frameId: 0, tab: { id: target.id } };
  const request = (senderPatch = {}, messagePatch = {}) => book.evaluate(async ({ from, request }) => {
    const responses = [];
    for (const listener of window.__notebookBridge.listeners) {
      // Chrome keeps the response channel open when the listener returns true.
      const { promise, resolve, reject } = Promise.withResolvers();
      const channel = listener(request, from, response => { responses.push(response); resolve(); });
      if (channel === true) {
        const timer = setTimeout(() => reject(new Error("No response to " + request.type)), 4000);
        await promise;
        clearTimeout(timer);
      } else if (channel instanceof Promise) await channel;
    }
    return responses;
  }, { from: { ...sender, ...senderPatch }, request: { ...message, ...messagePatch } });
  return { request, pin, token };
}

async function verifyNotebookTransfer(book, entries, webVocabulary) {
  const transfer = book.locator("#transfer");
  const dialog = book.locator("#transfer-dialog");
  const status = book.locator("#transfer-status");
  const navigations = () => notebookNavigations(book);
  const start = async () => (await openNotebookGrant(book, entries.length, webVocabulary)).request;
  await transfer.evaluate(button => button.click());
  await expect(dialog).toBeHidden();
  await transfer.click();
  await expect(dialog).toBeVisible();
  await book.locator("#confirm-transfer").evaluate(button => button.click());
  await book.locator("#confirm-sync").evaluate(button => button.click());
  await expect(dialog).toBeVisible();
  await book.locator("#cancel-transfer").click();
  await expect(dialog).toBeHidden();
  assert.deepEqual(await navigations(), []);
  const claim = await start();
  for (const sender of invalidNotebookSenders) assert.deepEqual(await claim(sender), []);
  assert.deepEqual(await claim({}, { token: webcrypto.randomUUID() }), []);
  assert.deepEqual(await claim({}, { type: "ww:notebook:list" }), []);
  const responses = await claim();
  assert.ok(!JSON.stringify(responses).includes(secret), "Notebook response contained an API key");
  assert.deepEqual(responses, [{ version: 1, entries }]);
  await expect(status).toContainText("已交给网页预览");
  assert.deepEqual(await claim(), [], "A successful claim must consume its grant");
  report("Unreleased module fixture: notebook transfer requires confirmation, the exact web origin, page, top frame, tab and one-time token; only vocabulary is returned");

  const cancel = await start();
  await transfer.click();
  await expect(status).toContainText("已取消本次授权");
  assert.deepEqual(await cancel(), [], "Cancelling a pending grant must invalidate it");
  const closed = await start();
  await book.evaluate(() => {
    const bridge = window.__notebookBridge;
    for (const listener of bridge.onRemoved) listener(bridge.navigations.at(-1).id);
  });
  assert.deepEqual(await closed(), [], "Closing the recipient tab must invalidate its grant");
  const expire = await start();
  await book.evaluate(() => { window.__notebookBridge.elapsed = 121_000; });
  assert.deepEqual(await expire(), [], "A suspended notebook must reject an expired grant even before the timeout fires");
  await expect(status).toContainText("授权已过期");
  await book.evaluate(() => { window.__notebookBridge.elapsed = 0; });
  const retry = await start();
  assert.deepEqual(await retry({ url: (await navigations()).at(-1).url }), [{ version: 1, entries }]);
  report("Unreleased module fixture: notebook transfer can be cancelled before or after confirmation and expires even while timers are suspended");
}

async function verifyNotebookSync(book, webVocabulary, bookSender, readBook) {
  const original = (await readBook()).entries;
  const row = { id: "0".repeat(32), language: "en", lemma: "bank", form: "bank", partOfSpeech: "noun",
    meaning: "银行", sentence: "", savedAt: 1750000000000 };
  const otherSense = { ...row, meaning: "河岸" };
  const begin = async entries => {
    const { request, token, pin } = await openNotebookGrant(book, entries.length, webVocabulary, true);
    const apply = { type: "ww:notebook:apply", entries: [row] };
    assert.deepEqual(await request({}, apply), [], "A read token cannot write to the extension");
    const replies = await request();
    assert.equal(replies.length, 1);
    const { session, proof } = replies[0].sync;
    assert.notEqual(session, token);
    assert.match(session, notebookToken);
    assert.equal(proof, createHash("sha256").update(JSON.stringify([extensionId, token, session, pin])).digest("hex"));
    assert.deepEqual(replies, [{ version: 1, entries, sync: { session, proof } }]);
    assert.deepEqual(await request(), [], "A pairing grant cannot expose a second snapshot");
    return (from = {}, patch = {}) => request(from, {
      ...(patch.type === "ww:notebook:close" ? {} : apply), token: session, ...patch,
    });
  };
  const unauthorized = await worker.send({ type: "ww:notebook:merge", entries: [row] }, pageSender(webVocabulary));
  assert.equal(unauthorized.status, 403, "The website cannot bypass the trusted notebook tab");
  const close = await begin(original);
  assert.deepEqual(await close({}, { type: "ww:notebook:close" }), [{ ok: true }]);
  assert.deepEqual(await close(), [], "Closing the web preview revokes writes");
  const expired = await begin(original);
  await book.evaluate(() => { window.__notebookBridge.elapsed = 121_000; });
  assert.deepEqual(await expired(), []);
  await book.evaluate(() => { window.__notebookBridge.elapsed = 0; });
  const invalid = await begin(original);
  assert.deepEqual(await invalid({}, { entries: [row, { ...row, language: "invalid" }] }), [{ ok: false }]);
  assert.deepEqual(await invalid(), [], "A rejected batch cannot be retried without confirmation");
  assert.deepEqual((await readBook()).entries, original, "A rejected batch cannot partially write a valid row");
  const apply = await begin(original);
  for (const from of invalidNotebookSenders) assert.deepEqual(await apply(from), []);
  assert.deepEqual(await apply({}, { token: webcrypto.randomUUID() }), []);
  assert.deepEqual((await readBook()).entries, original);
  report("Unreleased module fixture: notebook pairing binds its proof to the plugin, read token and session. Invalid, closed and expired grants cannot write");

  const batch = [row, otherSense, { ...row, lemma: " BANK " }, { ...original[0], sentence: "Replacement" }];
  assert.deepEqual(await apply({}, { entries: batch }), [{ ok: true, added: 2, duplicates: 2 }]);
  assert.deepEqual(await apply({}, { entries: [{ ...row, meaning: "未授权义项" }] }), [], "A write grant can only be used once");
  const after = (await readBook()).entries;
  const added = after.filter(e => e.lemma === row.lemma);
  assert.equal(after.length, original.length + 2);
  assert.deepEqual(new Set(added.map(e => e.meaning)), new Set([row.meaning, otherSense.meaning]));
  assert.equal(new Set(added.map(e => e.id)).size, 2);
  assert.ok(added.every(e => e.id !== row.id), "The background recalculates IDs instead of trusting the website");
  for (const item of original) assert.deepEqual(after.find(e => e.id === item.id), item);

  // Test an empty recipient separately, with the original UI tests already finished.
  for (const item of after) await sendData({ type: "ww:notebook:remove", id: item.id }, bookSender);
  await book.reload();
  await expect(book.locator("#empty")).toBeVisible();
  await mountPairingFixture(book, []);
  const refill = await begin([]);
  assert.deepEqual(await refill(), [{ ok: true, added: 1, duplicates: 0 }]);
  assert.deepEqual((await readBook()).entries.map(e => e.meaning), [row.meaning]);
  report("Unreleased module fixture: a confirmed web batch adds distinct senses without overwriting existing cards. Empty notebooks accept additions and replayed writes are ignored");
}

try {
  await mkdir(results, { recursive: true });
  temporary = await mkdtemp(path.join(tmpdir(), "wordweave-local-extension-smoke-"));
  storageFile = path.join(temporary, "mock-chrome-storage.json");
  backgroundCode = await readFile(path.join(root, "extension/dist/background.js"), "utf8");
  const manifest = JSON.parse(await readFile(path.join(root, "extension/dist/manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  console.log(`MODE: ${mode}. Chrome runtime/storage APIs are mocks; distributed background/content code runs. Provider HTTP fixtures are local. MV3 installation and native permissions are NOT tested.`);
  providerServer = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://fixture.invalid");
      response.setHeader("Content-Type", "application/json");
      if (url.pathname === "/google") {
        googleRequests++; assert.equal(request.method, "GET");
        if (url.searchParams.get("sl") === "de") {
          assert.equal(url.searchParams.get("tl"), "zh-CN");
          assert.equal(url.searchParams.get("q"), germanSource);
          return response.end(JSON.stringify([[["数据保护和可靠性是安全数据处理的重要前提条件。", germanSource]]]));
        }
        assert.equal(url.searchParams.get("sl"), "en"); assert.equal(url.searchParams.get("tl"), "zh-CN");
        const source = url.searchParams.get("q"); assert.ok(source); noPrivateInput(source);
        const selected = googleMode; await delay(selected === "delayed" && source.startsWith("Read the") ? 1200 : 25);
        if (selected === "http-failure") return response.writeHead(503).end(JSON.stringify({ error: `intentional fixture failure ${secret}` }));
        let translated = googleTranslation(source);
        if (selected === "manual-link-retry") linkRecoveryRequests.push(source);
        if (selected === "damaged-markers" || selected === "unsafe-link-retry") {
          linkRecoveryRequests.push(source);
          assert.doesNotMatch(source, /reference\?from=fixture/);
          if (source.startsWith("Read the ")) {
            const markers = source.match(/ZXQWW\w+QXZ/g) ?? [];
            if (markers.length === 3) {
              translated = "错误结果中的保护标记已经丢失。";
            } else {
              // Only the inline code should still need a marker on the retry.
              assert.equal(markers.length, 1);
              assert.equal(source, `Read the React guide and call ${markers[0]} when the event happens.`);
              translated = `请阅读 React 指南，并在事件发生后调用 ${markers[0]}。`;
              if (selected === "unsafe-link-retry")
                translated += " [伪造链接](https://unexpected.invalid/)";
            }
          }
        }
        return response.end(JSON.stringify([[[translated, source, null, null, 1]], null, "en"]));
      }
      if (url.pathname === "/v1/models") {
        modelsRequests++; assert.equal(request.headers.authorization, `Bearer ${secret}`);
        return response.end(JSON.stringify({ data: [{ id: "fixture-local-model", object: "model" }] }));
      }
      if (url.pathname === "/v1/chat/completions" || url.pathname === "/x-openai") {
        aiRequests++; assert.equal(request.method, "POST"); assert.equal(request.headers.authorization, `Bearer ${secret}`);
        let body = ""; for await (const chunk of request) body += chunk;
        const payload = JSON.parse(body); noPrivateInput(body);
        if (url.pathname === "/x-openai") return response.end(JSON.stringify(await xArticle.reply(payload)));
        assert.equal(payload.model, "fixture-local-model");
        const data = JSON.parse(payload.messages.find((message) => message.role === "user").content);
        const paragraphs = data.blocks?.map((block) => ({ id: block.id, source: draftBlockText(block) })) ?? data.data?.paragraphs ?? data.paragraphs;
        assert.ok(Array.isArray(paragraphs) && paragraphs.length);
        const selected = aiMode; await delay(100);
        if (selected === "http-failure") return response.writeHead(401).end(JSON.stringify({ error: { message: `Deliberate provider echo ${secret}` } }));
        if (selected === "compact") {
          assert.equal(data.blocks.length, 1);
          const block = data.blocks[0];
          assert.equal(block.sentences[1].text, "The pilot checked the engine.");
          const content = JSON.stringify({ paragraphs: [{
            id: block.id, chinese: "乘客上了飞机。飞行员检查了发动机。",
            candidates: [{ sentence: block.sentences[1].id, text: "pilot", anchor: "飞行员", pos: "noun" }],
          }] });
          return response.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }] }));
        }
        return response.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: selected === "invalid" ? "not valid JSON" : JSON.stringify(aiGeneration(paragraphs)) } }] }));
      }
      response.writeHead(404).end();
    } catch (error) { mockErrors.push(clean(error.stack ?? error)); response.writeHead(500).end(JSON.stringify({ error: "fixture assertion failed" })); }
  });
  providerUrl = await listen(providerServer);
  const html = await readFile(path.join(root, "extension/tests/fixtures/article.html"));
  const recurringArticle = html.toString().replaceAll(sentence, recurringParagraph);
  const xFeedHtml = await readFile(path.join(root, "extension/tests/fixtures/x-feed.html"));
  const xArticleHtml = await readFile(process.env.WORDWEAVE_X_SNAPSHOT || path.join(root, "extension/tests/fixtures/x-article.html"));
  fixtureServer = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    if (request.url === "/article") return response.end(recurringArticle);
    if (request.url === "/x-article") response.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    response.end(request.url === "/x-article" ? xArticleHtml : ["/x-feed", "/punctuation", "/density"].includes(request.url) ? xFeedHtml : html);
  });
  fixtureUrl = await listen(fixtureServer); worker = createWorker();
  const config = await sendData({ type: "ww:config:get" });
  assert.equal(config.translationMode, "free"); assert.equal(config.hasApiKey, false); assert.ok(!("aiApiKey" in config));
  const status = await sendData({ type: "ww:status" });
  assert.equal(status.localOnly, true); assert.equal(status.translationMode, "free"); assert.equal(providerRequests.length, 0);
  for (const type of ["ww:config:get", "ww:config:set", "ww:models:list", "ww:key:clear", "ww:cache:clear"]) {
    const denied = await worker.send({ type, config }, pageSender(`${fixtureUrl}/article`));
    assert.equal(denied.ok, false); assert.equal(denied.status, 403);
  }
  const invalidSource = await worker.send({ type: "ww:job:start", retention: "medium", input: { title: "Invalid", sourceUrl: "https://different.invalid/article", blocks: [{ id: "b0", markdown: sentence }] } }, pageSender(`${fixtureUrl}/article`));
  assert.equal(invalidSource.ok, false);
  report("Empty configuration defaults to free without login/key/network probe; page senders cannot read private settings or clear cached results");
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", headless: true, args: ["--no-sandbox"] });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } }); context.setDefaultTimeout(15000);
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === fixtureUrl) return route.continue();
    unexpectedRequests.push(route.request().url()); await route.abort();
  });
  await context.exposeBinding("__wordweaveSmokeMessage", async (source, message) => {
    pageMessages.push(structuredClone(message));
    const response = await worker.send(message, source.page.url().startsWith("https://popup.fixture.invalid/") ? { id: extensionId, url: `${extensionUrl}${new URL(source.frame.url()).pathname.slice(1)}` } : pageSender(source.page.url()));
    assert.ok(!JSON.stringify(response).includes(secret), "AI secret leaked to content response"); return response;
  });
  await context.exposeBinding("__notebookPriority", async ({ frame }, key, value) => {
    assert.equal(frame.url(), "https://popup.fixture.invalid/notebook.html");
    assert.ok(["wordweave.priority.enabled","wordweave.highlight.enabled"].includes(key));
    if (value !== undefined) {
      assert.equal(typeof value, "boolean");
      await saveStore({ [key]: value });
    }
    return { [key]: store[key] };
  });
  await context.addInitScript(({ id, base }) => {
    window.__wordweaveSmokeListeners = [];
    window.chrome = { runtime: {
      id, getURL: (value) => base + value, sendMessage: (message) => window.__wordweaveSmokeMessage(message),
      onMessage: { addListener: (listener) => window.__wordweaveSmokeListeners.push(listener) },
    } };
    if (location.href === "https://popup.fixture.invalid/notebook.html") {
      const changes = [];
      chrome.storage = {
        onChanged: { addListener: fn => changes.push(fn) },
        local: {
          get: key => window.__notebookPriority(key),
          async set(values) {
            const [[key, newValue]] = Object.entries(values);
            await window.__notebookPriority(key, newValue);
            changes.forEach(fn => fn({ [key]: { newValue } }, "local"));
          },
        },
      };
      const bridge = window.__notebookBridge = { listeners: [], navigations: [], onRemoved: [], elapsed: 0 };
      const now = Date.now;
      Date.now = () => now() + bridge.elapsed;
      chrome.runtime.onMessageExternal = { addListener: fn => bridge.listeners.push(fn) };
      chrome.tabs = {
        onRemoved: { addListener: fn => bridge.onRemoved.push(fn) },
        async create({ url }) {
          const id = 42 + bridge.navigations.length;
          bridge.navigations.push({ id, url });
          return { id };
        },
        async update(id, { url }) {
          bridge.navigations.push({ id, url });
          return { id, url };
        },
      };
    }
  }, { id: extensionId, base: extensionUrl });
  const page = await context.newPage(); await page.goto(`${fixtureUrl}/article`);
  const originalHtml = await page.locator("article").innerHTML();
  const originalCode = await page.locator("#code").textContent();
  const originalHref = await page.locator("#original-link").getAttribute("href");
  async function openController(selection = false) {
    if (!(await page.evaluate(() => window.__wordweaveContentInstalled))) await page.evaluate(await readFile(path.join(root, "extension/dist/content.js"), "utf8"));
    await page.evaluate((scope) => {
      for (const listener of window.__wordweaveSmokeListeners)
        listener({ type: "ww:open", scope }, { id: chrome.runtime.id, url: chrome.runtime.getURL("popup.html") }, () => {});
    }, selection ? "selection" : "article");
    await expect(page.locator("[data-wordweave-ui] .panel")).toBeVisible();
  }
  async function generate() {
    await expect(page.getByText("语境 · 翻译完成", { exact: true })).toBeVisible({ timeout: 25000 });
  }
  async function finishReading() {
    const panel = page.locator("[data-wordweave-ui] .panel");
    await expect(panel.getByText("语境 · 随读随译", { exact: true })).toBeVisible({ timeout: 25000 });
    const expand = panel.getByRole("button", { name: "展开", exact: true });
    if (await expand.isVisible()) await expand.click();
    await panel.getByRole("button", { name: "翻译剩余全文", exact: true }).click({ timeout: 25000 });
    await generate();
  }
  async function restore() {
    const collapsed = page.getByRole("button", { name: "展开", exact: true }); if (await collapsed.isVisible()) await collapsed.click();
    await page.getByRole("button", { name: "恢复原文", exact: true }).click(); await expect(page.locator("[data-wordweave-learning]")).toHaveCount(0);
  }
  await openController(); await generate();
  assert.ok(googleRequests > 0); assert.equal(aiRequests, 0);
  await expect(page.locator("#target [data-wordweave-learning]")).toHaveCount(1);
  await expect(page.getByRole("button", { name: `查看词卡：${expression}`, exact: true })).toHaveCount(2);
  assert.equal(await page.locator("#code").textContent(), originalCode);
  await expect(page.locator("#protected code")).toHaveText("setCount((n) => n + 1)");
  await expect(page.locator("#protected a")).toHaveAttribute("href", new URL(originalHref, fixtureUrl).href);
  await expect(page.locator("#target .gloss").last()).toBeVisible();
  for (const gloss of await page.locator("#repeat .gloss").all()) await expect(gloss).toBeHidden();
  const freeJob = await sendData({ type: "ww:job:get", id: store["wordweave.translation.cache"].jobs[0].id }, pageSender(page.url()));
  assert.equal(freeJob.status, "succeeded");
  noPrivateInput(freeJob.article.sourceText.replaceAll("setCount((n) => n + 1)", "[expected-protected-source]"));
  report("Real content/worker flow translates in place using only mocked Google; code/link protection and first-occurrence glosses survive");
  const term = page.getByRole("button", { name: "查看词卡：" + expression, exact: true });
  const control = page.getByRole("combobox", { name:"同一词义保留次数" });
  const panelExpand = page.getByRole("button", { name: "展开", exact: true });
  if (await panelExpand.isVisible()) await panelExpand.click();
  const shown = await term.last().elementHandle();
  const beforeLimit = providerRequests.length;
  await expect(control).toHaveValue("twice");
  await page.locator("[data-wordweave-ui] .panel").screenshot({ path: path.join(results, "repeat-control.png") });
  await control.selectOption("once");
  await expect(term).toHaveCount(1);
  await expect(page.locator("#repeat [data-wordweave-learning]")).toContainText("重新渲染");
  await expect(page.locator("#repeat").getByRole("button", { name: "查看词卡：" + expression })).toHaveCount(0);
  await control.selectOption("all");
  await expect(term).toHaveCount(2);
  assert.equal(await shown.evaluate(node => node.isConnected), true);
  await control.selectOption("twice");
  await expect(control).toBeEnabled();
  assert.equal(providerRequests.length, beforeLimit);
  report("Per-sense limits restore the exact translation and can bring back the same buttons with no requests");
  launcherPage = page;
  await term.first().click();
  const card = page.getByRole("dialog", { name: `词卡：${expression}`, exact: true }); await expect(card).toContainText(sentence);
  const bookSender = { id: extensionId, url: extensionUrl + "notebook.html" };
  const readBook = () => sendData({ type: "ww:notebook:list" }, bookSender);
  const add = card.getByRole("button", { name: "加入生词本", exact: true });
  const added = card.getByRole("button", { name: "已加入", exact: true });
  const beforeSave = providerRequests.length;
  await expect(add).toBeEnabled();
  await card.screenshot({path: path.join(results, "notebook-word-card.png")});
  await add.evaluate(node => node.click());
  assert.equal((await readBook()).entries.length, 0);
  assert.equal(pageMessages.some(message => message.type === "ww:notebook:set"), false);
  const savedPixels = () => term.last().screenshot({ animations:"disabled" });
  const visibleMarkup = () => term.last().evaluate(node => node.outerHTML);
  const unsavedPixels = await savedPixels();
  const unsavedMarkup = await visibleMarkup();
  await add.click();
  await expect(added).toBeEnabled();
  await expect.poll(async () => !(await savedPixels()).equals(unsavedPixels)).toBe(true);
  assert.equal(await visibleMarkup(), unsavedMarkup, "no bookmark state in page-readable attributes");
  const highlightPixels = await savedPixels();
  await page.locator("#repeat").screenshot({ path:path.join(results, "bookmarked-in-article.png") });
  const savedWords = await readBook();
  assert.equal(savedWords.entries.length, 1);
  assert.equal(savedWords.entries[0].form, expression);
  assert.equal(savedWords.entries[0].sentence, sentence);
  await card.getByRole("button", { name: "打开生词本" }).click();
  await until(() => openedTabs.includes(bookSender.url), "opens only the notebook URL");
  await added.click(); await expect(add).toBeEnabled();
  assert.equal((await readBook()).entries.length, 0);
  await expect.poll(async () => (await savedPixels()).equals(unsavedPixels)).toBe(true);
  await add.click(); await expect(added).toBeEnabled();
  await expect.poll(async () => (await savedPixels()).equals(highlightPixels)).toBe(true);
  assert.equal(providerRequests.length, beforeSave);
  report("Saving, removing and re-saving changes the paint of the same word elsewhere but not its page-readable markup");
  report("Notebook only changes after a trusted save or removal and makes no provider request");
  await expect(card.getByRole("button", { name: "朗读", exact: true })).toBeVisible();
  await page.screenshot({ path: path.join(results, "desktop-word-card.png"), fullPage: true });
  launcherPage = page;
  const host = page.locator("[data-wordweave-ui]");
  const originalTerm = await term.first().elementHandle();
  const readingState = () => page.evaluate(() => ({
    top: scrollY, root: document.documentElement.getAttribute("style"),
    article: document.querySelector("article").innerHTML,
  }));
  const beforeTheme = await readingState();
  const beforeRequests = providerRequests.length;
  const initialUnderline = await term.first().evaluate(node => getComputedStyle(node).borderBottomColor);
  await sendData({ type: "ww:appearance:set", patch: { theme: "pine", mode: "dark" } });
  await expect(host).toHaveAttribute("data-ww-theme", "pine");
  await expect(host).toHaveAttribute("data-ww-scheme", "dark");
  await expect(card).toBeVisible();
  await expect(card).toHaveCSS("background-color", "rgb(36, 37, 44)");
  assert.notEqual(await term.first().evaluate(node => getComputedStyle(node).borderBottomColor), initialUnderline);
  assert.equal(await originalTerm.evaluate(node => node.isConnected), true);
  assert.deepEqual(await readingState(), beforeTheme);
  await sendData({ type: "ww:appearance:set", patch: { theme: "sakura", mode: "system" } });
  await expect(host).toHaveAttribute("data-ww-scheme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(host).toHaveAttribute("data-ww-scheme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(host).toHaveAttribute("data-ww-scheme", "light");
  assert.equal(providerRequests.length, beforeRequests);
  launcherPage = undefined;
  report("Changing appearance updates the open card and translated terms in place without touching the website, scroll or provider");
  await card.getByRole("button", { name: "关闭词卡" }).click();
  await page.getByRole("button", { name: "切换本段原文与学习版" }).first().click(); await expect(page.locator("h1")).toContainText("React state updates"); await restore();
  assert.equal((await page.locator("article").innerHTML()).replaceAll(' style=""', ""), originalHtml.replaceAll(' style=""', ""));
  assert.equal(await page.evaluate(() => window.originalLink === document.querySelector("#original-link") && window.originalEventNode === document.querySelector("#event-target")), true);
  await page.locator("#event-target").click(); await expect(page.locator("body")).toHaveAttribute("data-original-clicks", "1");
  await page.locator("#original-link").click(); await expect(page.locator("body")).toHaveAttribute("data-link-clicked", "yes");
  report("Word card explains expressions and saves locally; restore retains original DOM node identity and event handlers");
  const beforeToggle = googleRequests;
  const jobsBeforeToggle = pageMessages.filter((message) => message.type === "ww:job:start").length;
  await expect(page.getByText("语境 · 原文", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "显示翻译", exact: true }).click();
  await generate();
  await expect(page.locator("#target [data-wordweave-learning]")).toHaveCount(1);
  await restore();
  assert.equal(googleRequests, beforeToggle);
  assert.equal(pageMessages.filter((message) => message.type === "ww:job:start").length, jobsBeforeToggle);
  report("Restore original and Show translation round-trip from the in-page result without new jobs or provider calls");
  const requestsBeforeCache = googleRequests;
  const input = pageMessages.find((message) => message.type === "ww:job:start");
  assert.deepEqual(input.input.blocks.map(block => block.wordOffset), [0, 2, 41, 50, 89]);
  const duplicates = await Promise.all(Array.from({ length: 5 }, () => sendData(input, pageSender(page.url()))));
  assert.equal(new Set(duplicates.map((value) => value.id)).size, 1); assert.equal(duplicates[0].id, freeJob.id); assert.equal(googleRequests, requestsBeforeCache);
  await sendData({ type: "ww:preferences:set", glossMode: "click" }, pageSender(page.url()));
  worker.close(); store = JSON.parse(await readFile(storageFile, "utf8")); worker = createWorker();
  await page.reload(); await openController(); await generate(); assert.equal(googleRequests, requestsBeforeCache);
  assert.equal((await sendData({ type: "ww:preferences:get" }, pageSender(page.url()))).glossMode, "click");
  for (const gloss of await page.locator("#target .gloss").all()) await expect(gloss).toBeHidden();
  await expect.poll(async () => (await savedPixels()).equals(highlightPixels)).toBe(true);
  await term.first().evaluate(node => node.click());
  await expect(card).toHaveCount(0);
  await term.first().click(); await expect(card).toContainText(sentence); await expect(added).toBeEnabled();
  await card.getByRole("button", { name: "关闭词卡" }).click();
  report("Concurrent duplicates and worker/page restart reuse durable cached jobs without provider calls; reading preferences persist");
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator("#target").scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => scrollY); await term.first().click();
  const bounds = await card.boundingBox(); assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391 && bounds.height <= 844 * 0.56);
  assert.ok(Math.abs(await page.evaluate(() => scrollY) - scroll) <= 2); await page.screenshot({ path: path.join(results, "mobile-word-card.png"), fullPage: true });
  await card.getByRole("button", { name: "关闭词卡" }).click(); assert.ok(Math.abs(await page.evaluate(() => scrollY) - scroll) <= 2);
  report("Mobile word card fits the viewport and preserves document scroll on open/close"); await page.setViewportSize({ width: 1280, height: 900 });
  googleMode = "http-failure"; await page.goto(`${fixtureUrl}/free-failure`);
  const freeUnchanged = await page.locator("article").innerHTML(); await openController();
  await expect(page.getByRole("button", { name: "重新翻译", exact: true })).toBeVisible({ timeout: 25000 }); assert.equal(await page.locator("article").innerHTML(), freeUnchanged);
  googleMode = "valid"; await page.getByRole("button", { name: "重新翻译", exact: true }).click(); await expect(page.getByText("语境 · 翻译完成", { exact: true })).toBeVisible({ timeout: 25000 }); assert.equal(aiRequests, 0);
  report("Free-provider failure preserves original DOM; explicit retry succeeds without calling AI");
  const aiConfig = { ...config, translationMode: "ai", aiBaseUrl: `${providerUrl}/v1`, aiApiKey: secret, aiModel: "fixture-local-model" };
  await sendData({ type: "ww:config:set", config: aiConfig }); await sendData({ type: "ww:models:list" }); assert.equal(modelsRequests, 1);
  assert.ok(!JSON.stringify(await sendData({ type: "ww:preferences:get" }, pageSender(page.url()))).includes(secret));
  assert.equal((await worker.send({ type: "ww:config:get" }, pageSender(page.url()))).status, 403);
  const aiGoogleBefore = googleRequests;
  for (const failure of ["http-failure", "invalid"]) {
    aiMode = failure; await page.goto(`${fixtureUrl}/ai-${failure}`); const unchanged = await page.locator("article").innerHTML(); const before = aiRequests; await openController();
    await expect(page.getByRole("button", { name: "重新翻译", exact: true })).toBeVisible({ timeout: 25000 });
    assert.equal(await page.locator("article").innerHTML(), unchanged); assert.ok(aiRequests > before && aiRequests - before <= 2, "Automatic retries must be bounded");
    assert.equal(googleRequests, aiGoogleBefore, "AI failure must never silently fallback to Google"); assert.ok(!(await page.locator("body").innerText()).includes(secret));
    const failedId = pageMessages.filter((message) => message.type === "ww:job:get").at(-1).id;
    const failed = await sendData({ type: "ww:job:get", id: failedId }, pageSender(page.url())); assert.equal(failed.status, "failed"); assert.ok(!JSON.stringify(failed).includes(secret));
    aiMode = "valid"; await page.getByRole("button", { name: "重新翻译", exact: true }).click(); await expect(page.getByText("语境 · 翻译完成", { exact: true })).toBeVisible({ timeout: 25000 });
    assert.equal((await sendData({ type: "ww:job:get", id: failedId }, pageSender(page.url()))).status, "succeeded");
  }
  assert.equal(googleRequests, aiGoogleBefore); assert.ok(!JSON.stringify(store["wordweave.translation.cache"]).includes(secret), "Raw key must not enter translation cache");
  report("Personal AI uses its configured endpoint; HTTP/JSON failure keeps source, redacts echoed key, never falls back to free/website, and retries explicitly");
  aiMode = "compact";
  await page.goto(`${fixtureUrl}/ai-compact`);
  const selectFlight = () => page.evaluate(() => {
    const target = document.querySelector("#target");
    target.textContent = "The passengers boarded. The pilot checked the engine.";
    const range = document.createRange(); range.selectNodeContents(target);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  const beforeCompact = aiRequests;
  await selectFlight(); await openController(true); await generate();
  const pilot = page.getByRole("button", { name: "查看词卡：pilot", exact: true });
  const pilotCard = page.getByRole("dialog", { name: "词卡：pilot", exact: true });
  await pilot.click();
  await expect(pilotCard).toContainText("The pilot checked the engine.");
  await expect(pilotCard).toContainText("飞行员检查了发动机。");
  await expect(pilotCard).not.toContainText("乘客");
  await expect(pilotCard).not.toContainText("表达说明");
  await pilotCard.getByRole("button", { name: "加入生词本", exact: true }).click();
  const savedPilot = pilotCard.getByRole("button", { name: "已加入", exact: true });
  await expect(savedPilot).toBeEnabled();
  worker.close(); worker = createWorker();
  await page.reload(); await selectFlight(); await openController(true); await generate();
  await pilot.click(); await expect(savedPilot).toBeEnabled();
  assert.equal((await readBook()).entries.find((entry) => entry.form === "pilot")?.sentence, "The pilot checked the engine.");
  await savedPilot.click();
  await expect(pilotCard.getByRole("button", { name: "加入生词本", exact: true })).toBeEnabled();
  assert.equal(aiRequests - beforeCompact, 1);
  assert.equal(googleRequests, aiGoogleBefore);
  aiMode = "valid";
  report("Compact AI cards cite only the selected sentence, save locally and survive worker and page restart without another model request");
  const detachedUrl = `${fixtureUrl}/detached`;
  const detachedInput = { type: "ww:job:start", retention: "medium", translationMode: "ai", input: { title: "Detached task", sourceUrl: detachedUrl, blocks: [{ id: "b0", markdown: sentence }] } };
  const beforeDetached = aiRequests; const submitted = await Promise.all(Array.from({ length: 4 }, () => sendData(detachedInput, pageSender(detachedUrl))));
  assert.equal(new Set(submitted.map((value) => value.id)).size, 1);
  assert.equal((await jobDone(submitted[0].id, pageSender(detachedUrl))).status, "succeeded"); assert.equal(aiRequests - beforeDetached, 1);
  await xArticle.check({ page, worker, sendData, aiConfig, pageMessages, providerRequests, openController, finishReading, restore, report });
  await sendData({ type: "ww:config:set", config: { ...aiConfig, translationMode: "free" } }); await page.goto(`${fixtureUrl}/selection`);
  await page.evaluate(() => { const range = document.createRange(); range.selectNodeContents(document.querySelector("#target")); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); });
  await openController(true); await generate(); await expect(page.locator("[data-wordweave-learning]")).toHaveCount(1); await expect(page.locator("#repeat")).toHaveText(sentence);
  report("Fresh concurrent jobs coalesce to one model call and finish without UI; selection mode preserves surrounding paragraphs");
  googleMode = "delayed";
  await page.goto(`${fixtureUrl}/progressive`);
  const started = Date.now();
  await openController();
  await expect(page.locator("#target [data-wordweave-learning]")).toHaveCount(1);
  const firstTextMs = Date.now() - started;
  const progressiveId = store["wordweave.translation.cache"].jobs[0].id;
  assert.equal((await sendData({ type: "ww:job:get", id: progressiveId }, pageSender(page.url()))).status, "running");
  assert.equal(await page.locator("#protected [data-wordweave-learning]").count(), 0);
  await generate();
  const completeMs = Date.now() - started;
  assert.ok(firstTextMs < completeMs, "Useful text must appear before the full job completes");
  report(`Completed paragraphs appear while a later provider response is pending (local fixture: first text ${firstTextMs} ms, all text ${completeMs} ms)`);
  googleMode = "damaged-markers";
  await page.goto(`${fixtureUrl}/automatic-link-recovery`);
  await openController(); await generate();
  assert.equal(linkRecoveryRequests.filter(source => source.startsWith("Read the ")).length, 2);
  assert.equal(linkRecoveryRequests.filter(source => source === sentence).length, 1);
  const recovered = page.locator("#protected + [data-wordweave-post] [data-wordweave-learning]");
  await expect(recovered).toContainText("事件发生后调用");
  await expect(recovered).not.toContainText(/错误结果中的保护标记|ZXQWW|PROTECTED_/);
  await expect(recovered.locator("code")).toHaveText("setCount((n) => n + 1)");
  await expect(recovered.locator("a")).toHaveCount(0);
  await expect(page.locator("#protected a")).toHaveAttribute("href", originalHref);
  assert.equal(await page.evaluate(() => window.originalLink === document.querySelector("#protected a")), true);
  await page.locator("#original-link").click();
  await expect(page.locator("body")).toHaveAttribute("data-link-clicked", "yes");
  await restore();
  await expect(page.locator("#protected + [data-wordweave-post]")).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.originalLink === document.querySelector("#protected a")), true);
  report("A lost boundary retries only the linked paragraph, shows a parallel translation with intact code, and preserves the page's native clickable link");
  await page.goto(`${fixtureUrl}/protected-fallback`);
  await page.locator("#target").evaluate((node, source) => { node.textContent = source; }, shipSource);
  linkRecoveryRequests.length = 0;
  googleMode = "unsafe-link-retry";
  await openController();
  await expect(page.getByText("1 段未完成，已保留原文。")).toBeVisible({ timeout: 25000 });
  await expect(page.getByRole("button", { name: "定位未译", exact: true })).toBeVisible();
  assert.equal(linkRecoveryRequests.filter(source => source.startsWith("Read the ")).length, 2);
  await expect(page.locator('a[href*="unexpected.invalid"]')).toHaveCount(0);
  await expect(page.locator("#protected + [data-wordweave-post]")).toHaveCount(0);
  await expect(page.locator("#protected [data-wordweave-learning]")).toHaveCount(0);
  await expect(page.locator("#protected code")).toHaveText("setCount((n) => n + 1)");
  await expect(page.locator("#protected a")).toHaveAttribute("href", originalHref);
  assert.equal(await page.locator("#code").textContent(), originalCode);
  // The reader can keep the tab open after another paragraph failed. Chrome
  // can dispose of the MV3 worker before the first click on an existing term.
  const ship = page.getByRole("button", { name: "查看词卡：safe to ship", exact: true });
  const shipCard = page.getByRole("dialog", { name: "词卡：safe to ship", exact: true });
  const beforeBookmark = providerRequests.length;
  await expect(ship).toBeVisible();
  worker.close(); worker = createWorker();
  await ship.click();
  await expect(shipCard).toContainText(shipSource);
  const bookmark = shipCard.locator(".bookmark");
  await expect(bookmark).toHaveText("加入生词本");
  await bookmark.click();
  await expect(bookmark).toHaveText("已加入");
  await shipCard.getByRole("button", { name: "关闭词卡" }).click();
  worker.close(); worker = createWorker();
  await ship.click();
  await expect(bookmark).toHaveText("已加入");
  await shipCard.screenshot({path: path.join(results, "notebook-ship-reopened.png")});
  const savedShip = (await readBook()).entries.filter(entry => entry.form === "safe to ship");
  assert.equal(savedShip.length, 1);
  assert.equal(savedShip[0].meaning, "安全交付");
  assert.equal(savedShip[0].sentence, shipSource);
  await bookmark.click();
  await expect(bookmark).toHaveText("加入生词本");
  assert.equal((await readBook()).entries.some(entry => entry.form === "safe to ship"), false);
  await shipCard.getByRole("button", { name: "关闭词卡" }).click();
  assert.equal(providerRequests.length, beforeBookmark);
  report("A visible safe to ship card survives a later link failure and worker restarts. Save, reopen and remove work without translating again");
  await page.getByRole("button", { name: "展开", exact: true }).click();
  linkRecoveryRequests.length = 0;
  googleMode = "manual-link-retry";
  await page.getByRole("button", { name: "补译缺失 1 段", exact: true }).click(); await generate();
  assert.equal(linkRecoveryRequests.length, 1, "The manual retry must not resend completed paragraphs");
  assert.match(linkRecoveryRequests[0], /^Read the .*React guide.* when the event happens\.$/);
  await expect(ship).toBeVisible();
  await expect(page.locator("#protected [data-wordweave-learning]")).toHaveCount(1);
  await expect(page.locator("#protected a")).toHaveAttribute("href", new URL(originalHref, fixtureUrl).href);
  await expect(page.locator("#protected [data-wordweave-learning]")).not.toContainText("错误结果中的保护标记");
  report("A forged link in the recovery response keeps the original code and links, reports incomplete status, and allows an explicit valid retry");
  googleMode = "valid";
  await page.goto(`${fixtureUrl}/x-feed`);
  await page.evaluate(() => {
    window.postSpan = document.querySelector("#first-post span");
    window.postSourceHtml = document.querySelector("#first-post").innerHTML;
    document.querySelector("#like-post").addEventListener("click", () => { document.body.dataset.likes = "1"; });
  });
  const beforeFeed = googleRequests;
  await openController(); await generate();
  await expect(page.locator("[data-wordweave-post]")).toHaveCount(2);
  await expect(page.locator("#first-post + [data-wordweave-post] [data-wordweave-learning]")).toContainText("我错过了末班车，只能冒雨走回家。");
  await expect(page.locator("#first-post + [data-wordweave-post] [data-wordweave-learning]")).toContainText("给我送来一碗热汤。");
  await expect(page.getByRole("button", { name: "查看词卡：neighbor", exact: true })).toHaveCount(0);
  await expect(page.locator("#reply-post + [data-wordweave-post] [data-wordweave-learning]")).toContainText("这真是件暖心的事。");
  await expect(page.locator("#reply-post + [data-wordweave-post] [data-wordweave-learning]")).toContainText("感觉好一些。");
  assert.equal(googleRequests - beforeFeed, 2);
  assert.equal(await page.evaluate(() => window.postSpan === document.querySelector("#first-post span") && window.postSourceHtml === document.querySelector("#first-post").innerHTML), true);
  await page.locator("#like-post").click(); await expect(page.locator("body")).toHaveAttribute("data-likes", "1");
  const feedInput = pageMessages.filter((message) => message.type === "ww:job:start").at(-1).input;
  assert.equal(feedInput.blocks.length, 2);
  assert.ok(!JSON.stringify(feedInput).match(/unsent draft|Notifications|Trending terms|123 views|@alice/));
  report("X-shaped div/span posts and replies send complete prose, including sentences with no glossary match; native post nodes and buttons remain intact");
  await expect(page.locator("[data-wordweave-learning]").filter({ hasText: "本段生词" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "查看词卡：soup", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-wordweave-learning] button[aria-label^="查看词卡："]')).toHaveCount(0);
  assert.equal(googleRequests - beforeFeed, 2, "Everyday prose must not send glossary requests");
  report("Everyday X posts stay completely Chinese without padding the vocabulary budget or adding a separate word list");
  await page.evaluate(() => {
    const article = document.createElement("article");
    article.innerHTML = '<div id="new-post" data-testid="tweetText" lang="en"><span>The library will stay open until midnight during exam week. Bring your student card.</span></div>';
    document.querySelector("section").append(article);
  });
  await page.waitForTimeout(250);
  assert.equal(googleRequests - beforeFeed, 2, "Feed mutations must not silently send new requests");
  await page.getByRole("button", { name: "展开", exact: true }).click();
  await page.getByRole("button", { name: "翻译新内容", exact: true }).click(); await generate();
  assert.equal(googleRequests - beforeFeed, 3);
  await expect(page.locator("[data-wordweave-post]")).toHaveCount(3);
  await expect(page.locator("#new-post + [data-wordweave-post] [data-wordweave-learning]")).toContainText("周期间，图书馆会开放到");
  await expect(page.locator("#new-post + [data-wordweave-post] [data-wordweave-learning]")).toContainText("请带上你的学生证。");
  assert.equal(pageMessages.filter((message) => message.type === "ww:job:start").at(-1).input.blocks.length, 1);
  await page.screenshot({ path: path.join(results, "x-feed-translated.png"), fullPage: true });
  await restore();
  await expect(page.locator("[data-wordweave-post]")).toHaveCount(0);
  await page.getByRole("button", { name: "显示翻译", exact: true }).click();
  await expect(page.locator("[data-wordweave-post]")).toHaveCount(3);
  assert.equal(googleRequests - beforeFeed, 3);
  await page.evaluate(() => { document.querySelector("#first-post span").firstChild.nodeValue = "This post has been edited by its author."; });
  await expect(page.locator("#first-post + [data-wordweave-post]")).toHaveCount(0);
  await restore();
  await page.getByRole("button", { name: "显示翻译", exact: true }).click();
  await expect(page.locator("#first-post + [data-wordweave-post]")).toHaveCount(0);
  await expect(page.locator("[data-wordweave-post]")).toHaveCount(2);
  await expect(page.locator("#first-post")).toContainText("This post has been edited by its author.");
  assert.equal(googleRequests - beforeFeed, 3);
  report("Explicitly translating newly loaded posts sends only the new post; display toggles reuse all batches, and an edited/recycled post discards its stale translation");
  await page.goto(`${fixtureUrl}/floating`);
  const floatingOriginal = await page.locator("article").innerHTML();
  const beforeFloating = googleRequests;
  await page.evaluate(await readFile(path.join(root, "extension/dist/content.js"), "utf8"));
  await page.evaluate(() => {
    for (const listener of window.__wordweaveSmokeListeners)
      listener({ type: "ww:launcher:show", enabled: true }, { id: chrome.runtime.id, url: chrome.runtime.getURL("popup.html") }, () => {});
  });
  await expect(page.getByRole("button", { name: "语境：翻译本页", exact: true })).toBeVisible();
  await page.locator(".launcher-button").dispatchEvent("click");
  await page.waitForTimeout(100);
  assert.equal(googleRequests, beforeFloating, "Displaying the launcher and synthetic page clicks must not send text");
  await page.locator(".launcher-button").click();
  await expect(page.locator('.launcher-button[data-state="translated"]')).toBeVisible({ timeout: 25000 });
  await expect(page.locator(".panel")).toBeHidden();
  const afterFloating = googleRequests;
  assert.ok(afterFloating > beforeFloating);
  await page.locator(".launcher-button").click();
  await expect(page.locator('.launcher-button[data-state="original"]')).toBeVisible();
  assert.equal(await page.locator("article").innerHTML(), floatingOriginal);
  await page.locator(".launcher-button").click();
  await expect(page.locator('.launcher-button[data-state="translated"]')).toBeVisible();
  assert.equal(googleRequests, afterFloating, "Floating view toggles must reuse existing translations");
  await page.screenshot({ path: path.join(results, "floating-button.png") });
  await page.getByRole("button", { name: "本页隐藏悬浮按钮", exact: true }).click();
  await expect(page.locator(".launcher")).toBeHidden();
  report("Floating launcher sends nothing before a trusted click, translates once, restores/reuses the original result, keeps the panel quiet, and can be dismissed");
  await page.goto(`${fixtureUrl}/x-article`);
  const longArticleOriginal = await page.locator('[data-testid="twitterArticleReadView"]').innerHTML();
  const longArticleCode = await page.locator('pre').allTextContents();
  const longArticleTitle = await page.locator('[data-testid="twitter-article-title"]').textContent();
  const beforeArticleJobs = pageMessages.filter((m) => m.type === "ww:job:start").length;
  await openController();
  if (process.env.WORDWEAVE_X_SNAPSHOT) await finishReading();
  else await generate();
  const articleInputs = pageMessages.filter((m) => m.type === "ww:job:start").slice(beforeArticleJobs).map((m) => m.input);
  const articleBlocks = articleInputs.flatMap((i) => i.blocks);
  const expectedArticleBlocks = process.env.WORDWEAVE_X_SNAPSHOT ? 102 : 6;
  assert.equal(articleBlocks.length, expectedArticleBlocks);
  if (process.env.WORDWEAVE_X_SNAPSHOT) assert.ok(articleInputs.length >= 2 && articleInputs.length <= 3);
  else assert.equal(articleInputs.length, 1);
  assert.ok(articleInputs.every((i) => i.blocks.length <= 80 && i.blocks.reduce((n, b) => n + b.markdown.length, 0) <= 20000));
  assert.equal(new Set(articleBlocks.map((b) => b.id)).size, expectedArticleBlocks);
  await expect(page.locator('[data-wordweave-learning]')).toHaveCount(expectedArticleBlocks);
  assert.equal(await page.locator('[data-testid="twitter-article-title"]').textContent(), longArticleTitle);
  assert.deepEqual(await page.locator('pre').allTextContents(), longArticleCode);
  assert.doesNotMatch(articleBlocks.map((b) => b.markdown).join("\n"), /^(#+ (Article|What's happening|Trending now|Conversation)|Private unsent draft|A reply outside)/m);
  const beforeArticleToggle = googleRequests;
  await restore();
  assert.equal(await page.locator('[data-testid="twitterArticleReadView"]').innerHTML(), longArticleOriginal);
  await page.getByRole("button", { name: "显示翻译", exact: true }).click();
  await expect(page.locator('[data-wordweave-learning]')).toHaveCount(expectedArticleBlocks);
  assert.equal(googleRequests, beforeArticleToggle);
  // Screenshot caret hiding can add an empty style attribute to readonly
  // Draft editors. Capture after checking exact source restoration.
  await page.screenshot({ path: path.join(results, "x-article-translated.png") });
  report(`X long article translates all ${expectedArticleBlocks} blocks in ${articleInputs.length} batch(es), keeps native DOM/code, excludes sidebar/replies, and reuses results on display toggle (${process.env.WORDWEAVE_X_SNAPSHOT ? "independent saved real-page HTML" : "authored DOM fixture"}; provider responses mocked)`);
  // Use the real route for X detection. Fulfill it from disk, never from X.
  const semanticUrl = JSON.parse(await readFile(path.join(root, "extension/tests/fixtures/reading-pages.json"), "utf8")).x.url;
  await page.route(semanticUrl, (route) => route.fulfill({
    path: path.join(root, "extension/tests/fixtures/x-semantic.html"),
    contentType: "text/html; charset=utf-8",
  }));
  await page.goto(semanticUrl);
  const semanticBefore = await page.locator("main").innerHTML();
  const beforeSemanticJobs = pageMessages.length;
  await openController(); await generate();
  const semanticJobs = pageMessages.slice(beforeSemanticJobs).filter((m) => m.type === "ww:job:start");
  assert.equal(semanticJobs.length, 1);
  assert.equal(semanticJobs[0].input.blocks.length, 6);
  assert.doesNotMatch(JSON.stringify(semanticJobs), /Author and reading time|Example code|Embedded quote|Quoted post|Unsent reply|Trending in Germany/);
  await expect(page.locator("main [data-wordweave-learning]")).toHaveCount(6);
  await expect(page.locator("#end + [data-wordweave-post]")).toHaveCount(1);
  await restore();
  assert.equal(await page.locator("main").innerHTML(), semanticBefore);
  report("Semantic X article on an intercepted status route translates through the built worker, including the last paragraph, and restores exactly");
  await page.goto(`${fixtureUrl}/long-web`);
  await page.evaluate((source) => {
    const main = document.createElement("main");
    for (let i = 0; i < 84; i++) {
      const paragraph = document.createElement("p");
      paragraph.style.minHeight = "100px";
      paragraph.textContent = `${i + 1}. ${source}`;
      main.append(paragraph);
    }
    document.body.replaceChildren(main);
  }, sentence);
  const webOriginal = await page.locator("main").innerHTML();
  const beforeWeb = pageMessages.length;
  await openController(); await finishReading();
  const webInputs = pageMessages.slice(beforeWeb).filter((m) => m.type === "ww:job:start").map((m) => m.input);
  assert.equal(webInputs.length, 2);
  assert.ok(webInputs[0].blocks.length > 0 && webInputs[0].blocks.length < 30);
  assert.deepEqual(webInputs.flatMap(input => input.blocks.map(b => b.id)), Array.from({ length: 84 }, (_, i) => "b" + i));
  await expect(page.locator("main [data-wordweave-learning]")).toHaveCount(84);
  await restore();
  assert.equal(await page.locator("main").innerHTML(), webOriginal);
  report("Long web pages send only the first reading window through the built worker, then explicitly translate the rest, preserving all 84 paragraphs");
  await page.goto(`${fixtureUrl}/professional-terms`);
  await page.evaluate((source) => {
    const paragraph = document.createElement("p");
    paragraph.id = "professional-paragraph";
    paragraph.textContent = source;
    document.querySelector("article").replaceChildren(paragraph);
  }, professionalSource);
  const beforeProfessional = googleRequests;
  await openController(); await generate();
  const professional = page.locator("#professional-paragraph [data-wordweave-learning]");
  await expect(professional).toContainText("自我纠正");
  await expect(professional).toContainText("很容易");
  await expect(professional.getByRole("button", { name: "查看词卡：relax your vigilance", exact: true })).toHaveCount(1);
  await expect(professional.getByRole("button", { name: "查看词卡：agentic workflows", exact: true })).toHaveCount(1);
  await expect(professional.locator('button[aria-label^="查看词卡："]')).toHaveCount(2);
  await expect(professional).not.toContainText("self");
  await expect(professional.getByRole("button", {name: "查看词卡：relax", exact: true})).toHaveCount(0);
  await page.screenshot({ path: path.join(results, "professional-terms.png") });
  await professional.getByRole("button", { name: "查看词卡：agentic workflows", exact: true }).click();
  const professionalCard = page.getByRole("dialog", { name: "词卡：agentic workflows", exact: true });
  await expect(professionalCard).toContainText(professionalSource.split(". ")[0] + ".");
  await expect(professionalCard.locator(".meaning")).toContainText("代理工作流程");
  await professionalCard.getByRole("button", {name:"加入生词本", exact:true}).click();
  await expect(professionalCard.locator(".bookmark")).toHaveAttribute("aria-pressed","true");
  await professional.getByRole("button", {name:"查看词卡：relax your vigilance", exact:true}).click();
  await page.getByRole("button", {name:"加入生词本", exact:true}).click();
  await expect(page.locator(".bookmark")).toHaveAttribute("aria-pressed","true");
  assert.equal(googleRequests - beforeProfessional, 1);
  report("Screenshot paragraph mixes whole agentic workflows and relax your vigilance into Chinese; no isolated self or relax, with no extra vocabulary request");
  await page.goto(`${fixtureUrl}/punctuation`);
  await page.evaluate(() => {
    const strong = document.createElement("strong");
    strong.textContent = "My day-to-day work uses agents.";
    document.querySelector("#first-post").replaceChildren(
      document.createTextNode("I'm a big fan of these tools. "), strong,
      document.createTextNode(" I'm not writing this to advocate for less agentic workflows!"),
    );
    document.querySelector("#reply-post").closest("article").remove();
  });
  const punctuationOriginal = await page.locator("#first-post").innerHTML();
  const beforePunctuation = googleRequests;
  await openController(); await generate();
  const punctuated = page.locator("#first-post + [data-wordweave-post] [data-wordweave-learning]");
  await expect(punctuated).toContainText("我是这些工具的忠实粉丝。");
  await expect(punctuated).toContainText("我写这篇文章并不是为了");
  await expect(punctuated).toContainText("减少");
  await expect(punctuated).toContainText("！");
  await expect(punctuated).not.toContainText("\\");
  await expect(punctuated.locator("strong")).toContainText("我的日常工作使用");
  await expect(punctuated.getByRole("button", { name: "查看词卡：agentic workflows", exact: true })).toHaveCount(1);
  assert.equal(await page.locator("#first-post").innerHTML(), punctuationOriginal);
  assert.ok(pageMessages.filter((message) => message.type === "ww:job:start").at(-1).input.blocks[0].markdown.includes(String.raw`tools\.`));
  assert.equal(googleRequests - beforePunctuation, 1);
  await page.screenshot({ path: path.join(results, "punctuation-translation.png"), fullPage: true });
  report("X DOM extraction keeps safe Markdown escaping internally, but translated Chinese punctuation has no stray slash; bold formatting, professional terms and original DOM survive");
  await page.goto(`${fixtureUrl}/density`);
  await page.evaluate((source) => {
    document.querySelector("#first-post").textContent = source;
    document.querySelector("#reply-post").closest("article").remove();
  }, densityFixture.source);
  const densityOriginal = await page.locator("#first-post").innerHTML();
  const beforeDensity = googleRequests;
  await openController(); await generate();
  const mixed = page.locator("#first-post + [data-wordweave-post] [data-wordweave-learning]");
  await expect(mixed.locator('button[aria-label^="查看词卡："]')).toHaveCount(6);
  for (const word of ["recording", "delegated", "invest", "reasoning"])
    await expect(mixed.getByRole("button", { name: `查看词卡：${word}`, exact: true })).toBeVisible();
  await expect(mixed).toContainText("这也不总是一个问题");
  await expect(mixed).toContainText("我会再做同样的事情");
  await expect(mixed).not.toContainText("本段生词");
  assert.equal(googleRequests - beforeDensity, 1);
  assert.equal(await page.locator("#first-post").innerHTML(), densityOriginal);
  await page.screenshot({ path: path.join(results, "density-translation.png"), fullPage: true });
  await restore();
  await page.getByRole("button", { name: "显示翻译", exact: true }).click();
  await expect(mixed.locator('button[aria-label^="查看词卡："]')).toHaveCount(6);
  assert.equal(googleRequests - beforeDensity, 1);
  report("User's 113-word paragraph shows six English expressions across the Chinese translation at medium, preserves original DOM, and toggles without extra provider calls");
  await context.route("https://popup.fixture.invalid/**", async route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!["popup.html", "popup.js", "options.html", "options.js", "ui.css", "icons/icon.svg", "icons/icon-32.png", "notebook.html", "notebook.js", "notebook.css", "notebook-file.css"].includes(name))
      return route.fulfill({ status: 404, body: "" });
    const contentType = name.endsWith(".png") ? "image/png" : name.endsWith(".js") ? "application/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".svg") ? "image/svg+xml" : "text/html";
    return route.fulfill({ contentType, body: await readFile(path.join(root, "extension/dist", name)) });
  });
  {
    // Distinct URLs ensure each choice is made for fresh prose, not a cached job.
    const requests = providerRequests.length;
    const originalBook = (await readBook()).entries;
    const choice = page.locator('article button[aria-label^="查看词卡："]');
    const review = page.getByRole("dialog", { name: "词卡：code review", exact: true });
    async function readChoice(pathname, source, expected) {
      await page.goto(`${fixtureUrl}/notebook-${pathname}`);
      await page.locator("article").evaluate((article, text) => {
        const paragraph = document.createElement("p");
        paragraph.textContent = text;
        article.replaceChildren(paragraph);
      }, source);
      await openController(); await generate();
      await expect(choice).toHaveCount(1);
      await expect(choice).toHaveAttribute("aria-label", "查看词卡：" + expected);
    }
    await readChoice("before", notebookChoice, "continuous integration");
    await readChoice("seed", notebookSeed, "code review");
    launcherPage = page;
    const paint = () => choice.screenshot({ animations: "disabled" });
    await page.mouse.move(10,10);
    const plainChoice = await paint();
    await choice.click();
    await review.getByRole("button", { name: "加入生词本", exact: true }).click();
    await expect(review.locator(".bookmark")).toHaveAttribute("aria-pressed", "true");
    const settings = await context.newPage();
    await settings.goto("https://popup.fixture.invalid/notebook.html");
    const highlight = settings.getByRole("switch", { name: "高亮已收藏词", exact: true });
    const toggle = settings.getByRole("switch", { name: "优先保留生词", exact: true });
    await expect(highlight).toBeChecked();
    await page.mouse.move(10,10);
    await expect.poll(async () => !(await paint()).equals(plainChoice)).toBe(true);
    const highlightedChoice = await paint();
    await highlight.click();
    await expect.poll(async () => (await paint()).equals(plainChoice)).toBe(true);
    await expect(review.locator(".bookmark")).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toBeChecked();
    await settings.reload();
    await expect(highlight).not.toBeChecked();
    await expect(highlight).toBeVisible();
    await highlight.click();
    await expect.poll(async () => (await paint()).equals(highlightedChoice)).toBe(true);
    const entry = (await readBook()).entries.find(row => row.form === "code review");
    await sendData({ type:"ww:notebook:remove", id:entry.id },bookSender);
    await expect(review.locator(".bookmark")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await paint()).equals(plainChoice)).toBe(true);
    await sendData({ type:"ww:notebook:merge", entries:[entry] },bookSender);
    await expect(review.locator(".bookmark")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await paint()).equals(highlightedChoice)).toBe(true);
    report("The separate highlighter switch, imports and removals update the active page and its open card without retranslating");
    launcherPage = undefined;
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeEnabled();
    await settings.reload();
    await expect(highlight).toBeChecked();
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await readChoice("off", notebookChoice, "continuous integration");
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeEnabled();
    await settings.close();
    await readChoice("saved", notebookChoice, "code review");
    await choice.click();
    await expect(review).toContainText(notebookChoice);
    await expect(review).not.toContainText(notebookSeed);
    await expect(review.locator(".meaning")).toContainText("代码审查");
    await review.getByRole("button", { name: "已加入", exact: true }).click();
    await expect(review.locator(".bookmark")).toHaveAttribute("aria-pressed", "false");
    await readChoice("removed", notebookChoice, "continuous integration");
    assert.deepEqual((await readBook()).entries, originalBook);
    assert.equal(providerRequests.length - requests, 5);
    report("Notebook priority persists and uses one slot with the current sentence. Turning it off or deleting the word restores the default, with one request per page");
  }
  // Model the popup's destruction by closing its actual Chromium page while
  // the mocked permission promise is unresolved. The real worker/content bundles
  // must finish from onAdded, without any permission callback from that page.
  await context.route("https://launcher.fixture.invalid/**", route => route.fulfill({ contentType: "text/html", body: html }));
  await context.exposeBinding("__hasHostAccess", (_source, options) => hasHostAccess(options));
  await context.exposeBinding("__launcherPermissionPrompt", (_source, details) => {
    assert.deepEqual(details.origins, ["https://*/*"]);
    assert.equal(details.userActivation, true);
    permissionPromptCalls++;
    return new Promise(() => {}); // Never resolve into the destroyed popup.
  });
  launcherPage = await context.newPage();
  await launcherPage.goto("https://launcher.fixture.invalid/article");
  const popup = await context.newPage();
  await popup.addInitScript(() => {
    chrome.tabs = {
      query: async () => [{ id: 7, url: "https://launcher.fixture.invalid/article", title: "One-click launcher regression" }],
      sendMessage: async () => ({ ok: true, data: { phase: "original", hasResult: false } }),
    };
    chrome.permissions = {
      contains: options => window.__hasHostAccess(options),
      request: options => window.__launcherPermissionPrompt({ ...options, userActivation: navigator.userActivation.isActive }),
    };
  });
  await popup.goto("https://popup.fixture.invalid/popup.html");
  await sendData({type:"ww:preferences:set", sourceLanguage:"de", targetLanguage:"zh-CN"});
  const germanSender = pageSender(fixtureUrl + "/de");
  const germanJob = await sendData({type:"ww:job:start", sourceLanguage:"de", targetLanguage:"zh-CN", retention:"medium",
    input:{title:"Deutsch", sourceUrl:germanSender.url, blocks:[{id:"b0",markdown:germanSource}]}}, germanSender);
  const german = await jobDone(germanJob.id, germanSender);
  assert.equal(german.status, "succeeded");
  const beforeManage = providerRequests.length;
  const germanWords = german.article.version.occurrences;
  assert.ok(germanWords.length > 0);
  for (const word of germanWords)
    await sendData({type:"ww:notebook:set",saved:true,jobId:germanJob.id,occurrenceId:word.id,vocabularyId:word.vocabularyId},germanSender);
  const germanMarks = await sendData({type:"ww:notebook:marks",jobIds:[germanJob.id]},germanSender);
  assert.deepEqual([...germanMarks].sort(), [...germanWords].map((word) => JSON.stringify([word.id,word.vocabularyId])).sort());
  report("Saved German cards can be highlighted in the German job without a new translation");
  await sendData({type:"ww:preferences:set", sourceLanguage:"en", targetLanguage:"zh-CN"});
  const bookRows = (await readBook()).entries;
  const [book] = await Promise.all([context.waitForEvent("page"),popup.locator(".notebook-link").click()]);
  await book.waitForURL("https://popup.fixture.invalid/notebook.html");
  await book.setViewportSize({width:1150,height:840});
  await expect(book.locator("#entries article")).toHaveCount(bookRows.length);
  await expect(book.locator("#entries")).toContainText("Datenverarbeitung");
  await expect(book.locator("#entries")).toContainText("agentic workflows");
  const webVocabulary = "https://weavie.netlify.app/vocabulary";
  const webVisits = [];
  await context.route(webVocabulary, (route) => {
    const request = route.request();
    webVisits.push([request.url(), request.method(), request.headers().referer, request.postData()]);
    return route.fulfill({ contentType: "text/html", body: "<title>Web vocabulary</title>" });
  });
  await expect(book.locator(".web-guide")).toContainText("仅保存在本机");
  for (const [source, label] of [[popup, "网页单词库"], [book, "打开网页单词库"]]) {
    const link = source.getByRole("link", { name: label, exact: true });
    await expect(link).toHaveAttribute("href", webVocabulary);
    const [target] = await Promise.all([context.waitForEvent("page"), link.click()]);
    await target.waitForURL(webVocabulary);
    assert.equal(await target.evaluate(() => window.opener === null), true);
    await target.close();
  }
  assert.deepEqual(webVisits, Array(2).fill([webVocabulary, "GET", undefined, null]));
  assert.deepEqual((await readBook()).entries, bookRows);
  assert.equal(providerRequests.length, beforeManage);
  report("Popup and notebook open only the web vocabulary URL in a separate tab without sending words or a referrer");
  await book.screenshot({path:path.join(results,"notebook.png"),fullPage:true});
  assert.equal(manifest.externally_connectable, undefined);
  await expect(book.locator("#transfer, #transfer-dialog, #pair-code, #confirm-sync")).toHaveCount(0);
  assert.equal(await book.evaluate(() => window.__notebookBridge.listeners.length), 0);
  assert.deepEqual(await notebookNavigations(book), []);
  const denied = await worker.send({type:"ww:notebook:merge", entries:bookRows},pageSender(webVocabulary));
  assert.equal(denied.status, 403);
  report("Local-only ZIP has no pairing UI or external listener and rejects a web-page merge");
  assert.deepEqual((await readBook()).entries, bookRows);
  assert.equal(providerRequests.length, beforeManage);
  await book.locator('[data-language="de"]').click();
  await expect(book.locator("#entries article")).toHaveCount(german.article.version.occurrences.length);
  await book.locator("#search").fill("数据处理");
  await expect(book.locator("#entries article")).toHaveCount(1);
  const [download] = await Promise.all([book.waitForEvent("download"),book.locator("#export").click()]);
  const exported = JSON.parse(await readFile(await download.path(),"utf8"));
  assert.equal(exported.version,1); assert.equal(exported.entries.length,bookRows.length);
  assert.ok(!JSON.stringify(exported).includes(fixtureUrl));
  await book.locator("#entries article button").click();
  await book.locator("#cancel-remove").click();
  assert.equal((await readBook()).entries.length,bookRows.length);
  await book.locator("#entries article button").click();
  await book.locator("#confirm-remove").click();
  await expect(book.locator("#entries article")).toHaveCount(0);
  await book.locator("#reset").click();
  await expect(book.locator("#entries article")).toHaveCount(bookRows.length-1);
  await book.emulateMedia({colorScheme:"dark"});
  await book.setViewportSize({width:350,height:775});
  assert.equal(await book.evaluate(()=>document.documentElement.scrollWidth),350);
  await expect(book.locator("html")).toHaveAttribute("data-ww-scheme", "dark");
  await book.screenshot({path:path.join(results,"notebook-mobile.png"),fullPage:true, animations: "disabled"});
  // Remove the remaining entries and prove the exported file alone restores the book.
  for (const row of (await readBook()).entries) await sendData({ type:"ww:notebook:remove", id:row.id },bookSender);
  await book.reload();
  await expect(book.locator("#empty")).toBeVisible();
  await book.locator("#notebook-file").setInputFiles({name:download.suggestedFilename(),mimeType:"application/json",buffer:await readFile(await download.path())});
  await book.locator("#confirm-file").click();
  await expect(book.locator("#notebook-file-dialog")).toContainText("已新增 " + bookRows.length + " 条");
  await book.locator("#close-file").click();
  const byId = rows => [...rows].sort((a,b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId((await readBook()).entries),byId(bookRows));
  report("The exported JSON alone restores all English and German entries to an empty local notebook");
  await sendData({ type:"ww:notebook:remove", id:bookRows[0].id },bookSender);
  const beforeImport = (await readBook()).entries;
  const file = {
    name: "wordweave-local-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      version: 1,
      entries: [exported.entries[0], beforeImport[0], { ...beforeImport[0], language: "xx" }],
    })),
  };
  const pick = () => book.locator("#notebook-file").setInputFiles(file);
  const filePreview = book.locator("#notebook-file-dialog");
  await pick();
  await expect(filePreview).toContainText("重复 1 条，格式无效 1 条");
  await book.locator("#cancel-file").click();
  assert.deepEqual((await readBook()).entries, beforeImport);
  await pick();
  await book.locator("#confirm-file").click();
  await expect(filePreview).toContainText("已新增 1 条");
  const restored = (await readBook()).entries;
  assert.equal(restored.length, bookRows.length);
  assert.deepEqual(restored.find(r => r.id === beforeImport[0].id), beforeImport[0]);
  await book.locator("#close-file").click();
  await pick();
  await expect(filePreview).toHaveCount(1);
  await expect(filePreview).toContainText("没有可新增的生词");
  assert.deepEqual((await readBook()).entries, restored);
  await book.locator("#close-file").click();
  report("Notebook JSON preview skips malformed and existing entries, cancellation is read-only and re-import adds nothing");
  const legacy = {
    id: "a".repeat(32), language: "en", form: "price increase", lemma: "price decrease",
    partOfSpeech: "phrase", meaning: "价格上涨", sentence: "The price increase shocked consumers.", savedAt: 12345,
  };
  await book.locator("#notebook-file").setInputFiles({
    name: "legacy.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({version: 1, entries: [legacy]})),
  });
  await expect(filePreview.locator("strong")).toHaveText(legacy.form);
  await book.locator("#confirm-file").click();
  await expect(filePreview).toContainText("已新增 1 条");
  await book.locator("#close-file").click();
  await book.reload();
  const oldCard = book.locator("#entries article").filter({hasText: legacy.meaning});
  await expect(oldCard.locator("h2")).toHaveText(legacy.form);
  await expect(oldCard.locator("mark")).toHaveText(legacy.form);
  await expect(oldCard).not.toContainText(legacy.lemma);
  const savedLegacy = (await readBook()).entries.find(row => row.form === legacy.form);
  assert.equal(savedLegacy.lemma, legacy.lemma, "Display must not rewrite the v1 dictionary key");
  assert.equal(savedLegacy.savedAt, legacy.savedAt);
  await oldCard.getByRole("button", {name: "移除 " + legacy.form, exact: true}).click();
  await expect(book.locator("#remove-text")).toContainText(legacy.form);
  await book.locator("#confirm-remove").click();
  await expect(oldCard).toHaveCount(0);
  assert.deepEqual((await readBook()).entries, restored);
  report("Legacy JSON preview, saved headings and removal use the original expression without re-keying the notebook");
  await book.setViewportSize({width:1150,height:840});
  await mountPairingFixture(book, restored);
  await verifyNotebookTransfer(book, restored, webVocabulary);
  await verifyNotebookSync(book, webVocabulary, bookSender, readBook);
  await book.close();
  assert.equal(providerRequests.length,beforeManage);
  report("Notebook opens from popup, filters English and German, exports all rows, cancels and confirms removal with no provider call");
  const beforeGrant = providerRequests.length;
  await popup.locator("#floating-enabled").check();
  await until(() => sessionStore["wordweave.launcher.pending"], "launcher intent persisted before popup destruction");
  await expect(launcherPage.locator(".launcher-button")).toHaveCount(0);
  assert.notEqual(store["wordweave.launcher.enabled"], true);
  await popup.close();
  worker.grantPageAccess();
  await expect(launcherPage.locator(".launcher-button")).toBeVisible();
  await expect(launcherPage.locator(".panel")).toBeHidden();
  assert.equal((await sendData({ type: "ww:launcher:get" })).enabled, true);
  assert.equal(permissionPromptCalls, 1);
  assert.equal(providerRequests.length, beforeGrant);
  await launcherPage.screenshot({ path: path.join(results, "launcher-after-permission.png") });
  const injectionsBeforeAppearance = launcherInjections;
  await sendData({ type: "ww:appearance:set", patch: { theme: "mist", mode: "light" } });
  await expect(launcherPage.locator(".launcher-button")).toHaveCSS("background-color", "rgb(168, 204, 248)");
  await expect(launcherPage.locator(".panel")).toBeHidden();
  assert.equal(launcherInjections, injectionsBeforeAppearance);
  assert.equal(permissionPromptCalls, 1);
  assert.equal(providerRequests.length, beforeGrant);
  report("The floating button follows a theme change without a new permission, injection or translation");
  await sendData({ type: "ww:launcher:set", enabled: false });
  await expect(launcherPage.locator(".launcher")).toBeHidden();
  assert.equal(providerRequests.length, beforeGrant);
  report("One checkbox click persists opt-in; after destroying the popup, a grant event makes the floating button visible on the original page without any callback, second click, or translation request");
  worker.revokePageAccess();
  let aiPermissionPrompts = 0, deniedPrompts = 0;
  await context.exposeBinding("__aiPermissionPrompt", (_source, details) => {
    assert.equal(details.userActivation, true);
    if (details.origins[0] === "https://api.openai.com/*") {
      deniedPrompts++;
      return false;
    }
    assert.deepEqual(details.origins, ["https://api.deepseek.com/*"]);
    if (aiGrantedOrigins.has(details.origins[0])) return true;
    aiPermissionPrompts++;
    return new Promise(() => {});
  });
  async function aiSettingsPopup() {
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__popupMessages = [];
      window.__saveSignals = [];
      window.__popupActions = [];
      window.addEventListener("message", event => window.__popupMessages.push(event.data));
      window.addEventListener("ww-ai-saved", event => window.__saveSignals.push(event.detail ?? null), true);
      chrome.scripting = { executeScript: async () => { window.__popupActions.push("inject"); return []; } };
      chrome.tabs = {
        query: async () => [{ id: 7, url: "https://launcher.fixture.invalid/article", title: "AI permission regression" }],
        sendMessage: async (_id, message) => {
          if (message.type !== "ww:page-state") window.__popupActions.push(message.type);
          return { ok: true, data: { phase: "original", hasResult: false } };
        },
      };
      chrome.permissions = {
        contains: options => window.__hasHostAccess(options),
        request: options => window.__aiPermissionPrompt({ ...options, userActivation: navigator.userActivation.isActive }),
      };
    });
    await page.goto("https://popup.fixture.invalid/popup.html");
    await expect(page.locator("#floating-enabled")).toBeEnabled();
    return page;
  }
  // The earlier localhost fixture retained its session key in free mode.
  // Reusing the same target must not open settings or probe the provider.
  const localPopup = await aiSettingsPopup();
  const beforeProbe = providerRequests.length;
  await expect(localPopup.locator("#translation-service")).toHaveValue("free");
  await localPopup.locator("#translation-service").selectOption("custom");
  await expect(localPopup.locator("#mode-badge")).toHaveText("AI 翻译");
  await expect(localPopup.locator("#settings-view")).toBeHidden();
  await localPopup.locator("#settings").click();
  const localSettings = localPopup.frameLocator("#settings-frame");
  await expect(localSettings.locator("#ai-provider")).toHaveValue("custom");
  await expect(localSettings.locator("#key-state")).toBeVisible();
  await expect(localSettings.locator("#key-state")).toContainText("Key 已配置");
  assert.equal(providerRequests.length, beforeProbe);
  await localSettings.locator("#test").click();
  await expect(localSettings.locator("#status")).toContainText("连接成功");
  assert.deepEqual(providerRequests.slice(beforeProbe), [{ origin: providerUrl, pathname: "/v1/models", hasAuthorization: true }]);
  await localPopup.close();
  report("Switching from free to the saved endpoint reuses its session key. Only an explicit connection test lists models on the local fixture");

  // The real options iframe hands the credential to the worker before Chrome
  // can destroy the popup. Only the permission event will complete this save.
  await sendData({ type: "ww:key:clear" });
  const requestsBeforeSave = providerRequests.length;
  const keyPopup = await aiSettingsPopup();
  await keyPopup.locator("#translation-service").selectOption("deepseek");
  const settings = keyPopup.frameLocator("#settings-frame");
  await expect(settings.locator("#ai-provider")).toHaveValue("deepseek");
  await expect(settings.locator("#ai-base-url")).toHaveValue("https://api.deepseek.com/v1");
  await expect(settings.locator("#ai-model")).toHaveValue("");
  await settings.locator("#ai-key").fill(secret);
  await expect(settings.locator("#test:visible:enabled")).toHaveCount(0);
  await settings.locator("#save").click();
  await until(() => sessionStore["wordweave.ai.pending"], "AI settings handed to worker before popup destruction");
  await until(() => aiPermissionPrompts === 1, "DeepSeek permission request started from the save gesture");
  await expect(settings.locator("#ai-key")).toHaveValue("");
  assert.equal(sessionStore["wordweave.ai.session"], undefined);
  assert.ok(!JSON.stringify(store).includes(secret));
  await keyPopup.close();
  worker.grantAiAccess("https://api.deepseek.com/*");
  await until(() => sessionStore["wordweave.ai.session"]?.aiApiKey === secret && !sessionStore["wordweave.ai.pending"], "AI grant completes without a popup callback or config read");
  const reopened = await aiSettingsPopup();
  await expect(reopened.locator("#mode-badge")).toHaveText("AI 翻译");
  await expect(reopened.locator("#translation-service")).toHaveValue("deepseek");
  await reopened.locator("#settings").click();
  const reopenedSettings = reopened.frameLocator("#settings-frame");
  await expect(reopenedSettings.locator("#ai-provider")).toHaveValue("deepseek");
  await expect(reopenedSettings.locator("#key-state")).toBeVisible();
  await expect(reopenedSettings.locator("#key-state")).toContainText("Key 已配置");
  await expect(reopenedSettings.locator("#test")).toBeVisible();
  await expect(reopenedSettings.locator("#test")).toBeEnabled();
  await expect(reopenedSettings.locator("#ai-key")).toHaveValue("");
  await expect(reopenedSettings.locator("#ai-key")).toBeHidden();
  await reopened.screenshot({ path: path.join(results, "ai-after-permission.png"), fullPage: true });
  assert.equal(aiPermissionPrompts, 1);
  assert.equal(pageMessages.filter(message => message.type === "ww:config:prepare").length, 1);
  assert.equal(providerRequests.length, requestsBeforeSave);
  assert.ok(!JSON.stringify(store).includes(secret));
  await reopened.close();
  report("AI key entered once survives popup destruction: the permission event saves it in trusted session storage, reopening shows configured with an empty hidden input, and saving makes zero provider requests");

  // A browser restart drops session storage but retains preferences and host
  // grants. The main translation button must offer key entry before injection.
  worker.close();
  for (const key of Object.keys(sessionStore)) delete sessionStore[key];
  store = JSON.parse(await readFile(storageFile, "utf8"));
  worker = createWorker();
  const restarted = await aiSettingsPopup();
  await expect(restarted.locator("#translation-service")).toHaveValue("deepseek");
  await expect(restarted.locator("#convert-article")).toContainText("补填 Key");
  await restarted.locator("#convert-article").click();
  const resumed = restarted.frameLocator("#settings-frame");
  await expect(resumed.locator("#ai-provider")).toHaveValue("deepseek");
  await expect(resumed.locator("#ai-key")).toBeVisible();
  await expect(resumed.locator("#ai-key")).toHaveValue("");
  await expect(resumed.locator("#key-state")).toBeHidden();
  await expect(resumed.locator("#test:visible:enabled")).toHaveCount(0);
  await resumed.locator("#ai-provider").selectOption("openai");
  await resumed.locator("#ai-key").fill(secret);
  await resumed.locator("#save").click();
  await expect(resumed.locator("#status.error")).toBeVisible();
  await expect(resumed.locator("#save")).toBeEnabled();
  await expect(restarted.locator("#settings-view")).toBeVisible();
  assert.equal(deniedPrompts, 1);
  assert.equal(sessionStore["wordweave.ai.pending"], undefined);
  assert.equal(sessionStore["wordweave.ai.session"], undefined);
  assert.equal((await sendData({ type: "ww:config:get" })).aiProvider, "deepseek");

  await resumed.locator("#ai-provider").selectOption("deepseek");
  await expect(resumed.locator("#ai-key")).toHaveValue("");
  await resumed.locator("#ai-key").fill(secret);
  await resumed.locator("#save").click();
  await expect(restarted.locator("#translation-view")).toBeVisible();
  await expect(restarted.locator("#settings-view")).toBeHidden();
  await expect(restarted.locator("#status")).toContainText("已保存");
  await expect(restarted.locator("#convert-article")).not.toContainText("补填 Key");
  await expect(restarted.locator("#translation-service")).toHaveValue("deepseek");
  assert.equal(aiPermissionPrompts, 1);
  assert.equal(sessionStore["wordweave.ai.pending"], undefined);
  assert.ok(sessionStore["wordweave.ai.session"]?.aiApiKey === secret);
  assert.equal((await sendData({ type: "ww:config:get" })).hasApiKey, true);
  assert.deepEqual(await restarted.evaluate(() => window.__saveSignals), [null], "Saving should notify the parent once with no payload");
  assert.ok(!JSON.stringify(await restarted.evaluate(() => window.__popupMessages)).includes(secret), "Iframe sent the key to its parent");
  assert.deepEqual(await restarted.evaluate(() => window.__popupActions), []);
  assert.equal(providerRequests.length, requestsBeforeSave);
  assert.ok(!JSON.stringify(store).includes(secret));
  await restarted.close();
  report("After a browser restart the main action opens key entry. Denial leaves settings editable; saving to an already granted host returns to the popup without exposing the key, injecting scripts or contacting a provider");

  worker.revokeAiAccess("https://api.deepseek.com/*");
  const revoked = await aiSettingsPopup();
  await expect(revoked.locator("#convert-article")).toContainText("重新授权");
  await revoked.locator("#convert-article").click();
  const revokedKeyState = revoked.frameLocator("#settings-frame").locator("#key-state");
  await expect(revokedKeyState).toBeVisible();
  await expect(revokedKeyState).toContainText("Key 已配置");
  assert.deepEqual(await revoked.evaluate(() => window.__popupActions), []);
  assert.equal(providerRequests.length, requestsBeforeSave);
  await revoked.close();
  report("Revoking host permission keeps the session key and routes the main action to reauthorization before any translation");
  assert.ok(!JSON.stringify(store["wordweave.translation.cache"]).includes(secret)); assert.deepEqual(mockErrors, []); assert.deepEqual(unexpectedRequests, []); assert.ok(accessLevels.length >= 2);
  assert.ok(providerRequests.every((request) => request.origin === "https://translate.googleapis.com" || request.origin === providerUrl || request.origin + request.pathname === xArticle.endpoint));
  const summary = {
    status: "passed", mode, checks, googleRequests, aiRequests, modelsRequests, websiteRequests: 0, databaseRequired: false, apiKeyRequired: false,
    limitations: [
      "Distributed background runs in a Node VM with mocked Chrome runtime/storage/permissions. Persistence/restart uses a temporary JSON file.",
      "Distributed content runs in ordinary Chromium through an explicit message bridge. MV3 installation/suspension, activeTab, native popup and permission dialogs are not verified.",
      "Google and AI responses come only from owned localhost HTTP fixtures; no paid requests occur. This does not measure real provider availability or translation quality.",
    ],
  };
  await writeFile(path.join(results, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`\nLocal plugin harness passed (${checks.length} checks). Results/limitations: test-results/extension/summary.json`);
} catch (error) {
  console.error(clean(error.stack ?? error)); if (mockErrors.length) console.error(mockErrors.join("\n"));
  await writeFile(path.join(results, "summary.json"), JSON.stringify({ status: "failed", mode, checks, error: clean(error.message), googleRequests, aiRequests, mockErrors, unexpectedRequests }, null, 2) + "\n").catch(() => {});
  process.exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {}); if (browser) await browser.close().catch(() => {});
  for (const item of workers) item.close();
  for (const server of [providerServer, fixtureServer]) if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
  if (temporary) await rm(temporary, { recursive: true, force: true });
}
