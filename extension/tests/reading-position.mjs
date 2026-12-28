import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Three paragraphs per viewport. Stable heights keep the scroll tests
// independent of the test browser's fonts and the fixture translation length.
function article(language, x = false, count = 96) {
  const text =
    language === "de"
      ? "Die Mannschaft prüft vor dem nächsten Spiel die taktischen Änderungen."
      : "The team reviews tactical changes before the next game.";
  const paragraphs = Array.from(
    { length: count },
    (_, i) => `<p id="p${i}">Passage ${i} ${text} ${text}</p>`,
  ).join("");
  const body = x
    ? `<div data-testid="twitterArticleReadView">
        <div data-testid="twitter-article-title">Reviewing the season</div>
        <div data-testid="twitterArticleRichTextView">${paragraphs}</div>
      </div><div data-testid="tweetText">An unrelated reply which must stay local.</div>`
    : `<article>${paragraphs}</article>`;
  return `<!doctype html><html lang="${language}"><style>body,p{margin:0}p{height:300px}</style><main>${body}</main></html>`;
}

async function sent(page) {
  // Compare source text, since block IDs can be scoped to a single job.
  return page.evaluate(() =>
    window.inputs.flatMap((job) => job.blocks.map((block) => block.markdown)),
  );
}

async function scrollToParagraph(page, index) {
  const paragraph = page.locator(`#p${index}`);
  const delta = await paragraph.evaluate((p) => p.getBoundingClientRect().top);
  await page.mouse.move(80, 120);
  await page.mouse.wheel(0, delta);
  await expect(paragraph).toBeInViewport();
}

