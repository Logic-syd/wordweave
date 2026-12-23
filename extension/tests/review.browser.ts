import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { collect, replayTransport } from "../evaluation/run";
import { blindData, prepareReview, demoRun, grade } from "../evaluation/review";
import { reviewPage } from "../evaluation/review-page";

async function check() {
  const a = demoRun(
    await collect("openai", replayTransport("openai"), "fixture"),
  );
  const b = demoRun(
    await collect("deepseek", replayTransport("deepseek"), "fixture"),
    true,
  );
  const plan = prepareReview(a, b);
  const { batch, items, demo } = blindData(plan);
  const html = reviewPage(batch, items, demo);
  assert.doesNotMatch(html, /deepseek|openai|offline-test-only|apiKey|runId/i);
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  });
  try {
    const page = await browser.newPage({ offline: true });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => errors.push(r.url()));
    await page.setContent(html);
    await page.selectOption("#jump", "E1");
    for (const side of ["甲", "乙"]) {
      const form = page.locator('form[data-side="' + side + '"]');
      await form.locator(".cards summary").click();
      await expect(form.locator(".cards b")).toHaveText("安全发布");
      for (const [name, value] of Object.entries({
        meaning: "准确",
        structure: "true",
        fluency: "2",
        correct: "1",
        hit: "1",
      })) {
        await form.locator("select[name=" + name + "]").selectOption(value);
      }
    }
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#export"),
    ]);
    const buffer = await readFile(await download.path());
    const answer = JSON.parse(buffer.toString());
    const result = grade(plan, answer);
    assert.equal(result.paired, 1);
    assert.equal(result.submitted, 2);
    assert.equal(result.versions[0].byDirection[0].precision, 1);
    await page.goto("about:blank");
    await page.setViewportSize({ width: 360, height: 720 });
    await page.setContent(html);
    await page
      .locator("#import")
      .setInputFiles({
        name: "score.json",
        mimeType: "application/json",
        buffer,
      });
    await expect(page.locator("#status")).toContainText("已载入 2 条");
    await page.selectOption("#jump", "E1");
    assert.equal(
      await page.locator("select[name=correct]").first().inputValue(),
      "1",
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await page
      .locator("#import")
      .setInputFiles({
        name: "wrong.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ ...answer, batch: "other" })),
      });
    await expect(page.locator("#status")).toContainText("无法载入");
    assert.deepEqual(errors, []);
    console.log(
      "L2 离线盲评页检查通过，已核验词卡、导出、计分、窄屏恢复和跨批次拒绝。",
    );
  } finally {
    await browser.close();
  }
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
