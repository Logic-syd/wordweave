// Network-isolated browser regression. Only the provider's HTTP response is
// synthetic. Production extraction, masking, validation and rendering all run.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { articleHarness } from "./article-harness.mjs";
import { draftBlockText } from "./draft-block.mjs";
import pages from "./fixtures/reading-pages.json" with { type: "json" };
import { sites } from "./fixtures/reading-sites.mjs";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { extractPage } from "./extension/src/extract";
      export { translateArticle } from "./extension/src/translation";
      export { ReadingReplacement } from "./extension/src/render";`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "WW",
});
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync("/usr/bin/chromium")
      ? "/usr/bin/chromium"
      : chromium.executablePath()),
  args: ["--no-sandbox"],
});
after(() => browser.close());
const { fixture } = articleHarness(
  browser,
  outputFiles[0].text + "\nwindow.WW = WW;",
);

async function open(
  t,
  site,
  html = sites[site],
  url = pages.readingSites[site].url,
) {
  const page = await fixture("<!doctype html><meta charset=utf-8>" + html, url);
  t.after(() => page.close());
  return page;
}

for (const site of Object.keys(sites)) {
  const sourceLanguage = [
    "bayern",
    "bild",
    "zdfheute",
    "zdf",
    "instagram",
  ].includes(site)
    ? "de"
    : "en";
  for (const targetLanguage of sourceLanguage === "de"
    ? ["zh-CN", "en"]
    : ["zh-CN"]) {
    test(`${site} ${sourceLanguage} → ${targetLanguage} · visible blocks, request text, links, code and restore`, async (t) => {
      const page = await open(t, site);
      const expected = await page.locator("[data-read]").allTextContents();
      assert.ok(expected.length > 0);
      const actual = await page.evaluate(() => {
        window.extraction = WW.extractPage("article");
        return extraction.blocks.map((b) => b.element.textContent);
      });
      assert.deepEqual(
        actual,
        expected,
        site + " 正文缺失、错序或混入无关文字",
      );
      const result = await page.evaluate(
        async (pair) => {
          const { title, sourceUrl, blocks } = extraction;
          const before = document.body.innerHTML;
          const nodes = [...document.querySelectorAll("[data-read]")];
          const addresses = (root) =>
            [...root.querySelectorAll("a,code")].map(
              (el) => el.href || el.textContent,
            );
          const protectedValues = nodes.map(addresses);
          const normalize = (value) => value.replace(/[^\p{L}\p{N}]/gu, "");
          const prose = nodes.map((node) => {
            const clone = node.cloneNode(true);
            clone
              .querySelectorAll("code,[data-address]")
              .forEach((el) => el.remove());
            return normalize(clone.textContent);
          });
          const requests = [];
          const label = (i) =>
            pair.targetLanguage === "en"
              ? "English paragraph " + i + "."
              : "第" + i + "段译文。";
          const input = {
            title,
            sourceUrl,
            blocks: blocks.map(({ id, markdown }) => ({ id, markdown })),
          };
          const article = await WW.translateArticle(
            input,
            { id: "site", mode: "free", retention: "medium", ...pair },
            async (url) => {
              const params = new URL(url).searchParams;
              const q = params.get("q");
              const markers = /ZXQWW[0-9A-F]{12}P\d+QXZ/g;
              const text = normalize(q.replace(markers, ""));
              const index = prose.indexOf(text);
              requests.push({
                text,
                sl: params.get("sl"),
                tl: params.get("tl"),
              });
              // Unique per source row even if requests resolve in another order.
              const placeholderText =
                pair.targetLanguage === "en" ? " reference " : " 参考 ";
              const value =
                label(index) + (q.match(markers) ?? []).join(placeholderText);
              return new Response(JSON.stringify([[[value]]]));
            },
          );
          const replacement = new WW.ReadingReplacement(
            blocks,
            article,
            "click",
            () => {},
          );
          const rendered = nodes.map((node, index) => {
            const host =
              node.querySelector("[data-wordweave-learning]") ??
              node.nextElementSibling?.querySelector(
                "[data-wordweave-learning]",
              );
            const root = host?.shadowRoot;
            return {
              id: host?.dataset.wordweaveLearning,
              visible:
                !!host?.getClientRects().length &&
                host.checkVisibility({
                  checkOpacity: true,
                  checkVisibilityCSS: true,
                }),
              correct:
                root?.textContent.includes(label(index)) &&
                !/ZXQWW|⟦PROTECTED/.test(root.textContent),
              protected: root && addresses(root),
            };
          });
          const count = document.querySelectorAll(
            "[data-wordweave-learning]",
          ).length;
          const originalConnected = nodes.every(
            (node) =>
              node.isConnected &&
              node.textContent.length > 0 &&
              node.nextElementSibling?.matches("[data-wordweave-post]"),
          );
          const hasCitation = [
            ...document.querySelectorAll("[data-wordweave-learning]"),
          ].some((el) => el.shadowRoot.textContent.includes("www.example.org"));
          replacement.restore();
          return {
            hasCitation,
            prose,
            requests,
            rendered,
            count,
            originalConnected,
            protectedValues,
            restored: before === document.body.innerHTML,
          };
        },
        { sourceLanguage, targetLanguage },
      );
      assert.equal(result.count, expected.length);
      assert.deepEqual(
        result.requests.map((r) => r.text).sort(),
        [...result.prose].sort(),
      );
      assert.ok(
        result.requests.every(
          (r) => r.sl === sourceLanguage && r.tl === targetLanguage,
        ),
      );
      assert.deepEqual(
        result.rendered,
        result.protectedValues.map((values, i) => ({
          id: "b" + i,
          visible: true,
          correct: true,
          protected: values,
        })),
      );
      if (site === "instagram") assert.ok(result.originalConnected);
      if (site === "wikipedia") assert.ok(result.hasCitation);
      assert.ok(result.restored);
    });
  }
}

for (const target of ["zh-CN", "en"]) {
  test(`Bayern · OpenAI de → ${target} repairs only the paragraph missing one of two link pairs`, async (t) => {
    const page = await open(
      t,
      "bayern",
      sites.bayern
        .replace("auf Bremen.", 'auf <a href="/de/bremen">Bremen</a>.')
        .replace(
          "die Vorbereitung",
          'die <a href="/de/training">Vorbereitung</a>',
        ),
    );
    const expected =
      target === "en"
        ? [
            "Bayern start the second half of the season",
            "The team face Bremen at home.",
            "Before kick-off",
            "The coach discusses preparations for the next game.",
          ]
        : [
            "拜仁开启下半赛季",
            "球队将在主场对阵不来梅。",
            "开球前",
            "教练谈到了下一场比赛的准备工作。",
          ];
    const original = await page.locator("body").innerHTML();
    const result = await page.evaluate(
      async ({ targetLanguage, expected }) => {
        const { title, sourceUrl, blocks } = WW.extractPage("article");
        window.clicked = [];
        for (const link of document.querySelectorAll("p[data-read] a")) {
          link.addEventListener("click", (event) => {
            event.preventDefault();
            if (event.isTrusted) clicked.push(link.getAttribute("href"));
          });
        }
        const calls = [];
        const en = targetLanguage === "en";
        // The first reply retains only Heimspiel's pair in b1. The link in
        // b3 must remain inline, and must not be sent again on the retry.
        const first = [
          expected[0],
          en
            ? "The team play a ⟦PROTECTED_1_0⟧home game⟦PROTECTED_1_1⟧ against Bremen."
            : "球队在⟦PROTECTED_1_0⟧主场⟦PROTECTED_1_1⟧迎战不来梅。",
          expected[2],
          expected[3].replace(
            en ? "preparations" : "准备工作",
            "⟦PROTECTED_3_0⟧$&⟦PROTECTED_3_1⟧",
          ),
        ];
        const article = await WW.translateArticle(
          {
            title,
            sourceUrl,
            blocks: blocks.map(({ id, markdown }) => ({ id, markdown })),
          },
          {
            id: "german-links",
            mode: "ai",
            sourceLanguage: "de",
            targetLanguage,
            retention: "medium",
            ai: {
              provider: "openai",
              baseUrl: "https://api.openai.com/v1",
              model: "gpt-4.1-mini",
              apiKey: "offline-fixture-only",
            },
          },
          async (url, init) => {
            const { messages } = JSON.parse(init.body);
            calls.push({
              url: String(url),
              ...JSON.parse(messages[1].content),
            });
            const paragraphs =
              calls.length === 1
                ? first.map((translation, i) => ({
                    id: "b" + i,
                    translation,
                    candidates: [],
                  }))
                : [{ id: "b1", translation: expected[1], candidates: [] }];
            return Response.json({
              choices: [
                {
                  finish_reason: "stop",
                  message: {
                    content: JSON.stringify({ title: expected[0], paragraphs }),
                  },
                },
              ],
            });
          },
        );
        window.replacement = new WW.ReadingReplacement(
          blocks,
          article,
          "click",
          () => {},
        );
        return { calls, parallel: article.parallelSourceIds };
      },
      { targetLanguage: target, expected },
    );
    assert.deepEqual(
      result.calls.map((c) => c.blocks.map((b) => b.id)),
      [["b0", "b1", "b2", "b3"], ["b1"]],
    );
    for (const call of result.calls) {
      assert.equal(call.url, "https://api.openai.com/v1/chat/completions");
      assert.equal(call.sourceLanguage, "de");
      assert.equal(call.targetLanguage, target);
      assert.doesNotMatch(JSON.stringify(call.blocks), /\/de\/|fcbayern\.com/);
    }
    assert.equal(
      draftBlockText(result.calls[0].blocks[1]).replaceAll("\\.", "."),
      "Die Mannschaft trifft im ⟦PROTECTED_1_0⟧Heimspiel⟦PROTECTED_1_1⟧ auf ⟦PROTECTED_1_2⟧Bremen⟦PROTECTED_1_3⟧.",
    );
    const retry = result.calls[1].blocks[0];
    assert.equal(
      draftBlockText(retry).replaceAll("\\.", "."),
      "Die Mannschaft trifft im Heimspiel auf Bremen.",
    );
    assert.doesNotMatch(JSON.stringify(retry), /PROTECTED/);
    assert.deepEqual(result.parallel, ["b1"]);
    const hosts = page.locator("[data-wordweave-learning]");
    assert.deepEqual(
      await hosts.evaluateAll((nodes) =>
        nodes.map((n) => n.checkVisibility() && n.shadowRoot.textContent),
      ),
      expected,
    );
    const parallel = page.locator('p[data-read] + [data-wordweave-post="b1"]');
    assert.equal(
      await parallel.locator('[data-wordweave-learning="b1"]').count(),
      1,
    );
    assert.equal(await parallel.locator("a").count(), 0);
    assert.equal(
      await page
        .locator('[data-wordweave-learning="b3"] a')
        .getAttribute("href"),
      "https://fcbayern.com/de/training",
    );
    const links = page.locator("p[data-read] > a");
    await links.nth(0).click();
    await links.nth(1).click();
    assert.deepEqual(await page.evaluate(() => clicked), [
      "/de/spiele",
      "/de/bremen",
    ]);
    await page.evaluate(() => replacement.restore());
    assert.equal(await page.locator("body").innerHTML(), original);
  });
}

const dialog =
  '<div role="dialog"><h2>Allow cookies on this site?</h2><ul><li>Optional cookies</li></ul></div>';
test("Instagram · short post URL matches the author, selection cannot include a comment", async (t) => {
  const page = await open(
    t,
    "instagram",
    sites.instagram,
    "https://www.instagram.com/p/Dg7z0_wBHWz/",
  );
  const select = (selector) =>
    page.evaluate((sel) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(sel));
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return WW.extractPage("selection").blocks.map((b) =>
        b.element.hasAttribute("data-read"),
      );
    }, selector);
  assert.deepEqual(await select("[data-read]"), [true]);
  await assert.rejects(select('a[href="/fan/"]'), /Instagram/);
});
test("Instagram · no extraction from cookie layers, private pages, ambiguous authors or stale post markup", async (t) => {
  const post = sites.instagram;
  for (const [html, url] of [
    ['<meta property="og:description" content="Private text">' + dialog],
    [post.replace("<main", "<main aria-hidden=true") + dialog],
    [post.replace('href="/fcbayern/"', 'href="/other/"') + dialog],
    [post + post],
    [post + dialog.replace('role="dialog"', 'role="dialog" aria-modal="true"')],
    [
      post.replace(
        "Das letzte",
        '<span style="display:none">Hidden caption</span> Das letzte',
      ),
    ],
    [post, "https://www.instagram.com/p/otherPost/"],
    [post, "https://www.instagram.com/direct/inbox/"],
    [post, "https://www.instagram.com/fcbayern/"],
  ]) {
    const page = await open(t, "instagram", html, url);
    await assert.rejects(
      page.evaluate(() => WW.extractPage("article")),
      /Instagram/,
    );
  }
});
test("ZDF · hidden show behind the consent screen cannot send the dialog", async (t) => {
  const page = await open(
    t,
    "zdf",
    sites.zdf.replace("<main", "<main inert") + dialog,
  );
  await assert.rejects(
    page.evaluate(() => WW.extractPage("article")),
    /弹窗|正文/,
  );
});
test("Unrelated sites and ordinary index pages keep generic extraction", async (t) => {
  const html =
    "<main><h1>Home</h1><p>First entry</p><p>Another entry</p></main>";
  for (const domain of [
    "fcbayern.com",
    "www.bild.de",
    "www.zdfheute.de",
    "www.zdf.de",
  ]) {
    const page = await open(t, "bayern", html, "https://" + domain + "/");
    assert.deepEqual(
      await page.evaluate(() =>
        WW.extractPage("article").blocks.map((b) => b.element.textContent),
      ),
      ["Home", "First entry", "Another entry"],
    );
  }
  const page = await open(
    t,
    "zdf",
    sites.zdf,
    "https://www.zdf.de.example.org/",
  );
  assert.ok(
    await page.evaluate(() =>
      WW.extractPage("article").blocks.every(
        (b) => b.element.localName !== "div",
      ),
    ),
  );
});

test("MDN · opening a collapsed section makes its paragraphs eligible", async (t) => {
  const page = await open(t, "mdn");
  await page.locator("summary").click();
  assert.deepEqual(
    await page.evaluate(() =>
      WW.extractPage("article")
        .blocks.filter((b) => b.element.closest("details"))
        .map((b) => b.element.textContent),
    ),
    ["Hidden compatibility note", "Learn more"],
  );
});

test("ZDF · the active Details tab can be read after clearing a consent prompt", async (t) => {
  const page = await open(
    t,
    "zdf",
    sites.zdf.replace(
      'data-testid="hero"',
      'data-testid="hero" aria-hidden="true"',
    ) + dialog,
  );
  await assert.rejects(
    page.evaluate(() => WW.extractPage("article")),
    /弹窗/,
  );
  await page.evaluate(() => {
    document.querySelector("[role=dialog]").remove();
    document.querySelector("[data-testid=hero]").removeAttribute("aria-hidden");
  });
  const selected = await page.evaluate(() => {
    const target = document.querySelector(
      "[role=tabpanel][data-state=active] div[data-read]",
    );
    const range = document.createRange();
    range.selectNodeContents(target);
    getSelection().addRange(range);
    return WW.extractPage("selection").blocks.map((b) => b.element === target);
  });
  assert.deepEqual(selected, [true]);
});

test("BILD · wait for the cookie frame and article reload, then read the same article", async (t) => {
  const page = await open(
    t,
    "bild",
    sites.bild +
      '<iframe id="sp_message_iframe_1" style="position:fixed;inset:0;width:100vw;height:100vh"></iframe>',
  );
  const read = () =>
    page.evaluate(() =>
      WW.extractPage("article").blocks.map((b) => b.element.textContent),
    );
  await assert.rejects(read(), /弹窗/);
  const expected = await page.locator("[data-read]").allTextContents();
  await page.evaluate(() => {
    document.querySelector("iframe").hidden = true;
    window.initialBody = document.body;
    document.body.remove();
  });
  await assert.rejects(read(), /加载/);
  await page.evaluate(() => document.documentElement.append(initialBody));
  assert.deepEqual(await read(), expected);
});
