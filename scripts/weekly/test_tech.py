"""Small offline fixtures for the two publishers' licence and extraction rules."""

import unittest

if __package__:
    from . import tech
else:
    import tech


ARTICLE = "https://web.dev/articles/design"
GUIDE = "https://opensource.guide/metrics/"
NOTICE = "https://opensource.guide/notices/"
CC = '<a href="https://creativecommons.org/licenses/by/4.0/">'
BYLINE = '<div class="wd-author"><div><span>Alex</span><span>Profile</span></div></div>'
LICENSE = (
    "<devsite-content-footer><p>Except as otherwise noted, the content of this page "
    f"is licensed under the {CC}Creative Commons Attribution 4.0 License</a>.</p>"
    "</devsite-content-footer>"
)
GRANT = ("Except as otherwise noted, the content of this page is licensed under the "
         "Creative Commons Attribution 4.0 License.")


def document(url, content, footer=""):
    return (
        f'<html lang="en"><head><link rel="canonical" href="{url}"></head>'
        f'<body><article>{content}</article>{footer}</body></html>'
    ).encode()


def article(content, byline=BYLINE, footer=LICENSE):
    return document(
        ARTICLE,
        '<h1>A title<span data-nosnippet>Feedback</span></h1>'
        f'<div class="devsite-article-body clearfix">{byline}{content}</div>',
        footer,
    )


