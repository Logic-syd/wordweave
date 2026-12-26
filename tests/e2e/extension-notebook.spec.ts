import { expect, test } from "./fixtures";

for (const language of ["zh", "en"] as const) {
  const zh = language === "zh";
  test.describe(`Extension notebook guide (${language})`, () => {
    test.use({ locale: zh ? "zh-CN" : "en-US" });
    test("explains separate collections and navigation without sending vocabulary", async ({
      page,
    }) => {
      const vocabularyRequests: string[] = [];
      page.on("request", (request) => {
        if (/\/api\/(?:extension|vocabulary)\b/.test(request.url())) {
          vocabularyRequests.push(request.url());
        }
      });
      await page.goto("/extension");
      const toggle = page.locator("summary").filter({
        hasText: zh ? "插件生词本" : "Extension notebook",
      });
      await toggle.press("Enter");
      const link = page.getByRole("link", {
        name: zh ? "打开网页单词库" : "Open web vocabulary",
      });
      await expect(link).toHaveAttribute("href", "/vocabulary");
      await link.click();
      await expect(page).toHaveURL(/\/vocabulary$/);
      await expect(toggle).toContainText(
        zh ? "不会自动同步" : "won’t sync automatically",
      );
      const route = page.locator("details[open] ol");
      await expect(route).toHaveCount(0);
      await toggle.click();
      await expect(route.locator("li")).toHaveText(
        zh
          ? ["扩展程序", "语境", "生词本"]
          : ["Extensions", "Wordweave", "Notebook"],
      );
      await expect(page.getByText(/1\.2\.0/)).toBeVisible();
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 800 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
      await toggle.click();
      await expect(route).toHaveCount(0);
      expect(vocabularyRequests).toEqual([]);
    });
  });
}
