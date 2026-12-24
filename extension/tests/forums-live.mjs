// Opt-in live extraction only. Anonymous contexts, no provider, no saved page data.
import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import pages from "./fixtures/reading-pages.json" with { type: "json" };

const { python, hackerNews } = pages.readingSites;
const bundle = await build({
  stdin: {
    contents: 'export { extractPage } from "./extension/src/extract";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "WWForum",
});
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync("/usr/bin/chromium")
      ? "/usr/bin/chromium"
      : chromium.executablePath()),
});

function inspect(site) {
  const { blocks } = WWForum.extractPage("article");
  if (site === "python") {
    const hidden = [
      ...document.querySelectorAll("h2.sr-only[id^=post-heading-]"),
    ].filter((el) => {
      const box = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      return (
        box.width <= 1 &&
        box.height <= 1 &&
        (css.clipPath !== "none" || css.clip !== "auto")
      );
    });
    const prose = [...document.querySelectorAll(".cooked > p")].filter(
      (p) =>
        p.checkVisibility() &&
        /[a-z]{3}/i.test(p.innerText) &&
        !p.querySelector("img,button,pre"),
    );
    if (!hidden.length || !prose.length) return null;
    return {
      blocks: blocks.length,
      headings: hidden.length,
      unexpected: blocks.filter((b) =>
        hidden.some((el) => el.contains(b.element) || b.element.contains(el)),
      ).length,
      paragraphs: prose.length,
      missing: prose.filter(
        (p) =>
          !blocks.some((b) => p.contains(b.element) || b.element.contains(p)),
      ).length,
    };
  }
  // Inspect the visible opening text independently of the extractor's selector.
  const leads = [...document.querySelectorAll(".commtext")]
    .filter((el) => el.checkVisibility())
    .map((el) => el.firstChild)
    .filter(
      (n) => n?.nodeType === Node.TEXT_NODE && /[a-z]{3}/i.test(n.textContent),
    );
  if (!leads.length) return null;
  const normalize = (s) =>
    s.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
  const missed = leads.filter(
    (n) =>
      !blocks.some(
        (b) =>
          (n.parentElement.contains(b.element) || b.element.contains(n)) &&
          normalize(b.markdown).includes(normalize(n.textContent)),
      ),
  );
  return {
    blocks: blocks.length,
    openings: leads.length,
    missing: missed.length,
    withoutAnyParagraph: missed.filter(
      (n) => !blocks.some((b) => n.parentElement.contains(b.element)),
    ).length,
  };
}

let unavailable = false;
let failed = false;
try {
  for (const [site, issue, target, selector] of [
    ["python", "WW-FORUM-001", python.url, ".cooked > p"],
    ["hackerNews", "WW-FORUM-002", hackerNews.url, ".commtext"],
  ]) {
    const page = await browser.newPage({
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    try {
      await page.route("**/*", (route) => {
        const request = route.request();
        if (
          request.method() !== "GET" ||
          !request.url().startsWith("https:") ||
          !["document", "stylesheet", "script", "fetch", "xhr"].includes(
            request.resourceType(),
          )
        )
          return route.abort();
        return route.continue();
      });
      const response = await page.goto(target, {
        waitUntil: "domcontentloaded",
        timeout: 20000,
      });
      if (!response?.ok() || page.url() !== target) {
        console.error(
          issue,
          "unverified · HTTP",
          response?.status(),
          "or redirect",
        );
        unavailable = true;
        continue;
      }
      await page
        .locator(selector)
        .first()
        .waitFor({ state: "attached", timeout: 10000 });
      await page.evaluate(bundle.outputFiles[0].text);
      const metrics = await page.evaluate(inspect, site);
      if (!metrics) {
        console.error(issue, "unverified · recheck the expected DOM");
        unavailable = true;
        continue;
      }
      const mismatch = metrics.unexpected > 0 || metrics.missing > 0;
      console.log(issue, mismatch ? "FAIL" : "PASS", JSON.stringify(metrics));
      failed ||= mismatch;
    } catch (error) {
      console.error(
        issue,
        "unverified",
        error.message.match(/net::ERR_[A-Z_]+/)?.[0] ?? error.name,
      );
      unavailable = true;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exitCode = unavailable ? 2 : failed ? 1 : 0;
