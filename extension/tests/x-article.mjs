/** Actual extractor/renderer/controller in Chromium; Chrome messages use explicit
 * fixtures. Optional local saved HTML exercises independent real-world markup.
 * This does not test a signed-in X session, native MV3, or provider quality. */
import assert from "node:assert/strict";
import { checkVirtualRow } from "./x-virtual-row.mjs";
import { checkInlineUpdates } from "./x-inline-updates.mjs";
import { articleHarness } from "./article-harness.mjs";
import pages from "./fixtures/reading-pages.json" with { type: "json" };
import addyFormat from "./fixtures/addy-article-format.json" with { type: "json" };
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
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
const { fixture, command, installController } = articleHarness(
  browser,
  extractCode,
  contentCode,
  articleHtml,
);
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

// These readers start at the top. The initial window must be a strict
// prefix, and only the explicit full-text action may send the rest.
async function requestRest(page, total, paused = false) {
  const panel = page.locator("[data-wordweave-ui] .panel");
  await expect(
    panel.getByText(paused ? "语境 · 正文尚未译完" : "语境 · 随读随译", {
      exact: true,
    }),
  ).toBeVisible();
  const initial = await page.evaluate(() =>
    window.inputs.map((i) => i.blocks.length),
  );
  assert.equal(initial.length, 1);
  assert.ok(initial[0] > 0 && initial[0] < total);
  await expect(page.locator("[data-wordweave-learning]")).toHaveCount(
    initial[0],
  );
  const expand = panel.getByRole("button", { name: "展开", exact: true });
  if (await expand.isVisible()) await expand.click();
  if (paused)
    await expect(
      panel.getByRole("button", { name: "继续随读随译", exact: true }),
    ).toBeVisible();
  await panel
    .getByRole("button", { name: "翻译剩余全文", exact: true })
    .click();
  return initial[0];
}

