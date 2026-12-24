"""Discover licensed web.dev and Open Source Guides prose, without embedded assets."""

import re

from lxml import etree, html

_BY = "https://creativecommons.org/licenses/by/4.0/"
_NOTICES = "https://opensource.guide/notices/"
_FEED = "https://web.dev/static/blog/feed.xml"
_WEB = re.compile(r"https://web\.dev/(articles|blog)/[a-z0-9]+(?:-[a-z0-9]+)*")
_GUIDES = tuple(
    f"https://opensource.guide/{slug}/"
    for slug in (
        "finding-users", "leadership-and-governance", "getting-paid", "metrics",
        "code-of-conduct", "how-to-contribute", "starting-a-project",
        "building-community", "best-practices", "accessibility-best-practices-for-your-project",
    )
)
# Curated from web.dev's archive. Its multilingual sitemap shards are >80 MB each.
# The same licence and content checks apply to both the archive and new entries.
_ARCHIVE = (
    "ai-overview", "site-speed-and-business-metrics", "ps-on-the-web",
    "ai-model-selection", "fixing-website-speed-cross-functionally", "pwa-checklist",
    "ai-agents", "vitals-measurement-getting-started", "how-to-choose-your-baseline-target",
    "user-centric-performance-metrics", "the-end-of-ie", "ta-strategies",
    "crux-and-rum-differences", "a11y-for-teams", "optimizing-content-efficiency-eliminate-downloads",
    "passkey-google-ux", "client-side-ai-performance", "rendering-on-the-web",
    "ta-types", "vitals-spa-faq", "overloaded-server", "nativedebate",
    "vitals-tools", "optimize-input-delay", "lab-and-field-data-differences", "right-sized-ai",
    "semantics-builtin", "client-side-rendering-of-html-and-interactivity",
    "building-multiple-pwas-on-the-same-domain", "aria-poison-or-antidote",
    "baseline-and-polyfills", "antialiasing-101",
)
_BLOG = (
    "ai-chats-and-takeaways", "common-misconceptions-lcp", "passkeys-hackathon-tokyo",
    "baseline-digest-mar-2026", "baseline-digest-apr-2025",
)
# These articles have self-contained editorial sections before the implementation.
# Stop at a verified section boundary, never partway through an example.
_EXCERPTS = {
    "https://web.dev/articles/building-a-pwa-at-google-part-1": "unit-testing",
    "https://web.dev/articles/optimize-cwv-business": "cumulative_layout_shift_cls_issues",
    "https://web.dev/articles/optimize-inp": "yield_to_allow_rendering_work_to_occur_sooner",
}
_TOPICS = ("explore/ai", "explore/fast", "accessibility", "identity")

_EXTERNAL = re.compile(
    r"©|\b(?:all rights reserved|guest (?:post|article)|originally published|"
    r"republished|reprinted|reproduced (?:from|with)|adapted from|used with permission|no longer accurate|"
    r"cc[- ]by[- ](?:nc|nd|sa)|licensed under (?!cc by 4\.0))\b", re.I,
)
_DEPENDENT = re.compile(
    r"\b(?:memes?|(?:bar|pie|line) chart|visualized by the (?:left|right)|(?:this|the|following|above|below|next) (?:code (?:sample|snippet|block)|"
    r"screenshot|diagram|illustration|chart|graph|figure|video|table|drawing|animation)|"
    r"(?:image|figure|table|graph|example|screenshot|chart|diagram|snippet|interface|issue|square) (?:above|below|\d+)|"
    r"(?:shown|depicted|illustrated|pictured) (?:above|below|here|in)|"
    r"(?:red|blue|green|dotted|dashed) (?:line|curve|bar)|click here|watch (?:this|the)|available as a video)\b|"
    r"https?://|[<>]|!\[|\]\(|^\s*[#>`]|[“\"][^”\"]{80,}[”\"]", re.I,
)


def _text(node):
    return " ".join(node.text_content().split())


def _document(url, page):
    try:
        doc = html.document_fromstring(page, parser=html.HTMLParser(encoding="utf-8", no_network=True))
    except (etree.ParserError, ValueError):
        return None
    if doc.get("lang") != "en" or doc.xpath('/html/head/link[@rel="canonical"]/@href') != [url]:
        return None
    return doc


def _guides_licensed(page):
    doc = _document(_NOTICES, page)
    return doc is not None and any(
        _text(p).startswith("Content is copyright © Open Source Guides authors, released under CC-BY-4.0")
        for p in doc.xpath("//article//p[a/@href=$by]", by=_BY)
    )


def discover(fetch):
    """Check Guides' site-wide copyright notice anew for each collection."""
    guides = iter(())
    try:
        if _guides_licensed(fetch(_NOTICES)):
            guides = iter(_GUIDES)
    except (OSError, ValueError, KeyError):
        pass
    urls = []
    blogs = iter(_BLOG)
    for index, slug in enumerate(_ARCHIVE, 1):
        urls.append(f"https://web.dev/articles/{slug}")
        if index % 2 == 0:
            guide = next(guides, None)
            if guide:
                urls.append(guide)
        if index % 8 == 0:
            blog = next(blogs, None)
            if blog:
                urls.append(f"https://web.dev/blog/{blog}")
    urls.extend(guides)
    urls.extend(f"https://web.dev/blog/{slug}" for slug in blogs)
    urls.extend(_EXCERPTS)
    try:
        rss = etree.fromstring(fetch(_FEED), parser=etree.XMLParser(resolve_entities=False, no_network=True))
        for link in rss.findall("channel/item/link"):
            url = (link.text or "").strip().removesuffix("?hl=en")
            if _WEB.fullmatch(url):
                urls.append(url)
    except (OSError, ValueError, KeyError, etree.XMLSyntaxError):
        pass
    for topic in _TOPICS:
        index_url = f"https://web.dev/{topic}"
        try:
            doc = _document(index_url, fetch(index_url))
        except (OSError, ValueError, KeyError):
            continue
        if doc is None:
            continue
        for href in doc.xpath("//a/@href"):
            url = f"https://web.dev{href}" if href.startswith("/") else href
            if _WEB.fullmatch(url) and "/codelab-" not in url:
                urls.append(url)
    yield from dict.fromkeys(urls)


