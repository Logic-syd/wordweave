import { test as base, expect } from "@playwright/test";
// Calendar-based recommendations must not make unrelated UI tests date-dependent.
export const test = base.extend({
  locale: "zh-CN",
  page: async ({ page, baseURL }, runTest, testInfo) => {
    // Per-page mocks take precedence. No live daily feed or provider fallback.
    if (testInfo.project.metadata.offline) {
      const origin = new URL(baseURL!).origin;
      await page.context().route(
        (url) => /^https?:$/.test(url.protocol) && url.origin !== origin,
        (route) => route.abort(),
      );
    }
    await page.clock.setFixedTime(new Date("2026-11-20T12:00:00Z"));
    await runTest(page);
  },
});
export { expect };
