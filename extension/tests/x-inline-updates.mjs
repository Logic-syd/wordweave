import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function checkInlineUpdates({
  check,
  fixture,
  command,
  requestRest,
  installController,
  semantic,
  url,
}) {
  for (const change of ["class", "removed translation", "href", "text"]) {
    await check(`X article: middle paragraph update (${change})`, async () => {
      const page = await fixture(semantic, url);
      // The middle link belongs to the first reading window. Keep the final
      // paragraphs in a different job to exercise updates to older results.
      await page.setViewportSize({ width: 1250, height: 750 });
      // Reproduce the reported 64 body paragraphs + 9 headings without a
      // private snapshot. Only the middle paragraph carries an inline link.
      await page.evaluate(() => {
        const body = document.querySelector("[data-article-part=body]");
        body.replaceChildren();
        for (let i = 0; i < 64; i++) {
          if (i % 8 === 0) {
            const heading = document.createElement("h3");
            heading.textContent = `Section ${i / 8 + 1}`;
            body.append(heading);
          }
          const p = document.createElement("p");
          p.textContent = `Read example ${i} carefully before drawing conclusions.`;
          if (i === 31) {
            p.id = "middle";
            p.innerHTML = 'Check the <a href="/reference">evidence</a> first.';
          }
          body.append(p);
        }
      });
      const link = page.locator("#middle a");
      const post = page.locator("#middle + [data-wordweave-post]");
      const posts = page.locator("main [data-wordweave-post]");
      const done = page.getByText("语境 · 翻译完成", { exact: true });
      const requests = () =>
        page.evaluate(() => [
          window.inputs.map((input) => input.blocks.length),
          window.retriedJobs,
        ]);
      await installController(page, {
        mode: "ai",
        holdFirst: change === "class",
      });
      await command(page);
      if (change === "class") {
        await page.waitForFunction(
          () => typeof window.finishPoll === "function",
        );
        await link.evaluate((a) => {
          a.className = "hover:underline";
          window.finishPoll();
        });
      }
      const first = await requestRest(page, 73);
      assert.ok(first > 36);
      const sizes = [first, 73 - first];
      await expect(done).toBeVisible();
      await expect(posts).toHaveCount(73);
      const translation = post.locator("[data-wordweave-learning]");
      await expect(translation).toBeVisible();
      const result = () =>
        translation.evaluate((el) => el.shadowRoot.textContent);
      assert.equal(await result(), "完整段落测试译文 b36。");
      if (change === "class" || change === "removed translation") {
        if (change === "class")
          await link.evaluate((a) => a.classList.add("visited"));
        else await post.evaluate((node) => node.remove());
        await expect(translation).toBeVisible();
        assert.equal(await result(), "完整段落测试译文 b36。");
        await expect(posts).toHaveCount(73);
        await expect(done).toBeVisible();
        assert.deepEqual(await requests(), [sizes, []]);
      } else {
        await link.evaluate((a, change) => {
          if (change === "href") a.setAttribute("href", "/updated");
          else a.textContent = "revised evidence";
        }, change);
        await expect(post).toHaveCount(0);
        await expect(posts).toHaveCount(72);
        await expect(done).toHaveCount(0);
        await expect(
          page.getByText("语境 · 正文尚未译完", { exact: true }),
        ).toBeVisible();
        const expand = page.getByRole("button", { name: "展开", exact: true });
        if (await expand.isVisible()) await expand.click();
        await expect(page.getByText(/已翻译 63 \/ 64 段正文/)).toBeVisible();
        assert.deepEqual(await requests(), [sizes, []]);
        await page
          .getByRole("button", { name: "翻译新内容", exact: true })
          .click();
        await expect(done).toBeVisible();
        await expect(posts).toHaveCount(73);
        await expect(translation).toBeVisible();
        assert.match(await result(), /^完整段落测试译文 /);
        assert.deepEqual(await requests(), [[...sizes, 1], []]);
        assert.equal(
          await page.evaluate(() => window.inputs.at(-1).blocks[0].markdown),
          change === "href"
            ? "Check the [evidence](<https://x.com/updated>) first\\."
            : "Check the [revised evidence](<https://x.com/reference>) first\\.",
        );
      }
      const source = await link.evaluate((a) => a.outerHTML);
      await command(page, "ww:restore");
      await expect(posts).toHaveCount(0);
      assert.equal(await link.evaluate((a) => a.outerHTML), source);
      await page.close();
    });
  }
}
