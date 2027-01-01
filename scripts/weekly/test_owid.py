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
            "licenseNotice": "All articles produced by Our World in Data are licensed under CC BY.",
            "markdown": "Let’s walk.\n\n## The route\n\nThere are two paths.\n\n"
                        "One goes through a park.\n\nThe other runs along the river.",
        })

    def test_keeps_context_without_chart_instructions_or_footnotes(self):
        examples = [
            ("The total was 26 — barely visible on the chart below, compared to earlier storms.",
             "The total was 26."),
            ("However, as the chart below shows, transfers rose in 2021.",
             "However, transfers rose in 2021."),
            ("As this graph illustrates, prices fell below 3% of the original cost.",
             "Prices fell below 3% of the original cost."),
            ("Losses fell, as the map above shows. See the footnote for details.", "Losses fell."),
            ("In 2010 we had two parks. Explore the map below. We now have ten.",
             "In 2010 we had two parks. We now have ten."),
            ("The path is open. To learn more,", "The path is open."),
            ("The path is shown in red. See the graph below.", ""),
        ]
        for original, expected in examples:
            with self.subTest(original=original):
                self.assertEqual(owid._prose(original), expected)

    def test_graphic_notes_never_leave_their_opening_fragment(self):
        note = "(NB. This interactive map shows the same data across Europe.)"
        self.assertEqual(owid._prose(note), "")
        self.assertEqual(owid._prose(f"Hiring rose. {note} Wages fell."), "Hiring rose. Wages fell.")
        for prose in ("A year passed. (NB. This was in winter.) Then hiring rose.",
                      "Data from AR5) still apply. The figure is 10%."):
            self.assertEqual(owid._prose(prose), prose)

    def test_keeps_the_antecedent_when_only_an_aside_points_to_the_graph(self):
        for original, expected in [
            ("People focus on differences at the bottom of the chart — between coal and wind. "
             "This comparison is misguided.",
             "People focus on differences — between coal and wind. This comparison is misguided."),
            ("On the right, we have the amount of gas emitted. These are not just fuel emissions.",
             "We have the amount of gas emitted. These are not just fuel emissions."),
            ("The figures we reference are estimates. However, they are useful.",
             "The figures we reference are estimates. However, they are useful."),
        ]:
            with self.subTest(original=original):
                page = PAGE.replace("Explore the map below.", original)
                self.assertIn(expected, owid.extract(URL, page.encode())["markdown"])

    def test_wrapped_body_is_not_a_caption_or_a_duplicate_pull_quote(self):
        wrapper = ('<div class="article-block__pull-quote--right-center">'
                   '<blockquote>Duplicate quote</blockquote>'
                   '<p class="article-block__text">Compare both options.</p></div>'
                   '<div class="pull-chart"><a>Click to explore</a>'
                   '<div class="pull-chart__content"><p class="article-block__text">'
                   'The second option helps more people.</p></div></div>')
        page = PAGE.replace("<figure>", wrapper + "<figure>")
        text = owid.extract(URL, page.encode())["markdown"]
        self.assertIn("two paths.\n\nCompare both options.\n\nThe second option helps", text)
        self.assertNotIn("Duplicate quote", text)
        self.assertNotIn("Click to explore", text)
        self.assertIsNone(owid.extract(URL, page.replace(
            "Compare both options.", "All rights reserved.").encode()))

    def test_numeric_sentences_and_visual_legends(self):
        prose = "5% of electricity is used by data centers. For AI alone it is 2.5%."
        self.assertEqual(owid._prose("In the chart, you can see electricity use. " + prose), prose)
        for legend in ("Each box represents 1%.", "Each line represents one country.",
                       "See Fig. 2 for details.", "1. See the chart."):
            self.assertEqual(owid._prose(legend + " " + prose), prose)
        for sentence in ("Smith et al. (2016) saw a rise.", "The U.S. 2019 total was 2.5%.",
                         "The study used e.g. 10 participants.", "Trial No. 5 lasted a week."):
            self.assertEqual(list(owid._sentences(sentence)), [sentence])

    def test_keeps_direct_editorial_lists_with_their_intro_as_one_block(self):
        for tag in ("ul", "ol"):
            block = (f'<{tag} class="article-block__list"><li><strong>Coal:</strong> 25;</li>'
                     f'<li>Oil: 18.<a class="ref"><sup>7</sup></a></li></{tag}>')
            page = PAGE.replace("Explore the map below.</p>", "Compare these rates:</p>" + block)
            self.assertIn("Compare these rates:\n- Coal: 25;\n- Oil: 18.", owid.extract(URL, page.encode())["markdown"])
            standalone = page.replace("Compare these rates:", "There are two rates.")
            self.assertIn("There are two rates.\n\n- Coal: 25;", owid.extract(URL, standalone.encode())["markdown"])

    def test_numbered_lists_preserve_terms_and_ignore_link_icons_only(self):
        rows = ('<ol class="article-block__numbered-list"><li>Review the “rate”.</li>'
                '<li>Use <a href="/detail">each total<svg class="span-linked-chart-icon">'
                '<path/></svg></a>.</li></ol>')
        page = PAGE.replace("Explore the map below.</p>", "Two tasks:</p>" + rows)
        self.assertIn("Two tasks:\n- Review the “rate”.\n- Use each total.",
                      owid.extract(URL, page.encode())["markdown"])
        self.assertNotIn("Two tasks:", owid.extract(URL, page.replace(
            "span-linked-chart-icon", "separate-graphic").encode())["markdown"])

    def test_an_article_specific_exception_overrides_the_general_license(self):
        for exception in ('<a href="https://creativecommons.org/licenses/by-sa/4.0/">rights</a>', "CC BY-SA"):
            page = PAGE.replace("There are two paths.", exception)
            self.assertIsNone(owid.extract(URL, page.encode()))

    def test_unsafe_list_loses_its_intro_and_all_rows(self):
        for unsafe in ("<ul><li>nested</li></ul>", "<q>External</q>", "“Quoted”", "© Company",
                       "<img src='x'>", "See the chart."):
            block = f'<ul class="article-block__list"><li>Safe row</li><li>{unsafe}</li></ul>'
            page = PAGE.replace("Explore the map below.</p>", "Compare these rates:</p>" + block)
            result = owid.extract(URL, page.encode())["markdown"]
            self.assertNotIn("Compare these rates:", result)
            self.assertNotIn("Safe row", result)

    def test_rejects_lost_antecedent_in_the_same_or_next_paragraph_only(self):
        for join in (" ", '</p><p class="article-block__text">'):
            for followup in ("This comparison is misleading.", "These are preliminary estimates."):
                page = PAGE.replace("Explore the map below.", "The chart compares costs." + join + followup)
                self.assertIsNone(owid.extract(URL, page.encode()))
                page = page.replace("The chart compares costs.", "We compare two costs.")
                self.assertIn(followup, owid.extract(URL, page.encode())["markdown"])

    def test_q86_rejects_references_to_removed_definitions_and_missing_ratios(self):
        for before, after in (
            ('An editor writes: “Growth means greater output.”', "Bringing these definitions together, we can compare output."),
            ("The chart shows the share of sales.", "That equates to EUR 5.6 million."),
            ("The diagram illustrates the ratio.", "This corresponds to one in five people."),
        ):
            for join in (" ", '</p><p class="article-block__text">'):
                page = PAGE.replace("Explore the map below.", before + join + after)
                # A quoted paragraph is removed in full. Even if it contains
                # a second sentence, never leave that sentence on its own.
                if join == " " and "“" in before:
                    self.assertNotIn(after, owid.extract(URL, page.encode())["markdown"])
                else:
                    self.assertIsNone(owid.extract(URL, page.encode()))
                intact = page.replace(before, "We set out two definitions and compare the shares.")
                self.assertIn(after, owid.extract(URL, intact.encode())["markdown"])

    def test_excludes_attributed_quotes_even_if_short(self):
        for text in ('She writes: “Walk away.”', '<q>Walk away.</q>'):
            page = PAGE.replace("Explore the map below.", text)
            self.assertNotIn("Walk away", owid.extract(URL, page.encode())["markdown"])

    def test_uses_structured_dates_and_bounds_the_original_license_notice(self):
        meta = {**META, "datePublished": "2020-07-20T15:27:00.000Z", "dateModified": "2023-02-11"}
        page = PAGE.replace(json.dumps(META), json.dumps(meta)).replace("CC BY</a>.</p>", "CC BY</a>. " + "x" * 550 + "</p>")
        result = owid.extract(URL, page.encode())
        self.assertEqual(result["publishedAt"], "2020-07-20")
        self.assertEqual(result["updatedAt"], "2023-02-11")
        self.assertEqual(len(result["licenseNotice"]), 500)
        self.assertIsNone(owid.extract(URL, page.replace("2023-02-11", "2023-02-29").encode()))
        del meta["dateModified"]
        result = owid.extract(URL, PAGE.replace(json.dumps(META), json.dumps(meta)).encode())
        self.assertEqual(result["publishedAt"], "2020-07-20")
        self.assertNotIn("updatedAt", result)

    def test_omits_old_time_sensitive_claims_but_not_historical_data(self):
        old = PAGE.replace('"@type": "Article"', '"@type": "Article", "datePublished": "2010-03-01"')
        self.assertIsNotNone(owid.extract(URL, old.encode()))
        for phrase in ("A study earlier this year.", "Today’s teenagers walk more."):
            page = old.replace("There are two paths.", phrase)
            self.assertIsNone(owid.extract(URL, page.encode()))

    def test_rejects_chart_led_pages_even_if_chart_asides_can_be_removed(self):
        page = PAGE.replace("Explore the map below.", "As the map shows, both routes are short.")
        page = page.replace("There are two paths.", "As the graph shows, they go uphill.")
        self.assertIsNone(owid.extract(URL, page.encode()))

    def test_rejects_mismatches_and_chart_led_or_external_material(self):
        for before, after in [
            ('lang="en"', 'lang="de"'),
            ('rel="canonical"', 'rel="other"'),
            ("--article", "--topic-page"),
            ("article-licence", "no-licence"),
            ("are licensed under", "are not licensed under"),
            ("CC BY</a>", "CC BY-NC</a>"),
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
