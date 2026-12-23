/** Actual extractor/renderer in Chromium, authored news markup and explicit
 * translated-text fixtures. No provider calls; not a live CNBC/MV3 test. */
import assert from "node:assert/strict";
import pages from "./fixtures/reading-pages.json" with { type: "json" };
import { mkdtemp, readFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

const temporary = await mkdtemp(
  path.join(tmpdir(), "wordweave-inline-widgets-"),
);
const bundle = path.join(temporary, "widgets.js");
await build({
  stdin: {
    contents:
      'export { extractPage } from "./extension/src/extract"; export { ReadingReplacement } from "./extension/src/render";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  outfile: bundle,
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "WWNews",
});
const html = await readFile(
  "extension/tests/fixtures/inline-stock-widgets.html",
  "utf8",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
let passed = 0;
async function check(name, action) {
  await action();
  passed++;
  console.log(`✓ ${name}`);
}
async function fixture() {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
  });
  await page.route("**/*", (route) =>
    route.request().url() === pages.cnbc.url
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
      : route.abort(),
  );
  await page.goto(pages.cnbc.url);
  await page.addScriptTag({ path: bundle });
  return page;
}
const translated =
  "包括 Anthropic、Apple 和 Google 在内的几家大型科技公司周四联合发表声明，支持美国国家安全局关于升级安全防护的呼吁。";
try {
  await check(
    "extracts complete prose around inline stock buttons, preserving company links without widget labels or private fields",
    async () => {
      const page = await fixture();
      const result = await page.evaluate(() => {
        const extraction = WWNews.extractPage("article");
        return extraction.blocks.map((block) => ({
          id: block.element.id,
          markdown: block.markdown,
          presentation: block.presentation,
        }));
      });
      assert.deepEqual(
        result.map((block) => block.id),
        ["before", "quoted", "after"],
      );
      assert.match(result[1].markdown, /Several major tech firms/);
      assert.match(
        result[1].markdown,
        /\[Apple\]\(<https:\/\/www.cnbc.com\/quotes\/AAPL>\)/,
      );
      assert.match(
        result[1].markdown,
        /\[Google\]\(<https:\/\/www.cnbc.com\/quotes\/GOOGL>\)/,
      );
      assert.match(result[1].markdown, /upgrading security/);
      assert.doesNotMatch(
        JSON.stringify(result),
        /Private widget|Subscribe|exclusive stock|private input|editable input/,
      );
      assert.equal(result[1].presentation, "parallel");
      await page.close();
    },
  );
  await check(
    "renders a translation for the skipped paragraph and keeps original stock buttons, links and event handlers in place",
    async () => {
      const page = await fixture();
      await page.evaluate((translation) => {
        window.originalParagraph = document.querySelector("#quoted");
        window.originalButton = document.querySelector("#watch-apple");
        window.originalLink = document.querySelector("#apple");
        window.clicks = 0;
        window.originalButton.addEventListener("click", () => {
          window.clicks++;
          window.originalButton.setAttribute(
            "aria-pressed",
            String(window.clicks % 2 === 1),
          );
        });
        window.blocks = WWNews.extractPage("article").blocks;
        window.result = {
          version: {
            occurrences: [],
            paragraphs: window.blocks.map((block) => ({
              sourceId: block.id,
              segments: [
                {
                  type: "text",
                  text:
                    block.element.id === "quoted"
                      ? translation
                      : "安全团队正在检查系统。",
                },
              ],
            })),
          },
        };
        window.replacement = new WWNews.ReadingReplacement(
          window.blocks,
          window.result,
          "first",
          () => {},
        );
      }, translated);
      const output = page.locator("#quoted + [data-wordweave-post]");
      await expect(output).toContainText(translated);
      await page.locator("#watch-apple").click();
      assert.equal(
        await page.evaluate(
          () =>
            document.querySelector("#quoted") === window.originalParagraph &&
            document.querySelector("#watch-apple") === window.originalButton &&
            document.querySelector("#apple") === window.originalLink,
        ),
        true,
      );
      assert.equal(await page.evaluate(() => window.clicks), 1);
      await expect(output).toBeVisible();
      assert.equal(await page.evaluate(() => window.replacement.count), 3);
      await page
        .getByRole("button", { name: "切换本段原文与学习版" })
        .nth(1)
        .click();
      await expect(output.locator("[data-wordweave-learning]")).toBeHidden();
      await page
        .getByRole("button", { name: "切换本段原文与学习版" })
        .nth(1)
        .click();
      await expect(output.locator("[data-wordweave-learning]")).toBeVisible();
      await mkdir("test-results/extension-news", { recursive: true });
      await page.screenshot({
        path: "test-results/extension-news/inline-stocks.png",
      });
      assert.equal(await page.evaluate(() => window.replacement.restore()), 0);
      await expect(page.locator("[data-wordweave-post]")).toHaveCount(0);
      await page.locator("#watch-apple").click();
      assert.equal(await page.evaluate(() => window.clicks), 2);
      await page.close();
    },
  );
  await check(
    "a real source edit or changed link removes the stale result without overwriting newer prose",
    async () => {
      const page = await fixture();
      await page.evaluate((translation) => {
        const blocks = WWNews.extractPage("article").blocks;
        const result = {
          version: {
            occurrences: [],
            paragraphs: blocks.map((block) => ({
              sourceId: block.id,
              segments: [{ type: "text", text: translation }],
            })),
          },
        };
        window.replacement = new WWNews.ReadingReplacement(
          blocks,
          result,
          "first",
          () => {},
        );
        document.querySelector("#google").href =
          "https://www.cnbc.com/quotes/UPDATED";
      }, translated);
      await expect(page.locator("#quoted + [data-wordweave-post]")).toHaveCount(
        0,
      );
      assert.equal(
        await page.locator("#google").getAttribute("href"),
        "https://www.cnbc.com/quotes/UPDATED",
      );
      await page.evaluate(() => window.replacement.restore());
      assert.equal(
        await page.locator("#google").getAttribute("href"),
        "https://www.cnbc.com/quotes/UPDATED",
      );
      await page.close();
    },
  );
  await check(
    "selection of linked prose captures the whole paragraph and never selects a controls-only paragraph",
    async () => {
      const page = await fixture();
      const result = await page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector("#apple"));
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return WWNews.extractPage("selection").blocks.map(
          (block) => block.element.id,
        );
      });
      assert.deepEqual(result, ["quoted"]);
      await page.close();
    },
  );
  console.log(
    `${passed} inline-widget news checks passed. Fixtures use authored markup and translations; no CNBC live DOM or provider requests.`,
  );
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
