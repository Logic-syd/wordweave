"""Small, synthetic OWID fixtures. No requests to the publisher."""
import json
import unittest

if __package__:
    from . import owid
else:
    import owid


ROOT = "https://ourworldindata.org"
URL = ROOT + "/why-people-walk"
LICENSE = "https://creativecommons.org/licenses/by/4.0/"
META = {
    "@type": "Article",
    "mainEntityOfPage": {"@id": URL},
    "publisher": {"name": "Our World in Data", "url": ROOT},
    "author": [
        {"@type": "Person", "name": "Ali Lee", "url": ROOT + "/team/ali-lee"},
        {"@type": "Person", "name": "Jo Smith", "url": ROOT + "/team/jo-smith"},
    ],
}
PAGE = f"""<html lang="en"><head>
<link rel="canonical" href="{URL}">
<script type="application/ld+json">{json.dumps(META)}</script>
</head><body><article class="centered-article-container--article">
<header><h1>A walk to work</h1>
<div class="centered-article-header__byline">By <a href="/team/ali-lee">Ali Lee</a>
and <a href="/team/jo-smith">Jo Smith</a></div></header>
<p class="article-block__text">Let’s <a href="/walk">walk</a>.<a class="ref"><sup>2</sup></a></p>
<h1 class="article-block__heading">The route</h1>
<p class="article-block__text">There are two paths.</p>
<figure><p class="article-block__text">Third-party caption</p></figure>
<blockquote><p class="article-block__text">External quote</p></blockquote>
<p class="article-block__text">Explore the map below.</p>
<p class="article-block__text">One goes through a park.</p>
<p class="article-block__text">The other runs along the river.</p>
<h2 class="article-block__heading">Orphan title</h2>
<section id="article-licence"><p>All articles produced by Our World in Data
are licensed under <a href="{LICENSE}">CC BY</a>.</p></section>
</article><footer><a href="{LICENSE}">CC BY</a></footer></body></html>"""


class OwidTests(unittest.TestCase):
    def test_discovers_once_on_host_only(self):
        excluded = [
            URL + "/other", URL + "?foo", URL + "#section", ROOT + "/were-hiring-a-writer",
            ROOT + "/donate", "https://ourworldindata.org.example.com/about-the-world",
            "http://ourworldindata.org/why-people-walk",
        ]
        rows = "".join(f"<url><loc>{u}</loc></url>" for u in [URL, URL, *excluded])
        sitemap = f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{rows}</urlset>'
        found = list(owid.discover(lambda url: sitemap.encode()))
        self.assertEqual(found.count(URL), 1)
        self.assertFalse(set(excluded).intersection(found))

    def test_seed_fallback_on_missing_sitemap(self):
        def offline(url):
            raise OSError("offline")

        self.assertTrue(list(owid.discover(offline)))
        self.assertEqual(list(owid.discover(offline)), list(owid.discover(lambda url: b"<invalid")))

    def test_original_prose_and_full_byline(self):
        self.assertEqual(owid.extract(URL, PAGE.encode()), {
            "url": URL, "title": "A walk to work", "author": "Ali Lee, Jo Smith",
            "markdown": "Let’s walk.\n\n## The route\n\nThere are two paths.\n\n"
                        "One goes through a park.\n\nThe other runs along the river.",
        })

    def test_rejects_mismatches_and_chart_led_or_external_material(self):
        for before, after in [
            ('lang="en"', 'lang="de"'),
            ('rel="canonical"', 'rel="other"'),
            ("--article", "--topic-page"),
            ("article-licence", "no-licence"),
            (LICENSE, LICENSE.replace("/by/", "/by-nd/")),
            ('"@type": "Article"', '"@type": "WebSite"'),
            ('"name": "Jo Smith"', '"name": "Someone Else"'),
            ('"name": "Our World in Data"', '"name": "Guest"'),
            ('"@id": "' + URL, '"@id": "' + ROOT + "/other"),
            ('href="/team/jo-smith"', 'href="https://example.org"'),
            ('Jo Smith</a>', 'Jo Smith</a> and a guest'),
            ('Let’s', 'Originally published by a guest.'),
            ('There are two paths.', 'The chart shows two paths.'),
        ]:
            with self.subTest(before=before):
                self.assertIsNone(owid.extract(URL, PAGE.replace(before, after, 1).encode()))

    def test_invalid_page_and_origin(self):
        self.assertIsNone(owid.extract(URL, b""))
        for other in (URL + "?x", URL + "/x", "https://example.com/why-people-walk"):
            self.assertIsNone(owid.extract(other, PAGE.replace(URL, other).encode()))


if __name__ == "__main__":
    unittest.main()