class TechTest(unittest.TestCase):
    def test_discovery_uses_the_notice_and_mixes_publishers(self):
        notice = document(
            NOTICE, "<p>Content is copyright © Open Source Guides authors, "
            f"released under {CC}CC-BY-4.0</a>.</p>",
        )
        urls = list(tech.discover({NOTICE: notice}.__getitem__))
        self.assertEqual(tech.guides_notice(notice),
                         "Content is copyright © Open Source Guides authors, released under CC-BY-4.0.")
        self.assertIn(GUIDE, urls)
        self.assertEqual([url.startswith("https://opensource.guide/") for url in urls[:6]],
                         [False, False, True, False, False, True])
        for bad in (b"", notice.replace(b"by/4.0", b"by-nc/4.0"),
                    notice.replace(b"CC-BY-4.0", b"CC-BY-4.0-NC"),
                    notice.replace(b"</p>", b" All rights reserved.</p>"),
                    notice.replace(b"Open Source Guides authors", b"Another project")):
            self.assertIsNone(tech.guides_notice(bad))
            self.assertTrue(all(u.startswith("https://web.dev/")
                                for u in tech.discover({NOTICE: bad}.__getitem__)))

    def test_fresh_links_are_filtered_and_deduplicated(self):
        pages = {
            tech._FEED: b"""<rss><channel>
              <item><link>https://web.dev/blog/new-story?hl=en</link></item>
              <item><link>https://web.dev/blog/new-story</link></item>
              <item><link>https://web.dev/blog/new-story?hl=fr</link></item>
              <item><link>https://web.dev/blog/../../other</link></item>
              <item><link>https://web.dev.evil.invalid/articles/item</link></item>
            </channel></rss>""",
            "https://web.dev/explore/ai": document(
                "https://web.dev/explore/ai", '<a href="/articles/design"></a>'
                '<a href="/articles/sub/topic"></a><a href="//other.invalid/"></a>',
            ),
        }
        urls = list(tech.discover(pages.__getitem__))
        self.assertEqual(urls.count("https://web.dev/blog/new-story"), 1)
        self.assertIn(ARTICLE, urls)
        self.assertTrue(all(tech._WEB.fullmatch(u) for u in urls))
        self.assertGreater(len(list(tech.discover(lambda _: b"broken"))), 0)

    def test_guide_credit_and_original_prose_only(self):
        page = document(
            GUIDE, '<h1>About metrics</h1><div class="article-body content">'
            '<p>We use <a href="https://example.com">metrics</a>.</p>'
            '<p>Someone wrote:</p><blockquote>A quotation.</blockquote>'
            '<aside>Another source.</aside><p>First steps:</p>'
            '<ul><li>Start small.</li><li>Keep learning.</li></ul></div>',
            '<a href="/notices/">Notices</a>',
        )
        self.assertEqual(tech.extract(GUIDE, page), {
            "url": GUIDE, "title": "About metrics", "author": "© Open Source Guides authors",
            "markdown": "We use metrics.\n\nFirst steps:\n\n- Start small.\n- Keep learning.",
        })
        self.assertIsNone(tech.extract(GUIDE, page.replace(b"/notices/", b"/other/")))

    def test_obsolete_tools(self):
        for phrase in ("Google Optimize", "Optimizely or Optimize", "Photoshop beta"):
            self.assertIsNone(tech.extract(ARTICLE, article(f"<p>Try {phrase} today.</p>")))

    def test_web_authors_and_no_dependencies(self):
        page = article(
            '<p class="wd-pubdates">Published yesterday</p><p><style>body{}</style></p>'
            '<h2>Start</h2><p>Try a <em>new</em> approach.</p>'
            '<p>Look at the screenshot below.</p><figure><img alt="photo"></figure>'
            '<p>This meme explains it.</p><p>See the interface above.</p>'
            '<p>Build trust.</p><h2>References</h2><p>External source.</p>',
            BYLINE + BYLINE.replace("Alex", "Sam"),
        )
        self.assertEqual(tech.extract(ARTICLE, page), {
            "url": ARTICLE, "title": "A title", "author": "Alex, Sam · Google (web.dev)",
            "markdown": "## Start\n\nTry a new approach.\n\nBuild trust.",
            "licenseNotice": GRANT,
        })

    def test_web_dates_and_separate_code_licence_are_not_article_prose(self):
        footer = LICENSE.replace("<devsite-content-footer>", "<devsite-content-footer data-nosnippet>").replace(
            "</a>.</p>", '</a>, and code samples are licensed under the '
            '<a href="https://www.apache.org/licenses/LICENSE-2.0">Apache 2.0 License</a>.</p>'
            '<p>Last updated 2026-01-05 UTC.</p>')
        content = ('<p class="small wd-pubdates">Published: February 6, 2019, '
                   'Last updated: Jan 5, 2026</p><p>Content.</p>')
        result = tech.extract(ARTICLE, article(content, footer=footer))
        self.assertEqual(result["publishedAt"], "2019-02-06")
        self.assertEqual(result["updatedAt"], "2026-01-05")
        self.assertEqual(result["licenseNotice"], GRANT[:-1] + ", and code samples are licensed under the Apache 2.0 License.")
        self.assertEqual(result["markdown"], "Content.")
        updated_only = tech.extract(ARTICLE, article("<p>Published: June 7, 1990</p>", footer=footer))
        self.assertNotIn("publishedAt", updated_only)
        self.assertEqual(updated_only["updatedAt"], "2026-01-05")
        invalid = tech.extract(ARTICLE, article(
            '<p class="wd-pubdates">Published: February 30, 2019</p><p>Content.</p>'))
        self.assertNotIn("publishedAt", invalid)
        self.assertNotIn("updatedAt", invalid)

    def test_rights_in_header_and_metadata_override_general_footer(self):
        page = article("<p>Content.</p>")
        for bad in (
            page.replace(b"<h1>", b"<p>This text is courtesy of Another Publisher.</p><h1>"),
            page.replace(b"</head>", b'<link rel="alternate license" href="https://example.org/terms"></head>'),
            page.replace(b"</a>.</p>", b"</a>, except this guest article.</p>"),
            page.replace(b"Attribution 4.0 License", b"Attribution 4.0 License - NonCommercial"),
            page.replace(b"</body>", LICENSE.encode() + b"</body>"),
        ):
            self.assertIsNone(tech.extract(ARTICLE, bad))

    def test_discards_attributed_quotes_and_samples_not_discussion_of_third_party_code(self):
        content = ('<p>Discussion of third-party JavaScript and browser permissions.</p>'
                   '<p>Alex said, “This is an external quotation.”</p>'
                   '<p>Quoted <q cite="https://example.org/">external words</q>.</p>'
                   '<p><samp>Example program output</samp></p>'
                   '<p>Use <code>worker.js</code>.</p>')
        self.assertEqual(tech.extract(ARTICLE, article(content))["markdown"],
                         "Discussion of third-party JavaScript and browser permissions.\n\nUse worker.js.")

    def test_missing_author_license_or_wrong_canonical(self):
        prose = "<p>A plain paragraph.</p>"
        page = article(prose)
        for invalid in (
            b"", article(prose, byline=""), article(prose, footer=""),
            page.replace(b"by/4.0", b"by-sa/4.0"), page.replace(b'lang="en"', b'lang="de"'),
            page.replace(b"/articles/design", b"/articles/other"),
        ):
            self.assertIsNone(tech.extract(ARTICLE, invalid))
        for url in (ARTICLE + "?hl=de", ARTICLE + "/slug", NOTICE,
                    "https://web.dev.evil.invalid/articles/design"):
            self.assertIsNone(tech.extract(url, page.replace(ARTICLE.encode(), url.encode())))

    def test_approved_intro_stops_at_exact_boundary_and_checks_whole_page_rights(self):
        url, marker = next(iter(tech._EXCERPTS.items()))
        page = article(
            f'<p>Independent text.</p><h3 id="{marker}">Implementation</h3>'
            '<p>Sample:</p><pre>example()</pre>'
        ).replace(ARTICLE.encode(), url.encode())
        self.assertEqual(tech.extract(url, page)["markdown"], "Independent text.")
        self.assertIsNone(tech.extract(url, page.replace(marker.encode(), b"moved")))
        self.assertIsNone(tech.extract(url, page.replace(b"Sample:", b"All rights reserved.")))

    def test_filters_inline_samples_but_keeps_api_names_and_list_context(self):
        page = article(
            '<p>Use <code>fetch()</code> with care.</p><p><code>let x = 1</code></p>'
            '<p>Remember:</p><p><img alt="" src="decoration.png"></p><ul><li>Keep it simple.</li></ul>'
        )
        self.assertEqual(tech.extract(ARTICLE, page)["markdown"],
                         "Use fetch() with care.\n\nRemember:\n\n- Keep it simple.")

    def test_rejects_tutorials_and_separate_rights(self):
        for excluded in ("<pre>example()</pre>", "<iframe></iframe>",
                         "<p>Reproduced with permission.</p>", "<p>© Another source</p>",
                         "<p>Excerpted from a different publication.</p>",
                         "<p>This post was previously published by another publisher.</p>",
                         "<p>Copyright 2024 A publisher</p>",
                         "<p>Creative Commons Attribution-NonCommercial 4.0</p>",
                         '<a href="https://creativecommons.org/licenses/by-nd/4.0/">Terms</a>',
                         "<p>CC BY-NC 4.0</p>"):
            self.assertIsNone(tech.extract(ARTICLE, article("<p>Intro</p>" + excluded)))


if __name__ == "__main__":
    unittest.main()
