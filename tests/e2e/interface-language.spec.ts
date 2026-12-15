import type { Page } from "@playwright/test";
import { DAILY_FEED } from "../../src/lib/daily-publication";
import { test, expect } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.route(`${DAILY_FEED}/**`, (route) => route.abort());
});

type Language = "zh" | "en" | "de";
async function choose(page: Page, language: Language) {
  await page.locator(`.interface-language button[lang="${language}"]`).click();
}
async function checkLanguage(page: Page, language: Language) {
  const picker = page.locator(".interface-language");
  await expect(page.locator("html")).toHaveAttribute(
    "lang",
    language === "zh" ? "zh-CN" : language,
  );
  await expect(page.locator(".study-nav > a")).toHaveText(
    {
      zh: ["阅读", "听力", "口语"],
      en: ["Read", "Listen", "Speak"],
      de: ["Lesen", "Hören", "Sprechen"],
    }[language],
  );
  await expect(picker.locator("select")).toHaveCount(0);
  await expect(picker.locator("button")).toHaveText(["ZH", "EN", "DE"]);
  await expect(picker.locator("[aria-pressed=true]")).toHaveText(
    language.toUpperCase(),
  );
}
test.describe("English browser", () => {
  test.use({ locale: "en-US" });

  test("system default and override are shared by the app and standalone speaking page", async ({
    page,
  }) => {
    await page.goto("/read");
    await checkLanguage(page, "en");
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
    await choose(page, "zh");
    await checkLanguage(page, "zh");
    await expect(
      page.getByRole("combobox", { name: "AI 服务商", exact: true }),
    ).toHaveValue("custom");
    await expect(page.getByLabel("API 地址", { exact: true })).toBeVisible();
    await page.reload();
    await checkLanguage(page, "zh");
    await page.getByRole("link", { name: "口语", exact: true }).click();
    await checkLanguage(page, "zh");
    const sentences = page.locator("#sentences .sentence-content");
    await expect(sentences).toHaveCount(5);
    const content = await sentences.allTextContents();
    await choose(page, "en");
    await checkLanguage(page, "en");
    await expect(sentences).toHaveText(content);
    await page.getByRole("link", { name: "Listen", exact: true }).click();
    await expect(page).toHaveURL(/\/listen\/?$/);
    await checkLanguage(page, "en");
  });
});

test.describe("Chinese browser", () => {
  test.use({ locale: "zh-CN" });

  test("system changes apply immediately unless a language is pinned", async ({
    page,
  }) => {
    await page.goto("/settings");
    await checkLanguage(page, "zh");
    await page.evaluate(() => {
      Object.defineProperty(navigator, "languages", {
        configurable: true,
        value: ["de-DE", "en-GB"],
      });
      window.dispatchEvent(new Event("languagechange"));
    });
    await checkLanguage(page, "de");
    await choose(page, "zh");
    await page.evaluate(() =>
      window.dispatchEvent(new Event("languagechange")),
    );
    await checkLanguage(page, "zh");
    await choose(page, "de");
    await checkLanguage(page, "de");
    await page.reload();
    await checkLanguage(page, "de");
  });

  test("switching without reloading preserves unsaved input and the original lesson", async ({
    page,
  }) => {
    await page.goto("/read");
    await checkLanguage(page, "zh");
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
    await choose(page, "en");
    await checkLanguage(page, "en");
    await expect(page.getByLabel("English text", { exact: true })).toHaveValue(
      draft,
    );
    await expect(heading).toHaveText(
      "一次点击之后：从 React 状态快照到可靠界面",
    );
    await page.reload();
    await checkLanguage(page, "en");
  });

  test("mobile navigation and page content fit in all three languages", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const route of ["/read", "/listen", "/speak"]) {
      await page.goto(route);
      await expect(
        page.locator(".daily-lesson[data-content-id]"),
      ).toBeVisible();
      for (const language of ["zh", "en", "de"] as const) {
        await choose(page, language);
        await checkLanguage(page, language);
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
