import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReadingSource } from "../src/components/reading-source";
import seed from "../src/content/daily-seed.json";
import {
  publicationLevels,
  type Attribution,
} from "../src/lib/daily-publication";
import {
  getPublishedSample,
  registerDailyEdition,
} from "../src/lib/published-catalog";
import { sampleWithProgress } from "../src/lib/sample-storage";
import { translateUI, type InterfaceLanguage } from "../src/lib/ui";

const source: Attribution = {
  author: "GitHub and contributors",
  title: "How to Contribute to Open Source",
  url: "https://opensource.guide/how-to-contribute/",
  license: "CC BY 4.0",
};

function render(
  language: InterfaceLanguage,
  sourceUrl: string | null,
  attribution?: Attribution,
) {
  return renderToStaticMarkup(
    createElement(ReadingSource, {
      sourceUrl,
      attribution,
      ui: translateUI.bind(null, language),
    }),
  );
}

describe("reading credits", () => {
  it("shows only the original publication date and never substitutes an update", () => {
    const updated = { ...source, updatedAt: "2026-07-20" };
    const dated = { ...updated, publishedAt: "2025-03-18" };
    for (const language of ["zh", "en", "de"] as const) {
      const html = render(language, source.url, dated);
      expect(html).toContain(`>${dated.publishedAt}</time>`);
      expect(html).not.toContain(updated.updatedAt);
      expect(render(language, source.url, updated)).not.toContain("<time");
    }
  });

  it("keeps the credit through catalog registration, retention changes and progress restoration", () => {
    const date = "2031-02-01";
    const id = `sample-daily-${date}-1`;
    const article = seed[0].articles[0];
    registerDailyEdition({
      ...seed[0],
      date,
      articles: [
        {
          ...article,
          id,
          attribution: source,
          references: [source.url],
          sourceProcessing: {
            provider: "open-license",
            sha256: createHash("sha256")
              .update(article.sourceText)
              .digest("hex"),
          },
        },
      ],
    });
    for (const level of publicationLevels) {
      const sample = getPublishedSample(id, level)!;
      expect(sample.sourceUrl).toBe(source.url);
      expect(sample.publication?.attribution).toEqual(source);
      expect(sampleWithProgress(sample).publication?.attribution).toEqual(
        source,
      );
    }
  });

  it.each([
    ["zh", "节选并翻译"],
    ["en", "selected and translated"],
    ["de", "ausgewählt, übersetzt"],
  ] as const)(
    "credits the original, repository, license and changes in %s",
    (language, text) => {
      const html = render(language, source.url, source);
      expect(html.split(`href="${source.url}"`)).toHaveLength(2);
      expect(html).toContain(`<cite lang="en">${source.title}</cite>`);
      expect(html).toContain(source.author);
      expect(html).toContain(
        'href="https://github.com/github/opensource.guide"',
      );
      expect(html).toContain(
        'href="https://creativecommons.org/licenses/by/4.0/"',
      );
      expect(html).toContain(source.license);
      expect(html).toContain(text);
    },
  );

  it("names the correct publisher without adding unrelated repository links", () => {
    const url = "https://web.dev/articles/learn-css";
    const html = render("en", url, {
      ...source,
      url,
      title: "Learn CSS",
      author: "A & B",
    });
    expect(html).toContain("A &amp; B · web.dev");
    expect(html).not.toContain("opensource.guide");
  });

  it("keeps old editions uncredited and preserves source links on imports", () => {
    const sample = getPublishedSample(seed[0].articles[0].id)!;
    expect(
      render("zh", sample.sourceUrl, sample.publication?.attribution),
    ).toBe("");
    const html = render("en", "https://example.org/article");
    expect(html).toContain('href="https://example.org/article"');
    expect(html).toContain("View source");
    expect(html).not.toContain("CC BY");
  });
});
