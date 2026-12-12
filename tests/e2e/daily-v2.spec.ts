import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import seed from "../../src/content/daily-seed.json";
import {
  DAILY_FEED,
  dailyEditionSchema,
} from "../../src/lib/daily-publication";
import { makeEditionV2 } from "../fixtures/daily-publication-v2";
import { uiName } from "../ui-name.mjs";

const day = "2026-12-10";
const nextDay = "2026-12-11";
const editionUrl = (date: string) => `${DAILY_FEED}/editions/${date}.json`;

async function publish(page: Page, editions: { date: string }[]) {
  const entries = editions.map((edition) => {
    const body = JSON.stringify(edition);
    const sha256 = createHash("sha256").update(body).digest("hex");
    return { date: edition.date, sha256, body };
  });
  await page.route(`${DAILY_FEED}/index.json`, (route) =>
    route.fulfill({
      json: {
        schemaVersion: 1,
        editions: entries.map(({ date, sha256 }) => ({ date, sha256 })),
      },
    }),
  );
  for (const { date, body } of entries)
    await page.route(editionUrl(date), (route) =>
      route.fulfill({ contentType: "application/json", body }),
    );
}

async function expectDaily(page: Page, article: { id: string; title: string }) {
  await expect(page.locator(".daily-lesson")).toHaveAttribute(
    "data-content-id",
    article.id,
  );
  await expect(page.locator(".article-heading h1")).toHaveText(article.title);
}

async function saveArticleAndWord(page: Page) {
  await page
    .getByRole("button", {
      name: "保存到我的库 / Save to my library",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "已保存到我的库 / Saved", exact: true }),
  ).toBeDisabled();
  await page.locator(".paragraphs .term-button").first().click();
  const dialog = page.getByRole("dialog");
  const word = await dialog.locator("h2").innerText();
  await dialog.getByRole("button", { name: uiName("收藏到生词本") }).click();
  await expect(
    dialog.getByRole("button", { name: uiName("已收藏") }),
  ).toBeVisible();
  await page.getByRole("button", { name: "关闭词卡", exact: true }).click();
  return word;
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("V1 and V2 library links, saved cards and V2 reading progress survive a blocked feed", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH"].includes(request.method()))
      writes.push(request.url());
  });
  // Give the V1 article a remote-only ID so the bundled seed cannot mask a cache miss.
  const legacy = dailyEditionSchema.parse(seed[0]);
  legacy.date = "2026-12-09";
  legacy.articles = [legacy.articles[0]];
  const old = legacy.articles[0];
  old.id = `sample-daily-${legacy.date}-1`;
  old.title = "V1 旧收藏";
  const edition = await makeEditionV2(day);
  const article = edition.articles[0];
  await publish(page, [legacy, edition]);

  await page.goto(`/read/${old.id}`);
  await expect(page.locator(".article-heading h1")).toHaveText(old.title);
  const oldWord = await saveArticleAndWord(page);
  await page.goto("/read");
  await expectDaily(page, article);

  // Only inspect the learning paragraph, excluding the collapsed English original.
  const prose = page.locator("#p0002 > p");
  await expect(prose).toContainText("support engineer");
  await expect(prose.locator(".term-button")).toHaveText([
    "order history page",
  ]);
  await expect(
    prose.locator(".annotated-term, a").filter({ hasText: "support engineer" }),
  ).toHaveCount(0);
  await expect(page.locator("#p0003 > p code")).toHaveText("EXPLAIN");
  await expect(page.locator("#p0005 > p a")).toHaveAttribute(
    "href",
    "https://www.postgresql.org/docs/current/using-explain.html",
  );
  const newWord = await saveArticleAndWord(page);
  const levels = page.locator(".inbox-reading-options .retention-control");
  const high = levels.getByRole("button", { name: "多 / High", exact: true });
  const proseAt = () => page.locator(".paragraphs").innerText();
  const mediumText = await proseAt();
  await levels.getByRole("button", { name: "少 / Low", exact: true }).click();
  const lowText = await proseAt();
  await high.click();
  const highText = await proseAt();
  expect(new Set([lowText, mediumText, highText]).size).toBe(3);
  await page.getByLabel("释义显示方式", { exact: true }).selectOption("click");
  await page.locator(".reading-end button").click();
  await expect(page.locator(".reading-end button")).toContainText("已读完");

  await page.route(`${DAILY_FEED}/**`, (route) => route.abort());
  await page.goto("/vocabulary");
  await page.reload();
  for (const word of [oldWord, newWord]) {
    const savedWord = page.locator(".vocabulary-row").filter({ hasText: word });
    await expect(savedWord.locator(".favorite-heart")).toBeVisible();
    await savedWord.locator(".vocabulary-word").click();
    await expect(page.getByRole("dialog").locator("h2")).toHaveText(word);
    await page.getByRole("button", { name: "关闭词卡", exact: true }).click();
  }
  for (const saved of [old, article]) {
    await page.goto("/library");
    const link = page.locator(
      `.saved-lesson-card h2 a[href="/read/${saved.id}"]`,
    );
    await expect(link).toHaveText(saved.title);
    await link.click();
    await expect(page.locator(".article-heading h1")).toHaveText(saved.title);
    await page.reload();
    await expect(page.locator(".article-heading h1")).toHaveText(saved.title);
  }
  await expect(high).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("释义显示方式", { exact: true })).toHaveValue(
    "click",
  );
  await expect(page.locator(".reading-end button")).toContainText("已读完");
  expect(writes).toEqual([]);
});

