"""Offline cross-adapter checks for the fetch boundary."""
from hashlib import sha256
import unittest
from unittest.mock import patch

import collect
from test_tech import GUIDE, NOTICE, CC, document
from test_owid import PAGE


class CollectionTest(unittest.TestCase):
    def test_guide_requires_current_notice_and_binds_the_downloaded_page(self):
        page = document(
            GUIDE, '<h1>Introduction</h1><div class="article-body"><p>'
            + "A useful example. " * 300 + '</p></div>', '<a href="/notices/">Notices</a>'
        )
        notices = document(NOTICE, "<p>Content is copyright © Open Source Guides authors, "
                           f"released under {CC}CC-BY-4.0</a>.</p>")
        for notice in (notices, notices.replace(b"by/4.0", b"by-nc/4.0"), None):
            pages = {GUIDE: page, NOTICE: notice} if notice else {GUIDE: page}
            with patch("tech._GUIDES", (GUIDE,)), patch("tech._ARCHIVE", ()), \
                    patch("tech._BLOG", ()), patch("tech._EXCERPTS", {}):
                rows = list(collect.collect("tech", set(), pages.__getitem__))
                self.assertFalse(list(collect.collect("tech", {GUIDE}, pages.__getitem__)))
            if notice != notices:
                self.assertEqual(rows, [])
                continue
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["pageSha256"], sha256(page).hexdigest())
            self.assertIn("© Open Source Guides authors", rows[0]["licenseNotice"])
            self.assertNotIn("CC-BY", rows[0]["markdown"])

    def test_used_pages_do_not_consume_the_recent_window_or_request_cap(self):
        urls = [f"https://ourworldindata.org/article-{i}" for i in range(300)]
        history = set(urls[:45])
        requested = []

        def download(url):
            requested.append(url)
            return b"not an article"

        with patch("owid.discover", return_value=urls + urls):
            self.assertFalse(list(collect.collect("general", history.copy(), download)))
        self.assertEqual(len(requested), 160)
        self.assertEqual(len(set(requested)), 160)
        self.assertEqual(requested[:80], urls[45:125])
        self.assertFalse(set(requested) & history)

    def test_discovery_cannot_relabel_an_unlicensed_page(self):
        url = "https://ourworldindata.org/loneliness-epidemic"
        page = PAGE.replace("why-people-walk", "loneliness-epidemic").replace(
            "There are two paths.", "We can choose either path. " * 200
        ).encode()

        def extract(data):
            with patch("owid.discover", return_value=[url]):
                return list(collect.collect("general", set(), {url: data}.__getitem__))
        rows = extract(page)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["license"], "CC BY 4.0")
        self.assertIn("CC BY", rows[0]["licenseNotice"])
        self.assertFalse(extract(page.replace(b"are licensed", b"are not licensed")))
