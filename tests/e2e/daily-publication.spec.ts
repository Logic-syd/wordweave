import { createHash } from "node:crypto";
import { test, expect } from "./fixtures";
import seed from "../../src/content/daily-seed.json";
import {
  dailyEditionSchema,
  DAILY_FEED,
} from "../../src/lib/daily-publication";
import { uiName } from "../ui-name.mjs";

const initial = dailyEditionSchema.parse(seed[0]);
const tomorrow = "2026-11-26";
function remoteEdition() {
  const edition = structuredClone(initial);
  edition.date = tomorrow;
  edition.articles.forEach((article, index) => {
    article.id = `sample-daily-${tomorrow}-${index + 1}`;
    article.title = `远程期次测试 ${index + 1}`;
    for (const version of Object.values(article.versions))
      for (const term of version.content.terms) term.meaning += "（测试期次）";
  });
  return edition;
}

test("a single published article loads without a nonexistent second choice", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${tomorrow}T12:00:00Z`));
  const edition = remoteEdition();
  edition.articles = [edition.articles[0]];
  const body = JSON.stringify(edition);
  const sha256 = createHash("sha256").update(body).digest("hex");
  await page.route(`${DAILY_FEED}/index.json`, (route) =>
    route.fulfill({
      json: { schemaVersion: 1, editions: [{ date: tomorrow, sha256 }] },
    }),
  );
  await page.route(`${DAILY_FEED}/editions/${tomorrow}.json`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body,
    }),
  );
  for (const path of ["/read", "/read?part=2"]) {
    await page.goto(path);
    await expect(page.locator(".daily-lesson")).toHaveAttribute(
      "data-content-id",
      edition.articles[0].id,
    );
    await expect(page.locator(".daily-lesson time")).toHaveText(tomorrow);
    await expect(page.locator(".daily-reading-switch")).toHaveCount(0);
    await expect(page.locator(".article-heading h1")).toHaveText(
      edition.articles[0].title,
    );
  }
  const levels = page.locator(".inbox-reading-options .retention-control");
  await levels.getByRole("button", { name: "多", exact: true }).click();
  await expect(
    levels.getByRole("button", { name: "多", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("a later approved article arrives on reload without replacing the cached first article", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${tomorrow}T12:00:00Z`));
  const full = remoteEdition();
  let published = { ...full, articles: [full.articles[0]] };
  await page.route(`${DAILY_FEED}/index.json`, (route) =>
    route.fulfill({
      json: {
        schemaVersion: 1,
        editions: [
          {
            date: tomorrow,
            sha256: createHash("sha256")
              .update(JSON.stringify(published))
              .digest("hex"),
          },
        ],
      },
    }),
  );
  await page.route(`${DAILY_FEED}/editions/${tomorrow}.json`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(published),
    }),
  );
  await page.goto("/read");
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    full.articles[0].id,
  );
  await expect(page.locator(".daily-reading-switch")).toHaveCount(0);
  const originalTitle = await page.locator(".article-heading h1").innerText();
  published = full;
  await page.reload();
  await expect(page.locator(".daily-reading-switch")).toBeVisible();
  await expect(page.locator(".article-heading h1")).toHaveText(originalTitle);
  await page.goto("/read?part=2");
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    full.articles[1].id,
  );
  await expect(page.locator(".article-heading h1")).toHaveText(
    full.articles[1].title,
  );
});

