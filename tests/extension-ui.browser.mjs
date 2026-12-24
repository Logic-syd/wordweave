/**
 * Browser UI checks using real compiled extension scripts and ExtensionSetup.
 * chrome.* is an explicit in-page test bridge. No extension is installed, no
 * administrator policy is bypassed, and no provider/backend request is sent.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { chromium, expect } from "@playwright/test";
import { uiName } from "./ui-name.mjs";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const testFilter = process.argv.find((argument) => argument.startsWith("--match="))?.slice("--match=".length);
const temporary = await mkdtemp(join(tmpdir(), "wordweave-extension-ui-"));
const screenshots = join(repository, "test-results", "extension-ui");
const defaults = {
  translationMode: "free",
  aiProvider: "",
  aiBaseUrl: "",
  aiApiKey: "",
  aiModel: "",
  serverUrl: "",
  accessToken: "",
  retention: "medium",
  glossMode: "first",
};
// Legacy data is a sentinel only: the new popup/settings must leave it untouched.
const fixtureLibrary = { version: 1, jobs: [{ id: "legacy-article" }], words: [{ id: "legacy-favorite", favorite: true }] };
const officialProviders = [
  ["openai", "https://api.openai.com", "https://platform.openai.com/api-keys"],
  ["anthropic", "https://api.anthropic.com", "https://platform.claude.com/keys/api-keys"],
  ["xai", "https://api.x.ai", "https://console.x.ai/"],
  ["deepseek", "https://api.deepseek.com", "https://platform.deepseek.com/api_keys"],
];

let browser;
let server;
let passed = 0;
const contexts = new Set();

try {
  await mkdir(screenshots, { recursive: true });
  const staticDirectory = join(temporary, "static");
  await cp(join(repository, "extension/static"), staticDirectory, { recursive: true });
  await build({
    absWorkingDir: repository,
    entryPoints: ["options", "popup", "appearance-info"].map((name) => join(repository, "extension/src", `${name}.ts`)),
    outdir: staticDirectory,
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "chrome116",
  });
  await build({
    absWorkingDir: repository,
    stdin: {
      resolveDir: repository,
      loader: "tsx",
      contents: `
        import { createElement } from "react";
        import { createRoot } from "react-dom/client";
        import ExtensionPage from "./src/app/extension/page";
        createRoot(document.getElementById("fixture-root")).render(
          createElement(ExtensionPage));
      `,
    },
    outfile: join(staticDirectory, "setup.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    define: { "process.env.NODE_ENV": '"development"' },
    // Standalone component fixture has no Next router; exercise links as anchors.
    plugins: [{
      name: "next-link-component-fixture",
      setup(bundler) {
        bundler.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link-fixture", namespace: "fixture" }));
        bundler.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: 'import { createElement } from "react"; export default function Link(props) { return createElement("a", props); }',
          resolveDir: repository,
          loader: "js",
        }));
      },
    }],
  });
  const globalsPath = join(repository, "src/app/globals.css");
  const globals = await postcss([tailwindcss()]).process(await readFile(globalsPath, "utf8"), { from: globalsPath });
  const setupCSS = globals.css + await readFile(join(staticDirectory, "setup.css"), "utf8");
  const setupHTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Extension setup fixture</title><link rel="stylesheet" href="/setup.css"></head><body><aside style="padding:10px 18px;background:#f5e5eb;color:#714253;font-size:12px">组件浏览器测试夹具 · 未安装扩展 · 未请求模型或翻译服务</aside><div id="fixture-root"></div><script src="/setup.js"></script></body></html>`;
  const contentTypes = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
  server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    try {
      if (pathname === "/setup.html") {
        response.writeHead(200, { "Content-Type": contentTypes[".html"] }).end(setupHTML);
        return;
      }
      if (pathname === "/setup.css") {
        response.writeHead(200, { "Content-Type": contentTypes[".css"] }).end(setupCSS);
        return;
      }
      const file = resolve(staticDirectory, `.${pathname}`);
      if (!file.startsWith(`${staticDirectory}/`)) throw new Error("Invalid fixture path");
      const content = await readFile(file);
      response.writeHead(200, {
        "Content-Type": contentTypes[extname(file)] || "application/octet-stream",
        "Content-Security-Policy": "script-src 'self'; object-src 'none'; base-uri 'none'",
      }).end(content);
    } catch {
      response.writeHead(404).end("Fixture asset not found");
    }
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
    headless: true,
  });

  async function fixture(path, { config = defaults, library = fixtureLibrary, grantPermission = true, permissionDelay = 0, viewport = { width: 1100, height: 900 }, deviceScaleFactor = 1 } = {}) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    contexts.add(context);
    const page = await context.newPage();
    const errors = [];
    const externalRequests = [];
    page.on("pageerror", (error) => { errors.push(error.message); console.error("UI fixture error:", error.message); });
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).origin !== baseURL) {
        externalRequests.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    await context.addInitScript(({ config, library, grantPermission, permissionDelay, baseURL }) => {
      // Only appearance survives a fixture reload. The popup and its settings
      // iframe share one simulated worker and receive the same local changes.
      const appearanceKey = "wordweave.appearance";
      const listeners = window.parent.__extensionStorageListeners ??= new Set();
      const state = window.__extensionUIFixture = window.parent !== window ? window.parent.__extensionUIFixture : {
        config,
        library,
        appearance: JSON.parse(sessionStorage.getItem(appearanceKey)) ?? { theme: "sakura", mode: "system" },
        failAppearanceSave: false,
        messages: [],
        responses: [],
        popupMessages: [],
        savedNotifications: [],
        grantPermission,
        permissionRequests: [],
        optionsOpened: 0,
        injectedScripts: [],
        tabMessages: [],
        openedTabs: [],
        closed: 0,
        launcherEnabled: false,
        launcherPending: null,
        aiPending: null,
        pageState: { phase: "original", hasResult: false },
      };
      // The simulated worker receives the consented draft, but the popup may
      // only receive public configuration and a notification from the iframe.
      if (window.parent === window && location.pathname === "/popup.html") {
        window.addEventListener("message", (event) => state.popupMessages.push(event.data));
        window.addEventListener("ww-ai-saved", (event) => state.savedNotifications.push(event.detail ?? null), true);
      }
      function publicConfig() {
        const settings = { ...state.config, hasApiKey: !!state.config.aiApiKey };
        delete settings.aiApiKey;
        delete settings.accessToken;
        delete settings.serverUrl;
        return settings;
      }
      window.close = () => { state.closed++; };
      window.chrome = {
        runtime: {
          id: "fixture-extension-only",
          getURL: (file) => `${baseURL}/${file}`,
          openOptionsPage: async () => { state.optionsOpened++; },
          onMessage: { addListener: () => {}, removeListener: () => {} },
          sendMessage: async (message) => {
            state.messages.push(structuredClone(message));
            if (location.pathname === "/popup.html") state.popupMessages.push(structuredClone(message));
            let data;
            switch (message.type) {
              case "ww:appearance:get": data = state.appearance; break;
              case "ww:appearance:set": {
                if (state.failAppearanceSave) return { ok: false, error: "外观保存失败，请重试。" };
                const oldValue = state.appearance;
                data = state.appearance = { ...oldValue, ...message.patch };
                sessionStorage.setItem(appearanceKey, JSON.stringify(data));
                for (const listener of listeners)
                  listener(structuredClone({ [appearanceKey]: { oldValue, newValue: data } }), "local");
                break;
              }
              case "ww:config:get": data = publicConfig(); break;
              case "ww:launcher:get": data = { enabled: state.launcherEnabled }; break;
              case "ww:launcher:set": state.launcherEnabled = message.enabled; data = { enabled: message.enabled }; break;
              case "ww:launcher:prepare": state.launcherPending = message; data = { enabled: false }; break;
              case "ww:launcher:permission":
                if (state.launcherPending?.requestId === message.requestId) {
                  state.launcherEnabled = message.granted;
                  state.launcherPending = null;
                }
                data = { enabled: state.launcherEnabled }; break;
              case "ww:config:prepare": state.aiPending = structuredClone(message); data = publicConfig(); break;
              case "ww:config:permission":
                if (state.aiPending?.requestId === message.requestId) {
                  if (message.granted) state.config = { ...state.config, ...state.aiPending.config, accessToken: "" };
                  state.aiPending = null;
                }
                data = publicConfig(); break;
              case "ww:config:set":
                state.config = { ...state.config, ...message.config, accessToken: "" };
                data = publicConfig(); break;
              case "ww:key:clear":
                state.config.aiApiKey = ""; state.config.accessToken = "";
                state.config.translationMode = "free";
                data = publicConfig(); break;
              case "ww:preferences:get": data = { retention: state.config.retention, glossMode: state.config.glossMode }; break;
              case "ww:preferences:set": {
                const preferences = { ...message };
                delete preferences.type;
                Object.assign(state.config, preferences);
                data = { retention: state.config.retention, glossMode: state.config.glossMode };
                break;
              }
              case "ww:models:list": data = { models: ["fixture-model"] }; break;
              case "ww:status": data = { ok: true, translationMode: state.config.translationMode, localOnly: true, modelConfigured: true }; break;
              case "ww:cache:clear": data = { ok: true }; break;
              default: return { ok: false, error: `Unsupported UI fixture message: ${message.type}` };
            }
            state.responses.push(structuredClone(data));
            return { ok: true, data: structuredClone(data) };
          },
        },
        permissions: {
          request: (options) => {
            state.permissionRequests.push({ ...options, gestureTurn: Boolean(window.event?.isTrusted && ["click", "submit", "change"].includes(window.event.type)), userActivation: navigator.userActivation.isActive });
            if (state.grantPermission === null) {
              return new Promise((resolvePermission) => {
                window.parent.__resolvePermission = (granted) => {
                  state.grantPermission = granted;
                  resolvePermission(granted);
                };
              });
            }
            return new Promise((resolvePermission) => setTimeout(() => resolvePermission(state.grantPermission), permissionDelay));
          },
          contains: async () => state.grantPermission === true,
        },
        tabs: {
          query: async () => [{ id: 42, title: "React state updates · fixture", url: "https://article.fixture.invalid/react" }],
          sendMessage: async (tabId, message) => {
            state.tabMessages.push({ tabId, message });
            if (["ww:open", "ww:show-translation"].includes(message.type)) state.pageState = { phase: "translated", hasResult: true };
            if (message.type === "ww:restore") state.pageState = { phase: "original", hasResult: true };
            return { ok: true, data: state.pageState };
          },
          create: async (options) => { state.openedTabs.push(options); return { id: 43, ...options }; },
        },
        scripting: {
          executeScript: async (options) => { state.injectedScripts.push(options); return []; },
        },
        storage: {
          onChanged: {
            addListener(listener) {
              listeners.add(listener);
              window.addEventListener("pagehide", () => listeners.delete(listener), { once: true });
            },
            removeListener: (listener) => listeners.delete(listener),
          },
          local: { get: async () => ({}), set: async () => {} },
        },
      };
    }, { config, library, grantPermission, permissionDelay, baseURL });
    await page.goto(baseURL + path);
    return { page, errors, externalRequests };
  }

  async function check(name, action) {
    if (testFilter && !new RegExp(testFilter, "i").test(name)) return;
    const before = new Set(contexts);
    await action();
    for (const context of contexts) {
      if (!before.has(context)) {
        await context.close();
        contexts.delete(context);
      }
    }
    passed++;
    console.log(`✓ ${name}`);
  }

  await check("free translation is the default and saves without a website, invitation, API key, or host-permission prompt", async () => {
    const { page, errors, externalRequests } = await fixture("/options.html");
    await expect(page.locator('input[name="translation-mode"][value="free"]')).toBeChecked();
    await expect(page.locator("#ai-settings")).toBeHidden();
    await expect(page.locator("#test")).toBeHidden();
    await expect(page.locator("#server-url, #access-token")).toHaveCount(0);
    await expect(page.locator("#save")).toBeEnabled();
    await page.locator("#save").click();
    await expect(page.locator("#status")).toContainText("已保存");
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.translationMode, "free");
    assert.equal(state.config.aiApiKey, "");
    assert.equal(state.config.accessToken, "");
    assert.equal(state.permissionRequests.length, 0);
    assert.equal(state.messages.filter((message) => message.type === "ww:config:set").length, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await page.screenshot({ path: join(screenshots, "options-free-mobile.png"), fullPage: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("AI key entry is optional, advanced settings start collapsed, and saving requests only the chosen host during a user gesture", async () => {
    const { page, errors, externalRequests } = await fixture("/options.html");
    await expect(page.locator("#save")).toBeEnabled();
    await page.locator('input[name="translation-mode"][value="ai"]').check();
    await expect(page.locator("#ai-key:visible:enabled, #test:visible:enabled")).toHaveCount(0);
    await expect(page.locator("#ai-base-url")).toBeHidden();
    await expect(page.locator("#ai-model")).toBeHidden();
    await expect(page.locator("#ai-provider")).toHaveValue("");
    await expect(page.locator("#get-key")).toBeHidden();
    await expect(page.locator("#get-key")).not.toHaveAttribute("href");
    await page.locator("#ai-provider").selectOption("custom");
    await expect(page.locator("#ai-key")).toBeVisible();
    await expect(page.locator("#ai-key")).toHaveAttribute("type", "password");
    await page.locator("#ai-base-url").fill("http://localhost:43210/custom/v1/");
    await page.locator("#ai-key").fill("fixture-only-api-key");
    await page.locator("#ai-model").fill("fixture-model");
    await expect(page.locator("#test:visible:enabled")).toHaveCount(0);
    await page.locator("#save").click();
    await expect(page.locator("#status")).toContainText("已保存");
    let state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.translationMode, "ai");
    assert.equal(state.config.aiBaseUrl, "http://localhost:43210/custom/v1");
    assert.equal(state.config.aiModel, "fixture-model");
    assert.deepEqual(state.permissionRequests, [{ origins: ["http://localhost/*"], gestureTurn: true, userActivation: true }]);
    assert.equal(state.messages.filter((message) => message.type === "ww:models:list").length, 0);
    await expect(page.locator("#test")).toBeEnabled();
    await page.locator("#test").click();
    await expect(page.locator("#status")).toContainText("连接成功");
    state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.messages.filter((message) => message.type === "ww:models:list").length, 1);
    await expect(page.locator("#model-list option")).toHaveAttribute("value", "fixture-model");
    await page.screenshot({ path: join(screenshots, "options-ai.png"), fullPage: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("official provider selection discloses the destination and session storage before saving, and never carries a key to another destination", async () => {
    const { page, errors, externalRequests } = await fixture("/options.html");
    await expect(page.locator("#save")).toBeEnabled();
    await page.locator('input[name="translation-mode"][value="ai"]').check();
    for (const [provider, origin] of officialProviders) {
      await page.locator("#ai-provider").selectOption(provider);
      await expect(page.locator("#credential-privacy")).toBeVisible();
      await expect(page.locator("#credential-privacy")).toContainText("不会上传到语境服务器");
      await expect(page.locator("#credential-privacy")).toContainText("本次浏览器会话");
      await expect(page.getByLabel("AI 服务商", { exact: true })).toBeVisible();
      await expect(page.locator("#base-address-preview")).toHaveText(`${origin}/v1`);
      await expect(page.locator("#ai-base-url")).toBeHidden();
      await expect(page.locator("#ai-base-url")).toHaveValue(`${origin}/v1`);
      await expect(page.locator("#ai-base-url")).toHaveAttribute("readonly", "");
      await expect(page.locator("#ai-destination")).toContainText(origin);
      await expect(page.locator("#ai-key")).toHaveValue("");
      await expect(page.locator("#ai-model")).toHaveValue("");
      await page.locator("#ai-key").fill(`fixture-only-${provider}-key`);
      await expect(page.locator("#test:visible:enabled")).toHaveCount(0);
      if (provider === "openai") {
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: join(screenshots, "options-provider-mobile.png"), fullPage: true });
      }
      await page.locator("#save").click();
      await expect(page.locator("#status")).toContainText("已保存到本次浏览器会话");
      const state = await page.evaluate(() => window.__extensionUIFixture);
      assert.equal(state.config.aiProvider, provider);
      assert.equal(state.config.aiBaseUrl, `${origin}/v1`);
      assert.deepEqual(state.permissionRequests.at(-1).origins, [`${origin}/*`]);
      assert.equal(state.messages.filter((message) => message.type === "ww:models:list").length, 0);
    }
    await page.locator("#ai-provider").selectOption("custom");
    await expect(page.locator("#base-address-preview")).toBeHidden();
    await expect(page.locator("#get-key")).toBeHidden();
    await expect(page.locator("#get-key")).not.toHaveAttribute("href");
    await expect(page.locator("#ai-base-url")).toBeVisible();
    await expect(page.locator("#ai-base-url")).not.toHaveAttribute("readonly", "");
    await page.locator("#ai-base-url").fill("https://fixture.example/v1");
    await page.locator("#ai-key").fill("fixture-custom-key");
    await page.locator("#ai-model").fill("fixture-model");
    await page.locator("#ai-base-url").fill("https://different.example/v1");
    await expect(page.locator("#ai-key")).toHaveValue("");
    await expect(page.locator("#ai-model")).toHaveValue("");
    await expect(page.locator("#ai-destination")).toContainText("https://different.example");
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("base URL presets restore saved custom addresses, show manual entry only for other addresses, and make no requests on selection", async () => {
    const config = { ...defaults, translationMode: "ai", aiProvider: "custom", aiBaseUrl: "https://saved.example/v1", aiApiKey: "fixture-saved-session-key" };
    const { page, errors, externalRequests } = await fixture("/options.html?popup=ai", { config, viewport: { width: 390, height: 844 } });
    await expect(page.getByLabel("AI 服务商", { exact: true })).toBeVisible();
    await expect(page.locator("#ai-base-url")).toBeVisible();
    await expect(page.locator("#ai-base-url")).toHaveValue(config.aiBaseUrl);
    await expect(page.locator("#ai-key")).toBeHidden();
    await page.locator("#ai-provider").selectOption("deepseek");
    await expect(page.locator("#base-address-preview")).toHaveText("https://api.deepseek.com/v1");
    await expect(page.locator("#ai-base-url")).toBeHidden();
    await expect(page.locator("#ai-key")).toBeVisible();
    await expect(page.locator("#ai-key")).toHaveValue("");
    await expect(page.locator("#ai-destination")).toContainText("https://api.deepseek.com");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(screenshots, "options-url-presets-mobile.png"), fullPage: true });
    await page.locator("#ai-provider").selectOption("custom");
    await expect(page.locator("#base-address-preview")).toBeHidden();
    await expect(page.locator("#ai-base-url")).toBeVisible();
    await expect(page.locator("#ai-base-url")).toHaveValue("");
    await page.locator("#ai-base-url").fill("https://different.example/api/v1");
    await expect(page.locator("#ai-destination")).toContainText("https://different.example");
    await expect(page.locator("#ai-key")).toHaveValue("");
    await page.screenshot({ path: join(screenshots, "options-url-custom-mobile.png"), fullPage: true });
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.aiBaseUrl, config.aiBaseUrl, "Selection alone must not save a new endpoint");
    assert.equal(state.permissionRequests.length, 0);
    assert.equal(state.messages.filter(message => ["ww:config:prepare", "ww:config:set", "ww:models:list"].includes(message.type)).length, 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("pending AI permission locks configuration and prevents duplicate saves", async () => {
    const { page, errors } = await fixture("/options.html", { permissionDelay: 800 });
    await expect(page.locator("#save")).toBeEnabled();
    await page.locator('input[name="translation-mode"][value="ai"]').check();
    await page.locator("#ai-provider").selectOption("anthropic");
    await page.locator("#ai-key").fill("fixture-claude-key");
    await page.locator("#save").click();
    await expect(page.locator("#ai-provider")).toBeDisabled();
    await expect(page.locator("#ai-key")).toBeDisabled();
    await page.evaluate(() => document.querySelector("#config-form").requestSubmit());
    await expect(page.locator("#status")).toContainText("已保存");
    await expect(page.locator("#ai-provider")).toBeEnabled();
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.permissionRequests.length, 1);
    assert.equal(state.messages.filter((message) => message.type === "ww:config:prepare").length, 1);
    assert.equal(state.aiPending, null);
    assert.equal(state.config.aiProvider, "anthropic");
    assert.deepEqual(errors, []);
  });

  await check("saved keys can be removed after confirmation without deleting local articles or making network requests", async () => {
    const { page, errors, externalRequests } = await fixture("/options.html", { config: {
      ...defaults, translationMode: "ai", aiApiKey: "fixture-only-saved-key", accessToken: "fixture-old-owner-token",
    } });
    await expect(page.locator("#forget-key")).toBeVisible();
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.locator("#forget-key").click();
    let state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.aiApiKey, "fixture-only-saved-key");
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#forget-key").click();
    await expect(page.locator("#status")).toContainText("已清除 Key");
    await expect(page.locator("#forget-key")).toBeHidden();
    await expect(page.locator('input[name="translation-mode"][value="free"]')).toBeChecked();
    state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.aiApiKey, "");
    assert.equal(state.config.accessToken, "");
    assert.deepEqual(state.library, fixtureLibrary);
    assert.deepEqual(state.permissionRequests, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("saved keys are never returned to settings or popup, and preferences need no key re-entry", async () => {
    const config = { ...defaults, translationMode: "ai", aiProvider: "deepseek", aiBaseUrl: "https://api.deepseek.com/v1", aiApiKey: "fixture-only-private-session-key" };
    const { page, errors, externalRequests } = await fixture("/options.html", { config });
    await expect(page.locator("#key-state")).toContainText("Key 已配置");
    await expect(page.locator("#ai-key")).toHaveValue("");
    await expect(page.locator("#ai-key")).toBeHidden();
    await expect(page.locator("#replace-key")).toBeVisible();
    await page.locator("#retention").selectOption("high");
    await page.locator("#save").click();
    await expect(page.locator("#status")).toContainText("已保存");
    let state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.aiApiKey, config.aiApiKey);
    assert.equal(state.config.retention, "high");
    assert.ok(!("aiApiKey" in state.messages.find((message) => message.type === "ww:config:prepare").config));
    assert.ok(!JSON.stringify(state.responses).includes(config.aiApiKey));
    assert.ok(!JSON.stringify(state.responses).includes('"aiApiKey"'));
    await page.locator("#replace-key").click();
    await expect(page.locator("#ai-key")).toBeVisible();
    await page.locator("#ai-key").fill("discarded-new-key");
    await page.locator("#cancel-key-edit").click();
    await expect(page.locator("#ai-key")).toHaveValue("");
    await page.locator("#replace-key").click();
    await page.locator("#ai-key").fill("replacement-private-session-key");
    await page.locator("#save").click();
    await expect(page.locator("#ai-key")).toHaveValue("");
    await expect(page.locator("#ai-key")).toBeHidden();
    state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.aiApiKey, "replacement-private-session-key");
    assert.ok(!JSON.stringify(state.responses).includes("replacement-private-session-key"));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(screenshots, "options-configured-key-mobile.png"), fullPage: true });
    const popup = await fixture("/popup.html", { config });
    await expect(popup.page.locator("#mode-badge")).toHaveText("AI 翻译");
    await popup.page.locator("#convert-article").click();
    await expect.poll(() => popup.page.evaluate(() => window.__extensionUIFixture.closed)).toBe(1);
    assert.ok(!JSON.stringify(await popup.page.evaluate(() => window.__extensionUIFixture.responses)).includes(config.aiApiKey));
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(popup.errors, []);
  });

  await check("settings clear translation cache only after explicit confirmation", async () => {
    const { page, errors } = await fixture("/options.html");
    await expect(page.locator("#save")).toBeEnabled();
    await expect(page.locator("#library")).toHaveCount(0);
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.locator("#clear-cache").click();
    assert.equal(await page.evaluate(() => window.__extensionUIFixture.messages.filter((message) => message.type === "ww:cache:clear").length), 0);
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear-cache").click();
    await expect(page.locator("#status")).toContainText("翻译缓存已清除");
    assert.equal(await page.evaluate(() => window.__extensionUIFixture.messages.filter((message) => message.type === "ww:cache:clear").length), 1);
    assert.deepEqual(errors, []);
  });

  await check("privacy is available in the packaged popup/settings without a website or account", async () => {
    for (const filename of ["popup.html", "options.html"]) {
      const { page } = await fixture(`/${filename}`);
      await expect(page.getByRole("link", { name: "隐私说明", exact: true })).toHaveAttribute("href", "privacy.html");
    }
    const { page, errors, externalRequests } = await fixture("/privacy.html");
    await expect(page.getByRole("heading", { name: "语境插件隐私说明", exact: true })).toBeVisible();
    await expect(page.getByText(/translate\.googleapis\.com/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("declining AI host access keeps the previous free configuration", async () => {
    const { page, errors } = await fixture("/options.html", { grantPermission: false });
    await expect(page.locator("#save")).toBeEnabled();
    await page.locator('input[name="translation-mode"][value="ai"]').check();
    await page.locator("#ai-provider").selectOption("openai");
    await page.locator("#ai-key").fill("fixture-only-api-key");
    await page.locator("#save").click();
    await expect(page.locator("#status")).toContainText("需要允许连接");
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.translationMode, "free");
    assert.equal(state.messages.filter((message) => message.type === "ww:config:set").length, 0);
    await expect(page.locator("#save")).toBeEnabled();
    assert.deepEqual(errors, []);
  });

  await check("switching back to free translation is not blocked by an unfinished AI URL", async () => {
    const { page, errors } = await fixture("/options.html");
    await expect(page.locator("#save")).toBeEnabled();
    await page.locator('input[name="translation-mode"][value="ai"]').check();
    await page.locator("#ai-provider").selectOption("custom");
    await page.locator("#ai-base-url").fill("unfinished-url");
    await page.locator('input[name="translation-mode"][value="free"]').check();
    await page.locator("#save").click();
    await expect(page.locator("#status")).toContainText("已保存");
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.translationMode, "free");
    assert.equal(state.permissionRequests.length, 0);
    assert.deepEqual(errors, []);
  });

  await check("the default popup opens article or selection translation directly with no article-library entry", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html");
    await expect(page.locator("#page-title")).toContainText("React state updates");
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await expect(page.locator("#library")).toHaveCount(0);
    await page.locator("#retention").selectOption("high");
    await page.locator("#convert-article").click();
    await expect.poll(() => page.evaluate(() => window.__extensionUIFixture.closed)).toBe(1);
    let state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.optionsOpened, 0);
    assert.equal(state.config.retention, "high");
    assert.deepEqual(state.injectedScripts, [{ target: { tabId: 42 }, files: ["content.js"] }]);
    const actions = (messages) => messages.filter(({ message }) => ["ww:open", "ww:restore", "ww:show-translation"].includes(message.type));
    assert.deepEqual(actions(state.tabMessages), [{ tabId: 42, message: { type: "ww:open", scope: "article" } }]);
    assert.equal(state.openedTabs.length, 0);
    await page.locator("#convert-selection").click();
    await expect.poll(() => page.evaluate(() => window.__extensionUIFixture.closed)).toBe(2);
    state = await page.evaluate(() => window.__extensionUIFixture);
    assert.deepEqual(actions(state.tabMessages)[1], { tabId: 42, message: { type: "ww:open", scope: "selection" } });
    assert.equal(state.permissionRequests.length, 0);
    const preferencesBeforeToggle = state.messages.filter((message) => message.type === "ww:preferences:set").length;
    await page.locator("#restore").click();
    await expect.poll(() => page.evaluate(() => window.__extensionUIFixture.closed)).toBe(3);
    await page.locator("#show-translation").click();
    await expect.poll(() => page.evaluate(() => window.__extensionUIFixture.closed)).toBe(4);
    state = await page.evaluate(() => window.__extensionUIFixture);
    assert.deepEqual(actions(state.tabMessages).slice(2).map((entry) => entry.message.type), ["ww:restore", "ww:show-translation"]);
    assert.equal(state.messages.filter((message) => message.type === "ww:preferences:set").length, preferencesBeforeToggle);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.screenshot({ path: join(screenshots, "popup-free.png"), fullPage: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("German source and both targets persist without permission or model calls", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: { width: 370, height: 600 }, deviceScaleFactor: 2 });
    await expect(page.locator("#source-language")).toHaveValue("en");
    await expect(page.locator("#source-language option")).toHaveText(["English", "Deutsch"]);
    await expect(page.locator("#target-language option")).toHaveText(["简体中文", "English"]);
    await expect(page.locator('#target-language option[value="en"]')).toBeDisabled();
    await page.screenshot({ path: join(screenshots, "popup-english-chinese.png"), fullPage: true, animations: "disabled" });
    await page.locator("#source-language").selectOption("de");
    await expect(page.locator('label[for="retention"]')).toHaveText("德语保留密度");
    await page.locator("#target-language").selectOption("en");
    await expect(page.locator('label[for="gloss-mode"]')).toHaveText("英语释义");
    await expect.poll(() => page.evaluate(() => window.__extensionUIFixture.config.targetLanguage)).toBe("en");
    let state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.config.sourceLanguage, "de");
    assert.equal(state.permissionRequests.length, 0);
    assert.equal(state.messages.some((m) => m.type === "ww:job:start"), false);
    await page.screenshot({ path: join(screenshots, "popup-german-english.png"), fullPage: true });
    await page.locator("#source-language").selectOption("en");
    await expect(page.locator("#target-language")).toHaveValue("zh-CN");
    await expect.poll(() => page.evaluate(() => window.__extensionUIFixture.config.sourceLanguage)).toBe("en");
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  async function checkAppearanceDialog(page) {
    const dialog = page.locator("#appearance-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("[data-theme-choice]")).toHaveCount(4);
    await expect(dialog.locator("[data-mode-choice]")).toHaveCount(3);
    assert.ok(await dialog.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth &&
        element.scrollWidth <= element.clientWidth &&
        document.documentElement.scrollWidth <= innerWidth;
    }), "Appearance controls overflow the narrow viewport");
  }

  async function checkAppearanceEffects(page, config = defaults) {
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.deepEqual(state.config, config);
    assert.deepEqual(state.library, fixtureLibrary);
    assert.deepEqual(state.permissionRequests, []);
    assert.deepEqual(state.injectedScripts, []);
    assert.deepEqual(state.openedTabs, []);
    assert.deepEqual(state.tabMessages.filter(({ message }) => message.type !== "ww:page-state"), []);
    const allowed = ["ww:config:get", "ww:launcher:get", "ww:appearance:get", "ww:appearance:set"];
    assert.deepEqual(state.messages.filter(({ type }) => !allowed.includes(type)), []);
    return state;
  }

  await check("free appearance offers four distinct themes, follows system changes and remembers manual overrides", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: { width: 370, height: 600 }, deviceScaleFactor: 2 });
    const root = page.locator("html");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(root).toHaveAttribute("data-ww-scheme", "light");
    await page.getByRole("button", { name: "换肤", exact: true }).click();
    await checkAppearanceDialog(page);
    await expect(page.locator("[data-mode-choice=system]")).toBeChecked();
    await expect(page.locator("[data-theme-choice=sakura]")).toBeChecked();
    await page.screenshot({ path: join(screenshots, "appearance-picker.png"), animations: "disabled" });
    const accents = new Set();
    for (const theme of ["sakura", "mist", "pine", "graphite"]) {
      const choice = page.locator(`[data-theme-choice="${theme}"]`);
      await choice.check();
      await expect(choice).toBeChecked();
      await expect(root).toHaveAttribute("data-ww-theme", theme);
      const accent = await choice.evaluate((el) => getComputedStyle(el.parentElement.querySelector(".theme-swatch")).backgroundColor);
      await expect(page.locator("#convert-article")).toHaveCSS("background-color", accent);
      accents.add(accent);
    }
    assert.equal(accents.size, 4);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(root).toHaveAttribute("data-ww-scheme", "dark");
    await expect(root).toHaveCSS("color-scheme", "dark");
    await page.locator("[data-mode-choice=light]").check();
    await expect(root).toHaveAttribute("data-ww-scheme", "light");
    await expect(root).toHaveCSS("color-scheme", "light");
    await expect(page.locator("#appearance-status")).toBeHidden();
    await page.screenshot({ path: join(screenshots, "appearance-picker-light.png"), animations: "disabled" });
    await page.locator("[data-mode-choice=dark]").check();
    await page.emulateMedia({ colorScheme: "light" });
    await expect(root).toHaveAttribute("data-ww-scheme", "dark");
    const state = await checkAppearanceEffects(page);
    assert.deepEqual(state.appearance, { theme: "graphite", mode: "dark" });
    assert.deepEqual(state.messages.filter(({ type }) => type === "ww:appearance:set").map(({ patch }) => patch),
      [{ theme: "mist" }, { theme: "pine" }, { theme: "graphite" }, { mode: "light" }, { mode: "dark" }]);
    await page.reload();
    await expect(root).toHaveAttribute("data-ww-theme", "graphite");
    await expect(root).toHaveAttribute("data-ww-scheme", "dark");
    await page.screenshot({ path: join(screenshots, "appearance-graphite-dark.png"), animations: "disabled" });
    await page.locator("#appearance-toggle").click();
    await expect(page.locator("[data-theme-choice=graphite]")).toBeChecked();
    await expect(page.locator("[data-mode-choice=dark]")).toBeChecked();
    await page.locator("[data-mode-choice=system]").check();
    await expect(root).toHaveAttribute("data-ww-scheme", "light");
    await page.locator("#appearance-close").click();
    await expect(page.locator("#appearance-dialog")).toBeHidden();
    await checkAppearanceEffects(page);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("rapid edits survive delayed responses and apply on both read-only info pages", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: { width: 370, height: 600 } });
    await page.locator("#appearance-toggle").click();
    await page.evaluate(() => {
      // Simulate delayed local storage events and responses arriving out of order.
      window.__extensionStorageListeners.clear();
      const send = chrome.runtime.sendMessage;
      const responses = [];
      chrome.runtime.sendMessage = async (message) => {
        const response = send(message).then(async (reply) => {
          if (message.patch?.theme) await new Promise(resolve => setTimeout(resolve, 70));
          return reply;
        });
        responses.push(response);
        return response;
      };
      document.querySelector("[data-theme-choice=pine]").click();
      document.querySelector("[data-mode-choice=dark]").click();
      return Promise.all(responses);
    });
    await expect(page.locator("#appearance-status")).toBeHidden();
    await expect(page.locator("html")).toHaveAttribute("data-ww-theme", "pine");
    await expect(page.locator("html")).toHaveAttribute("data-ww-scheme", "dark");
    for (const file of ["privacy.html", "usage.html"]) {
      await page.goto(new URL(file, page.url()).href);
      await expect(page.locator("html")).toHaveAttribute("data-ww-theme", "pine");
      await expect(page.locator("html")).toHaveAttribute("data-ww-scheme", "dark");
      await expect(page.locator(".appearance-toggle")).toHaveCount(0);
      const state = await checkAppearanceEffects(page);
      assert.deepEqual(state.messages, [{ type: "ww:appearance:get" }]);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("appearance changes update embedded settings without resetting or sending a draft key", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: { width: 370, height: 600 } });
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await page.locator("#translation-service").selectOption("openai");
    const settings = page.frameLocator("#settings-frame");
    await expect(settings.locator("#ai-provider")).toHaveValue("openai");
    await settings.locator("#ai-key").fill("fixture-appearance-draft");
    await page.getByRole("button", { name: "换肤", exact: true }).click();
    await checkAppearanceDialog(page);
    await page.locator("[data-theme-choice=mist]").check();
    await page.locator("[data-mode-choice=dark]").check();
    await expect(settings.locator("html")).toHaveAttribute("data-ww-theme", "mist");
    await expect(settings.locator("html")).toHaveAttribute("data-ww-scheme", "dark");
    await page.keyboard.press("Escape");
    await expect(page.locator("#appearance-dialog")).toBeHidden();
    await expect(settings.locator("#ai-provider")).toHaveValue("openai");
    await expect(settings.locator("#ai-key")).toHaveValue("fixture-appearance-draft");
    const state = await checkAppearanceEffects(page);
    assert.ok(!JSON.stringify(state.messages).includes("fixture-appearance-draft"));
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("appearance save failure restores the last saved choice and leaves the configured AI key intact", async () => {
    const config = { ...defaults, translationMode: "ai", aiProvider: "deepseek", aiBaseUrl: "https://api.deepseek.com/v1", aiApiKey: "fixture-appearance-saved" };
    const { page, errors, externalRequests } = await fixture("/options.html", { config, viewport: { width: 320, height: 700 } });
    await expect(page.locator("#key-state")).toContainText("Key 已配置");
    await page.getByRole("button", { name: "换肤", exact: true }).click();
    await checkAppearanceDialog(page);
    await page.locator("[data-theme-choice=pine]").check();
    await expect(page.locator("html")).toHaveAttribute("data-ww-theme", "pine");
    await page.evaluate(() => { window.__extensionUIFixture.failAppearanceSave = true; });
    await page.locator("[data-theme-choice=mist]").click();
    await expect(page.locator("#appearance-status")).toBeVisible();
    await expect(page.locator("#appearance-status")).toContainText("外观保存失败");
    await expect(page.locator("[data-theme-choice=pine]")).toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-ww-theme", "pine");
    const state = await checkAppearanceEffects(page, config);
    assert.deepEqual(state.appearance, { theme: "pine", mode: "system" });
    assert.ok(!JSON.stringify([state.messages, state.responses]).includes(config.aiApiKey));
    await page.evaluate(() => { window.__extensionUIFixture.failAppearanceSave = false; });
    await page.locator("[data-theme-choice=mist]").check();
    await expect(page.locator("#appearance-status")).toBeHidden();
    await expect(page.locator("html")).toHaveAttribute("data-ww-theme", "mist");
    await page.locator("#appearance-close").click();
    await expect(page.locator("#key-state")).toContainText("Key 已配置");
    await checkAppearanceEffects(page, config);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("popup intrinsic width survives a narrow initial viewport and enlarged display", async () => {
    // A native popup asks for its preferred size before expanding its viewport.
    // A normal wide browser page cannot catch a viewport-dependent width loop.
    const { page, errors, externalRequests } = await fixture("/popup.html", {
      viewport: { width: 180, height: 600 }, deviceScaleFactor: 2,
    });
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await page.screenshot({ path: join(screenshots, "popup-intrinsic-start.png"), fullPage: true });
    const width = await page.locator("body").evaluate((body) => body.getBoundingClientRect().width);
    assert.ok(width >= 360 && width <= 400, `Popup preferred width collapsed to ${width}px`);

    const skin = page.locator("#appearance-toggle");
    await expect(skin).toHaveText("换肤");
    await expect(skin).toHaveAccessibleName("换肤");
    const textFragments = () => page.evaluate(() => {
      const selectors = [".brand h1", ".brand p", "#mode-badge", ".notebook-link", "#appearance-toggle", ".language-pair strong", "#article-label", "#convert-article", "#convert-selection", "#restore", "#settings"];
      return selectors.flatMap((selector) => [...document.querySelectorAll(selector)].flatMap((element) =>
        [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()).map((node) => {
          const range = document.createRange();
          const start = node.textContent.search(/\S/);
          range.setStart(node, start);
          range.setEnd(node, node.textContent.trimEnd().length);
          return { selector, text: node.textContent.trim(), lines: range.getClientRects().length };
        }),
      ));
    });
    for (const text of await textFragments()) assert.equal(text.lines, 1, `${text.selector}: ${text.text} wrapped`);
    for (const zoom of [1, 1.5, 2]) {
      await page.setViewportSize({ width: Math.ceil(width * zoom), height: 600 });
      await page.evaluate((zoom) => { document.documentElement.style.zoom = String(zoom); }, zoom);
      for (const text of await textFragments()) assert.equal(text.lines, 1, `${zoom}x: ${text.text} wrapped`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${zoom}x horizontal overflow`);
      assert.ok(await page.locator(".brand").evaluate((header) => {
        const bounds = (selector) => header.querySelector(selector).getBoundingClientRect();
        const book = bounds(".notebook-link");
        const skin = bounds("#appearance-toggle");
        return bounds("#mode-badge").right < book.left && book.right < skin.left &&
          skin.right <= header.getBoundingClientRect().right + 1;
      }), `${zoom}x popup header controls overlap or overflow`);
      assert.ok(await page.locator("#translation-service").evaluate((select) => select.getBoundingClientRect().width >= 130), "Service choice is squeezed out");
      await page.locator("#settings").scrollIntoViewIfNeeded();
      await page.locator("#settings").click();
      const settings = page.frameLocator("#settings-frame");
      await expect(settings.locator("#ai-provider")).toBeVisible();
      await expect(settings.locator("#ai-provider")).toHaveValue("");
      await expect(settings.locator("#ai-key:visible:enabled, #test:visible:enabled")).toHaveCount(0);
      await expect(settings.locator("#get-key")).toBeHidden();
      assert.ok(await page.locator("body").evaluate((body) => body.scrollWidth <= body.clientWidth), "Embedded settings overflow the popup");
      await page.locator("#back").click();
      await expect(page.locator("#translation-view")).toBeVisible();
      await page.evaluate(() => { document.body.scrollTop = 0; window.scrollTo(0, 0); });
      await page.screenshot({ path: join(screenshots, `popup-layout-${zoom}x.png`) });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.tabMessages.filter(({ message }) => message.type === "ww:open").length, 0);
    assert.equal(state.permissionRequests.length, 0);
  });

  const popupViewport = { width: 370, height: 580 };
  async function checkSetupOnly(page, ...keys) {
    const state = await page.evaluate(() => window.__extensionUIFixture);
    assert.equal(state.closed, 0);
    assert.equal(state.optionsOpened, 0);
    assert.deepEqual(state.openedTabs, []);
    assert.deepEqual(state.injectedScripts, []);
    assert.deepEqual(state.tabMessages.filter(({ message }) => message.type !== "ww:page-state"), []);
    const allowed = ["ww:launcher:get", "ww:appearance:get", "ww:config:get", "ww:config:set", "ww:config:prepare", "ww:config:permission"];
    assert.deepEqual(state.messages.filter(({ type }) => !allowed.includes(type)), [], "Setup must not translate or test the connection");
    const parentData = JSON.stringify([state.popupMessages, state.savedNotifications, state.responses, await page.content()]);
    for (const key of keys) assert.ok(!parentData.includes(key), "Key leaked to the popup");
    assert.ok(!JSON.stringify(state.responses).includes('"aiApiKey"'));
    return state;
  }

  async function checkSaveInView(page, settings) {
    const save = settings.locator("#save");
    await expect(save).toBeVisible();
    await expect(save).toBeInViewport({ ratio: 1 });
    const box = await save.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= popupViewport.width &&
      box.y >= 0 && box.y + box.height <= popupViewport.height,
    `Save button outside the popup: ${JSON.stringify(box)}`);
    for (const surface of [page, settings]) {
      assert.ok(await surface.locator("body").evaluate((body) =>
        !scrollY && !body.scrollTop && document.documentElement.scrollWidth <= innerWidth,
      ), "Initial setup must fit without scrolling to find Save");
    }
  }

  await check("popup service menu preselects each provider, keeps Save in view and never sends an unconfirmed draft", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: popupViewport });
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    const service = page.locator("#translation-service");
    const settings = page.frameLocator("#settings-frame");
    assert.deepEqual(await service.locator("option").evaluateAll((choices) => choices.map((choice) => choice.value).sort()),
      ["free", ...officialProviders.map(([id]) => id), "custom"].sort());
    for (const [provider, origin, keyPage] of officialProviders) {
      await service.selectOption(provider);
      await expect(settings.locator("#ai-provider")).toHaveValue(provider);
      await expect(settings.locator("#ai-destination")).toContainText(`${origin}/v1`);
      const link = settings.locator("#get-key");
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", keyPage);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await expect(settings.locator("#ai-key")).toBeVisible();
      await expect(settings.locator("#ai-key")).toHaveValue("");
      await expect(settings.locator("#ai-key")).toHaveAttribute("type", "password");
      await expect(settings.locator("#ai-model")).toHaveValue("");
      await expect(settings.locator("#test:visible:enabled")).toHaveCount(0);
      await checkSaveInView(page, settings);
      await page.locator("#back").click();
      await expect(service).toHaveValue("free");
    }
    await service.selectOption("custom");
    await expect(settings.locator("#ai-provider")).toHaveValue("custom");
    await expect(settings.locator("#ai-base-url")).toBeVisible();
    await settings.locator("#ai-base-url").fill("https://custom.fixture.invalid/v1");
    await expect(settings.locator("#get-key")).toBeHidden();
    await expect(settings.locator("#get-key")).not.toHaveAttribute("href");
    await settings.locator("#ai-key").fill("discard-this-draft");
    await settings.locator("#ai-provider").selectOption("openai");
    await expect(settings.locator("#ai-key")).toHaveValue("");
    await expect(settings.locator("#ai-destination")).toContainText("https://api.openai.com/v1");
    const state = await checkSetupOnly(page, "discard-this-draft");
    assert.deepEqual(state.config, defaults);
    assert.deepEqual(state.permissionRequests, []);
    assert.ok(!state.messages.some(({ type }) => ["ww:config:set", "ww:config:prepare"].includes(type)));
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("popup saves a provider once, returns automatically and never returns the saved key to the parent", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: popupViewport, grantPermission: null });
    const key = "fixture-only-popup-secret";
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await page.locator("#translation-service").selectOption("deepseek");
    const settings = page.frameLocator("#settings-frame");
    await expect(settings.locator("#ai-provider")).toHaveValue("deepseek");
    await expect(settings.locator("#credential-privacy")).toContainText("不会上传到语境服务器");
    await expect(settings.locator("#credential-privacy")).toContainText("本次浏览器会话");
    await checkSaveInView(page, settings);
    await page.screenshot({ path: join(screenshots, "popup-ai-settings.png") });
    await settings.locator("#ai-key").fill(key);
    await expect(settings.locator("#test:visible:enabled")).toHaveCount(0);
    await settings.locator("#save").click();
    await expect(settings.locator("#save")).toBeDisabled();
    await expect(settings.locator("#ai-key")).toHaveValue("");
    await page.evaluate(() => window.__resolvePermission(true));
    await expect(page.locator("#translation-view")).toBeVisible();
    await expect(page.locator("#status")).toContainText("已保存");
    await expect(page.locator("#mode-badge")).toHaveText("AI 翻译");
    await expect(page.locator("#convert-article")).toContainText("翻译本页");
    await expect(page.locator("#translation-service")).toHaveValue("deepseek");
    await expect(page.locator("#settings-frame")).not.toHaveAttribute("src", /options/);
    await page.screenshot({ path: join(screenshots, "popup-ai-ready.png") });
    const state = await checkSetupOnly(page, key);
    assert.deepEqual(state.savedNotifications, [null], "The parent must receive one payload-free notification");
    assert.deepEqual(state.permissionRequests, [{ origins: ["https://api.deepseek.com/*"], gestureTurn: true, userActivation: true }]);
    assert.equal(state.messages.filter(({ type }) => type === "ww:config:prepare").length, 1);
    assert.equal(state.config.aiApiKey, key);
    assert.equal(state.config.aiModel, "");
    assert.equal(state.aiPending, null);
    await page.locator("#settings").click();
    await expect(settings.locator("#key-state")).toContainText("Key 已配置");
    await expect(settings.locator("#ai-key")).toHaveValue("");
    await expect(settings.locator("#ai-key")).toBeHidden();
    await expect(settings.locator("#get-key")).toBeHidden();
    await expect(settings.locator("#test")).toBeEnabled();
    await checkSetupOnly(page, key);
    await settings.locator("#test").click();
    await expect(settings.locator("#status")).toContainText("连接成功");
    assert.equal(await page.evaluate(() => window.__extensionUIFixture.messages.filter(({ type }) => type === "ww:models:list").length), 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("popup retries denied access in place and clears the rejected key", async () => {
    const { page, errors, externalRequests } = await fixture("/popup.html", { viewport: popupViewport, grantPermission: false });
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await page.locator("#translation-service").selectOption("anthropic");
    const settings = page.frameLocator("#settings-frame");
    await expect(settings.locator("#ai-provider")).toHaveValue("anthropic");
    await settings.locator("#ai-key").fill("denied-draft-key");
    await settings.locator("#save").click();
    await expect(settings.locator("#status")).toContainText("需要允许连接");
    await expect(settings.locator("#ai-provider")).toHaveValue("anthropic");
    await expect(settings.locator("#ai-key")).toHaveValue("");
    await expect(settings.locator("#ai-key")).toBeEnabled();
    const denied = await checkSetupOnly(page, "denied-draft-key");
    assert.deepEqual(denied.savedNotifications, []);
    assert.equal(denied.aiPending, null);
    assert.deepEqual(denied.config, defaults);
    await page.evaluate(() => { window.__extensionUIFixture.grantPermission = true; });
    await settings.locator("#ai-key").fill("approved-retry-key");
    await settings.locator("#save").click();
    await expect(page.locator("#status")).toContainText("已保存");
    await expect(page.locator("#translation-service")).toHaveValue("anthropic");
    const saved = await checkSetupOnly(page, "denied-draft-key", "approved-retry-key");
    assert.equal(saved.config.aiApiKey, "approved-retry-key");
    assert.equal(saved.permissionRequests.length, 2);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("popup reuses a saved key only for its configured destination", async () => {
    const config = { ...defaults, aiProvider: "xai", aiBaseUrl: "https://api.x.ai/v1", aiApiKey: "fixture-saved-xai-key" };
    const { page, errors, externalRequests } = await fixture("/popup.html", { config, viewport: popupViewport });
    const service = page.locator("#translation-service");
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await service.selectOption("xai");
    await expect(page.locator("#mode-badge")).toHaveText("AI 翻译");
    await expect(service).toHaveValue("xai");
    await expect(page.locator("#settings-frame")).not.toHaveAttribute("src", /options/);
    const active = await checkSetupOnly(page, config.aiApiKey);
    assert.equal(active.config.translationMode, "ai");
    assert.equal(active.config.aiApiKey, config.aiApiKey);
    assert.deepEqual(active.permissionRequests, []);
    await service.selectOption("free");
    await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
    await service.selectOption("deepseek");
    const settings = page.frameLocator("#settings-frame");
    await expect(settings.locator("#ai-provider")).toHaveValue("deepseek");
    await expect(settings.locator("#ai-key")).toBeVisible();
    await expect(settings.locator("#ai-key")).toHaveValue("");
    await expect(settings.locator("#test:visible:enabled")).toHaveCount(0);
    const draft = await checkSetupOnly(page, config.aiApiKey);
    assert.equal(draft.config.aiProvider, "xai");
    assert.equal(draft.config.aiApiKey, config.aiApiKey);
    assert.deepEqual(draft.permissionRequests, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("popup main action refills an expired session key before reading the page", async () => {
    const config = { ...defaults, translationMode: "ai", aiProvider: "openai", aiBaseUrl: "https://api.openai.com/v1" };
    const { page, errors, externalRequests } = await fixture("/popup.html", { config, viewport: popupViewport });
    await expect(page.locator("#translation-service")).toHaveValue("openai");
    await expect(page.locator("#convert-article")).toContainText("补填 Key");
    await expect(page.locator("#privacy")).toContainText("Key");
    await page.locator("#convert-article").click();
    const settings = page.frameLocator("#settings-frame");
    await expect(settings.locator("#ai-provider")).toHaveValue("openai");
    await expect(settings.locator("#ai-key")).toHaveValue("");
    await settings.locator("#ai-key").fill("refilled-session-key");
    await settings.locator("#save").click();
    await expect(page.locator("#status")).toContainText("已保存");
    await expect(page.locator("#convert-article")).toContainText("翻译本页");
    const state = await checkSetupOnly(page, "refilled-session-key");
    assert.equal(state.config.aiApiKey, "refilled-session-key");
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("launcher opt-in requests site access in the gesture but never starts a translation; refusal keeps it off", async () => {
    for (const grantPermission of [true, false]) {
      const { page, errors } = await fixture("/popup.html", { grantPermission });
      await expect(page.locator("#mode-badge")).toHaveText("免费翻译");
      // A refused permission can revert the switch before Playwright's
      // check() verifies the transient checked state. Assert the settled UI.
      const toggle = page.locator("#floating-enabled");
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(page.locator("#status")).toContainText(grantPermission ? "已开启" : "未开启");
      await expect(toggle).toBeChecked({ checked: grantPermission });
      const state = await page.evaluate(() => window.__extensionUIFixture);
      assert.equal(state.launcherEnabled, grantPermission);
      assert.equal(state.messages.filter(m => m.type === "ww:launcher:prepare").length, 1);
      assert.equal(state.messages.filter(m => m.type === "ww:launcher:permission")[0].granted, grantPermission);
      assert.equal(state.injectedScripts.length, 0, "The popup must let the worker inject after permission");
      assert.equal(state.permissionRequests.length, 1);
      assert.deepEqual(state.permissionRequests[0].origins, ["https://*/*"]);
      assert.ok(state.permissionRequests[0].gestureTurn && state.permissionRequests[0].userActivation);
      assert.equal(state.tabMessages.filter(({ message }) => message.type === "ww:open").length, 0);
      if (grantPermission) {
        await toggle.click();
        await expect(page.locator("#status")).toContainText("已关闭");
        await expect(toggle).not.toBeChecked();
      }
      assert.deepEqual(errors, []);
    }
  });

  await check("the four-step install page copies browser management addresses and fits a mobile screen", async () => {
    const { page, errors, externalRequests } = await fixture("/setup.html");
    await expect(page.getByRole("heading", { name: uiName("把小精灵装进浏览器") })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^1\s*下载(?:\s|$)/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^2\s*解压(?:\s|$)/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^3\s*打开安装页(?:\s|$)/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^4\s*加进浏览器(?:\s|$)/ })).toBeVisible();
    await expect(page.getByText(/邀请码/)).toHaveCount(0);
    await page.getByRole("button", { name: uiName("复制 Chrome 安装页地址") }).click();
    await expect(page.getByRole("status")).toContainText("已复制！粘贴到浏览器最上方的地址栏，按回车。");
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "chrome://extensions");
    await page.getByRole("button", { name: uiName("复制 Edge 安装页地址") }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "edge://extensions");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await page.screenshot({ path: join(screenshots, "install-mobile.png"), fullPage: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
  });

  await check("blocked clipboard access offers a selected installation address for manual copying", async () => {
    const { page, errors } = await fixture("/setup.html");
    await page.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async () => { throw new DOMException("Fixture clipboard denied", "NotAllowedError"); },
    }));
    await page.getByRole("button", { name: uiName("复制 Chrome 安装页地址") }).click();
    const address = page.getByRole("textbox", { name: uiName("安装页地址") });
    await expect(address).toHaveValue("chrome://extensions");
    await expect(page.getByRole("status")).toContainText("请复制下面的地址");
    await expect.poll(() => address.evaluate((input) => input.selectionEnd - input.selectionStart)).toBe("chrome://extensions".length);
    assert.deepEqual(errors, []);
  });

  console.log(`\n${passed} extension/setup browser UI checks passed. chrome.* is a test bridge; installation, permission dialogs, worker lifecycle, and real providers were not tested.`);
  console.log(`Screenshots: ${screenshots}`);
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolveClose) => server.close(resolveClose));
  await rm(temporary, { recursive: true, force: true });
}
