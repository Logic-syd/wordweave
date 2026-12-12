import type { Page } from "@playwright/test";
import { DAILY_FEED } from "../../src/lib/daily-publication";
import { test, expect } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.route(`${DAILY_FEED}/**`, (route) => route.abort());
});

async function checkLanguage(
  page: Page,
  language: "zh" | "en",
  preference: "system" | "zh" | "en",
) {
  const zh = language === "zh";
  const picker = page.locator(".interface-language select");
  await expect(page.locator("html")).toHaveAttribute(
    "lang",
    zh ? "zh-CN" : "en",
  );
  await expect(page.locator(".study-nav > a")).toHaveText(
    zh ? ["阅读", "听力", "口语"] : ["Read", "Listen", "Speak"],
  );
  await expect(picker).toHaveAccessibleName(
    zh ? "界面语言" : "Interface language",
  );
  await expect(picker).toHaveValue(preference);
  await expect(picker.locator('option[value="system"]')).toHaveText(
    zh ? "跟随系统" : "System default",
  );
}

test.describe("English browser", () => {
  test.use({ locale: "en-US" });

  test("system default and override are shared by the app and standalone speaking page", async ({
    page,
  }) => {
    await page.goto("/read");
    await checkLanguage(page, "en", "system");
    await expect(page.locator(".reading-inbox h2")).toHaveText("Article inbox");
    await expect(page.locator(".inbox-modes button")).toHaveText([
      "English",
      "German",
    ]);
    await page
      .getByRole("combobox", { name: "AI provider", exact: true })
      .selectOption("custom");
    await expect(
      page.getByLabel("API base URL", { exact: true }),
    ).toBeVisible();
    const picker = page.locator(".interface-language select");
    await picker.selectOption("zh");
    await checkLanguage(page, "zh", "zh");
    await expect(
      page.getByRole("combobox", { name: "AI 服务商", exact: true }),
    ).toHaveValue("custom");
    await expect(page.getByLabel("API 地址", { exact: true })).toBeVisible();
    await page.reload();
    await checkLanguage(page, "zh", "zh");
    await page.getByRole("link", { name: "口语", exact: true }).click();
    await checkLanguage(page, "zh", "zh");
    const sentences = page.locator("#sentences .sentence-content");
    await expect(sentences).toHaveCount(5);
    const content = await sentences.allTextContents();
    await picker.selectOption("system");
    await checkLanguage(page, "en", "system");
    await expect(sentences).toHaveText(content);
    await page.getByRole("link", { name: "Listen", exact: true }).click();
    await expect(page).toHaveURL(/\/listen\/?$/);
    await checkLanguage(page, "en", "system");
  });
});

test.describe("Chinese browser", () => {
  test.use({ locale: "zh-CN" });

  test("system changes apply immediately unless a language is pinned", async ({
    page,
  }) => {
    await page.goto("/settings");
    await checkLanguage(page, "zh", "system");
    await page.evaluate(() => {
      Object.defineProperty(navigator, "languages", {
        configurable: true,
        value: ["de-DE", "en-GB"],
      });
      window.dispatchEvent(new Event("languagechange"));
    });
    await checkLanguage(page, "en", "system");
    const picker = page.locator(".interface-language select");
    await picker.selectOption("zh");
    await page.evaluate(() =>
      window.dispatchEvent(new Event("languagechange")),
    );
    await checkLanguage(page, "zh", "zh");
    await picker.selectOption("system");
    await checkLanguage(page, "en", "system");
    await page.reload();
    await checkLanguage(page, "zh", "system");
  });

  test("switching without reloading preserves unsaved input and the original lesson", async ({
    page,
  }) => {
    await page.goto("/read");
    await checkLanguage(page, "zh", "system");
    await expect(page.locator(".inbox-modes button")).toHaveText([
      "英语",
      "德语",
    ]);
    const heading = page.locator(".article-heading h1");
    await expect(heading).toHaveText(
      "一次点击之后：从 React 状态快照到可靠界面",
    );
    await page
      .getByRole("button", { name: "只导入原文（免费）", exact: true })
      .click();
    const draft = "中文 / English\n\nKeep this text exactly as typed.";
    await page.getByLabel("英文正文", { exact: true }).fill(draft);
    await page.locator(".interface-language select").selectOption("en");
    await checkLanguage(page, "en", "en");
    await expect(page.getByLabel("English text", { exact: true })).toHaveValue(
      draft,
    );
    await expect(heading).toHaveText(
      "一次点击之后：从 React 状态快照到可靠界面",
    );
    await page.reload();
    await checkLanguage(page, "en", "en");
  });

  test("mobile navigation and page content fit in both languages", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const route of ["/read", "/listen", "/speak"]) {
      await page.goto(route);
      await expect(
        page.locator(".daily-lesson[data-content-id]"),
      ).toBeVisible();
      for (const language of ["zh", "en"] as const) {
        await page.locator(".interface-language select").selectOption(language);
        await checkLanguage(page, language, language);
        await expect(page.locator(".interface-language")).toBeInViewport({
          ratio: 1,
        });
        for (const link of await page.locator(".study-nav > a").all())
          await expect(link).toBeInViewport({ ratio: 1 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          `${route} (${language}) overflows horizontally`,
        ).toBe(true);
      }
    }
  });
});
