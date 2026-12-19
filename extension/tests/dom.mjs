import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const temporary = await mkdtemp(join(tmpdir(), "wordweave-dom-"));
const bundle = join(temporary, "dom.js");
await build({
  stdin: {
    contents:
      'export { translateArticle } from "./extension/src/translation"; export { extractPage } from "./extension/src/extract"; export { ReadingReplacement } from "./extension/src/render"; export { WordCard } from "./extension/src/word-card"; export { parseSource } from "./src/lib/markdown";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  outfile: bundle,
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "WWDom",
});
const contentBundle = join(temporary, "content.js");
await build({
  entryPoints: ["extension/src/content.ts"],
  outfile: contentBundle,
  bundle: true,
  platform: "browser",
  format: "iife",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"],
  headless: true,
});
let passed = 0;
async function fixture(html, origin = "http://fixture.test") {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 760 },
  });
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>React learning</title></head><body>${html}</body></html>`,
    }),
  );
  await page.goto(`${origin}/article`);
  await page.addScriptTag({ path: bundle });
  return page;
}
async function check(name, action) {
  await action();
  passed++;
  console.log(`✓ ${name}`);
}
try {
  await check("WW-FORUM-001: clipped Discourse headings stay out of public replies", async () => {
    const page = await fixture(`<main>
      <style>
        .clipped { position:absolute; width:1px; height:1px; overflow:hidden }
        .inset { clip-path:inset(0 100% 100% 0) }
      </style>
      <h2 class="sr-only clipped inset" aria-hidden="false">Post by a reader</h2>
      <p>Visible reply</p>
      <div class="clipped" style="clip:rect(0,0,0,0)"><h2>Reader announcement</h2></div>
      <h2 class="sr-only">Visible topic</h2>
      <p style="font-size:10px">Small print</p>
      <p style="margin-top:4000px">Later reply</p>
    </main>`);
    try {
      const blocks = await page.evaluate(() =>
        WWDom.extractPage("article").blocks.map((b) => b.markdown),
      );
      assert.deepEqual(blocks, ["Visible reply", "## Visible topic", "Small print", "Later reply"]);
      assert.equal(await page.locator(".clipped").count(), 2);
    } finally {
      await page.close();
    }
  });

  await check(
    "a trusted popup action starts translation once without a second confirmation; spoofed senders cannot start it",
    async () => {
      const page = await fixture(
        "<article><p>A complete English paragraph for learning.</p></article>",
      );
      await page.evaluate(() => {
        window.messages = [];
        window.chrome = {
          runtime: {
            id: "fixture",
            getURL: () => "chrome-extension://fixture/",
            onMessage: {
              addListener: (handler) => {
                window.contentListener = handler;
              },
            },
            sendMessage: async (message) => {
              window.messages.push(message);
              return {
                ok: true,
                data:
                  message.type === "ww:preferences:get"
                    ? { retention: "medium", glossMode: "first", translationMode: "free" }
                    : { id: "job", status: "pending" },
              };
            },
          },
        };
      });
      await page.addScriptTag({ path: contentBundle });
      await page.evaluate(() =>
        window.contentListener(
          { type: "ww:open", scope: "article" },
          { id: "attacker", url: "http://fixture.test" },
          () => {},
        ),
      );
      assert.equal(
        await page
          .getByRole("button", { name: "开始免费翻译", exact: true })
          .count(),
        0,
      );
      await page.evaluate(() =>
        window.contentListener(
          { type: "ww:open", scope: "article" },
          { id: "fixture", url: "chrome-extension://fixture/popup.html" },
          () => {},
        ),
      );
      await page.waitForFunction(() => window.messages.some((message) => message.type === "ww:job:start"));
      assert.equal(await page.evaluate(() => window.messages.filter((message) => message.type === "ww:job:start").length), 1);
      await page.evaluate(() => window.contentListener({ type: "ww:open", scope: "article" }, { id: "fixture", url: "chrome-extension://fixture/popup.html" }, () => {}));
      assert.equal(await page.evaluate(() => window.messages.filter((message) => message.type === "ww:job:start").length), 1);
      await page.close();
    },
  );
  await check(
    "word card offers meaning and pronunciation without collection or learning-state controls",
    async () => {
      const page = await fixture(
        '<article><p>A paragraph with a word.</p></article><button id="trigger">Open word</button>',
      );
      await page.evaluate(() => {
        window.chrome = {
          runtime: {
            sendMessage: () =>
              new Promise((resolve) => {
                window.finishSaving = resolve;
              }),
          },
        };
        const host = document.createElement("div");
        document.body.append(host);
        const root = host.attachShadow({ mode: "open" });
        const occurrence = {
          vocabularyId: "v1",
          meaning: "避免不必要的重新渲染",
          sentence: "React batches updates to avoid unnecessary re-renders.",
          word: {
            lemma: "avoid unnecessary re-renders",
            explanation: "描述优化的目的。",
            grammar: { note: "" },
            example: "React batches updates to avoid unnecessary re-renders.",
            exampleTranslation: "React 会批量处理更新，避免不必要的重新渲染。",
            user: null,
          },
        };
        const card = new WWDom.WordCard(root, () => {});
        card.open(occurrence, document.querySelector("#trigger"));
      });
      assert.equal(await page.getByRole("button", { name: /收藏|想学|认识|暂不学习/ }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "朗读", exact: true }).count(), 1);
      assert.equal(await page.getByRole("dialog").textContent().then((text) => text.includes("避免不必要的重新渲染")), true);
      await page.getByRole("button", { name: "关闭词卡", exact: true }).click();
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement?.id), "trigger");
      await page.close();
    },
  );
  await check(
    "extracts leaf English blocks, preserves Markdown code/links, excludes navigation and interactive content",
    async () => {
      const page = await fixture(
        '<nav><p>Never translate navigation</p></nav><article><h1>React state</h1><p id="body">React calls <code>setCount(count + 1)</code> with <a href="/docs">documentation</a>.</p><ul><li><p>A nested paragraph keeps its list.</p></li><li>A simple list item.</li></ul><pre><code>const n = 1;\nreturn n &lt; 2;</code></pre><p hidden>Hidden paragraph</p><p><button>Interactive button</button></p><p><code>first\nsecond</code> remains unchanged.</p></article><aside><p>Do not translate sidebar</p></aside>',
      );
      const result = await page.evaluate(() => {
        const extraction = WWDom.extractPage("article");
        return {
          ids: extraction.blocks.map((block) => block.id),
          markdown: extraction.blocks.map((block) => block.markdown),
          shapes: extraction.blocks.map((block) =>
            WWDom.parseSource(block.markdown).map((part) => part.kind),
          ),
          skipped: extraction.skippedMultilineCode,
        };
      });
      assert.deepEqual(result.ids, ["b0", "b1", "b2", "b3"]);
      assert.equal(result.skipped, 1);
      assert.match(result.markdown[1], /`setCount\(count \+ 1\)`/);
      assert.match(
        result.markdown[1],
        /\[documentation\]\(<http:\/\/fixture.test\/docs>\)/,
      );
      assert.deepEqual(result.shapes, [
        ["heading"],
        ["paragraph"],
        ["paragraph"],
        ["paragraph"],
      ]);
      await page.close();
    },
  );
  await check(
    "literal Markdown punctuation and all-space inline code preserve original text",
    async () => {
      const page = await fixture(
        "<main><p>1. A sentence with &amp;copy; and *stars*.</p><p>- A dash remains plain text.</p><p>Example <code>   </code> stays the same.</p></main>",
      );
      const result = await page.evaluate(() =>
        WWDom.extractPage("article").blocks.map((block) => ({
          markdown: block.markdown,
          parsed: WWDom.parseSource(block.markdown),
        })),
      );
      assert(
        result.every(
          (block) =>
            block.parsed.length === 1 && block.parsed[0].kind === "paragraph",
        ),
      );
      assert.match(result[2].markdown, /`   `/);
      await page.close();
    },
  );
  await check(
    "selection expands to complete paragraphs without sending adjacent text",
    async () => {
      const page = await fixture(
        '<article><p id="one">The first sentence is complete.</p><p id="two">The second paragraph is private.</p></article>',
      );
      const result = await page.evaluate(() => {
        const range = document.createRange();
        range.setStart(document.querySelector("#one").firstChild, 4);
        range.setEnd(document.querySelector("#one").firstChild, 9);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return WWDom.extractPage("selection").blocks.map(
          (block) => block.markdown,
        );
      });
      assert.equal(result.length, 1);
      assert.match(result[0], /^The first sentence/);
      await page.close();
    },
  );
  await check("selecting a span in an X post extracts that complete post, including links and emoji, without adjacent replies or the composer", async () => {
    const page = await fixture('<main><div role="textbox" contenteditable="true">A private draft.</div><article><div data-testid="tweetText"><span id="selected">This is the first sentence.</span><br><span>Read the </span><a href="/reference">reference</a><span> before tomorrow.</span><img alt="😀"></div></article><article><div data-testid="tweetText"><span>An adjacent reply should stay private.</span></div></article></main>');
    const result = await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("#selected"));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return WWDom.extractPage("selection").blocks.map((block) => block.markdown);
    });
    assert.equal(result.length, 1);
    assert.match(result[0], /This is the first sentence/);
    assert.match(result[0], /\[reference\]\(<http:\/\/fixture.test\/reference>\)/);
    assert.match(result[0], /before tomorrow/);
    assert.match(result[0], /😀/);
    assert.doesNotMatch(result[0], /private draft|adjacent reply/);
    await page.close();
  });

  await check(
    "oversized inputs fail explicitly instead of truncating",
    async () => {
      const page = await fixture(
        `<article>${Array.from({ length: 81 }, () => "<p>A complete English paragraph.</p>").join("")}</article>`,
      );
      const error = await page.evaluate(() => {
        try {
          WWDom.extractPage("article");
        } catch (error) {
          return error.message;
        }
      });
      assert.match(error, /81 段/);
      assert.match(error, /没有被截断/);
      await page.setContent(
        `<main><p>${"React state ".repeat(2000)}</p></main>`,
      );
      const characterError = await page.evaluate(() => {
        try {
          WWDom.extractPage("article");
        } catch (error) {
          return error.message;
        }
      });
      assert.match(characterError, /20,000/);
      await page.close();
    },
  );
  await check(
    "in-place replacement renders safe code/link/terms, click-only mode hides glosses, original nodes retain events",
    async () => {
      const page = await fixture(
        '<article><p id="body">React calls <code>setCount(count + 1)</code> with <a id="link" href="/docs">documentation</a> to avoid unnecessary re-renders.</p><pre id="code"><code>const n = 1;\nreturn n &lt; 2;</code></pre></article>',
      );
      await page.evaluate(() => {
        window.originalLink = document.querySelector("#link");
        window.clicks = 0;
        window.originalLink.addEventListener("click", (event) => {
          event.preventDefault();
          window.clicks++;
        });
        window.originalHTML = document.querySelector("#body").innerHTML;
        window.originalCode = document.querySelector("#code").textContent;
        const extraction = WWDom.extractPage("article");
        const occurrence = {
          id: "o1",
          vocabularyId: "v1",
          sourceId: "b0",
          form: "avoid unnecessary re-renders",
          meaning: "避免不必要的重新渲染",
          sentence: "React calls setCount to avoid unnecessary re-renders.",
          targetKind: "new",
          word: {
            id: "v1",
            language: "en",
            lemma: "avoid unnecessary re-renders",
            user: null,
          },
        };
        window.session = new WWDom.ReadingReplacement(
          extraction.blocks,
          {
            version: {
              paragraphs: [
                {
                  sourceId: "b0",
                  segments: [
                    {
                      type: "text",
                      text: "React 调用 `setCount(count + 1)` 并阅读 [documentation](<http://fixture.test/docs>) 以 ",
                    },
                    {
                      type: "term",
                      text: "avoid unnecessary re-renders",
                      occurrenceId: "o1",
                    },
                  ],
                },
              ],
              occurrences: [occurrence],
            },
          },
          "all",
          () => {},
        );
      });
      assert.equal(
        await page.locator("[data-wordweave-learning] code").textContent(),
        "setCount(count + 1)",
      );
      assert.equal(
        await page.locator("[data-wordweave-learning] a").getAttribute("href"),
        "http://fixture.test/docs",
      );
      assert.equal(
        await page
          .getByRole("button", {
            name: "查看词卡：avoid unnecessary re-renders",
          })
          .count(),
        1,
      );
      assert.equal(await page.locator(".gloss").isVisible(), true);
      await page.evaluate(() =>
        window.session.setGlossMode("click"),
      );
      assert.equal(await page.locator(".gloss").isVisible(), false);
      await page.getByRole("button", { name: "切换本段原文与学习版" }).click();
      assert.equal(await page.locator("#link").count(), 1);
      await page.getByRole("button", { name: "切换本段原文与学习版" }).click();
      await page.evaluate(() => window.session.restore());
      await page.locator("#link").click();
      const restored = await page.evaluate(() => ({
        equal: originalLink === document.querySelector("#link"),
        html: document.querySelector("#body").innerHTML === originalHTML,
        code: document.querySelector("#code").textContent === originalCode,
        clicks,
      }));
      assert.deepEqual(restored, {
        equal: true,
        html: true,
        code: true,
        clicks: 1,
      });
      await page.close();
    },
  );
  await check("model HTML and dangerous URLs never execute", async () => {
    const page = await fixture(
      "<article><p>Safe English paragraph.</p></article>",
    );
    await page.evaluate(() => {
      window.pwned = false;
      const extraction = WWDom.extractPage("article");
      new WWDom.ReadingReplacement(
        extraction.blocks,
        {
          version: {
            paragraphs: [
              {
                sourceId: "b0",
                segments: [
                  {
                    type: "text",
                    text: '<img src=x onerror="window.pwned=true"> [bad](javascript:alert(1)) <script>window.pwned=true</script>',
                  },
                ],
              },
            ],
            occurrences: [],
          },
        },
        "all",
        () => {},
      );
    });
    assert.equal(
      await page
        .locator(
          "[data-wordweave-learning] img, [data-wordweave-learning] script, [data-wordweave-learning] a",
        )
        .count(),
      0,
    );
    assert.equal(await page.evaluate(() => window.pwned), false);
    assert.match(
      await page
        .locator("[data-wordweave-learning]")
        .evaluate((host) => host.shadowRoot.textContent),
      /<img/,
    );
    await page.close();
  });
  await check(
    "first-occurrence gloss follows visible paragraph order rather than database ordering",
    async () => {
      const page = await fixture(
        '<article><p id="a">Paragraph A before a page change.</p><p id="b">Paragraph B containing a useful phrase.</p><p id="c">Paragraph C repeats the same phrase.</p></article>',
      );
      await page.evaluate(() => {
        const extraction = WWDom.extractPage("article");
        document.querySelector("#a").textContent = "Changed by website.";
        const occurrences = [2, 1, 0].map((index) => ({
          id: `o${index}`,
          vocabularyId: "v1",
          sourceId: `b${index}`,
          form: "useful phrase",
          meaning: "有用的表达",
          word: { user: null },
        }));
        new WWDom.ReadingReplacement(
          extraction.blocks,
          {
            version: {
              paragraphs: extraction.blocks.map((block, index) => ({
                sourceId: block.id,
                segments: [
                  {
                    type: "term",
                    text: "useful phrase",
                    occurrenceId: `o${index}`,
                  },
                ],
              })),
              occurrences,
            },
          },
          "first",
          () => {},
        );
      });
      assert.equal(await page.locator("#b .gloss").isVisible(), true);
      assert.equal(await page.locator("#c .gloss").isVisible(), false);
      await page.close();
    },
  );
  await check(
    "dynamic content changes are skipped and never overwritten during restore",
    async () => {
      const page = await fixture(
        '<article><p id="a">Original paragraph A.</p><p id="b">Original paragraph B.</p></article>',
      );
      const result = await page.evaluate(() => {
        const extraction = WWDom.extractPage("article");
        document.querySelector("#a").textContent =
          "Changed by website before generation.";
        const session = new WWDom.ReadingReplacement(
          extraction.blocks,
          {
            version: {
              paragraphs: extraction.blocks.map((block) => ({
                sourceId: block.id,
                segments: [{ type: "text", text: "学习版" }],
              })),
              occurrences: [],
            },
          },
          "first",
          () => {},
        );
        document.querySelector("#b").textContent =
          "Changed by website while reading.";
        return {
          count: session.count,
          skipped: session.skipped,
          restoreSkipped: session.restore(),
          a: document.querySelector("#a").textContent,
          b: document.querySelector("#b").textContent,
        };
      });
      assert.deepEqual(result, {
        count: 0,
        skipped: 1,
        restoreSkipped: 1,
        a: "Changed by website before generation.",
        b: "Changed by website while reading.",
      });
      await page.close();
    },
  );
  await check("out-of-order chunks preserve existing DOM, reading position, original view and first-occurrence glosses", async () => {
    const page = await fixture(`<article><p id="a">${"Earlier English text taking vertical space. ".repeat(220)}</p><p id="b">Later English paragraph containing a useful phrase.</p><p id="c">A final English paragraph.</p></article><div style="height:1800px" aria-hidden="true"></div>`);
    const result = await page.evaluate(() => {
      const extraction = WWDom.extractPage("article");
      const make = (indices) => ({ version: {
        paragraphs: indices.map((index) => ({ sourceId: `b${index}`, segments: [{ type: "term", text: "useful phrase", occurrenceId: `o${index}` }] })),
        occurrences: indices.map((index) => ({ id: `o${index}`, sourceId: `b${index}`, vocabularyId: "v1", form: "useful phrase", meaning: "有用的表达", word: { user: null } })),
      } });
      const original = document.querySelector("article").innerHTML;
      const session = new WWDom.ReadingReplacement(extraction.blocks, make([1]), "first", () => {});
      const host = document.querySelector('#b [data-wordweave-learning]');
      document.querySelector("#b").scrollIntoView();
      const before = document.querySelector("#b").getBoundingClientRect().top;
      session.append(make([0, 1]));
      const shift = Math.abs(document.querySelector("#b").getBoundingClientRect().top - before);
      const sameHost = host === document.querySelector('#b [data-wordweave-learning]');
      const firstVisible = !document.querySelector('#a [data-wordweave-learning]').shadowRoot.querySelector('.gloss').hidden;
      const laterHidden = host.shadowRoot.querySelector('.gloss').hidden;
      session.setView("original");
      session.append(make([0, 1, 2]));
      const finalStaysOriginal = document.querySelector("#c").textContent.includes("A final English paragraph.");
      const count = session.count;
      const skipped = session.skipped;
      session.restore();
      return { shift, sameHost, firstVisible, laterHidden, finalStaysOriginal, count, skipped, restored: document.querySelector("article").innerHTML === original };
    });
    assert.ok(result.shift <= 2, `Reading anchor moved ${result.shift}px`);
    assert.deepEqual({ ...result, shift: 0 }, { shift: 0, sameHost: true, firstVisible: true, laterHidden: true, finalStaysOriginal: true, count: 3, skipped: 0, restored: true });
    await page.close();
  });

  await check("restore ignores late results; Show translation resumes the same in-flight job without resubmitting", async () => {
    const page = await fixture('<article><p>First English source paragraph.</p><p>Second English source paragraph.</p></article>');
    const original = await page.locator("article").innerHTML();
    await page.evaluate(() => {
      let input;
      let polls = 0;
      window.jobStarts = 0;
      const result = (all = false) => ({ version: { paragraphs: input.blocks.slice(0, all ? 2 : 1).map((block) => ({ sourceId: block.id, segments: [{ type: "text", text: "这段已经翻译。" }] })), occurrences: [] } });
      window.chrome = { runtime: {
        id: "fixture", getURL: () => "chrome-extension://fixture/",
        onMessage: { addListener: (listener) => { window.contentListener = listener; } },
        sendMessage: async (message) => {
          if (message.type === "ww:launcher:get") return { ok: true, data: { enabled: false } };
          if (message.type === "ww:preferences:get") return { ok: true, data: { retention: "medium", glossMode: "first", translationMode: "free" } };
          if (message.type === "ww:job:start") { window.jobStarts++; input = message.input; return { ok: true, data: { id: "j1", status: "running" } }; }
          if (++polls === 1) return { ok: true, data: { id: "j1", status: "running", article: result(), revision: 1 } };
          if (polls > 2) return { ok: true, data: { id: "j1", status: "succeeded", article: result(true), revision: 2 } };
          return new Promise((resolve) => { window.finishPoll = () => resolve({ ok: true, data: { id: "j1", status: "succeeded", article: result(true), revision: 2 } }); });
        },
      } };
    });
    await page.addScriptTag({ path: contentBundle });
    await page.evaluate(() => window.contentListener({ type: "ww:open", scope: "article" }, { id: "fixture", url: "chrome-extension://fixture/popup.html" }, () => {}));
    await page.waitForFunction(() => typeof window.finishPoll === "function");
    assert.equal(await page.locator("[data-wordweave-learning]").count(), 1);
    await page.evaluate(() => {
      window.contentListener({ type: "ww:restore" }, { id: "fixture", url: "chrome-extension://fixture/popup.html" }, () => {});
      window.finishPoll();
    });
    await page.waitForTimeout(350);
    assert.equal(await page.locator("article").innerHTML(), original);
    assert.equal(await page.locator("[data-wordweave-learning]").count(), 0);
    assert.equal(await page.getByText("语境 · 翻译完成", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "显示翻译", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll("[data-wordweave-learning]").length === 2);
    assert.equal(await page.evaluate(() => window.jobStarts), 1);
    await page.close();
  });

  await check("restoring then showing while job creation is pending does not resubmit or get stuck on a late error", async () => {
    for (const failure of [false, true]) {
      const page = await fixture('<article><p>A full English sentence for the pending start test.</p></article>');
      await page.evaluate((failure) => {
        window.jobStarts = 0;
        window.chrome = { runtime: {
          id: "fixture", getURL: () => "chrome-extension://fixture/",
          onMessage: { addListener: (listener) => { window.contentListener = listener; } },
          sendMessage: async (message) => {
            if (message.type === "ww:preferences:get") return { ok: true, data: { retention: "medium", glossMode: "first", translationMode: "free" } };
            if (message.type === "ww:job:start") {
              window.jobStarts++;
              return new Promise((resolve) => { window.finishStart = () => resolve(failure ? { ok: false, error: "服务暂不可用" } : { ok: true, data: { id: "pending-start", status: "running" } }); });
            }
            return { ok: true, data: { id: "pending-start", status: "succeeded", revision: 1, article: { version: { paragraphs: [{ sourceId: "b0", segments: [{ type: "text", text: "完整的中文译文。" }] }], occurrences: [] } } } };
          },
        } };
      }, failure);
      await page.addScriptTag({ path: contentBundle });
      const command = (type) => page.evaluate((type) => window.contentListener({ type, scope: "article" }, { id: "fixture", url: "chrome-extension://fixture/popup.html" }, () => {}), type);
      await command("ww:open");
      await page.waitForFunction(() => typeof window.finishStart === "function");
      await command("ww:restore");
      await command("ww:show-translation");
      await page.evaluate(() => window.finishStart());
      if (failure) await page.getByRole("button", { name: "重试免费翻译", exact: true }).waitFor({ state: "visible" });
      else await page.locator("[data-wordweave-learning]").waitFor({ state: "visible" });
      assert.equal(await page.evaluate(() => window.jobStarts), 1);
      assert.equal(await page.getByText("语境 · 正在翻译", { exact: true }).count(), 0);
      await page.close();
    }
  });

  await check("German page translates in both directions and changing language restores original before replacing", async () => {
    const original = "Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung.";
    const page = await fixture(`<article><p id="german-source">${original}</p></article>`, "https://fixture.test");
    await page.evaluate(() => {
      window.prefs = { sourceLanguage: "de", targetLanguage: "zh-CN", retention: "medium", glossMode: "first", translationMode: "free" };
      window.translations = [];
      window.jobs = new Map();
      window.chrome = { runtime: {
        id: "fixture", getURL: () => "chrome-extension://fixture/",
        onMessage: { addListener: (listener) => { window.contentListener = listener; } },
        sendMessage: async (message) => {
          if (message.type === "ww:preferences:get") return { ok: true, data: window.prefs };
          if (message.type === "ww:launcher:get") return { ok: true, data: { enabled: false } };
          if (message.type === "ww:job:start") {
            const id = `german-${window.jobs.size}`;
            const article = await WWDom.translateArticle(message.input, { ...window.prefs, id, mode: "free" }, async (url) => {
              const request = new URL(url); window.translations.push({ source: request.searchParams.get("sl"), target: request.searchParams.get("tl") });
              const t = request.searchParams.get("tl") === "en" ? "Data protection and reliability are important prerequisites for secure data processing." : "数据保护和可靠性是安全数据处理的重要前提条件。";
              return new Response(JSON.stringify([[[t]]]), { headers: { "content-type": "application/json" } });
            });
            const job = { id, status: "succeeded", article, revision: 1 };
            window.jobs.set(id, job); return { ok: true, data: { id, status: "succeeded" } };
          }
          if (message.type === "ww:job:get") return { ok: true, data: window.jobs.get(message.id) };
          return { ok: true, data: {} };
        },
      } };
    });
    await page.addScriptTag({ path: contentBundle });
    const command = (message) => page.evaluate((message) => new Promise((resolve) => window.contentListener(message, { id: "fixture", url: "chrome-extension://fixture/popup.html" }, resolve)), message);
    await command({ type: "ww:open", scope: "article" });
    await page.locator("[data-wordweave-learning]").waitFor();
    assert.ok((await page.locator("[data-wordweave-learning]").evaluate((host) => host.shadowRoot.textContent)).includes("重要前提条件"));
    await page.evaluate(() => { window.prefs.targetLanguage = "en"; });
    await command({ type: "ww:languages", sourceLanguage: "de", targetLanguage: "en" });
    assert.equal(await page.locator("#german-source").innerText(), original);
    assert.equal(await page.locator("[data-wordweave-learning]").count(), 0);
    await command({ type: "ww:open", scope: "article" });
    await page.locator("[data-wordweave-learning]").waitFor();
    const mixed = await page.locator("[data-wordweave-learning]").evaluate((host) => host.shadowRoot.textContent);
    assert.ok(mixed.includes("are important"));
    assert.ok(mixed.includes("Datenschutz"));
    assert.equal(/[\u3400-\u9fff]/.test(mixed), false);
    assert.deepEqual(await page.evaluate(() => window.translations), [{ source: "de", target: "zh-CN" }, { source: "de", target: "en" }]);
    await command({ type: "ww:restore" });
    assert.equal(await page.locator("#german-source").innerText(), original);
    await page.close();
  });

  await check("German word cards select a German speech voice", async () => {
    const page = await fixture('<button id="trigger">Zuverlässigkeit</button>');
    await page.evaluate(() => {
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
        getVoices: () => [{ lang: "en-US" }, { lang: "de-DE" }], cancel: () => {},
        speak: (utterance) => { window.spoken = { text: utterance.text, lang: utterance.lang }; },
      } });
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      const host = document.createElement("div"); document.body.append(host);
      const card = new WWDom.WordCard(host.attachShadow({ mode: "open" }));
      card.open({ vocabularyId: "de", meaning: "reliability", sentence: "Zuverlässigkeit ist wichtig.", word: {
        language: "de", lemma: "Zuverlässigkeit", explanation: "A German noun.", grammar: { note: "" },
        example: "Zuverlässigkeit ist wichtig.", exampleTranslation: "Reliability matters.", user: null,
      } }, document.querySelector("#trigger"));
    });
    await page.getByText("DEUTSCH · 语境词卡", { exact: true }).waitFor();
    await page.getByRole("button", { name: "朗读", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.spoken), { text: "Zuverlässigkeit", lang: "de-DE" });
    await page.close();
  });

  console.log(`${passed} extension DOM browser checks passed.`);
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
