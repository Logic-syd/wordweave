import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { readingPositionChecks } from "./reading-position.mjs";
import { articleHarness } from "./article-harness.mjs";
import pages from "./fixtures/reading-pages.json" with { type: "json" };

const discussion = pages.githubDiscussion;
function prose(count, characters = count * 42) {
  const size = Math.floor(characters / count);
  return Array.from({ length: count }, (_, i) =>
    ("English paragraph number " + i + " ").padEnd(
      size + Number(i < characters % count),
      "a",
    ),
  );
}
function markup(lines) {
  return (
    '<main><div class="comment-body markdown-body">' +
    lines.map((line) => "<p>" + line + "</p>").join("") +
    "</div><form><textarea>Private draft</textarea></form><aside><p>Sidebar links</p></aside></main>"
  );
}
export async function checkLongWeb(check, browser, extractCode, contentCode) {
  const { fixture, command, installController } = articleHarness(
    browser,
    extractCode,
    contentCode,
  );
  await readingPositionChecks({ fixture, command, installController }, check);
  const finish = async (page) => {
    const panel = page.locator("[data-wordweave-ui] .panel");
    const expand = panel.getByRole("button", { name: "展开", exact: true });
    if (await expand.isVisible()) await expand.click();
    await panel
      .getByRole("button", { name: "翻译剩余全文", exact: true })
      .click();
  };
  const lines = prose(84, 12955);
  const done = (page) =>
    expect(page.getByText("语境 · 翻译完成", { exact: true })).toBeVisible();
  const sizes = (page) =>
    page.evaluate(() => window.inputs.map((i) => i.blocks.length));
  await check(
    "GitHub discussion: 84 blocks and 12,955 characters render in two ordered batches and restore without a second request",
    async () => {
      const page = await fixture(markup(lines), discussion.url);
      const main = page.locator("main");
      const before = await main.innerHTML();
      const extracted = await page.evaluate(() => {
        const result = WWDom.extractPage("article");
        return [result.blocks.length, result.characters, result.contentType];
      });
      assert.deepEqual(extracted, [84, 12955, "web"]);
      await installController(page, { holdFirst: true });
      await command(page);
      await page.waitForFunction(() => window.finishPoll !== undefined);
      assert.deepEqual(await sizes(page), [80]);
      await page.getByRole("button", { name: "展开", exact: true }).click();
      await expect(page.getByText(/找到 84 段/)).toBeVisible();
      await page.evaluate(() => window.finishPoll());
      await finish(page);
      await done(page);
      assert.deepEqual(await sizes(page), [80, 4]);
      assert.deepEqual(
        await page.evaluate(() => window.inputs.flatMap((i) => i.blocks)),
        lines.map((markdown, i) => ({ id: "b" + i, markdown })),
      );
      await expect(main.locator("[data-wordweave-learning]")).toHaveCount(84);
      await command(page, "ww:restore");
      assert.equal(await main.innerHTML(), before);
      await command(page, "ww:show-translation");
      await done(page);
      assert.deepEqual(await sizes(page), [80, 4]);
      await page.close();
    },
  );
  await check(
    "web batches split on either boundary without loss, including exact limits",
    async () => {
      const page = await fixture("<main></main>");
      for (const [count, chars, expected] of [
        [80, 20000, [80]],
        [81, 8100, [80, 1]],
        [2, 20001, [1, 1]],
        [3, 60000, [1, 1, 1]],
        [241, 24100, [80, 80, 80, 1]],
      ]) {
        const source = prose(count, chars);
        const groups = await page.evaluate((html) => {
          document.body.innerHTML = html;
          return WWDom.splitExtraction(WWDom.extractPage("article")).map(
            (batch) => batch.blocks.map((b) => b.markdown),
          );
        }, markup(source));
        assert.deepEqual(
          groups.map((b) => b.length),
          expected,
        );
        assert.ok(groups.every((b) => b.join("").length <= 20000));
        assert.deepEqual(groups.flat(), source);
      }
      await page.close();
    },
  );
  await check(
    "web pages fit 20 batches and refuse a 21st before sending any text",
    async () => {
      const page = await fixture(markup(prose(20, 220000)));
      const rounds = await page.evaluate(() => {
        const batches = WWDom.splitExtraction(WWDom.extractPage("article"));
        const last = document.querySelector("main div p:last-child");
        last.after(last.cloneNode(true));
        return batches.flatMap((b, i) => (b.pauseBefore ? [i] : []));
      });
      assert.deepEqual(rounds, [5, 10, 15]);
      await installController(page);
      await command(page);
      await expect(page.getByText(/超过 20 批翻译/)).toBeVisible();
      assert.deepEqual(await sizes(page), []);
      await page.close();
    },
  );
  await check(
    "a failed second AI batch retries that job only and keeps the first 80 paragraphs",
    async () => {
      const page = await fixture(markup(lines), discussion.url);
      await installController(page, { failSecond: true, mode: "ai" });
      await command(page);
      await finish(page);
      await expect(page.getByText("语境 · 部分翻译未完成")).toBeVisible();
      await expect(page.locator("[data-wordweave-learning]")).toHaveCount(80);
      await page
        .getByRole("button", { name: "补译剩余 4 段", exact: true })
        .click();
      await done(page);
      assert.deepEqual(await sizes(page), [80, 4]);
      assert.deepEqual(await page.evaluate(() => window.retriedJobs), ["j1"]);
      await expect(page.locator("[data-wordweave-learning]")).toHaveCount(84);
      await page.close();
    },
  );
  for (const [mode, missingIds, label] of [
    ["ai", ["b2", "b9", "b61"], "补译剩余 3 段"],
    ["ai", ["b0"], "补译标题"],
    ["ai", ["b0", "b2"], "补译剩余内容"],
    ["ai", [], "重新保存译文"],
    ["free", ["b2", "b9", "b61"], "重新翻译"],
  ]) {
    await check(
      `retry shows one primary action for ${mode}: ${label}`,
      async () => {
        const html = markup(prose(64)).replace(
          "<p>",
          "<h1>A guide to reading articles</h1><p>",
        );
        // Keep this test focused on retry labels in a single reading window.
        const page = await fixture(
          "<style>p{margin:0;line-height:20px;white-space:nowrap}</style>" +
            html,
        );
        await page.setViewportSize({ width: 320, height: 660 });
        await installController(page, { mode, missingIds });
        await command(page);
        const panel = page.locator("[data-wordweave-ui] .panel");
        const action = panel.getByRole("button", { name: label, exact: true });
        await expect(action).toBeVisible();
        await expect(panel.locator("button.primary")).toHaveCount(1);
        await expect(panel.locator("button.primary")).toHaveText(label);
        await expect(
          panel.getByRole("button", { name: "翻译新内容" }),
        ).toBeVisible();
        if (missingIds.length === 3)
          await expect(panel).toContainText("已翻译 61 / 64 段正文");
        if (!missingIds.length) await expect(panel).toContainText("译文未保存");
        assert.ok(
          await action.evaluate(
            (b) =>
              b.scrollWidth <= b.clientWidth &&
              b.getBoundingClientRect().right <= innerWidth,
          ),
        );
        await action.evaluate((b) => b.click());
        assert.deepEqual(await page.evaluate(() => window.retriedJobs), []);
        await action.click();
        await done(page);
        assert.deepEqual(await page.evaluate(() => window.retriedJobs), ["j0"]);
        assert.deepEqual(await sizes(page), [65]);
        await expect(page.locator("[data-wordweave-learning]")).toHaveCount(65);
        await page.close();
      },
    );
  }
  await check(
    "AI retry of a partial reading window only requests its missing paragraph",
    async () => {
      const page = await fixture(markup(lines), discussion.url);
      await installController(page, { mode: "ai", missingIds: ["b2"] });
      await command(page);
      await page
        .getByRole("button", { name: "补译剩余 1 段", exact: true })
        .click();
      assert.deepEqual(await sizes(page), [80]);
      await finish(page);
      await done(page);
      assert.deepEqual(await page.evaluate(() => window.retriedJobs), ["j0"]);
      assert.deepEqual(await sizes(page), [80, 4]);
      await page.close();
    },
  );
  await check(
    "oversized web pages pause at the automatic allowance and wait for a trusted continuation",
    async () => {
      for (const [count, chars, expected] of [
        [241, 24100, [80, 80, 80, 1]],
        [4, 60001, [1, 1, 1, 1]],
      ]) {
        const page = await fixture(markup(prose(count, chars)));
        await installController(page);
        await command(page);
        await finish(page);
        const resume = page.getByRole("button", { name: "继续翻译剩余正文" });
        await expect(resume).toBeVisible();
        await resume.evaluate((b) => b.click());
        assert.deepEqual(await sizes(page), expected.slice(0, -1));
        await expect(page.getByText("语境 · 翻译完成")).toHaveCount(0);
        await resume.click();
        await done(page);
        assert.deepEqual(await sizes(page), expected);
        await expect(page.locator("[data-wordweave-learning]")).toHaveCount(
          count,
        );
        await page.close();
      }
    },
  );
  await check(
    "a single oversized paragraph fails before dispatch with a precise warning; selections and X feeds keep their limits",
    async () => {
      const page = await fixture(markup([...lines, "a".repeat(20001)]));
      await installController(page);
      await command(page);
      await expect(page.getByText(/第 85 段.*20,000/)).toBeVisible();
      assert.deepEqual(await sizes(page), []);
      await assert.rejects(
        page.evaluate(() => {
          document.querySelector("main p:last-child").remove();
          const range = document.createRange();
          range.selectNodeContents(document.querySelector("main"));
          getSelection().addRange(range);
          WWDom.extractPage("selection");
        }),
        /84 段.*80 段/,
      );
      await assert.rejects(
        page.evaluate(() => {
          document
            .querySelectorAll("main div p")
            .forEach((p) => (p.dataset.testid = "tweetText"));
          WWDom.extractPage("article");
        }),
        /84 段.*80 段/,
      );
      await page.close();
    },
  );
  if (existsSync(discussion.file)) {
    await check(
      "saved BetterDisplay #5632 page: full public DOM, ordered requests, all blocks readable and reversible",
      async () => {
        const raw = await readFile(discussion.file, "utf8");
        assert.equal(
          createHash("sha256").update(raw).digest("hex"),
          discussion.sha256,
        );
        const page = await fixture(raw, discussion.url);
        const main = page.locator("main");
        const before = await main.innerHTML();
        const extracted = await page.evaluate(() => {
          const e = WWDom.extractPage("article");
          return {
            body: e.blocks.filter((b) => !b.heading).length,
            characters: e.characters,
            blocks: e.blocks.map(({ id, markdown }) => ({ id, markdown })),
          };
        });
        assert.equal(extracted.blocks.length, discussion.blocks);
        assert.equal(extracted.body, discussion.body);
        assert.equal(extracted.characters, discussion.characters);
        assert.match(
          extracted.blocks[0].markdown,
          /BetterDisplay v5 upgrade FAQ/,
        );
        assert.match(extracted.blocks.at(-1).markdown, /upgrade/);
        await installController(page);
        await command(page);
        const [first] = await sizes(page);
        assert.ok(first > 0 && first < extracted.blocks.length);
        await finish(page);
        await done(page);
        assert.ok((await sizes(page)).every((n) => n <= 80));
        assert.deepEqual(
          await page.evaluate(() => window.inputs.flatMap((i) => i.blocks)),
          extracted.blocks,
        );
        await expect(main.locator("[data-wordweave-learning]")).toHaveCount(
          discussion.blocks,
        );
        await command(page, "ww:restore");
        assert.equal(await main.innerHTML(), before);
        await page.close();
      },
    );
  } else
    console.log(
      "Skipped optional local BetterDisplay snapshot. Synthetic 84-block regression ran.",
    );
}
