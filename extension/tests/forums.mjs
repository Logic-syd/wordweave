// Public-page shapes run offline against the real content script and a fake worker.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { after, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { articleHarness } from "./article-harness.mjs";
import { forumCases } from "./fixtures/forums.mjs";

const strict = process.argv.includes("--strict");
const outstanding = [];
const content = await build({
  entryPoints: ["extension/src/content.ts"],
  bundle: true,
  write: false,
  format: "iife",
});
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync("/usr/bin/chromium")
      ? "/usr/bin/chromium"
      : chromium.executablePath()),
});
after(async () => {
  await browser.close();
  mkdirSync("test-results/extension-check", { recursive: true });
  writeFileSync(
    "test-results/extension-check/forums.json",
    JSON.stringify(outstanding, null, 2) + "\n",
  );
});
const { fixture, installController, command } = articleHarness(
  browser,
  "void 0",
  content.outputFiles[0].text,
);

for (const sample of forumCases) {
  test([sample.issue, sample.name].filter(Boolean).join(" · "), async (t) => {
    const page = await fixture(
      `<!doctype html><meta charset="utf-8"><main id="thread">${sample.html}</main>`,
      sample.url,
    );
    t.after(() => page.close());
    const thread = page.locator("#thread");
    const before = await thread.innerHTML();
    await installController(page);
    const pair = sample.pair ?? {
      sourceLanguage: "en",
      targetLanguage: "zh-CN",
    };
    await page.evaluate((pair) => {
      const send = chrome.runtime.sendMessage;
      window.directions = [];
      chrome.runtime.sendMessage = async (message) => {
        const response = await send(message);
        if (message.type === "ww:preferences:get")
          Object.assign(response.data, pair);
        if (message.type === "ww:job:start")
          window.directions.push([
            message.sourceLanguage,
            message.targetLanguage,
          ]);
        return response;
      };
    }, pair);
    await command(page);
    const panel = page.locator("[data-wordweave-ui] .panel");
    const expand = panel.getByRole("button", { name: "展开", exact: true });
    const rest = panel.getByRole("button", {
      name: "翻译剩余全文",
      exact: true,
    });
    const done = panel.getByText("语境 · 翻译完成", { exact: true });
    const empty = panel.getByText("语境 · 未能识别正文", { exact: true });
    if (await expand.isVisible()) await expand.click();
    await expect(rest.or(done).or(empty)).toBeVisible();
    if (await rest.isVisible()) await rest.click();
    await expect(done.or(empty)).toBeVisible();

    const { inputs, directions } = await page.evaluate(() => ({
      inputs: window.inputs,
      directions: window.directions,
    }));
    const blocks = inputs.flatMap((input) => input.blocks);
    const actual = blocks.map((b) => b.markdown);
    assert.deepEqual(
      directions,
      inputs.map(() => [pair.sourceLanguage, pair.targetLanguage]),
    );
    assert.equal(new Set(blocks.map((b) => b.id)).size, blocks.length);
    if (blocks.length) {
      await expect(done).toBeVisible();
      const rendered = await thread
        .locator("[data-wordweave-learning]")
        .evaluateAll((nodes) =>
          nodes.map(
            (n) =>
              n.shadowRoot.textContent.includes(
                "完整段落测试译文 " + n.dataset.wordweaveLearning + "。",
              ) && n.dataset.wordweaveLearning,
          ),
        );
      assert.deepEqual(
        rendered,
        blocks.map((b) => b.id),
      );
      await command(page, "ww:restore");
      assert.equal(await thread.innerHTML(), before);
      assert.equal(
        await page.evaluate(() => window.inputs.length),
        inputs.length,
      );
    } else {
      await expect(empty).toBeVisible();
      await expect(panel).toContainText("没有找到尚未翻译");
    }

    // Only the exact recorded mismatch is outstanding. Other changes, including
    // extra requests, browser errors and restoration failures, always fail.
    if (sample.issue && isDeepStrictEqual(actual, sample.observed)) {
      outstanding.push({
        id: sample.issue,
        case: sample.name.split(" ")[0],
        expected: sample.expected.length,
        actual: actual.length,
      });
      if (!strict) t.todo(sample.issue + " · 上线前缺陷");
      assert.fail(
        `${sample.issue} reproduced (${actual.length} blocks, expected ${sample.expected.length})`,
      );
    }
    assert.deepEqual(actual, sample.expected);
  });
}