test("a cold V2 reader rejects a changed first article and accepts a genuine append", async ({
  page,
}) => {
  const full = await makeEditionV2(day, 2);
  const [first, second] = full.articles;
  const partial = { ...full, articles: [first] };
  await publish(page, [partial]);
  await page.goto("/read");
  await expectDaily(page, first);
  await expect(page.locator(".daily-reading-switch")).toHaveCount(0);

  // The new manifest hash matches the tampered edition. Only the cached prefix can catch it.
  const replaced = structuredClone(full);
  replaced.articles[0].title = "被替换的第一篇";
  await publish(page, [replaced]);
  await Promise.all([page.waitForResponse(editionUrl(day)), page.reload()]);
  await expectDaily(page, first);
  await expect(page.locator(".daily-reading-switch")).toHaveCount(0);

  await publish(page, [full]);
  await page.reload();
  await expectDaily(page, first);
  await expect(page.locator(".daily-reading-switch")).toBeVisible();
  await page.goto("/read?part=2");
  await expectDaily(page, second);
  await page.route(`${DAILY_FEED}/**`, (route) => route.abort());
  await page.reload();
  await expectDaily(page, second);
});

test("a missing, corrupt or unsupported next edition keeps the actual cached V2 date after reload", async ({
  page,
}) => {
  const edition = await makeEditionV2(day);
  await publish(page, [edition]);
  await page.goto("/read");
  await expectDaily(page, edition.articles[0]);

  await page.clock.setFixedTime(new Date(`${nextDay}T12:00:00Z`));
  const next = await makeEditionV2(nextDay);
  // Drop the previous date from the index. Only the browser cache has the last valid edition.
  for (const problem of ["unavailable", "corrupt", "unsupported"]) {
    await test.step(problem, async () => {
      const current =
        problem === "unsupported" ? { ...next, schemaVersion: 99 } : next;
      await publish(page, [current]);
      if (problem === "unavailable")
        await page.route(editionUrl(nextDay), (route) =>
          route.fulfill({ status: 503 }),
        );
      if (problem === "corrupt")
        await page.route(editionUrl(nextDay), (route) =>
          route.fulfill({
            contentType: "application/json",
            body: JSON.stringify(next) + " ",
          }),
        );
      await Promise.all([
        page.waitForResponse(editionUrl(nextDay)),
        page.reload(),
      ]);
      await expectDaily(page, edition.articles[0]);
      await expect(page.locator(".daily-lesson time")).toHaveText(day);
      await expect(page.locator(".daily-edition-status")).toBeVisible();
    });
  }
});

test("without an index a damaged V2 cache falls back to the original unwrapped V1 format", async ({
  page,
}) => {
  const legacy = dailyEditionSchema.parse(seed[0]);
  legacy.date = "2026-12-09";
  legacy.articles = [legacy.articles[0]];
  legacy.articles[0].id = "sample-daily-2026-12-09-1";
  legacy.articles[0].title = "旧缓存中的文章";
  const current = await makeEditionV2(day);
  await publish(page, [current]);
  await page.goto("/read");
  await expectDaily(page, current.articles[0]);
  await page.route(DAILY_FEED + "/**", (route) => route.abort());

  const hasExpression = await page.evaluate(
    async ({ day, legacy }) => {
      localStorage.removeItem("wordweave.daily-index.v1");
      return new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open("wordweave-public-editions", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("editions", "readwrite");
          const rows = tx.objectStore("editions");
          const request = rows.get(day);
          request.onsuccess = () => {
            const row = request.result;
            // A trailing space changes only the checksum, not the parsed edition.
            rows.put({ ...row, text: row.text + " " }, day);
            rows.put(legacy, legacy.date);
          };
          tx.onabort = () => reject(tx.error);
          tx.oncomplete = () => {
            db.close();
            resolve(request.result.text.includes('"type":"expression"'));
          };
        };
      });
    },
    { day, legacy },
  );
  expect(hasExpression).toBe(true);
  await page.reload();
  await expectDaily(page, legacy.articles[0]);
  await expect(page.locator(".daily-lesson time")).toHaveText(legacy.date);
});