def _credits(doc, body, guide):
    if guide:
        if doc.xpath('//a[@href="/notices/"]'):
            return "© Open Source Guides authors"
        return None
    if not any(
        _text(p).startswith("Except as otherwise noted, the content of this page is licensed under the Creative Commons Attribution 4.0")
        for p in doc.xpath("//devsite-content-footer//p[a/@href=$by]", by=_BY)
    ):
        return None
    authors = body.xpath('.//*[contains(concat(" ", normalize-space(@class), " "), " wd-author ")]')
    names = []
    for author in authors:
        name = author.xpath("./div/span[1]")
        if len(name) != 1 or not _text(name[0]):
            return None
        names.append(_text(name[0]))
    if names:
        return ", ".join(names) + " · Google (web.dev)"
    return None


def _prose(body):
    parts = []
    heading = intro = ""
    for node in body:
        if node.tag in ("h2", "h3", "h4"):
            title = "" if node.xpath(".//code") else _text(node)
            if title.lower() in ("resources", "further reading", "references", "acknowledgements",
                                 "acknowledgments", "related links", "learn more", "next steps",
                                 "resources and references", "additional resources"):
                break
            heading = "## " + title if title and not _DEPENDENT.search(title) else ""
            intro = ""
            continue
        if node.tag not in ("p", "ol", "ul") or node.get("class") == "wd-pubdates":
            intro = ""
            continue
        if node.tag == "p" and not _text(node) and node.xpath('./img[@alt=""]'):
            continue  # An optional decoration may separate a list from its lead-in.
        if node.xpath(".//img|.//picture|.//q|.//cite|.//svg|.//blockquote|.//math"):
            intro = ""
            continue
        # Names of attributes and APIs are prose terms. Never copy snippets.
        if any(not re.fullmatch(r"[a-zA-Z0-9._-]+(?:\(\))?", _text(c)) for c in node.xpath(".//code")):
            intro = ""
            continue
        is_list = node.tag in ("ol", "ul")
        lines = [_text(li) for li in node.xpath("./li")] if is_list else [_text(node)]
        if not lines or any(not line or _DEPENDENT.search(line) for line in lines):
            intro = ""
            continue
        if not is_list and lines[0].endswith(":"):
            # Never keep a lead-in to an excluded quotation, image or example.
            intro = lines[0]
            continue
        if heading:
            parts.append(heading)
        if is_list:
            if intro:
                parts.append(intro)
            parts.append("\n".join("- " + line for line in lines))
        else:
            parts.append(lines[0])
        heading = intro = ""
    return "\n\n".join(parts)


def extract(url, page):
    """Extract a discovered English article. The caller sizes and validates the excerpt."""
    guide = url in _GUIDES
    if not guide and not _WEB.fullmatch(url):
        return None
    doc = _document(url, page)
    if doc is None:
        return None
    headings = doc.xpath("//h1")
    cls = "article-body" if guide else "devsite-article-body"
    bodies = doc.xpath('//article//div[contains(concat(" ", normalize-space(@class), " "), $cls)]',
                       cls=f" {cls} ")
    if len(headings) != 1 or len(bodies) != 1:
        return None
    body = bodies[0]
    author = _credits(doc, body, guide)
    if not author:
        return None
    for node in doc.xpath("//script|//style|//noscript|//*[@hidden or @data-nosnippet]"):
        node.drop_tree()
    title = _text(headings[0])
    body_text = " ".join(" ".join(body.itertext()).split())
    if not title or _EXTERNAL.search(body_text):
        return None
    if any(href != _BY for href in body.xpath('.//a[contains(@href, "creativecommons.org/licenses/")]/@href')):
        return None
    if url in _EXCERPTS:
        stop = body.xpath("./*[self::h2 or self::h3 or self::h4][@id=$end]", end=_EXCERPTS[url])
        if len(stop) != 1:
            return None
        del body[body.index(stop[0]):]
    # Code samples use a separate licence. Reject tutorials and media-dependent
    # pages, allowing only incidental inline identifiers and optional illustrations.
    if body.xpath(
        ".//pre|.//devsite-code|.//iframe|.//video|.//audio|.//object|.//embed"
    ):
        return None
    if len(body.xpath(".//figure|.//table")) > 7:
        return None
    markdown = _prose(body)
    # Do not recommend discontinued A/B testing products or an obsolete beta.
    if re.search(r"\b(?:Google Optimize|Optimizely or Optimize|Photoshop beta)\b", markdown, re.I):
        return None
    if markdown:
        return {"url": url, "title": title, "author": author, "markdown": markdown}
    return None
