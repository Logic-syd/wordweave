/** Actual extractor/renderer/controller in Chromium; Chrome messages use explicit
 * fixtures. Optional local saved HTML exercises independent real-world markup.
 * This does not test a signed-in X session, native MV3, or provider quality. */
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

const temporary = await mkdtemp(join(tmpdir(), "wordweave-x-article-"));
const bundle = join(temporary, "article.js");
const content = join(temporary, "content.js");
await build({
  stdin: {
    contents:
      'export { extractPage, splitExtraction } from "./extension/src/extract"; export { ReadingReplacement } from "./extension/src/render";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  outfile: bundle,
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "WWArticle",
});
await build({
  entryPoints: ["extension/src/content.ts"],
  outfile: content,
  bundle: true,
  platform: "browser",
  format: "iife",
});
const [extractCode, contentCode, articleHtml] = await Promise.all([
  readFile(bundle, "utf8"),
  readFile(content, "utf8"),
  readFile("extension/tests/fixtures/x-article.html", "utf8"),
]);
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
async function fixture(html = articleHtml) {
  const page = await browser.newPage({
    viewport: { width: 1250, height: 900 },
  });
  page.setDefaultTimeout(10000);
  await page.route("**/*", (route) =>
    route.request().url() === "http://article.test/longform"
      ? route.fulfill({
          body: html,
          contentType: "text/html; charset=utf-8",
          headers: {
            "Content-Security-Policy":
              "default-src 'none'; style-src 'unsafe-inline'",
          },
        })
      : route.abort(),
  );
  await page.goto("http://article.test/longform");
  await page.evaluate(extractCode);
  return page;
}
async function command(page, type = "ww:open") {
  await page.evaluate(
    (type) =>
      window.contentListener(
        { type, scope: "article" },
        { id: "fixture", url: "chrome-extension://fixture/popup.html" },
        () => {},
      ),
    type,
  );
}
async function installController(page, options = {}) {
  await page.evaluate((options) => {
    window.inputs = [];
    let polls = 0;
    let failedOnce = false;
    const results = (message) => {
      const index = Number(message.id.slice(1));
      const input = window.inputs[index];
      const blocks = options.titleOnly
        ? input.blocks.slice(0, 1)
        : input.blocks;
      return {
        ok: true,
        data: {
          id: message.id,
          status: "succeeded",
          revision: 1,
          article: {
            version: {
              paragraphs: blocks.map((block) => ({
                sourceId: block.id,
                segments: [
                  { type: "text", text: `完整段落测试译文 ${block.id}。` },
                ],
              })),
              occurrences: [],
            },
          },
        },
      };
    };
    window.chrome = {
      runtime: {
        id: "fixture",
        getURL: () => "chrome-extension://fixture/",
        onMessage: {
          addListener: (listener) => {
            window.contentListener = listener;
          },
        },
        sendMessage: async (message) => {
          if (message.type === "ww:preferences:get")
            return {
              ok: true,
              data: {
                retention: "medium",
                glossMode: "first",
                translationMode: "free",
              },
            };
          if (message.type === "ww:job:start") {
            window.inputs.push(message.input);
            return {
              ok: true,
              data: { id: `j${window.inputs.length - 1}`, status: "running" },
            };
          }
          if (message.type === "ww:job:retry")
            return { ok: true, data: { id: message.id, status: "running" } };
          if (message.type !== "ww:job:get") return { ok: true, data: null };
          if (options.failSecond && message.id === "j1" && !failedOnce) {
            failedOnce = true;
            return {
              ok: true,
              data: { id: "j1", status: "failed", error: "第二批测试失败" },
            };
          }
          if (options.holdFirst && polls++ === 0)
            return new Promise((resolve) => {
              window.finishPoll = () => resolve(results(message));
            });
          return results(message);
        },
      },
    };
  }, options);
  await page.evaluate(contentCode);
}
async function longFixture(count, words = 1) {
  const page = await fixture();
  await page.evaluate(
    ({ count, words }) => {
      const root = document.querySelector(".public-DraftEditor-content");
      root.replaceChildren();
      for (let index = 0; index < count; index++) {
        const paragraph = document.createElement("div");
        paragraph.className = "longform-unstyled";
        paragraph.dataset.block = "true";
        paragraph.textContent =
          `Paragraph ${index}: ` +
          "Read every detail and question an unsupported claim. ".repeat(words);
        root.append(paragraph);
      }
    },
    { count, words },
  );
  return page;
}

try {
  await check(
    "X long articles include DIV titles, read-only Draft paragraphs, inline formatting and lists; exclude interface, replies, editor and code",
    async () => {
      const page = await fixture();
      const result = await page.evaluate(() => {
        const r = WWArticle.extractPage("article");
        return {
          type: r.contentType,
          blocks: r.blocks.map((b) => ({
            text: b.markdown,
            heading: b.heading,
            presentation: b.presentation,
          })),
        };
      });
      assert.equal(result.type, "x-article");
      assert.equal(result.blocks.length, 6);
      assert.equal(result.blocks.filter((b) => !b.heading).length, 4);
      assert.ok(result.blocks.every((b) => b.presentation === "parallel"));
      assert.match(result.blocks[0].text, /^# Critical thinking/);
      assert.match(result.blocks[1].text, /A fast answer.*Read the evidence/);
      assert.match(result.blocks[2].text, /\*\*Choose one important claim\*\*/);
      assert.match(
        result.blocks[2].text,
        /\[original source\]\(<https:\/\/example.org\/evidence>\)/,
      );
      assert.match(result.blocks[3].text, /^## Make room/);
      assert.doesNotMatch(
        JSON.stringify(result),
        /Private unsent|Trending terms|Notifications|JavaScript|preserve code|123 views|reply outside/,
      );
      await page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector("#paragraph-one span"));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      assert.deepEqual(
        await page.evaluate(() =>
          WWArticle.extractPage("selection").blocks.map((b) => b.element.id),
        ),
        ["paragraph-one"],
      );
      await page.close();
    },
  );

  await check(
    "a title/loading shell or unrecognized article body stops before any provider request, never translates interface headings",
    async () => {
      for (const body of [
        "",
        "<div>Long article prose in an unknown block structure should never be silently ignored or treated as translated.</div>",
      ]) {
        const page = await fixture();
        await page.evaluate((body) => {
          document.querySelector(".public-DraftEditor-content").innerHTML =
            body;
        }, body);
        await installController(page);
        await command(page);
        await expect(
          page.getByText("语境 · 等待原文正文", { exact: true }),
        ).toBeVisible();
        assert.equal(await page.evaluate(() => window.inputs.length), 0);
        assert.equal(
          await page.locator("[data-wordweave-learning]").count(),
          0,
        );
        assert.equal(
          await page.locator("#interface-heading").textContent(),
          "Article",
        );
        await page.close();
      }
    },
  );

  await check(
    "unrecognized prose cannot be hidden by recognized subheadings; intentional paragraph selection still works",
    async () => {
      const page = await fixture();
      await page.evaluate(() => {
        const extra = document.createElement("div");
        extra.textContent =
          "This important paragraph uses a different structure and must not silently disappear. ".repeat(
            10,
          );
        document.querySelector(".public-DraftEditor-content").append(extra);
      });
      const error = await page.evaluate(() => {
        try {
          WWArticle.extractPage("article");
        } catch (e) {
          return e.message;
        }
      });
      assert.match(error, /识别不完整/);
      await page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector("#paragraph-one"));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      assert.equal(
        await page.evaluate(
          () => WWArticle.extractPage("selection").blocks.length,
        ),
        1,
      );
      await page.close();
    },
  );

  await check(
    "long article batches preserve every block and order under both count and character limits",
    async () => {
      const page = await longFixture(95);
      const result = await page.evaluate(() => {
        const r = WWArticle.extractPage("article"),
          batches = WWArticle.splitExtraction(r);
        return {
          ids: r.blocks.map((b) => b.id),
          batchIds: batches.flatMap((b) => b.blocks.map((p) => p.id)),
          sizes: batches.map((b) => b.blocks.length),
        };
      });
      assert.deepEqual(result.sizes, [80, 16]);
      assert.deepEqual(result.ids, result.batchIds);
      await page.close();
      const large = await longFixture(45, 12);
      const limits = await large.evaluate(() => {
        const r = WWArticle.extractPage("article"),
          b = WWArticle.splitExtraction(r);
        return {
          blocks: r.blocks.length,
          expected: r.characters,
          sizes: b.map((x) => x.blocks.length),
          characters: b.map((x) => x.characters),
        };
      });
      assert.ok(
        limits.characters.length > 1 &&
          limits.characters.every((x) => x <= 20000),
      );
      assert.equal(
        limits.sizes.reduce((a, b) => a + b),
        limits.blocks,
      );
      assert.equal(
        limits.characters.reduce((a, b) => a + b),
        limits.expected,
      );
      await large.close();
    },
  );

  await check(
    "controller translates all long-article batches and restores native DOM; display toggles never resubmit",
    async () => {
      const page = await longFixture(95);
      const original = await page
        .locator("[data-testid=twitterArticleReadView]")
        .innerHTML();
      await installController(page);
      await command(page);
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 96);
      assert.deepEqual(
        await page.evaluate(() => window.inputs.map((i) => i.blocks.length)),
        [80, 16],
      );
      await command(page, "ww:restore");
      assert.equal(
        await page.locator("[data-testid=twitterArticleReadView]").innerHTML(),
        original,
      );
      await command(page, "ww:show-translation");
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 96);
      assert.equal(await page.evaluate(() => window.inputs.length), 2);
      await expect(page.getByText(/已翻译 95 \/ 95 段正文/)).toBeVisible();
      await page.close();
    },
  );

  await check(
    "restoring a pending long article pauses unsent batches; Show translation reuses results and explicit resume sends the rest",
    async () => {
      const page = await longFixture(95);
      await installController(page, { holdFirst: true });
      await command(page);
      await page.waitForFunction(() => typeof window.finishPoll === "function");
      await command(page, "ww:restore");
      await page.evaluate(() => window.finishPoll());
      await command(page, "ww:show-translation");
      await expect(
        page.getByText("语境 · 正文尚未译完", { exact: true }),
      ).toBeVisible();
      assert.equal(await page.evaluate(() => window.inputs.length), 1);
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 80);
      await page
        .getByRole("button", { name: "继续翻译剩余正文", exact: true })
        .click();
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      assert.equal(await page.evaluate(() => window.inputs.length), 2);
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 96);
      await page.close();
    },
  );

  await check(
    "a failed later batch leaves previous paragraphs readable, reports incomplete, and retries only the failed batch",
    async () => {
      const page = await longFixture(95);
      await installController(page, { failSecond: true });
      await command(page);
      await expect(
        page.getByText("语境 · 部分翻译未完成", { exact: true }),
      ).toBeVisible();
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 80);
      await page.getByRole("button", { name: "重试翻译", exact: true }).click();
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      assert.equal(await page.evaluate(() => window.inputs.length), 2);
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 96);
      await page.close();
    },
  );

  await check(
    "a provider success containing only a translated title cannot produce a completed-article status",
    async () => {
      const page = await fixture();
      await installController(page, { titleOnly: true });
      await command(page);
      await expect(
        page.getByText("语境 · 正文尚未译完", { exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.getByText("语境 · 翻译完成", { exact: true }).count(),
        0,
      );
      await page.close();
    },
  );

  await check(
    "an edited X paragraph can be translated again without counting its stale snapshot twice",
    async () => {
      const page = await fixture();
      await installController(page);
      await command(page);
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      await page.evaluate(() => {
        document.querySelector("#paragraph-one span").firstChild.nodeValue =
          "The author has changed this paragraph. ";
      });
      await expect(
        page.locator("#paragraph-one + [data-wordweave-post]"),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "展开", exact: true }).click();
      await page
        .getByRole("button", { name: "翻译新内容", exact: true })
        .click();
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      assert.deepEqual(
        await page.evaluate(() => window.inputs.map((i) => i.blocks.length)),
        [6, 1],
      );
      await page.getByRole("button", { name: "展开", exact: true }).click();
      await expect(page.getByText(/已翻译 4 \/ 4 段正文/)).toBeVisible();
      await page.close();
    },
  );

  if (process.env.WORDWEAVE_X_SNAPSHOT) {
    await check(
      "independently saved real X article: all recognized paragraphs render across batches and restore without mutating source",
      async () => {
        const page = await fixture(
          await readFile(process.env.WORDWEAVE_X_SNAPSHOT, "utf8"),
        );
        const before = await page
          .locator("[data-testid=twitterArticleReadView]")
          .innerHTML();
        const extraction = await page.evaluate(() => {
          const r = WWArticle.extractPage("article");
          return {
            count: r.blocks.length,
            body: r.blocks.filter((b) => !b.heading).length,
            characters: r.characters,
          };
        });
        assert.ok(
          extraction.count > 80,
          "Snapshot must exercise multiple batches",
        );
        await installController(page);
        await command(page);
        await expect(
          page.getByText("语境 · 翻译完成", { exact: true }),
        ).toBeVisible();
        assert.equal(
          await page.locator("[data-wordweave-learning]").count(),
          extraction.count,
        );
        assert.equal(
          await page.evaluate(
            () => window.inputs.flatMap((i) => i.blocks).length,
          ),
          extraction.count,
        );
        const payload = await page.evaluate(() =>
          window.inputs
            .map((i) => i.blocks.map((b) => b.markdown).join("\n"))
            .join("\n"),
        );
        assert.doesNotMatch(
          payload,
          /^# (Article|Conversation|Trending now|What's happening)$/m,
        );
        await command(page, "ww:restore");
        assert.equal(
          await page
            .locator("[data-testid=twitterArticleReadView]")
            .innerHTML(),
          before,
        );
        console.log(
          `  Saved-page coverage: ${extraction.count} blocks (${extraction.body} body), ${extraction.characters} characters. Translation responses are test fixtures.`,
        );
        await page.close();
      },
    );
  }
  console.log(`${passed} X article browser checks passed.`);
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
