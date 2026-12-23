import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function checkVirtualRow({
  check,
  fixture,
  command,
  installController,
  semantic,
  url,
}) {
  for (const timing of ["during", "after", "after (one paragraph)"]) {
    await check(
      `X virtual row replaced ${timing} translation requires an explicit rescan and skips already rendered text`,
      async () => {
        const page = await fixture(semantic, url);
        const original = await page.locator("main").innerHTML();
        await page.evaluate(() => {
          window.originalRow = document
            .querySelector("li[data-index='0']")
            .cloneNode(true);
        });
        await installController(page, { holdFirst: timing === "during" });
        await command(page);
        const done = page.getByText("语境 · 翻译完成", { exact: true });
        if (timing === "during") {
          await page.waitForFunction(() => window.finishPoll !== undefined);
          await page.evaluate(() => {
            document
              .querySelector("#lead")
              .replaceWith(window.originalRow.querySelector("#lead"));
            window.finishPoll();
          });
        } else {
          await expect(done).toBeVisible();
          await page.evaluate((timing) => {
            if (timing === "after")
              document
                .querySelector("li[data-index='0']")
                .replaceWith(window.originalRow);
            else
              document
                .querySelector("#lead")
                .replaceWith(window.originalRow.querySelector("#lead"));
          }, timing);
        }
        const rescan = page.getByRole("button", {
          name: "重新识别正文",
          exact: true,
        });
        await expect(rescan).toBeVisible();
        await expect(done).toHaveCount(0);
        await expect(
          page.getByText("语境 · 正文尚未译完", { exact: true }),
        ).toBeVisible();
        await expect(
          page.locator("main [data-wordweave-learning]"),
        ).toHaveCount(timing === "after" ? 0 : 5);
        await rescan.evaluate((b) => b.click());
        assert.equal(await page.evaluate(() => window.inputs.length), 1);
        await rescan.click();
        await expect(done).toBeVisible();
        const sent = await page.evaluate(() =>
          window.inputs.map((input) => input.blocks.map((b) => b.markdown)),
        );
        assert.equal(sent.length, 2);
        assert.deepEqual(sent[1], timing === "after" ? sent[0] : [sent[0][1]]);
        await expect(
          page.locator("main [data-wordweave-learning]"),
        ).toHaveCount(6);
        await command(page, "ww:restore");
        assert.equal(await page.locator("main").innerHTML(), original);
        await page.close();
      },
    );
  }
  await check(
    "Losing X article blocks pauses unsent jobs and rescanning cannot translate replies",
    async () => {
      const page = await fixture(semantic, url);
      await page.evaluate(() => {
        const body = document.querySelector('[data-article-part="body"]');
        for (let i = 0; i < 80; i++) {
          const paragraph = document.createElement("p");
          paragraph.textContent = "Extra paragraph " + i;
          body.append(paragraph);
        }
      });
      await installController(page, { holdFirst: true });
      await command(page);
      await page.waitForFunction(() => window.finishPoll !== undefined);
      const sent = await page.evaluate(() => window.inputs);
      assert.equal(sent.length, 1);
      assert.ok(sent[0].blocks.length > 0 && sent[0].blocks.length < 80);
      await page.evaluate(() => {
        document.querySelector("li[data-index='0']").remove();
        document.querySelector("li[data-index='1'] p").dataset.testid =
          "tweetText";
        window.finishPoll();
      });
      const rescan = page.getByRole("button", {
        name: "重新识别正文",
        exact: true,
      });
      await expect(rescan).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: /继续翻译剩余正文|继续随读随译|翻译剩余全文/,
        }),
      ).toHaveCount(0);
      await rescan.click();
      await expect(page.getByText(/请回到长文正文/)).toBeVisible();
      assert.deepEqual(await page.evaluate(() => window.inputs), sent);
      await page.close();
    },
  );
}