test("real processed daily reads work without a key and preserve reading levels and bookmarks", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${initial.date}T12:00:00Z`));
  await page.setViewportSize({ width: 1440, height: 1000 });
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PATCH"].includes(request.method()))
      writes.push(request.url());
  });
  await page.goto("/read");
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    initial.articles[0].id,
  );
  await expect(page.locator(".daily-lesson")).toContainText("DeepSeek");
  const levels = page.locator(".inbox-reading-options .retention-control");
  const text = await page.locator(".paragraphs").innerText();
  await levels.getByRole("button", { name: "少", exact: true }).click();
  expect(await page.locator(".paragraphs").innerText()).not.toBe(text);
  await levels.getByRole("button", { name: "多", exact: true }).click();
  await page.getByLabel("释义显示方式", { exact: true }).selectOption("click");
  await page
    .locator(".daily-lesson")
    .getByRole("button", {
      name: "保存到我的库",
      exact: true,
    })
    .click();
  await page
    .locator("#p0012")
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          JSON.parse(localStorage.getItem("wordweave.samples.v1")!).progress[id]
            .paragraphId,
        initial.articles[0].id,
      ),
    )
    .toBe("p0012");
  await page.reload();
  await expect(
    levels.getByRole("button", { name: "多", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("释义显示方式", { exact: true })).toHaveValue(
    "click",
  );
  await expect(
    page
      .locator(".daily-lesson")
      .getByRole("button", { name: "已保存到我的库", exact: true }),
  ).toBeDisabled();
  await page.goto("/read?part=2");
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    initial.articles[1].id,
  );
  await page.goto("/read?lang=de");
  await expect(page.locator(".daily-lesson")).not.toHaveAttribute(
    "data-content-id",
    /sample-daily-/,
  );
  expect(writes).toEqual([]);
});

test("new editions arrive without a site rebuild; saved cards and old links survive offline reload", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${tomorrow}T12:00:00Z`));
  await page.setViewportSize({ width: 1440, height: 1000 });
  const edition = remoteEdition();
  const body = JSON.stringify(edition);
  const sha256 = createHash("sha256").update(body).digest("hex");
  await page.route(`${DAILY_FEED}/index.json`, (route) =>
    route.fulfill({
      json: { schemaVersion: 1, editions: [{ date: tomorrow, sha256 }] },
    }),
  );
  await page.route(`${DAILY_FEED}/editions/${tomorrow}.json`, (route) =>
    route.fulfill({ contentType: "application/json", body }),
  );
  await page.goto("/read");
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    edition.articles[0].id,
  );
  await page.locator(".reading-content .term-button").first().click();
  const dialog = page.getByRole("dialog");
  const word = await dialog.locator("h2").innerText();
  await dialog
    .getByRole("button", { name: uiName("收藏到生词本"), exact: true })
    .click();
  await page.getByRole("button", { name: "关闭词卡", exact: true }).click();
  await page.unrouteAll();
  await page.route(`${DAILY_FEED}/**`, (route) => route.abort());
  await page.goto("/vocabulary");
  await page.reload();
  await expect(
    page.locator(".vocabulary-row").filter({ hasText: word }).first(),
  ).toBeVisible();
  await page.goto(`/read/${edition.articles[0].id}`);
  await expect(page.locator(".reading-content")).toContainText(
    edition.articles[0].title,
  );
  await page.reload();
  await expect(page.locator(".reading-content")).toContainText(
    edition.articles[0].title,
  );
});

test("corrupt remote content keeps the last processed edition with its real date, including on phones", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${tomorrow}T12:00:00Z`));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(`${DAILY_FEED}/index.json`, (route) =>
    route.fulfill({
      json: {
        schemaVersion: 1,
        editions: [{ date: tomorrow, sha256: "0".repeat(64) }],
      },
    }),
  );
  await page.route(`${DAILY_FEED}/editions/${tomorrow}.json`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(remoteEdition()),
    }),
  );
  await page.goto("/read");
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    initial.articles[0].id,
  );
  await expect(page.locator(".daily-lesson")).toContainText(initial.date);
  await expect(page.locator(".daily-edition-status")).toBeVisible();
  const term = page.locator(".reading-content .term-button").first();
  await term.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await term.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "关闭词卡", exact: true }).click();
  expect(
    Math.abs((await page.evaluate(() => window.scrollY)) - before),
  ).toBeLessThan(5);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

for (const width of [1440, 390]) {
  test(`daily reload restores exact offset and switching never scrolls at ${width}px`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(`${tomorrow}T12:00:00Z`));
    await page.setViewportSize({ width, height: 800 });
    const edition = remoteEdition();
    const body = JSON.stringify(edition);
    const sha256 = createHash("sha256").update(body).digest("hex");
    let requests = 0;
    await page.route(`${DAILY_FEED}/index.json`, async (route) => {
      requests++;
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fulfill({
        json: { schemaVersion: 1, editions: [{ date: tomorrow, sha256 }] },
      });
    });
    await page.route(`${DAILY_FEED}/editions/${tomorrow}.json`, (route) =>
      route.fulfill({ contentType: "application/json", body }),
    );
    // The first visit hydrates and fetches the edition. Reloads below must
    // still restore directly from cache without another index request.
    const [response] = await Promise.all([
      page.waitForResponse(`${DAILY_FEED}/editions/${tomorrow}.json`),
      page.goto("/read"),
    ]);
    expect(response.ok()).toBe(true);
    const title = page.locator(".article-heading h1");
    await expect(title).toHaveText(edition.articles[0].title);
    const links = page.locator(".daily-reading-switch a");
    for (const part of [0, 1]) {
      const y = await page.locator("#p0012").evaluate((el) => {
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY + 53);
        return scrollY;
      });
      expect(y).toBeGreaterThan(500);
      await page.reload();
      await expect(title).toHaveText(edition.articles[part].title);
      await page.evaluate(
        () =>
          new Promise<void>((ok) =>
            requestAnimationFrame(() => requestAnimationFrame(() => ok())),
          ),
      );
      expect(await page.evaluate(() => scrollY)).toBe(y);
      await page.evaluate(() => window.scrollTo(0, 48));
      await expect(links.nth(1 - part)).toBeInViewport({ ratio: 1 });
      await links.nth(1 - part).click();
      await expect(title).toHaveText(edition.articles[1 - part].title);
      await page.evaluate(
        () =>
          new Promise<void>((ok) =>
            requestAnimationFrame(() => requestAnimationFrame(() => ok())),
          ),
      );
      expect(await page.evaluate(() => scrollY)).toBe(48);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.reload();
    await expect(title).toHaveText(edition.articles[0].title);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(requests).toBe(1);
  });
}
