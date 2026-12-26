import assert from "node:assert/strict";
import { checkLongWeb } from "./long-web.mjs";
import pages from "./fixtures/reading-pages.json" with { type: "json" };
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const temporary = await mkdtemp(join(tmpdir(), "wordweave-dom-"));
const bundle = join(temporary, "dom.js");
await build({
  stdin: {
    contents:
      'export { translateArticle } from "./extension/src/translation"; export { extractPage, splitExtraction } from "./extension/src/extract"; export { ReadingReplacement } from "./extension/src/render"; export { WordCard } from "./extension/src/word-card"; export { parseSource } from "./src/lib/markdown";',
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
  await check("a Google Sheets canvas does not send the editor or menus for article translation", async () => {
    const page = await fixture(
      await readFile("extension/tests/fixtures/sheets-canvas.html", "utf8"),
      pages.sheets.url,
    );
    await assert.rejects(
      page.evaluate(() => WWDom.extractPage("article")),
      /Google 表格.*画布/,
    );
    await page.close();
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
    "standalone word card without a translation job offers pronunciation but cannot write to the notebook",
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
          form: "avoid unnecessary re-renders",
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
      assert.equal(await page.getByRole("button", { name: /加入生词本|已加入|想学|认识|暂不学习/ }).count(), 0);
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

  await checkLongWeb(
    check,
    browser,
    await readFile(bundle, "utf8"),
    await readFile(contentBundle, "utf8"),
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
  await check("repetition limits use the current sense, language and verified form and restore exact linked prose", async () => {
    const page = await fixture("<article>" + Array.from({length: 8}, (_,i) =>
      '<p id="w'+i+'">Some complete original prose in this test paragraph number '+i+'.</p>').join("")+"</article>");
    const result = await page.evaluate(() => {
      const blocks = WWDom.extractPage("article").blocks;
      const examples = [
        ["warning", "警告"], ["Warning", "警告"], ["warning", "警告"], ["warning", "警示"],
        ["Datenbanken","数据库","de","Datenbank"], ["Datenbank","数据库","de"],
        ["Datenbank","数据库","en"], ["Datenbank","database","de"],
      ];
      const article = (indices) => ({id:"batch", version:{
        paragraphs:indices.map(i=>({sourceId:blocks[i].id, segments:[
          {type:"text", text: i===2 ? "[**NSA**" : "前文"},
          {type:"term",text:examples[i][0],occurrenceId:"o"+i},
          {type:"text",text: i===2 ? "level](https://example.org/)。" : "。"}
        ]})),
        occurrences:indices.map(i=>({
          id:"o"+i, sourceId:blocks[i].id, vocabularyId:"v"+i, form:examples[i][0],
          verifiedLemma:examples[i][3], meaning:examples[i][1],word:{language:examples[i][2]||"en"}
        }))
      }});
      const original=document.querySelector("article").innerHTML;
      const view=new WWDom.ReadingReplacement(blocks,article([2,3,4,5,6,7]),"all",()=>{});
      const root=i=>document.querySelector("#w"+i+" [data-wordweave-learning]").shadowRoot;
      const reference=root(2).querySelector("button");
      const shown=()=>examples.flatMap((_,i)=>root(i).querySelector("button")?[i]:[]);
      view.append(article([0,1,2,3,4,5,6,7]));
      const initial=shown();
      const anchor=root(2).querySelector("a");
      const plain=anchor.textContent, href=anchor.href;
      WWDom.ReadingReplacement.orderTerms([view],"once");
      const once=shown(), count=view.wordCount;
      view.setGlossMode("click");
      WWDom.ReadingReplacement.orderTerms([view],"all");
      const restored=shown(),reused=reference===root(2).querySelector("button");
      const text=anchor.textContent.replace("（警告）","");
      const noGloss=!examples.some((_,i)=>root(i).querySelector(".gloss:not([hidden])"));
      view.restore();
      return {initial,plain,href,once,count,restored,reused,text,noGloss,original:document.querySelector("article").innerHTML===original};
    });
    assert.deepEqual(result,{
      initial:[0,1,3,4,5,6,7], plain:"NSA警告level",href:"https://example.org/",
      once:[0,3,4,6,7],count:5,restored:[0,1,2,3,4,5,6,7],reused:true,text:"NSA warning level",noGloss:true,original:true,
    });
    await page.close();
  });
  for (const nested of [false, true]) {
    await check(
      "repeat limits keep the visible paragraph anchored across out-of-order jobs in " +
        (nested ? "a scrollable article" : "the window"),
      async () => {
        const page = await fixture(
          "<style>*{overflow-anchor:none}body{margin:0}article{width:218px;font:18px/30px system-ui}" +
            "p{min-height:100px;margin:0}</style><article" +
            (nested ? ' style="height:440px;overflow:auto"' : "") + ">" +
            Array.from({ length: 28 }, (_, i) =>
              "<p>Example " + i + " about a complex decision and the choices it involves.</p>",
            ).join("") + "</article>",
        );
        const shifts = await page.evaluate(async () => {
          const blocks = WWDom.extractPage("article").blocks;
          const phrase = "a complex decision involving several different options that need careful consideration";
          const batch = (rows, id) => new WWDom.ReadingReplacement(
            rows,
            {
              id,
              version: {
                paragraphs: rows.map(({ id }) => ({
                  sourceId: id,
                  segments: [{ type: "term", text: phrase, occurrenceId: id }],
                })),
                occurrences: rows.map(({ id }) => ({
                  id,
                  sourceId: id,
                  vocabularyId: "choice",
                  form: phrase,
                  meaning: "取舍",
                  word: { language: "en" },
                })),
              },
            },
            "first", () => {}, true,
          );
          // The first job was translated far below the current viewport.
          const views = [batch(blocks.slice(16), "later"), batch(blocks.slice(0, 16), "earlier")];
          const reorder = (mode) => WWDom.ReadingReplacement.orderTerms(views, mode);
          reorder("twice");
          const reading = blocks[8].element;
          reading.scrollIntoView();
          const top = () => reading.getBoundingClientRect().top;
          const before = top();
          const deltas = [];
          for (const mode of ["all", "once", "twice"]) {
            reorder(mode);
            await new Promise((resolve) => requestAnimationFrame(resolve));
            deltas.push(top() - before);
          }
          return deltas;
        });
        assert.ok(shifts.every((delta) => Math.abs(delta) <= 1), JSON.stringify(shifts));
        await page.close();
      },
    );
  }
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
          if (message.type !== "ww:job:get") return { ok: true, data: {} };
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
      if (failure) await page.getByRole("button", { name: "重新翻译", exact: true }).waitFor({ state: "visible" });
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
    // At medium density this ten-word sentence has a single slot.
    assert.ok(mixed.includes("Datenverarbeitung"));
    assert.equal(await page.locator("[data-wordweave-learning] .term").count(), 1);
    assert.equal(/[\u3400-\u9fff]/.test(mixed), false);
    assert.deepEqual(await page.evaluate(() => window.translations), [{ source: "de", target: "zh-CN" }, { source: "de", target: "en" }]);
    await command({ type: "ww:restore" });
    assert.equal(await page.locator("#german-source").innerText(), original);
    await page.close();
  });

  await check("Card titles, accessibility and speech follow each English or German occurrence, including cached mismatches", async () => {
    const page = await fixture('<button id="trigger">Zuverlässigkeit</button>');
    await page.evaluate(() => {
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
        getVoices: () => [{ lang: "en-US" }, { lang: "de-DE" }], cancel: () => {},
        speak: (utterance) => { window.spoken = { text: utterance.text, lang: utterance.lang }; },
      } });
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      const host = document.createElement("div"); document.body.append(host);
      const card = new WWDom.WordCard(host.attachShadow({ mode: "open" }));
      window.testCard = card;
      card.open({ vocabularyId: "de", form: "Zuverlässigkeit", meaning: "reliability", sentence: "Zuverlässigkeit ist wichtig.", word: {
        language: "de", lemma: "Zuverlässigkeit", meaning: "reliability", explanation: "A German noun.", grammar: { note: "" },
        example: "Zuverlässigkeit ist wichtig.", exampleTranslation: "Reliability matters.", user: null,
      } }, document.querySelector("#trigger"));
    });
    await page.getByText("DEUTSCH · 语境词卡", { exact: true }).waitFor();
    assert.match(await page.getByRole("dialog").innerText(), /A German noun\./);
    assert.match(await page.getByRole("dialog").innerText(), /Reliability matters\./);
    await page.getByRole("button", { name: "朗读", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.spoken), { text: "Zuverlässigkeit", lang: "de-DE" });
    // Cached cards may have assigned a negated gloss to a positive noun.
    await page.evaluate(() => {
      window.testCard.open({
        vocabularyId: "old", form: "Ohne Freigabe", meaning: "未经批准",
        sentence: "Ohne Freigabe darf das Update nicht starten.",
        word: { language: "de", lemma: "Freigabe", meaning: "未经批准", partOfSpeech: "noun", explanation: "许可或批准", grammar: { note: "" } },
      }, document.querySelector("#trigger"));
    });
    const cached = page.getByRole("dialog", { name: "词卡：Ohne Freigabe", exact: true });
    assert.equal(await cached.locator("h2").innerText(), "Ohne Freigabe");
    assert.equal(await cached.locator(".meaning").innerText(), "未经批准");
    assert.equal((await cached.innerText()).includes("许可或批准"), false);
    await cached.getByRole("button", { name: "朗读", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.spoken), { text: "Ohne Freigabe", lang: "de-DE" });
    for (const [form, lemma, meaning, sentence] of [
      ["price increase", "price decrease", "价格上涨", "The price increase shocked consumers."],
      ["went", "go", "去", "She went to Berlin."],
      ["Pilot", "engine", "飞行员", "Pilot training starts today."],
    ]) {
      await page.evaluate(({form, lemma, meaning, sentence}) => {
        window.testCard.open({
          form, meaning, sentence,
          word: {
            language: "en", lemma, meaning, explanation: "stale explanation",
            grammar: { note: "stale grammar" }, example: sentence, exampleTranslation: "stale translation",
          },
        }, document.querySelector("#trigger"));
      }, {form, lemma, meaning, sentence});
      const current = page.getByRole("dialog", { name: "词卡：" + form, exact: true });
      assert.equal(await current.locator("h2").innerText(), form);
      assert.equal(await current.locator(".meaning").innerText(), meaning);
      assert.equal(await current.locator(".sentence").innerText(), sentence);
      assert.doesNotMatch(await current.textContent(), /stale/);
      await current.getByRole("button", { name: "朗读", exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.spoken), { text: form, lang: "en-US" });
    }
    // The local dictionary can provide a secondary lemma but never the title or voice.
    await page.evaluate(() => {
      const sentence = "She went to Berlin.";
      window.testCard.open({
        form: "went", meaning: "去", sentence, verifiedLemma: "go",
        word: {
          language: "en", lemma: "go", meaning: "去", explanation: "表示前往",
          grammar: { note: "过去式" }, example: sentence, exampleTranslation: "她去了柏林。",
        },
      }, document.querySelector("#trigger"));
    });
    const inflected = page.getByRole("dialog", { name: "词卡：went", exact: true });
    assert.equal(await inflected.locator("h2").innerText(), "went");
    assert.match(await inflected.innerText(), /原形 go/);
    assert.match(await inflected.innerText(), /表示前往/);
    assert.match(await inflected.innerText(), /她去了柏林/);
    await inflected.getByRole("button", { name: "朗读", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.spoken), { text: "went", lang: "en-US" });
    await page.close();
  });

  await check(
    "WW-FORUM-002: comment openings render once before later paragraphs and restore in place",
    async () => {
      const page = await fixture(
        '<div class="commtext">Read <a href="/item?id=1">more</a> using <code>map()</code><p>Detail</p></div>' +
          '<div class="commtext">Yes</div><div class="commtext" hidden>Collapsed text</div>' +
          '<div class="commtext" contenteditable="true">Private draft</div><div class="reply">Reply</div>',
        "https://news.ycombinator.com",
      );
      const result = await page.evaluate(async () => {
        history.replaceState(null, "", "/item?id=8863");
        const comment = document.querySelector(".commtext");
        const link = comment.querySelector("a");
        let clicked = false;
        link.onclick = (event) => {
          event.preventDefault();
          clicked = true;
        };
        const before = document.body.innerHTML;
        const select = (node) => {
          const selection = getSelection();
          selection.selectAllChildren(node);
          return WWDom.extractPage("selection").blocks.map((b) => b.markdown);
        };
        const later = select(comment.querySelector("p"));
        const { blocks } = WWDom.extractPage("article");
        const view = new WWDom.ReadingReplacement(
          blocks,
          {
            version: {
              occurrences: [],
              paragraphs: blocks.map(({ id }) => ({
                sourceId: id,
                segments: [{ type: "text", text: "Translation " + id }],
              })),
            },
          },
          "click",
          () => {},
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        const order = Array.from(
          document.querySelectorAll("[data-wordweave-learning]"),
          (node) => node.dataset.wordweaveLearning,
        );
        const placed = comment
          .querySelector("code")
          .nextElementSibling?.hasAttribute("data-wordweave-post");
        let second;
        try {
          second = WWDom.extractPage("article").blocks.length;
        } catch (err) {
          if (!err.message.includes("没有找到尚未翻译")) throw err;
          second = 0;
        }
        view.setView("original");
        const hidden = comment.querySelector(
          "[data-wordweave-post] [data-wordweave-learning]",
        )?.hidden;
        view.setView("learning");
        const skipped = view.restore();
        comment.querySelector("a").click();
        return {
          inputs: blocks.map((b) => b.markdown),
          later,
          order,
          placed,
          hidden,
          clicked,
          second,
          skipped,
          restored: document.body.innerHTML === before,
        };
      });
      assert.deepEqual(result, {
        inputs: [
          "Read [more](<https://news.ycombinator.com/item?id=1>) using `map()`",
          "Detail",
          "Yes",
        ],
        later: ["Detail"],
        order: ["b0", "b1", "b2"],
        placed: true,
        hidden: true,
        clicked: true,
        second: 0,
        skipped: 0,
        restored: true,
      });
      await page.close();
    },
  );

  await check(
    "WW-FORUM-002: similar hosts and non-discussion paths keep normal extraction",
    async () => {
      for (const host of ["news.ycombinator.com", "news.ycombinator.com.example.org"]) {
        const page = await fixture(
          '<div class="commtext">Unrelated interface text</div><p>Visible article</p>',
          "https://" + host,
        );
        const result = await page.evaluate(() => {
          if (location.hostname.endsWith(".org"))
            history.replaceState(null, "", "/item?id=8863");
          return WWDom.extractPage("article").blocks.map((b) => b.markdown);
        });
        assert.deepEqual(result, ["Visible article"]);
        await page.close();
      }
    },
  );

  await check(
    "WW-FORUM-002: a stale opening never attaches to a changed link or comment",
    async () => {
      const page = await fixture(
        '<div class="commtext">Read the <a href="/first">source</a><p>Later</p></div>',
        "https://news.ycombinator.com",
      );
      const result = await page.evaluate(() => {
        history.replaceState(null, "", "/item?id=1");
        getSelection().selectAllChildren(document.querySelector("a"));
        const { blocks } = WWDom.extractPage("selection");
        document.querySelector("a").href = "/edited";
        const view = new WWDom.ReadingReplacement(
          blocks,
          {
            version: {
              occurrences: [],
              paragraphs: [
                {
                  sourceId: blocks[0].id,
                  segments: [{ type: "text", text: "Stale" }],
                },
              ],
            },
          },
          "click",
          () => {},
        );
        return [
          blocks.length,
          view.skipped,
          document.querySelectorAll("[data-wordweave-post]").length,
        ];
      });
      assert.deepEqual(result, [1, 1, 0]);
      await page.close();
    },
  );

  await check(
    "WW-FORUM-002: 71 HN openings plus 69 paragraphs keep their order across batches",
    async () => {
      const thread = Array.from({ length: 71 }, (_, i) => [
        "Opening " + i,
        ...Array.from(
          { length: i < 40 ? 0 : i < 47 ? 3 : 2 },
          (_, j) => `Detail ${i} part ${j}`,
        ),
      ]);
      const page = await fixture(
        thread
          .map(
            ([lead, ...rest]) =>
              `<div class="commtext">${lead}${rest.map((text) => `<p>${text}</p>`).join("")}</div>`,
          )
          .join(""),
        "https://news.ycombinator.com",
      );
      const batches = await page.evaluate(() => {
        history.replaceState(null, "", "/item?id=8863");
        return WWDom.splitExtraction(WWDom.extractPage("article")).map((batch) =>
          batch.blocks.map((b) => b.markdown),
        );
      });
      assert.deepEqual(
        batches.map((batch) => batch.length),
        [80, 60],
      );
      assert.deepEqual(batches.flat(), thread.flat());
      await page.close();
    },
  );

  console.log(`${passed} extension DOM browser checks passed.`);
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
