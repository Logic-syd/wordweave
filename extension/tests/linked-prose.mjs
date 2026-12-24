/** Actual extractor, translation and renderer with explicit provider fixtures.
 * No native extension, CNBC live DOM or paid requests. */
import assert from "node:assert/strict";
import pages from "./fixtures/reading-pages.json" with { type: "json" };
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const temporary = await mkdtemp(path.join(tmpdir(), "wordweave-linked-prose-"));
const bundle = path.join(temporary, "links.js");
await build({
  stdin: {
    contents: `
      export { extractPage } from "./extension/src/extract";
      export { ReadingReplacement } from "./extension/src/render";
      export { translateArticle } from "./extension/src/translation";
      export { draftBlockText } from "./extension/tests/draft-block.mjs";`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  outfile: bundle,
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "WWLinks",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
let passed = 0;
async function check(name, run) {
  await run();
  passed++;
  console.log(`✓ ${name}`);
}
async function fixture(body) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 760 },
  });
  await page.route("**/*", (route) =>
    route.request().url() === pages.cnbc.url
      ? route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><meta charset="utf-8"><style>body{padding:32px;font:22px/1.8 system-ui}h2{font-size:30px}</style><article>${body}</article>`,
        })
      : route.abort(),
  );
  await page.goto(pages.cnbc.url);
  await page.addScriptTag({ path: bundle });
  return page;
}
try {
  await check(
    "a linked reporting phrase translates once with its sentence, retaining its exact destination and original node on restore",
    async () => {
      const page = await fixture(
        '<h2>Tech giants push back on NSA warning</h2><p id="report">The National Security Agency (NSA) <a href="https://www.nsa.gov/?source=original">said on Wednesday</a> that frontier artificial intelligence models had demonstrated an ability to solve difficult math problems.</p>',
      );
      const result = await page.evaluate(async () => {
        window.originalLink = document.querySelector("#report a");
        const extraction = WWLinks.extractPage("article");
        const queries = [];
        const article = await WWLinks.translateArticle(
          {
            title: extraction.title,
            sourceUrl: extraction.sourceUrl,
            blocks: extraction.blocks.map(({ id, markdown }) => ({
              id,
              markdown,
            })),
          },
          { id: "linked", mode: "free", retention: "medium" },
          async (url) => {
            const q = new URL(String(url)).searchParams.get("q");
            queries.push(q);
            const markers = q.match(/ZXQWW\w+QXZ/g);
            const text = q.startsWith("Tech")
              ? "科技巨头回击NSA警告"
              : `美国国家安全局（NSA）${markers[0]}周三表示${markers[1]}，前沿人工智能模型已经证明能够解决困难的数学问题。`;
            return new Response(
              JSON.stringify([[[text, "", null, null]], null, "en"]),
            );
          },
        );
        window.replacement = new WWLinks.ReadingReplacement(
          extraction.blocks,
          article,
          "click",
          () => {},
        );
        const report = document.querySelector(
          "#report [data-wordweave-learning]",
        ).shadowRoot;
        const clone = document.createElement("div");
        clone.append(
          ...Array.from(report.childNodes, (node) => node.cloneNode(true)),
        );
        clone.querySelectorAll("style,.gloss").forEach((n) => n.remove());
        return {
          text: clone.textContent,
          href: report.querySelector("a").getAttribute("href"),
          label: report.querySelector("a").textContent,
          queries,
        };
      });
      assert.match(result.text, /周三表示/);
      assert.doesNotMatch(result.text, /said on Wednesday|表示.*表示/);
      assert.equal(result.href, "https://www.nsa.gov/?source=original");
      assert.equal(result.label, "周三表示");
      assert.equal(result.queries.length, 2);
      assert.ok(result.queries.some((q) => /\bsaid on Wednesday\b/.test(q)));
      assert.ok(
        result.queries.every((q) => !/nsa\.gov|source=original/.test(q)),
      );
      await mkdir("test-results/extension-links", { recursive: true });
      await page.screenshot({
        path: "test-results/extension-links/reporting-phrase.png",
        fullPage: true,
      });
      assert.equal(
        await page.evaluate(() => {
          replacement.setView("original");
          return document.querySelector("#report a") === originalLink;
        }),
        true,
      );
      await page.evaluate(() => replacement.setView("learning"));
      assert.equal(
        await page.locator("#report [data-wordweave-learning] a").textContent(),
        "周三表示",
      );
      await page.close();
    },
  );

  await check(
    "Latin words remain separated across term buttons and emphasis without changing their forms",
    async () => {
      const page = await fixture("<h2>NSA warning level</h2>");
      const result = await page.evaluate(async () => {
        const extraction = WWLinks.extractPage("article");
        const article = await WWLinks.translateArticle(
          {
            title: extraction.title,
            sourceUrl: extraction.sourceUrl,
            blocks: extraction.blocks.map(({ id, markdown }) => ({
              id,
              markdown,
            })),
          },
          { id: "spaces", mode: "free", retention: "medium" },
          async () =>
            new Response(
              JSON.stringify([
                [["**NSA**警告level", "", null, null]],
                null,
                "en",
              ]),
            ),
        );
        new WWLinks.ReadingReplacement(
          extraction.blocks,
          article,
          "click",
          () => {},
        );
        const root = document.querySelector(
          "[data-wordweave-learning]",
        ).shadowRoot;
        const clone = document.createElement("div");
        clone.append(
          ...Array.from(root.childNodes, (node) => node.cloneNode(true)),
        );
        clone.querySelectorAll("style,.gloss").forEach((n) => n.remove());
        return {
          text: clone.textContent,
          button: root.querySelector("button[data-occurrence]").textContent,
        };
      });
      assert.equal(result.text, "NSA warning level");
      assert.equal(result.button, "warning");
      await page.close();
    },
  );

  await check(
    "a vocabulary card inside a translated link opens the card without navigating away",
    async () => {
      const page = await fixture(
        '<p>Use <a href="https://example.org/reference">critical thinking</a> in decision making.</p>',
      );
      await page.evaluate(async () => {
        const extraction = WWLinks.extractPage("article");
        const article = await WWLinks.translateArticle(
          {
            title: extraction.title,
            sourceUrl: extraction.sourceUrl,
            blocks: extraction.blocks.map(({ id, markdown }) => ({
              id,
              markdown,
            })),
          },
          {
            id: "ai-links",
            mode: "ai",
            retention: "medium",
            ai: {
              baseUrl: "https://api.deepseek.com/v1",
              apiKey: "fixture-key",
              model: "fixture-model",
            },
          },
          async (_url, init) => {
            const block = JSON.parse(JSON.parse(init.body).messages[1].content)
              .blocks[0];
            const [open, close] = WWLinks.draftBlockText(block).match(
              /⟦PROTECTED_\d+_\d+⟧/g,
            );
            const sentence = block.sentences[0].id;
            const content = {
              title: "链接词卡",
              terms: [
                {
                  id: "t1",
                  lemma: "critical thinking",
                  partOfSpeech: "phrase",
                  meaning: "批判性思维",
                  grammar: {
                    article: "",
                    plural: "",
                    infinitive: "",
                    currentForm: "",
                    note: "",
                  },
                  explanation: "思维方式",
                  example: sentence,
                  exampleTranslation: "在决策中运用批判性思维。",
                  category: "technical",
                },
              ],
              paragraphs: [
                {
                  id: block.id,
                  segments: [
                    { type: "text", text: `在决策中运用${open}` },
                    {
                      type: "term",
                      text: "critical thinking",
                      termId: "t1",
                      meaning: "批判性思维",
                      sentence,
                    },
                    { type: "text", text: `${close}。` },
                  ],
                },
              ],
            };
            return new Response(
              JSON.stringify({
                choices: [
                  {
                    finish_reason: "stop",
                    message: { content: JSON.stringify(content) },
                  },
                ],
              }),
            );
          },
        );
        window.cardsOpened = 0;
        new WWLinks.ReadingReplacement(
          extraction.blocks,
          article,
          "click",
          () => {
            cardsOpened++;
          },
        );
      });
      await page
        .locator("[data-wordweave-learning] a button[data-occurrence]")
        .click();
      assert.equal(await page.evaluate(() => cardsOpened), 1);
      assert.equal(page.url(), pages.cnbc.url);
      await page.close();
    },
  );
  console.log(
    `${passed} linked-prose browser checks passed. Translation responses are fixtures; no live CNBC, native MV3 or provider calls.`,
  );
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
