/** Capture release UI and recorded real translation, without provider requests. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist"),
  store = path.join(root, "store/chrome"),
  output = path.join(store, "images");
const manifest = JSON.parse(
  await readFile(path.join(dist, "manifest.json"), "utf8"),
);
const record = JSON.parse(
  await readFile(path.join(store, "demo-translation.json"), "utf8"),
);
assert.equal(record.article.origin, "extension-free");
assert.ok(record.responses.length > 0);
const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const temporary = await mkdtemp(path.join(tmpdir(), "wordweave-store-assets-"));
await build({
  stdin: {
    contents:
      'export { extractPage } from "./extension/src/extract"; export { ReadingReplacement } from "./extension/src/render"; export { WordCard } from "./extension/src/word-card"; export { UI_STYLE } from "./extension/src/ui"; export { bindAppearance } from "./extension/src/appearance";',
    resolveDir: path.resolve(root, ".."),
    loader: "ts",
  },
  outfile: path.join(temporary, "renderer.js"),
  bundle: true,
  platform: "browser",
  conditions: ["worker"],
  format: "iife",
  globalName: "WWStore",
});

const articleHTML = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escape(record.input.title)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#fffdfa;color:#29232a;font-family:"Noto Sans CJK SC",sans-serif}main{max-width:1080px;margin:0 auto;padding:42px 38px}.masthead{font-size:13px;font-weight:600;letter-spacing:3px;color:#987f8b;border-bottom:1px solid #e8dee3;padding-bottom:22px;margin-bottom:30px}h1{font-size:39px;line-height:1.45;margin:0 0 30px;font-weight:700}article>p{font-size:25px;line-height:1.95;margin:0 0 28px}footer{margin-top:24px;padding-top:18px;border-top:1px solid #e8dee3;font-size:13px;color:#9e8994}</style>
<main><div class="masthead">READING NOTES · TECHNOLOGY &amp; EVERYDAY THINKING</div><article><h1>${escape(record.input.title)}</h1>${record.input.blocks
  .slice(1)
  .map((block) => `<p>${escape(block.markdown)}</p>`)
  .join(
    "",
  )}</article><footer>阅读练习 · 原创示例 / Original reading example</footer></main></html>`;
const controlsHTML = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#fbf6f8;color:#403139;font-family:"Noto Sans CJK SC",sans-serif}.copy{position:absolute;left:92px;top:172px;width:540px}.brand{display:flex;align-items:center;gap:16px;font-size:20px;letter-spacing:3px;color:#986179}.brand img{width:50px;height:50px}h1{font-size:50px;line-height:1.5;margin:27px 0 30px;letter-spacing:1px}p{font-size:22px;color:#776572;line-height:2}.pill{display:inline-block;background:#f0e2e8;border-radius:20px;padding:8px 18px;font-size:15px;color:#8a5069;margin-top:12px}iframe{position:absolute;top:38px;right:80px;width:370px;height:724px;border:0;border-radius:18px;background:white;box-shadow:0 14px 60px #7f476522}</style><div class="copy"><div class="brand"><img src="/icons/icon-48.png" alt="">语境 · WORDWEAVE</div><h1>读懂，<br>也记住。</h1><p>整页或选段，一键翻译。<br>英文保留多少，由你决定。</p><span class="pill">免费翻译 · AI 可选</span></div><iframe title="语境翻译面板" src="/popup.html"></iframe></html>`;
const promoHTML = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:440px;height:280px;overflow:hidden}body{background:#fbf3f7;color:#403139;font-family:"Noto Sans CJK SC",sans-serif;padding:28px 32px}header{display:flex;align-items:center;gap:18px}img{width:68px;height:68px}h1{font-size:40px;margin:0;letter-spacing:4px}p{font-size:27px;font-weight:600;line-height:1.5;margin:20px 0 15px}footer{font-size:13px;color:#8b5870}</style><header><img src="/icons/icon.svg" alt=""><h1>语境</h1></header><p>读懂英文，<br>也记住表达。</p><footer>免费网页翻译 · 可选自己的 AI Key</footer></html>`;
const pages = {
  "/article.html": articleHTML,
  "/controls.html": controlsHTML,
  "/promo.html": promoHTML,
};
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pages[pathname])
      return response
        .writeHead(200, { "Content-Type": types[".html"] })
        .end(pages[pathname]);
    const file = path.resolve(dist, `.${pathname}`);
    if (!file.startsWith(`${dist}/`)) throw new Error("Invalid asset path");
    response
      .writeHead(200, {
        "Content-Type": types[path.extname(file)] || "application/octet-stream",
      })
      .end(await readFile(file));
  } catch {
    response.writeHead(404).end();
  }
});
let browser;
try {
  await mkdir(output, { recursive: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: "zh-CN",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === baseURL
      ? route.continue()
      : route.abort(),
  );
  await page.goto(`${baseURL}/article.html`);
  await page.addScriptTag({ path: path.join(temporary, "renderer.js") });
  const displayed = await page.evaluate((article) => {
    const extraction = WWStore.extractPage("article");
    if (extraction.blocks.length !== article.version.paragraphs.length)
      throw new Error("Demo source count mismatch");
    const ids = new Map(
      article.version.paragraphs.map((p, i) => [
        p.sourceId,
        extraction.blocks[i].id,
      ]),
    );
    for (const paragraph of article.version.paragraphs)
      paragraph.sourceId = ids.get(paragraph.sourceId);
    for (const occurrence of article.version.occurrences)
      occurrence.sourceId = ids.get(occurrence.sourceId);
    const host = document.createElement("div");
    host.dataset.wordweaveUi = "";
    WWStore.bindAppearance(host);
    document.documentElement.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = WWStore.UI_STYLE;
    shadow.append(style);
    // Record the normal unsaved-word state without touching a real notebook.
    window.chrome = {
      runtime: {
        sendMessage: async (message) => {
          if (message.type === "ww:notebook:state")
            return { ok: true, data: { saved: false } };
          throw new Error("Unexpected notebook screenshot action");
        },
      },
    };
    const card = new WWStore.WordCard(shadow);
    const replacement = new WWStore.ReadingReplacement(
      extraction.blocks,
      article,
      "first",
      (word, trigger) => card.open(word, trigger, "store-demo"),
    );
    return { paragraphs: replacement.count, wordCards: replacement.wordCount };
  }, record.article);
  assert.equal(displayed.paragraphs, 3);
  assert.ok(displayed.wordCards >= 3);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(output, "reading-1280x800.png") });
  await page
    .getByRole("button", { name: "查看词卡：cognitive load", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("cognitive load");
  await expect(page.getByRole("button", { name: "加入生词本" })).toBeEnabled();
  await page.screenshot({ path: path.join(output, "word-card-1280x800.png") });

  // Only initial extension state is bridged; native permissions are not tested.
  await page.addInitScript(() => {
    window.chrome = {
      runtime: {
        sendMessage: async (message) => {
          if (message.type === "ww:appearance:get")
            return { ok: true, data: { theme: "sakura", mode: "system" } };
          if (message.type === "ww:config:get")
            return {
              ok: true,
              data: {
                translationMode: "free",
                aiProvider: "",
                aiBaseUrl: "",
                aiModel: "",
                hasApiKey: false,
                retention: "medium",
                glossMode: "first",
              },
            };
          if (message.type === "ww:launcher:get")
            return { ok: true, data: { enabled: false } };
          throw new Error("Unexpected store screenshot action");
        },
      },
      tabs: {
        query: async () => [
          {
            id: 1,
            title: "Think clearly. Build thoughtfully.",
            url: "https://example.org/wordweave-demo",
          },
        ],
        sendMessage: async () => ({
          ok: true,
          data: { phase: "original", hasResult: false },
        }),
      },
    };
  });
  await page.goto(`${baseURL}/controls.html`);
  const frame = page.frameLocator("iframe");
  await expect(frame.locator("#mode-badge")).toHaveText("免费翻译");
  await expect(frame.locator("#floating-enabled")).toBeEnabled();
  await expect(frame.locator("#status")).toHaveText("");
  await page.evaluate(() => document.fonts.ready);
  const popupHeight = await frame
    .locator("footer")
    .evaluate((footer) => Math.ceil(footer.getBoundingClientRect().bottom));
  assert.ok(popupHeight > 500 && popupHeight < 700);
  await page.locator("iframe").evaluate((iframe, height) => {
    iframe.style.height = `${height}px`;
    iframe.style.top = `${Math.round((800 - height) / 2)}px`;
  }, popupHeight);
  await page.screenshot({ path: path.join(output, "controls-1280x800.png") });
  await page.setViewportSize({ width: 440, height: 280 });
  await page.goto(`${baseURL}/promo.html`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator("img").evaluate((img) => img.decode());
  await page.screenshot({ path: path.join(output, "promo-440x280.png") });
  assert.deepEqual(errors, []);
  const hashes = {};
  for (const name of [
    "manifest.json",
    "background.js",
    "content.js",
    "popup.js",
    "options.js",
    "appearance-info.js",
    "notebook.js",
    "notebook.html",
    "notebook.css",
    "notebook-file.css",
    "ui.css",
    "popup.html",
    "options.html",
    "privacy.html",
    "usage.html",
  ])
    hashes[name] = createHash("sha256")
      .update(await readFile(path.join(dist, name)))
      .digest("hex");
  await writeFile(
    path.join(output, "provenance.json"),
    JSON.stringify(
      {
        version: manifest.version,
        translation:
          "Original sample prose; recorded actual Google free translation, rendered by this release's extractor, reading renderer and word card. No AI request or invented translation result. This local demonstration is not a native-extension installation check.",
        translationCapturedAt: record.capturedAt,
        translationSha256: createHash("sha256")
          .update(await readFile(path.join(store, "demo-translation.json")))
          .digest("hex"),
        displayed,
        controls:
          "Shipped popup.html/popup.js/ui.css inside a local presentation frame. Initial chrome.* reads use default free-mode settings, default appearance and an empty notebook. No credentials or account data.",
        promo:
          "Existing project sprite and factual product copy rendered locally.",
        shippedFilesSha256: hashes,
        sizes: {
          "reading-1280x800.png": [1280, 800],
          "word-card-1280x800.png": [1280, 800],
          "controls-1280x800.png": [1280, 800],
          "promo-440x280.png": [440, 280],
        },
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    `已生成 ${manifest.version} 的 3 张商店截图和宣传图；没有发起翻译请求。`,
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