export async function readingPositionChecks(harness, check) {
  const { fixture, command, installController } = harness;
  for (const [mode, sourceLanguage, targetLanguage] of [
    ["free", "en", "zh-CN"],
    ["ai", "de", "en"],
    ["free", "de", "zh-CN"],
  ]) {
    await check(
      `reading position (${mode}, ${sourceLanguage} → ${targetLanguage}): start mid-article, idle, jump, backtrack and restore`,
      async () => {
        const page = await fixture(article(sourceLanguage));
        await page.clock.install();
        await scrollToParagraph(page, 42);
        await installController(page, { mode });
        await page.evaluate(
          (pair) => {
            const send = chrome.runtime.sendMessage;
            window.jobSettings = [];
            chrome.runtime.sendMessage = async (message) => {
              const response = await send(message);
              if (message.type === "ww:preferences:get")
                Object.assign(response.data, pair);
              if (message.type === "ww:job:start")
                window.jobSettings.push([
                  message.translationMode,
                  message.sourceLanguage,
                  message.targetLanguage,
                ]);
              return response;
            };
          },
          { sourceLanguage, targetLanguage },
        );
        await command(page);
        const translated = (i) =>
          page.locator(`#p${i} [data-wordweave-learning]`);
        await expect(translated(42)).toHaveCount(1);
        await expect(translated(45)).toHaveCount(1);
        const first = await sent(page);
        assert.ok(first.length < 20);
        await expect(translated(0)).toHaveCount(0);
        await expect(page.getByText("语境 · 翻译完成")).toHaveCount(0);
        await page.clock.runFor(5000);
        assert.deepEqual(await sent(page), first);
        await scrollToParagraph(page, 95);
        await expect(translated(95)).toHaveCount(1);
        await scrollToParagraph(page, 42);
        await page.clock.runFor(1000);
        await scrollToParagraph(page, 0);
        await expect(translated(0)).toHaveCount(1);
        const inputs = await sent(page);
        assert.equal(new Set(inputs).size, inputs.length);
        assert.ok(!inputs.some((text) => /Passage (23|69) /.test(text)));
        const settings = await page.evaluate(() => window.jobSettings);
        assert.ok(settings.length >= 3);
        for (const job of settings)
          assert.deepEqual(job, [mode, sourceLanguage, targetLanguage]);
        await command(page, "ww:restore");
        await expect(page.locator("[data-wordweave-learning]")).toHaveCount(0);
        await scrollToParagraph(page, 69);
        await page.clock.runFor(2000);
        assert.deepEqual(await sent(page), inputs);
        await page.close();
      },
    );
  }
  for (const mode of ["free", "ai"]) {
    await check(
      `reading position (${mode}): read past three bad paragraphs and repair only the affected windows`,
      async () => {
        // Each paragraph has the linked word "Passage" and two nine-word
        // sentences. The destination, code, brand and number do not count.
        const page = await fixture(
          article("en", false, 64).replaceAll(
            "Passage ",
            '<a href="/reference">Passage</a> <code>call this</code> React ',
          ),
        );
        const panel = page.locator("[data-wordweave-ui] .panel");
        const action = (name) =>
          panel.getByRole("button", { name, exact: true });
        const translated = (i) =>
          page.locator(`#p${i} [data-wordweave-learning]`);
        // Free mode has one damaged window, AI mode has two.
        const missing = mode === "free" ? [1, 3, 6] : [1, 3, 44];
        await installController(page, {
          mode,
          missingIds: missing.map((i) => "b" + i),
          paragraphFailure: true,
        });
        await command(page);
        await expect(translated(0)).toHaveCount(1);
        await expect(translated(1)).toHaveCount(0);
        await scrollToParagraph(page, 42);
        await expect(translated(42)).toHaveCount(1);
        if (await action("展开").isVisible()) await action("展开").click();
        await action("翻译剩余全文").click();
        await expect(panel).toContainText("已翻译 61 / 64 段正文");
        await expect(panel.getByText("3 段未完成，已保留原文。")).toBeVisible();
        await expect(panel.getByText("语境 · 翻译完成")).toHaveCount(0);
        const all = page.locator("[data-wordweave-learning]");
        await expect(all).toHaveCount(61);
        for (const i of missing) await expect(translated(i)).toHaveCount(0);
        const originalViews = await all.elementHandles();
        const before = await sent(page);
        assert.equal(before.length, 64);
        assert.equal(new Set(before).size, 64);
        assert.deepEqual(
          await page.evaluate(() => window.wordOffsets.flat()),
          before.map((text) => Number(text.match(/React (\d+)/)[1]) * 19),
        );
        await expect(page.locator("#p1")).not.toBeInViewport();
        for (const i of missing) {
          await action("定位未译").click();
          await expect(page.locator(`#p${i}`)).toBeInViewport();
        }
        const retry = action("补译缺失 3 段");
        await retry.evaluate((b) => b.click());
        assert.deepEqual(await page.evaluate(() => window.retriedJobs), []);
        await retry.click();
        await expect(all).toHaveCount(64);
        await expect(panel.getByText("语境 · 翻译完成")).toHaveCount(1);
        await expect(retry).toHaveCount(0);
        await expect(action("定位未译")).toHaveCount(0);
        for (const i of missing) await expect(translated(i)).toHaveCount(1);
        assert.ok(
          await page.evaluate(
            (views) => views.every((node) => node.isConnected),
            originalViews,
          ),
        );
        await command(page, "ww:restore");
        await expect(all).toHaveCount(0);
        await command(page, "ww:show-translation");
        await expect(all).toHaveCount(64);
        assert.deepEqual(
          await page.evaluate(() => window.retriedJobs),
          mode === "free" ? ["j0"] : ["j0", "j1"],
        );
        assert.deepEqual(await sent(page), before);
        await page.close();
      },
    );
  }
  await check(
    "the launcher exposes gaps, and an edited gap requires a fresh scan instead of retrying stale text",
    async () => {
      const page = await fixture(article("en", false, 5));
      await installController(page, {
        mode: "ai",
        missingIds: ["b1"],
        paragraphFailure: true,
      });
      await page.evaluate(() =>
        window.contentListener(
          { type: "ww:launcher:show", enabled: true },
          { id: "fixture", url: "chrome-extension://fixture/popup.html" },
          () => {},
        ),
      );
      const action = (name) => page.getByRole("button", { name, exact: true });
      await action("语境：翻译本页").click();
      await action("语境：查看翻译问题").click();
      await expect(action("补译缺失 1 段")).toBeVisible();
      await page.locator("#p1").evaluate((p) => {
        p.textContent = "The updated story now describes a new approach to the game.";
      });
      await action("补译缺失 1 段").click();
      await expect(action("重新识别正文")).toBeVisible();
      assert.deepEqual(await page.evaluate(() => window.retriedJobs), []);
      assert.equal((await sent(page)).length, 5);
      await action("重新识别正文").click();
      await expect(page.locator("[data-wordweave-learning]")).toHaveCount(5);
      await expect(page.getByText("语境 · 翻译完成")).toHaveCount(1);
      await expect(action("定位未译")).toHaveCount(0);
      assert.equal((await sent(page)).length, 6);
      assert.match((await sent(page)).at(-1), /updated story/);
      await page.close();
    },
  );
  await check(
    "a service failure still pauses reading even with valid partial results",
    async () => {
      const page = await fixture(article("en"));
      await page.clock.install();
      await installController(page, { mode: "ai", missingIds: ["b1"] });
      await command(page);
      await expect(page.getByText("翻译服务暂时无法连接。")).toBeVisible();
      await expect(page.locator("#p0 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      const before = await sent(page);
      await scrollToParagraph(page, 42);
      await page.clock.runFor(1000);
      assert.deepEqual(await sent(page), before);
      assert.deepEqual(await page.evaluate(() => window.retriedJobs), []);
      await page.close();
    },
  );
  await check(
    "an explicit multi-screen selection translates exactly the selected paragraphs in one job",
    async () => {
      const page = await fixture(article("en"));
      await installController(page, { mode: "ai" });
      await page.evaluate(() => {
        const range = document.createRange();
        range.setStartBefore(document.querySelector("#p12"));
        range.setEndAfter(document.querySelector("#p39"));
        window.getSelection().addRange(range);
        window.contentListener(
          { type: "ww:open", scope: "selection" },
          { id: "fixture", url: "chrome-extension://fixture/popup.html" },
          () => {},
        );
      });
      await expect(page.locator("[data-wordweave-learning]")).toHaveCount(28);
      assert.equal(await page.evaluate(() => window.inputs.length), 1);
      const inputs = await sent(page);
      assert.deepEqual(
        inputs.map((text) => Number(text.match(/^Passage (\d+)/)[1])),
        Array.from({ length: 28 }, (_, i) => i + 12),
      );
      await page.close();
    },
  );
  await check(
    "a fast jump while the first result is pending targets the latest viewport, then stops on a route change",
    async () => {
      const page = await fixture(article("en"));
      await page.clock.install();
      await installController(page, { mode: "ai", holdFirst: true });
      await command(page);
      await page.waitForFunction(() => !!window.finishPoll);
      await scrollToParagraph(page, 30);
      await scrollToParagraph(page, 72);
      await page.evaluate(() => window.finishPoll());
      await expect(page.locator("#p72 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      const inputs = await sent(page);
      assert.ok(!inputs.some((text) => text.includes("Passage 30 ")));
      await page.evaluate(() =>
        history.pushState(null, "", "/another-article"),
      );
      await scrollToParagraph(page, 50);
      await page.clock.runFor(2000);
      assert.deepEqual(await sent(page), inputs);
      await page.close();
    },
  );
  await check(
    "X reader defers distant prose, skips replies and only a trusted full-article action fills remaining gaps",
    async () => {
      const page = await fixture(
        article("en", true),
        "https://x.com/fixture/status/123",
      );
      await page.clock.install();
      await installController(page, { mode: "ai" });
      await command(page);
      const rendered = (i) => page.locator(`#p${i} + [data-wordweave-post]`);
      await expect(rendered(0)).toHaveCount(1);
      await expect(rendered(65)).toHaveCount(0);
      await scrollToParagraph(page, 65);
      await expect(rendered(65)).toHaveCount(1);
      const panel = page.locator("[data-wordweave-ui] .panel");
      const expand = panel.getByRole("button", { name: "展开", exact: true });
      if (await expand.isVisible()) await expand.click();
      const finish = panel.getByRole("button", {
        name: "翻译剩余全文",
        exact: true,
      });
      await expect(finish).toBeVisible();
      const before = await sent(page);
      assert.ok(before.length < 40);
      await finish.evaluate((button) => button.click());
      await page.clock.runFor(1000);
      assert.deepEqual(await sent(page), before);
      await finish.click();
      await expect(
        panel.getByText("语境 · 翻译完成", { exact: true }),
      ).toBeVisible();
      await expect(page.locator("[data-wordweave-post]")).toHaveCount(97);
      const inputs = await sent(page);
      assert.equal(inputs.length, 97);
      assert.equal(new Set(inputs).size, inputs.length);
      assert.ok(!inputs.some((text) => text.includes("unrelated reply")));
      await page.close();
    },
  );
  await check(
    "reading windows in an inner scroller preserve one first-occurrence gloss across jumps, restore and resume",
    async () => {
      const page = await fixture(
        article("en").replace(
          "<article>",
          '<article style="height:600px;overflow:auto">',
        ),
      );
      await page.clock.install();
      await page.locator("article").evaluate((el) => (el.scrollTop = 12000));
      await installController(page, { mode: "ai" });
      await page.evaluate(() => {
        const send = chrome.runtime.sendMessage;
        chrome.runtime.sendMessage = async (message) => {
          const response = await send(message);
          if (message.type === "ww:job:get") {
            const version = response.data.article.version;
            for (const paragraph of version.paragraphs) {
              const id = "o" + paragraph.sourceId;
              paragraph.segments = [
                { type: "term", text: "team", occurrenceId: id },
              ];
              version.occurrences.push({
                id,
                vocabularyId: "v1",
                sourceId: paragraph.sourceId,
                meaning: "球队",
                word: {},
              });
            }
          }
          return response;
        };
      });
      await command(page);
      const gloss = page.locator("article .gloss:not([hidden])");
      const retained = page.locator("article button[data-occurrence]");
      await expect(gloss).toHaveCount(1);
      await expect(retained).toHaveCount(2);
      const before = await sent(page);
      assert.ok(
        before.length < 10 && before.some((t) => t.includes("Passage 40 ")),
      );
      await page.mouse.move(80, 120);
      await page.mouse.wheel(0, -12000);
      await expect(page.locator("#p0 .gloss")).toBeVisible();
      await expect(gloss).toHaveCount(1);
      await expect(retained).toHaveCount(2);
      await expect(page.locator("#p1 button[data-occurrence]")).toHaveCount(1);
      await expect(page.locator("#p40 [data-wordweave-learning]")).toHaveText("球队");
      const count = (await sent(page)).length;
      await command(page, "ww:restore");
      await page.mouse.wheel(0, 18000);
      await expect(page.locator("#p60")).toBeInViewport();
      await command(page, "ww:show-translation");
      await page.clock.runFor(1000);
      assert.equal((await sent(page)).length, count);
      await expect(gloss).toHaveCount(1);
      await expect(retained).toHaveCount(2);
      await page.getByRole("button", { name: "继续随读随译" }).click();
      await expect(page.locator("#p60 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      await expect(gloss).toHaveCount(1);
      await expect(retained).toHaveCount(2);
      await expect(page.locator("#p60 [data-wordweave-learning]")).toHaveText("球队");
      const inputs = await sent(page);
      assert.equal(new Set(inputs).size, inputs.length);
      await page.close();
    },
  );
  await check(
    "scrolling cannot send edited text, newly appended content, or a stale snapshot",
    async () => {
      const page = await fixture(article("en"));
      await page.clock.install();
      await installController(page, { mode: "ai" });
      await command(page);
      await expect(page.locator("#p0 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      const before = await sent(page);
      await page.evaluate(() => {
        document.querySelector("#p45").textContent =
          "Replaced text must not be sent.";
        document
          .querySelector("article")
          .insertAdjacentHTML(
            "beforeend",
            '<p id="p96">Do not automatically send a new story.</p>',
          );
      });
      await scrollToParagraph(page, 45);
      await expect(
        page.getByRole("button", { name: "重新识别正文", exact: true }),
      ).toBeVisible();
      await scrollToParagraph(page, 96);
      await page.clock.runFor(1000);
      assert.deepEqual(await sent(page), before);
      await page.close();
    },
  );
  await check(
    "closing the panel or hiding the tab stops follow-up submissions",
    async () => {
      const page = await fixture(article("en"));
      await page.clock.install();
      await installController(page, { mode: "ai" });
      await command(page);
      await expect(page.locator("#p0 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      const before = await sent(page);
      await page.evaluate(
        () =>
          Object.defineProperty(document, "hidden", {
            configurable: true,
            value: true,
          }) && undefined,
      );
      await scrollToParagraph(page, 40);
      await page.clock.runFor(1000);
      assert.deepEqual(await sent(page), before);
      await page.evaluate(() => delete document.hidden);
      await page.getByRole("button", { name: "关闭学习控制面板" }).click();
      await scrollToParagraph(page, 75);
      await page.clock.runFor(1000);
      assert.deepEqual(await sent(page), before);
      await page.close();
    },
  );
  await check(
    "automatic reading pauses before crossing 240 blocks and never includes newly loaded rows",
    async () => {
      const page = await fixture(
        article("en")
          .replace("height:300px", "height:40px")
          .replace(
            "</article>",
            Array.from(
              { length: 155 },
              (_, i) =>
                `<p id="p${i + 96}">Passage ${i + 96} with enough text to read.</p>`,
            ).join("") + "</article>",
          ),
      );
      await page.clock.install();
      await installController(page, { mode: "ai" });
      await command(page);
      await expect(page.locator("#p0 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      await page.evaluate(() =>
        document
          .querySelector("article")
          .insertAdjacentHTML(
            "beforeend",
            '<p id="p251">Newly appended text must not be submitted.</p>',
          ),
      );
      for (const i of [60, 120]) {
        await scrollToParagraph(page, i);
        await expect(
          page.locator(`#p${i + 25} [data-wordweave-learning]`),
        ).toHaveCount(1);
      }
      await scrollToParagraph(page, 180);
      const resume = page.getByRole("button", { name: "继续随读随译" });
      await expect(resume).toBeVisible();
      const before = await sent(page);
      assert.ok(before.length <= 240 && before.length > 160);
      await resume.evaluate((b) => b.click());
      await page.clock.runFor(1000);
      assert.deepEqual(await sent(page), before);
      await resume.click();
      await expect(page.locator("#p230 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      await scrollToParagraph(page, 250);
      await expect(page.locator("#p250 [data-wordweave-learning]")).toHaveCount(
        1,
      );
      const all = await sent(page);
      assert.equal(all.length, 251);
      assert.equal(new Set(all).size, 251);
      await expect(page.locator("#p251 [data-wordweave-learning]")).toHaveCount(
        0,
      );
      await page.close();
    },
  );
}