async function checkLongResult(page, expected) {
  await expect(
    page.getByText("语境 · 翻译完成", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("[data-wordweave-learning]")).toHaveCount(
    expected.length,
  );
  const batches = await page.evaluate(() => window.inputs.map((i) => i.blocks));
  assert.ok(batches.length >= 2);
  for (const blocks of batches) {
    assert.ok(blocks.length > 0 && blocks.length <= 80);
    assert.ok(blocks.reduce((sum, b) => sum + b.markdown.length, 0) <= 20000);
  }
  assert.deepEqual(batches.flat(), expected);
  return batches.length;
}

const sourceBlocks = (page) =>
  page.evaluate(() =>
    WWArticle.extractPage("article").blocks.map(({ id, markdown }) => ({
      id,
      markdown,
    })),
  );

const layouts = [
  "draft-button",
  "draft-group",
  "rich-button",
  "sibling",
  "wrapped-sibling",
  "both-wrapped",
  "draft-sibling",
  "inner-group",
];
function setLayout(page, layout) {
  return page.evaluate((layout) => {
    const view = document.querySelector("[data-testid=twitterArticleReadView]");
    const rich = view.querySelector("[data-testid=twitterArticleRichTextView]");
    if (layout === "sibling") {
      view.after(rich);
      return;
    }
    if (layout === "wrapped-sibling" || layout === "both-wrapped") {
      // Same tweet, but sibling branches have their own presentation divs.
      const owner = view.closest('[data-testid="tweet"]');
      if (!owner) throw new Error("Missing tweet in wrapped reader fixture");
      const bodyWrapper = document.createElement("div");
      view.after(bodyWrapper);
      bodyWrapper.append(rich);
      if (layout === "both-wrapped") {
        const viewWrapper = document.createElement("div");
        view.before(viewWrapper);
        viewWrapper.append(view);
      }
      return;
    }
    const draft = rich.querySelector(".public-DraftEditor-content");
    if (layout === "draft-sibling") {
      draft.removeAttribute("data-testid");
      view.after(draft);
      return;
    }
    if (layout === "inner-group") {
      const wrapper = document.createElement("div");
      wrapper.setAttribute("role", "group");
      wrapper.append(...draft.childNodes);
      draft.append(wrapper);
      return;
    }
    const target = layout === "rich-button" ? rich : draft;
    const wrapper = document.createElement("div");
    wrapper.setAttribute("role", layout === "draft-group" ? "group" : "button");
    target.before(wrapper);
    wrapper.append(target);
  }, layout);
}

try {
  const semantic = await readFile(
    "extension/tests/fixtures/x-semantic.html",
    "utf8",
  );
  for (const layout of [
    "parts",
    "contents",
    "class-only",
    "plain-paragraphs",
    "boxless-paragraphs",
  ]) {
    await check(
      `X article without test IDs: ${layout} body, full render and restore`,
      async () => {
        const page = await fixture(semantic, pages.x.url);
        await page.evaluate((layout) => {
          const body = document.querySelector('[data-article-part="body"]');
          if (layout === "boxless-paragraphs") {
            body
              .querySelectorAll("p,li,h3")
              .forEach((el) => (el.style.display = "contents"));
          } else if (layout === "plain-paragraphs") {
            const prose = body.querySelector(".contents");
            body.replaceWith(...prose.childNodes);
          } else if (layout === "class-only")
            body.removeAttribute("data-article-part");
          else {
            body.querySelector(".x-article-body").removeAttribute("class");
            if (layout === "contents") body.style.display = "contents";
          }
        }, layout);
        const main = page.locator("main");
        const before = await main.innerHTML();
        const source = await page.evaluate(() => {
          const article = WWArticle.extractPage("article");
          return [article.contentType, article.blocks.map((b) => b.markdown)];
        });
        assert.deepEqual(source, [
          "x-article",
          [
            "# Critical thinking when agents do the work",
            "My goal is to help you maintain **critical thinking** in a world where it's easy to offload anything to an agent\\.",
            "### One useful question",
            "Check the [evidence](<https://x.com/reference>) first\\.",
            "Explain the decision in your own words\\.",
            "Read the answer again\\.",
          ],
        ]);
        await installController(page);
        await command(page);
        await expect(
          page.getByText("语境 · 翻译完成", { exact: true }),
        ).toBeVisible();
        assert.deepEqual(
          await page.evaluate(() =>
            window.inputs.map((i) => i.blocks.map((b) => b.markdown)),
          ),
          [source[1]],
        );
        await expect(main.locator("[data-wordweave-post]")).toHaveCount(6);
        await command(page, "ww:restore");
        assert.equal(await main.innerHTML(), before);
        await page.close();
      },
    );
  }

  // Only the outside of this post was visible in DevTools. These are
  // deliberate layout variations, not a capture of the signed-in page.
  for (const layout of [
    "nested-title",
    "font-divs",
    "plain-divs",
    "paragraph-group",
    "bare-heading",
    "self-link",
    "preceding-story",
    "inline-emoji",
  ]) {
    await check(
      `X status: ${layout} sends only the focal story and restores its nodes`,
      async () => {
        const page = await fixture(semantic, pages.x.url);
        await page.evaluate((layout) => {
          const title = document.querySelector("h1");
          const post = title.closest("article");
          const body = document.querySelector("[data-article-part=body]");
          const lead = document.querySelector("#lead");
          const end = document.querySelector("#end");
          const group = document.createElement("div");
          group.className = "contents";
          group.append(lead, end);
          body.replaceChildren(group);
          const link = document.createElement("a");
          link.href = location.pathname;
          link.innerHTML = "<time>Yesterday</time>";
          post.append(link);
          if (layout === "nested-title" || layout === "bare-heading") {
            body.replaceWith(group);
            const wrapper = document.createElement("div");
            wrapper.className = "contents";
            title.before(wrapper);
            wrapper.append(title);
            if (layout === "bare-heading") {
              title.removeAttribute("data-article-part");
              link.remove();
            }
            wrapper.insertAdjacentHTML(
              "afterend",
              '<div hidden data-article-part="body"><p>Old hidden article</p></div>',
            );
          }
          if (layout === "font-divs" || layout === "plain-divs") {
            for (const p of group.querySelectorAll("p")) {
              const paragraph = document.createElement("div");
              if (layout === "font-divs")
                paragraph.className = "font-article whitespace-pre-wrap";
              paragraph.innerHTML = p.innerHTML;
              p.replaceWith(paragraph);
            }
          }
          if (layout === "paragraph-group") group.setAttribute("role", "group");
          if (layout === "self-link") {
            post.setAttribute("role", "link");
            post.dataset.href = location.href;
          }
          if (layout === "preceding-story") {
            document
              .querySelector("li[data-index]")
              .insertAdjacentHTML(
                "beforebegin",
                '<li data-index="-1"><article><a href="/other/status/555"><time>Earlier</time></a><h1 data-article-part="title">Prior post</h1><div data-article-part="body"><p>Another article in the thread</p></div></article></li>',
              );
          }
          if (layout === "inline-emoji")
            lead.insertAdjacentHTML("beforeend", '<img alt="😃">');
          group.insertAdjacentHTML(
            "beforeend",
            '<div role="link" data-href="/other/status/555"><p>Preview of a different story</p></div><div role="toolbar"><p>Other options</p></div><div contenteditable="true">Unsent reply to the author.</div><div role="button">Follow the author here.</div>',
          );
        }, layout);
        const main = page.locator("main");
        const original = await main.innerHTML();
        await installController(page);
        await command(page);
        await expect(
          page.getByText("语境 · 翻译完成", { exact: true }),
        ).toBeVisible();
        const sent = await page.evaluate(() =>
          window.inputs.flatMap((input) =>
            input.blocks.map((block) => block.markdown),
          ),
        );
        assert.equal(sent.length, 3);
        assert.equal(sent[0], "# Critical thinking when agents do the work");
        assert.match(
          sent[1],
          /^My goal is to help you maintain \*\*critical thinking\*\*/,
        );
        assert.equal(sent[2], "Read the answer again\\.");
        assert.doesNotMatch(
          sent.join(" "),
          /hidden article|Preview|Other options|Prior post|Another article|Unsent reply|Follow/,
        );
        await expect(main.locator("[data-wordweave-post]")).toHaveCount(3);
        await command(page, "ww:restore");
        assert.equal(await main.innerHTML(), original);
        await page.close();
      },
    );
  }

  await check(
    "X status: unknown boxless prose prevents false completion and caption alone never starts a job",
    async () => {
      const page = await fixture(semantic, pages.x.url);
      await page.evaluate(() => {
        document
          .querySelector("#lead")
          .insertAdjacentHTML(
            "afterend",
            '<div class="contents">This paragraph has no layout box but still shows a complete sentence.</div>',
          );
      });
      await assert.rejects(
        page.evaluate(() => WWArticle.extractPage("article")),
        /识别不完整/,
      );
      await page.evaluate(() => {
        document.querySelector("[data-article-part=body]").innerHTML =
          "<figure><figcaption>The cover of the article</figcaption></figure>";
      });
      await assert.rejects(
        page.evaluate(() => WWArticle.extractPage("article")),
        /X 长文/,
      );
      await page.close();
    },
  );

  await checkVirtualRow({
    check,
    fixture,
    command,
    installController,
    semantic,
    url: pages.x.url,
  });

  await checkInlineUpdates({
    check,
    fixture,
    command,
    requestRest,
    installController,
    semantic,
    url: pages.x.url,
  });

  const archived = pages.x.archivedText;
  if (existsSync(archived.file)) {
    const json = await readFile(archived.file, "utf8");
    assert.equal(
      createHash("sha256").update(json).digest("hex"),
      archived.sha256,
    );
    const { title, full_text, original_url } = JSON.parse(json);
    assert.equal(original_url, pages.x.url.split("?")[0]);
    const lines = full_text
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    assert.equal(lines.length, 72);
    assert.equal(lines.filter((line) => line.startsWith("### ")).length, 8);
    await check(
      "Addy: 73 blocks from the archived text, reconstructed X virtual row, no body marker",
      async () => {
        const page = await fixture(semantic, pages.x.url);
        await page.evaluate((lines) => {
          const body = document.querySelector("[data-article-part=body]");
          const group = document.createElement("div");
          group.className = "contents";
          for (const line of lines) {
            const el = document.createElement(
              line.startsWith("### ") ? "h3" : "p",
            );
            el.className = "font-article whitespace-pre-wrap";
            el.textContent = line.replace(/^### /, "");
            group.append(el);
          }
          body.replaceWith(group);
        }, lines);
        const main = page.locator("main");
        const original = await main.innerHTML();
        await installController(page);
        await command(page);
        await requestRest(page, 73);
        await expect(
          page.getByText("语境 · 翻译完成", { exact: true }),
        ).toBeVisible();
        const sent = await page.evaluate(() =>
          window.inputs.flatMap((input) => input.blocks.map((b) => b.markdown)),
        );
        assert.deepEqual(
          sent.map((s) => s.replace(/\\(.)/g, "$1")),
          ["# " + title, ...lines],
        );
        await expect(main.locator("[data-wordweave-post]")).toHaveCount(73);
        await command(page, "ww:restore");
        assert.equal(await main.innerHTML(), original);
        await page.close();
      },
    );
    await check(
      "Addy: all 73 formatted blocks survive class changes on the 21 inline links while AI is pending",
      async () => {
        const page = await fixture(semantic, pages.x.url);
        const expected = pages.x.articleFormat;
        const extracted = await page.evaluate(
          ({ lines, format }) => {
            // Match the reading column in the reported desktop layout.
            document.querySelector("main").style.maxWidth = "600px";
            const group = document.createElement("div");
            group.className = "contents";
            for (const [index, line] of lines.entries()) {
              const row = index + 1;
              const text = line.replace(/^### /, "");
              const tag = format.headings.includes(row)
                ? "h2"
                : format.listItems.includes(row)
                  ? "li"
                  : "p";
              const el = document.createElement(tag);
              el.className = "font-article whitespace-pre-wrap";
              let start = 0;
              for (const { offset, length, href } of format.inline[row] ?? []) {
                const end = offset + length;
                if (offset < start || end > text.length)
                  throw new Error(`Invalid format range on row ${row}`);
                el.append(text.slice(start, offset));
                const child = document.createElement(href ? "a" : "strong");
                if (href) child.href = href;
                child.textContent = text.slice(offset, end);
                el.append(child);
                start = end;
              }
              el.append(text.slice(start));
              group.append(el);
            }
            document
              .querySelector("[data-article-part=body]")
              .replaceWith(group);
            const article = WWArticle.extractPage("article");
            return {
              blocks: article.blocks.map(({ id, markdown }) => ({
                id,
                markdown,
              })),
              body: article.blocks.filter((block) => !block.heading).length,
              characters: article.characters,
              bold: group.querySelectorAll("strong").length,
            };
          },
          { lines, format: addyFormat },
        );
        assert.equal(extracted.blocks.length, expected.blocks);
        assert.equal(extracted.body, expected.body);
        assert.equal(extracted.characters, expected.characters);
        assert.equal(extracted.bold, expected.bold);
        const urls = Object.values(addyFormat.inline).flatMap((ranges) =>
          ranges.flatMap((r) => (r.href ? [r.href] : [])),
        );
        assert.equal(urls.length, expected.links);
        assert.deepEqual(
          extracted.blocks.flatMap(({ markdown }) =>
            Array.from(
              markdown.matchAll(/\]\(<([^>]+)>\)/g),
              (match) => match[1],
            ),
          ),
          urls,
        );
        await installController(page, { mode: "ai", holdFirst: true });
        await command(page);
        await page.waitForFunction(
          () => typeof window.finishPoll === "function",
        );
        const main = page.locator("main");
        const links = main.locator(".font-article a");
        await expect(links).toHaveCount(expected.links);
        await links.evaluateAll((anchors) => {
          for (const a of anchors) a.classList.add("hover:underline");
        });
        const updated = await main.innerHTML();
        await page.evaluate(() => window.finishPoll());
        const first = await requestRest(page, expected.blocks);
        await checkLongResult(page, extracted.blocks);
        const chars = extracted.blocks
          .slice(0, first)
          .reduce((sum, b) => sum + b.markdown.length, 0);
        console.log(
          `  Addy first reading window (600px column, 900px viewport height): ${first}/${expected.blocks} blocks, ${chars}/${expected.characters} source characters. Local fixture, no provider calls.`,
        );
        const posts = main.locator("[data-wordweave-post]");
        await expect(posts).toHaveCount(expected.blocks);
        assert.deepEqual(
          await posts.evaluateAll((nodes) =>
            nodes.map((node) => node.dataset.wordweavePost),
          ),
          extracted.blocks.map((b) => b.id),
        );
        await command(page, "ww:restore");
        assert.equal(await main.innerHTML(), updated);
        await page.close();
      },
    );
  } else
    console.log(
      "Skipped optional Addy text archive. The virtual-row fixtures still run.",
    );

  await check(
    "X virtual row: readable captions cannot veto the whole article, captions on covers and replies remain local",
    async () => {
      const page = await fixture(semantic, pages.x.url);
      await page.evaluate(() => {
        document.querySelector("#lead").insertAdjacentHTML(
          "afterend",
          `
          <figure><img alt="Decorative data"><figcaption>A short pause can change how we evaluate an answer.</figcaption></figure>`,
        );
        document
          .querySelector("[data-article-part=cover]")
          .insertAdjacentHTML(
            "beforeend",
            "<figure><figcaption>Cover text</figcaption></figure>",
          );
        document
          .querySelector("li[data-index='1'] article")
          .insertAdjacentHTML(
            "beforeend",
            "<figure><figcaption>Reply caption</figcaption></figure>",
          );
      });
      const main = page.locator("main");
      const original = await main.innerHTML();
      await installController(page);
      await command(page);
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      const blocks = await page.evaluate(() =>
        window.inputs.flatMap((i) => i.blocks),
      );
      assert.equal(blocks.length, 7);
      assert.match(blocks[2].markdown, /A short pause/);
      assert.match(blocks.at(-1).markdown, /Read the answer again/);
      assert.doesNotMatch(
        JSON.stringify(blocks),
        /Cover text|Reply caption|Decorative data|Unsent reply|Follow/,
      );
      await command(page, "ww:restore");
      assert.equal(await main.innerHTML(), original);
      await page.close();
    },
  );
  await check(
    "X virtual row: a title and an empty body never pick up neighbouring text or other rows",
    async () => {
      const page = await fixture(semantic, pages.x.url);
      await page.clock.install();
      await page.evaluate(() => {
        document.querySelector("[data-article-part=body]").remove();
        document
          .querySelector("section")
          .insertAdjacentHTML(
            "beforeend",
            "<p>Other promotional information in this same post.</p>",
          );
        document
          .querySelector("li[data-index='1'] article")
          .insertAdjacentHTML(
            "beforeend",
            "<p>Review a different article</p><p>Unrelated reply text</p>",
          );
        document.querySelector("[data-article-part=title]").insertAdjacentHTML(
          "afterend",
          `
          <button><p>First control</p><p>Second control</p></button>
          <div contenteditable="true"><p>First draft</p><p>Second draft</p></div>
          <div hidden><p>Stale paragraph</p><p>More stale text</p></div>
          <div data-slot="embedded-tweet-frame"><p>Another post</p><p>Another post</p></div>`,
        );
      });
      await installController(page);
      await command(page);
      await page.clock.runFor(4500);
      await expect(page.getByText(/未找到可见的正文段落/)).toBeVisible();
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await page.close();
    },
  );

  await check(
    "X partial recovery needs a trusted confirmation, keeps unknown text local and rejects stale snapshots",
    async () => {
      for (const change of ["none", "edit", "navigate"]) {
        const page = await fixture(semantic, pages.x.url);
        await page.evaluate(() => {
          document
            .querySelector("#lead")
            .insertAdjacentHTML(
              "afterend",
              "<div id='unknown'>This unrecognized prose block must never be silently discarded or sent.</div>",
            );
        });
        const before = await page.locator("main").innerHTML();
        await installController(page);
        await command(page);
        const action = page.getByRole("button", {
          name: "翻译已识别的 4 段正文",
        });
        await expect(action).toBeVisible();
        await action.evaluate((button) => button.click());
        assert.equal(await page.evaluate(() => window.inputs.length), 0);
        await page.evaluate((change) => {
          if (change === "navigate")
            history.pushState({}, "", "/other/status/135");
          if (change === "edit")
            document.querySelector("#lead").textContent =
              "Replaced by the website.";
        }, change);
        await action.click();
        if (change !== "none") {
          await expect(
            page.getByText(/网页正文已经变化|网页已切换/),
          ).toBeVisible();
          assert.equal(await page.evaluate(() => window.inputs.length), 0);
        } else {
          await expect(
            page.getByText("语境 · 正文尚未译完", { exact: true }),
          ).toBeVisible();
          const inputs = await page.evaluate(() => window.inputs);
          assert.deepEqual(
            inputs.map((i) => i.blocks.length),
            [6],
          );
          assert.doesNotMatch(
            JSON.stringify(inputs),
            /unrecognized prose|Author account|Unsent reply|Another post/,
          );
          await expect(page.locator("#unknown")).toBeVisible();
          await expect(
            page.locator("#unknown + [data-wordweave-post]"),
          ).toHaveCount(0);
          await command(page, "ww:restore");
          assert.equal(await page.locator("main").innerHTML(), before);
          await command(page, "ww:show-translation");
          await expect(
            page.getByText("语境 · 正文尚未译完", { exact: true }),
          ).toBeVisible();
          assert.equal(await page.evaluate(() => window.inputs.length), 1);
        }
        await page.close();
      }
    },
  );
  await check(
    "semantic X article waits for its own body and never substitutes another article or a hidden page",
    async () => {
      const page = await fixture(semantic, pages.x.url);
      await page.clock.install();
      await page.evaluate(() => {
        document.querySelector("[data-article-part=body]").style.display =
          "none";
        document.querySelector("main").insertAdjacentHTML(
          "beforeend",
          `
          <article>
            <h1 data-article-part="title">Another reader below this story</h1>
            <div data-article-part="body"><p>Another article in the replies</p></div>
          </article>`,
        );
      });
      await installController(page);
      await command(page);
      await page.clock.runFor(650);
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await page.evaluate(() => {
        document.querySelector("[data-article-part=body]").style.display = "";
      });
      await page.clock.runFor(1500);
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      const inputs = await page.evaluate(() => window.inputs);
      assert.equal(inputs.length, 1);
      assert.equal(inputs[0].blocks.length, 6);
      assert.doesNotMatch(
        JSON.stringify(inputs),
        /Another article|Another reader/,
      );
      await page.close();
    },
  );
  await check(
    "after a recognition failure, selection sends only the chosen leaf paragraph in the original article",
    async () => {
      const page = await fixture(
        `<main><article>
          <h1 data-article-part="title">Still reading the original article</h1>
          <section><div>Not selected</div><div id="target">Inspect the <b>evidence</b> first</div></section>
          <div contenteditable="true"><div id="draft">Private draft</div></div>
          <div data-slot="embedded-tweet-frame"><p id="quote">Quoted reply</p></div>
        </article><article><p id="reply">A reply elsewhere</p></article></main>`,
        pages.x.url,
      );
      await page.clock.install();
      await installController(page);
      await command(page);
      await page.clock.runFor(4100);
      const action = page.getByRole("button", {
        name: "翻译选中段落",
        exact: true,
      });
      await expect(action).toBeVisible();
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await action.click();
      await expect(page.getByText(/先用鼠标选中/)).toBeVisible();
      const select = (selector) =>
        page.evaluate((selector) => {
          const range = document.createRange();
          range.selectNodeContents(document.querySelector(selector));
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }, selector);
      for (const selector of ["#reply", "#draft", "#quote"]) {
        await select(selector);
        await assert.rejects(
          page.evaluate(() => WWArticle.extractPage("selection")),
          /没有找到/,
        );
      }
      await select("#target b");
      await action.evaluate((button) => button.click());
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await action.click();
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      assert.deepEqual(
        await page.evaluate(() => window.inputs.map((i) => i.blocks)),
        [[{ id: "b0", markdown: "Inspect the **evidence** first" }]],
      );
      await expect(page.locator("#target + [data-wordweave-post]")).toHaveCount(
        1,
      );
      await page.close();
    },
  );

  await check(
    "Addy Osmani: replay title, first three paragraphs and hotel excerpt from saved snippets",
    async () => {
      const source = JSON.parse(
        await readFile(
          "extension/tests/fixtures/deepseek-source-forms.json",
          "utf8",
        ),
      );
      const hotel = JSON.parse(
        await readFile(
          "extension/tests/fixtures/density-paragraph.json",
          "utf8",
        ),
      );
      const text = source
        .flatMap((item) => item.blocks)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((block) => block.markdown.replace(/^# /, ""));
      text.push(hotel.source);
      assert.equal(text.length, 5);
      const page = await fixture(articleHtml, pages.x.url);
      await page.evaluate(([title, ...paragraphs]) => {
        document.querySelector(
          "[data-testid=twitter-article-title]",
        ).textContent = title;
        const draft = document.querySelector(".public-DraftEditor-content");
        draft.replaceChildren();
        for (const paragraph of paragraphs) {
          const block = document.createElement("div");
          block.dataset.block = "true";
          for (const [index, part] of paragraph.split("**").entries()) {
            const span = document.createElement(index % 2 ? "strong" : "span");
            span.textContent = part;
            block.append(span);
          }
          draft.append(block);
        }
      }, text);
      await setLayout(page, "draft-button");
      await installController(page);
      await command(page);
      await expect(page.locator("[data-wordweave-post]")).toHaveCount(
        text.length,
      );
      const sent = await page.evaluate(() =>
        window.inputs.flatMap((input) => input.blocks),
      );
      assert.deepEqual(
        sent.map((b) => b.markdown.replace(/^# /, "").replace(/\\(.)/g, "$1")),
        text,
      );
      await page.close();
    },
  );

  await check(
    "a title-only X article preview does not suppress timeline posts or include sidebar recommendations",
    async () => {
      const page = await fixture(`
        <main>
          <div data-testid="primaryColumn">
            <h2>For you</h2>
            <article data-testid="tweet">
              <div data-testid="tweetText">Read the full story below</div>
              <div role="link" data-testid="card.wrapper">
                <div data-testid="twitter-article-title">A preview of the story</div>
              </div>
              <div role="button">
                <div data-testid="twitterArticleRichTextView"><p>Clickable preview</p></div>
              </div>
            </article>
            <article data-testid="tweet">
              <div data-testid="tweetText">Here is another post</div>
            </article>
          </div>
          <div data-testid="sidebarColumn">
            <div data-testid="tweetText">Recommended post from the sidebar</div>
          </div>
        </main>`);
      const result = await page.evaluate(() => {
        const { contentType, blocks } = WWArticle.extractPage("article");
        return { contentType, text: blocks.map((block) => block.markdown) };
      });
      assert.equal(result.contentType, "x-post");
      assert.deepEqual(result.text, [
        "Read the full story below",
        "Here is another post",
      ]);
      await page.close();
    },
  );

  await check(
    "a stale X reader hidden by CSS or aria-hidden does not take precedence over a visible post",
    async () => {
      for (const hidden of ['style="display:none"', 'aria-hidden="true"']) {
        const page = await fixture(`
          <main><div data-testid="primaryColumn">
            <div ${hidden} data-testid="twitterArticleReadView">
              <div data-testid="twitter-article-title">Old article</div>
              <div data-testid="twitterArticleRichTextView"><p>Old article body</p></div>
            </div>
            <article data-testid="tweet">
              <div data-testid="tweetText">Current visible post</div>
            </article>
          </div></main>`);
        assert.deepEqual(
          await page.evaluate(() =>
            WWArticle.extractPage("article").blocks.map(
              (block) => block.markdown,
            ),
          ),
          ["Current visible post"],
        );
        await page.close();
      }
    },
  );

  await check(
    "an open X reader awaiting its body must not fall back to translating replies",
    async () => {
      const page = await fixture(`
        <main><div data-testid="primaryColumn">
          <div data-testid="twitterArticleReadView">
            <div data-testid="twitter-article-title">Opening a long article</div>
            <div data-testid="twitterArticleRichTextView"></div>
          </div>
          <article data-testid="tweet">
            <div data-testid="tweetText">A reply below the loading article</div>
          </article>
        </div></main>`);
      await assert.rejects(
        page.evaluate(() => WWArticle.extractPage("article").contentType),
        /正文|长文/,
      );
      await page.close();
    },
  );

  await check(
    "an intercepted X status URL only accepts read-only Draft paragraphs belonging to the titled article",
    async () => {
      // The URL exercises route detection. All HTML is local, with no live X requests.
      const page = await fixture(
        `<main data-testid="primaryColumn">
          <article data-testid="tweet">
            <div data-testid="twitter-article-title">Critical thinking when agents do the work</div>
            <div class="public-DraftEditor-content" contenteditable="true"><p>Private unsent text</p></div>
          </article>
          <article data-testid="tweet">
            <div data-testid="tweetText">A reply does not belong to the author</div>
            <div class="public-DraftEditor-content" contenteditable="false"><p>Another response</p></div>
          </article>
        </main>`,
        pages.x.url,
      );
      await assert.rejects(
        page.evaluate(() => WWArticle.extractPage("article")),
        /X 长文/,
      );
      await page.evaluate(() => {
        const draft = document.createElement("div");
        draft.className = "public-DraftEditor-content";
        draft.contentEditable = "false";
        draft.innerHTML =
          '<div data-block="true">Check the evidence before relying on an answer.</div>';
        document.querySelector("article").append(draft);
      });
      await installController(page);
      await command(page);
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      const inputs = await page.evaluate(() => window.inputs);
      assert.equal(inputs.length, 1);
      assert.equal(inputs[0].blocks.length, 2);
      assert.match(inputs[0].blocks[1].markdown, /Check the evidence/);
      assert.doesNotMatch(
        JSON.stringify(inputs),
        /Private unsent|A reply|Another response/,
      );
      await assert.rejects(
        page.evaluate(() => WWArticle.extractPage("article")),
        /已有语境译文/,
      );
      await page.close();
    },
  );

  await check(
    "a reader with paragraphs directly inside the view preserves native controls and does not send nearby replies",
    async () => {
      const page = await fixture();
      await page.evaluate(() => {
        const view = document.querySelector(
          "[data-testid=twitterArticleReadView]",
        );
        document
          .querySelector("[data-testid=twitterArticleRichTextView]")
          .remove();
        const body = document.createElement("p");
        body.innerHTML =
          "Review the evidence first <button>Bookmark this paragraph</button>";
        view.append(body, document.querySelector("[data-testid=tweetText]"));
      });
      await installController(page);
      await command(page);
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      const input = await page.evaluate(() => window.inputs[0].blocks);
      assert.equal(input.length, 2);
      assert.equal(input[1].markdown, "Review the evidence first");
      await command(page, "ww:restore");
      await expect(
        page.getByRole("button", { name: "Bookmark this paragraph" }),
      ).toBeVisible();
      await page.close();
    },
  );

  await check(
    "a delayed X body starts once after the original click, never sends replies and treats repeated scans as a no-op",
    async () => {
      const page = await fixture();
      await page.evaluate(() => {
        const body = document.querySelector(
          "[data-testid=twitterArticleRichTextView]",
        );
        window.bodyFragment = body;
        body.remove();
      });
      await installController(page);
      await command(page);
      await expect(page.getByText(/正在等 X 加载长文/)).toBeVisible();
      await command(page);
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await page.evaluate(() => {
        document
          .querySelector("[data-testid=twitterArticleReadView]")
          .append(window.bodyFragment);
      });
      await expect(
        page.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "展开", exact: true }).click();
      await page
        .getByRole("button", { name: "翻译新内容", exact: true })
        .click();
      await expect(page.getByText("当前没有需要翻译的新正文。")).toBeVisible();
      const inputs = await page.evaluate(() => window.inputs);
      assert.equal(inputs.length, 1);
      assert.equal(inputs[0].blocks.length, 6);
      assert.doesNotMatch(JSON.stringify(inputs), /A reply outside/);
      await expect(page.locator("[data-wordweave-post]")).toHaveCount(6);
      await page.close();
    },
  );

  await check(
    "another instance's X translations are preserved and explained without a second request",
    async () => {
      const page = await fixture();
      await installController(page);
      await command(page);
      await expect(page.locator("[data-wordweave-post]")).toHaveCount(6);
      // Separate unpacked extensions have isolated globals but share the DOM.
      await page.evaluate(() => {
        delete window.__wordweaveContentInstalled;
      });
      await installController(page);
      await command(page);
      await expect(
        page.getByText("语境 · 页面已有译文", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText(/请只启用一个版本/)).toBeVisible();
      await expect(page.locator("[data-wordweave-post]")).toHaveCount(6);
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await page.close();
    },
  );

  await check(
    "closing, navigating, losing the reader or timing out never authorizes later text",
    async () => {
      for (const action of ["close", "navigate", "feed", "timeout"]) {
        const page = await fixture();
        await page.clock.install();
        await page.evaluate(() => {
          document
            .querySelector("[data-testid=twitterArticleRichTextView]")
            .replaceChildren();
        });
        await installController(page);
        await command(page);
        await expect(page.getByText(/正在等 X 加载长文/)).toBeVisible();
        if (action === "close")
          await page.getByRole("button", { name: "关闭学习控制面板" }).click();
        if (action === "navigate")
          await page.evaluate(() => history.pushState({}, "", "/other"));
        if (action === "feed")
          await page
            .locator("[data-testid=twitterArticleReadView]")
            .evaluate((view) => view.remove());
        if (action === "timeout") {
          await page.clock.runFor(3500);
          await expect(
            page.getByRole("button", { name: "重新识别正文" }),
          ).toBeVisible();
        }
        await page.evaluate(() => {
          const root = document.querySelector(
            "[data-testid=twitterArticleRichTextView]",
          );
          if (root)
            root.innerHTML = "<p>A paragraph appearing after cancellation.</p>";
        });
        await page.clock.runFor(4000);
        assert.equal(
          await page.evaluate(() => window.inputs.length),
          0,
          action,
        );
        await page.close();
      }
    },
  );

  await check(
    "an empty reader and a reader with filtered text give different diagnostics without sending text",
    async () => {
      const page = await fixture(articleHtml, pages.x.url);
      await page.clock.install();
      await page.evaluate(() => {
        document.querySelector(".public-DraftEditor-content").replaceChildren();
      });
      await installController(page);
      await command(page);
      await page.clock.runFor(3500);
      await expect(page.getByText(/未找到可见的正文段落/)).toBeVisible();
      await page.evaluate(() => {
        document.querySelector(".public-DraftEditor-content").innerHTML =
          "<p>已经是中文的段落。</p><p>第二段中文。</p>";
      });
      await page.getByRole("button", { name: "重新识别正文" }).click();
      await page.clock.runFor(3500);
      await expect(page.getByText(/检测到 2 个可见段落/)).toBeVisible();
      assert.equal(await page.evaluate(() => window.inputs.length), 0);
      await page.close();
    },
  );

  // Synthetic layout changes to the same reader. Keep the entire request,
  // including formatting and order, identical to the unwrapped fixture.
  for (const layout of layouts) {
    await check(
      `X article preserves every source block with ${layout} layout`,
      async () => {
        const page = await fixture(articleHtml, pages.x.url);
        const readBlocks = () =>
          page.evaluate(() =>
            WWArticle.extractPage("article").blocks.map(({ id, markdown }) => ({
              id,
              markdown,
            })),
          );
        const expected = await readBlocks();
        assert.equal(expected.length, 6);
        await page.evaluate(() => {
          const view = document.querySelector(
            "[data-testid=twitterArticleReadView]",
          );
          const rich = view.querySelector(
            "[data-testid=twitterArticleRichTextView]",
          );
          const story = document.createElement("article");
          story.dataset.testid = "tweet";
          view.before(story);
          story.append(view);
          rich
            .querySelector("#paragraph-one")
            .insertAdjacentHTML(
              "beforeend",
              '<span role="button">Bookmark this paragraph</span><button>Share it</button>',
            );
          rich.insertAdjacentHTML(
            "beforeend",
            `
              <div role="group">
                <div role="button"><p>Share this article with your followers</p></div>
                <button>Like</button>
              </div>
              <div role="toolbar"><p>More options for this article</p></div>
              <article data-testid="tweet"><p>An embedded post from a different author</p></article>`,
          );
          story.insertAdjacentHTML(
            "beforeend",
            `
              <div data-testid="card.wrapper" role="link">
                <div data-testid="twitterArticleRichTextView"><p>Preview of another article</p></div>
              </div>`,
          );
          story.insertAdjacentHTML(
            "afterend",
            `
              <article data-testid="tweet">
                <div data-testid="tweetText">An unrelated comment on this article</div>
                <div data-testid="twitterArticleRichTextView"><p>Body of a different story</p></div>
              </article>
              <div data-testid="sidebarColumn">
                <div data-testid="twitterArticleRichTextView"><p>Recommended in the sidebar</p></div>
              </div>`,
          );
        });
        await setLayout(page, layout);
        assert.deepEqual(await readBlocks(), expected);
        await installController(page);
        await command(page);
        await expect(page.locator("[data-wordweave-post]")).toHaveCount(
          expected.length,
        );
        assert.deepEqual(
          await page.evaluate(() => window.inputs.map((input) => input.blocks)),
          [expected],
        );
        await command(page, "ww:restore");
        await expect(
          page.getByRole("button", {
            name: "Bookmark this paragraph",
            exact: true,
          }),
        ).toBeVisible();
        await page.close();
      },
    );
  }

  await check(
    "an X reader rejects ambiguous wrapped bodies and never sends hidden, preview, editable or other tweets' text",
    async () => {
      for (const ambiguous of [true, false]) {
        const page = await fixture(
          `
          <main data-testid="primaryColumn">
            <article data-testid="tweet">
              <div data-testid="twitterArticleReadView">
                <div data-testid="twitter-article-title">A story still loading</div>
              </div>
              ${
                ambiguous
                  ? `
                <div><div data-testid="twitterArticleRichTextView"><p>One possible article body.</p></div></div>
                <div><div data-testid="twitterArticleRichTextView"><p>Another possible article body.</p></div></div>`
                  : ""
              }
              <div style="display:none"><div data-testid="twitterArticleRichTextView"><p>Stale text.</p></div></div>
              <div data-testid="twitterArticlePreview"><div data-testid="twitterArticleRichTextView"><p>Preview text.</p></div></div>
              <div contenteditable="true"><div data-testid="twitterArticleRichTextView"><p>Unsent draft.</p></div></div>
            </article>
            <article data-testid="tweet">
              <div><div data-testid="twitterArticleRichTextView"><p>Unrelated reply.</p></div></div>
            </article>
          </main>`,
          pages.x.url,
        );
        await assert.rejects(
          page.evaluate(() => WWArticle.extractPage("article").blocks.length),
          /X 长文/,
        );
        await page.clock.install();
        await installController(page);
        await command(page);
        await page.clock.runFor(4500);
        assert.equal(await page.evaluate(() => window.inputs.length), 0);
        await page.close();
      }
    },
  );

  await check(
    "a titled X reader without a body never borrows a rich text view from another tweet, comment or preview",
    async () => {
      const page = await fixture(
        `
        <main data-testid="primaryColumn">
          <article data-testid="tweet">
            <div data-testid="twitterArticleReadView">
              <div data-testid="twitter-article-title">A story still loading</div>
            </div>
            <div data-testid="twitterArticlePreview">
              <div data-testid="twitterArticleRichTextView"><p>Preview text</p></div>
            </div>
            <div data-testid="tweetText">
              <div data-testid="twitterArticleRichTextView"><p>Comment text</p></div>
            </div>
          </article>
          <article data-testid="tweet">
            <div data-testid="twitterArticleRichTextView"><p>Full text of an unrelated story</p></div>
          </article>
        </main>`,
        pages.x.url,
      );
      await assert.rejects(
        page.evaluate(() => WWArticle.extractPage("article").contentType),
        /X 长文/,
      );
      await page.close();
    },
  );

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
          page.getByText(body ? "语境 · 未能识别正文" : "语境 · 等待原文正文", {
            exact: true,
          }),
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
    "controller translates the reading window, then the requested remainder; display toggles never resubmit",
    async () => {
      const page = await longFixture(95);
      const original = await page
        .locator("[data-testid=twitterArticleReadView]")
        .innerHTML();
      const expected = await sourceBlocks(page);
      assert.equal(expected.length, 96);
      await installController(page);
      await command(page);
      await requestRest(page, expected.length);
      const requests = await checkLongResult(page, expected);
      await command(page, "ww:restore");
      assert.equal(
        await page.locator("[data-testid=twitterArticleReadView]").innerHTML(),
        original,
      );
      await command(page, "ww:show-translation");
      assert.equal(await page.locator("[data-wordweave-learning]").count(), 96);
      assert.equal(await page.evaluate(() => window.inputs.length), requests);
      await expect(page.getByText(/已翻译 95 \/ 95 段正文/)).toBeVisible();
      await page.close();
    },
  );

  await check(
    "restoring a pending long article pauses scrolling; Show translation reuses results and explicit full text sends the rest",
    async () => {
      const page = await longFixture(95);
      const expected = await sourceBlocks(page);
      await installController(page, { holdFirst: true });
      await command(page);
      await page.waitForFunction(() => typeof window.finishPoll === "function");
      await command(page, "ww:restore");
      await page.evaluate(() => window.finishPoll());
      await command(page, "ww:show-translation");
      await requestRest(page, expected.length, true);
      await checkLongResult(page, expected);
      await page.close();
    },
  );

  await check(
    "a failed later batch leaves previous paragraphs readable, reports incomplete, and retries only the failed batch",
    async () => {
      const page = await longFixture(95);
      const expected = await sourceBlocks(page);
      await installController(page, { failSecond: true });
      await command(page);
      const first = await requestRest(page, expected.length);
      await expect(
        page.getByText("语境 · 部分翻译未完成", { exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.locator("[data-wordweave-learning]").count(),
        first,
      );
      assert.equal(await page.evaluate(() => window.inputs.length), 2);
      await page.getByRole("button", { name: "重译本批", exact: true }).click();
      await checkLongResult(page, expected);
      assert.deepEqual(await page.evaluate(() => window.retriedJobs), ["j1"]);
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

  const snapshotFile =
    process.env.WORDWEAVE_X_SNAPSHOT || pages.independentX.file;
  if (process.env.WORDWEAVE_X_SNAPSHOT || existsSync(snapshotFile)) {
    const snapshot = await readFile(snapshotFile, "utf8");
    const pinned =
      createHash("sha256").update(snapshot).digest("hex") ===
      pages.independentX.sha256;
    if (!process.env.WORDWEAVE_X_SNAPSHOT)
      assert.ok(pinned, "Unexpected X snapshot checksum");
    let originalPayload;
    for (const layout of pinned ? ["original", ...layouts] : ["original"]) {
      await check(
        `independent X snapshot (${layout}): complete multi-batch render and restore`,
        async () => {
          const page = await fixture(snapshot, "https://x.com/i/article/1");
          if (layout !== "original") await setLayout(page, layout);
          const reader = page.locator(
            "[data-testid=twitterArticleReadView], [data-testid=twitterArticleRichTextView], .public-DraftEditor-content[contenteditable=false]",
          );
          const before = await reader.evaluateAll((nodes) =>
            nodes.map((node) => node.innerHTML),
          );
          const extraction = await page.evaluate(() => {
            const r = WWArticle.extractPage("article");
            return {
              count: r.blocks.length,
              body: r.blocks.filter((b) => !b.heading).length,
              characters: r.characters,
              blocks: r.blocks.map(({ id, markdown }) => ({ id, markdown })),
            };
          });
          assert.ok(
            extraction.count > 80,
            "Snapshot must exercise multiple batches",
          );
          if (pinned) {
            assert.equal(extraction.count, pages.independentX.blocks);
            assert.equal(extraction.body, pages.independentX.paragraphs);
          }
          await installController(page);
          await command(page);
          await requestRest(page, extraction.count);
          await checkLongResult(page, extraction.blocks);
          const payload = extraction.blocks.map((b) => b.markdown).join("\n");
          assert.doesNotMatch(
            payload,
            /^# (Article|Conversation|Trending now|What's happening)$/m,
          );
          if (layout === "original") originalPayload = payload;
          else assert.equal(payload, originalPayload);
          await command(page, "ww:restore");
          assert.deepEqual(
            await reader.evaluateAll((nodes) =>
              nodes.map((node) => node.innerHTML),
            ),
            before,
          );
          console.log(
            `  Saved-page coverage: ${extraction.count} blocks (${extraction.body} body), ${extraction.characters} characters. Translation responses are test fixtures.`,
          );
          await page.close();
        },
      );
    }
  } else {
    console.log(
      "Skipped independent X snapshot (optional local file missing). Reconstructed layouts ran above.",
    );
  }
  console.log(`${passed} X article browser checks passed.`);
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
