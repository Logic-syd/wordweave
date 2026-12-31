"""Discover licensed web.dev and Open Source Guides prose, without embedded assets."""

from datetime import datetime
import re

from lxml import etree, html

_BY = "https://creativecommons.org/licenses/by/4.0/"
_NOTICES = "https://opensource.guide/notices/"
_FEED = "https://web.dev/static/blog/feed.xml"
_WEB = re.compile(r"https://web\.dev/(articles|blog)/[a-z0-9]+(?:-[a-z0-9]+)*")
_GUIDES = tuple(
    f"https://opensource.guide/{slug}/"
    for slug in (
        "starting-a-project", "code-of-conduct", "getting-paid", "metrics",
        "finding-users", "how-to-contribute", "leadership-and-governance",
        "building-community", "best-practices", "accessibility-best-practices-for-your-project",
    )
)
# Curated from web.dev's archive. Its multilingual sitemap shards are >80 MB each.
# The same licence and content checks apply to both the archive and new entries.
_ARCHIVE = (
    "baseline-and-polyfills", "optimize-inp", "ai-model-selection", "pwa-checklist",
    "fixing-website-speed-cross-functionally", "user-centric-performance-metrics",
    "ai-overview", "site-speed-and-business-metrics", "ps-on-the-web",
    "ai-agents", "vitals-measurement-getting-started", "how-to-choose-your-baseline-target",
    "the-end-of-ie", "ta-strategies",
    "crux-and-rum-differences", "a11y-for-teams", "optimizing-content-efficiency-eliminate-downloads",
    "passkey-google-ux", "client-side-ai-performance", "rendering-on-the-web",
    "ta-types", "vitals-spa-faq", "overloaded-server", "nativedebate",
    "vitals-tools", "optimize-input-delay", "lab-and-field-data-differences", "right-sized-ai",
    "semantics-builtin", "client-side-rendering-of-html-and-interactivity",
    "building-multiple-pwas-on-the-same-domain", "aria-poison-or-antidote",
    "antialiasing-101",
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
    r"©|\b(?:all rights reserved|copyright (?:\(c\) |\d{4}|by )|guest (?:post|article|author)|"
    r"(?:previously|first) published (?:at|in|on|by)|originally published|"
    r"republished|reprinted|(?:reproduced|adapted|excerpted|translated) (?:from|with)|"
    r"(?:used|included|shared) (?:by|with) permission|no longer accurate|"
    r"cc[- ]by[- ](?:nc|nd|sa)|creative commons attribution[- ](?:sharealike|noncommercial|noderivatives)|"
    r"(?:licensed|released) under (?!cc[- ]by[- ]4\.0\b|(?:the )?creative commons attribution 4\.0\b)|"
    r"(?:this (?:article|post|text)|(?:the )?following (?:text|excerpt)) (?:is )?(?:courtesy of|provided by))\b",
    re.I,
)
_ATTRIBUTED_QUOTE = re.compile(
    r'\b(?:according to|said|says|wrote|put it|quoted)\b[^“”"]{0,80}[“"]|[”"]\s*[—–]\s*[@A-Z]', re.I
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


def guides_notice(page):
    """Return the publisher's content grant, never the separate grant for code."""
    doc = _document(_NOTICES, page)
    if doc is None:
        return None
    notices = [p for p in doc.xpath("//article//p") if _text(p).startswith("Content is copyright")]
    if len(notices) != 1 or notices[0].xpath("./a[normalize-space(.)='CC-BY-4.0']/@href") != [_BY]:
        return None
    text = _text(notices[0])
    prefix = "Content is copyright © Open Source Guides authors, released under CC-BY-4.0"
    if not text.startswith(prefix):
        return None
    suffix = text[len(prefix):]
    if suffix and (not suffix.startswith((".", ",")) or _EXTERNAL.search(suffix)):
        return None
    return text[:500]


def discover(fetch):
    """Check Guides' site-wide copyright notice anew for each collection."""
    guides = iter(())
    try:
        if guides_notice(fetch(_NOTICES)):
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


def _web_notice(doc):
    # Bind the actual licence name to its link. A second, unrelated CC link
    # must not turn a restricted page into an eligible one. Apache covers code only.
    prefix = "Except as otherwise noted, the content of this page is licensed under the "
    notices = [p for p in doc.xpath("//devsite-content-footer//p") if _text(p).startswith(prefix)]
    if len(notices) != 1:
        return None
    notice = notices[0]
    label = "Creative Commons Attribution 4.0 License"
    text = _text(notice)
    if notice.xpath("./a[normalize-space(.)=$label]/@href", label=label) != [_BY]:
        return None
    if not text.startswith(prefix + label):
        return None
    suffix = text[len(prefix + label):]
    code = ", and code samples are licensed under the Apache 2.0 License."
    if suffix != "." and (not suffix.startswith(code) or _EXTERNAL.search(suffix[len(code):])):
        return None
    return text[:500]


def _web_dates(doc, body):
    # Page-level metadata, not dates quoted in the article. Older pages only
    # expose an update date. It is not evidence of when the piece first ran.
    dates = {}
    for node in body.xpath('.//p[contains(concat(" ", normalize-space(@class), " "), " wd-pubdates ")]'):
        for label, raw in re.findall(r"\b(Published|Last updated): ([A-Za-z]+ \d{1,2}, \d{4})\b", _text(node)):
            for fmt in ("%B %d, %Y", "%b %d, %Y"):
                try:
                    field = "publishedAt" if label == "Published" else "updatedAt"
                    dates[field] = datetime.strptime(raw, fmt).date().isoformat()
                    break
                except ValueError:
                    continue
    for node in doc.xpath("//devsite-content-footer//p"):
        match = re.fullmatch(r"Last updated (\d{4}-\d{2}-\d{2}) UTC\.", _text(node))
        if match:
            try:
                dates.setdefault("updatedAt", datetime.strptime(match[1], "%Y-%m-%d").date().isoformat())
            except ValueError:
                continue
    return dates


def _credits(doc, body, guide):
    if guide:
        if doc.xpath('//a[@href="/notices/"]'):
            return "© Open Source Guides authors"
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
        if node.tag not in ("p", "ol", "ul") or "wd-pubdates" in node.classes:
            intro = ""
            continue
        if node.tag == "p" and not _text(node) and node.xpath('./img[@alt=""]'):
            continue  # An optional decoration may separate a list from its lead-in.
        if node.xpath(".//img|.//picture|.//q|.//cite|.//svg|.//blockquote|.//math|.//samp"):
            intro = ""
            continue
        # Names of attributes and APIs are prose terms. Never copy snippets.
        if any(not re.fullmatch(r"[a-zA-Z0-9._-]+(?:\(\))?", _text(c)) for c in node.xpath(".//code")):
            intro = ""
            continue
        is_list = node.tag in ("ol", "ul")
        lines = [_text(li) for li in node.xpath("./li")] if is_list else [_text(node)]
        if not lines or any(not line or _DEPENDENT.search(line) or _ATTRIBUTED_QUOTE.search(line)
                            for line in lines):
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
    for node in doc.xpath("//script|//style|//noscript|//*[@hidden]"):
        node.drop_tree()
    author = _credits(doc, body, guide)
    if not author:
        return None
    metadata = {}
    if not guide:
        notice = _web_notice(doc)
        if not notice:
            return None
        metadata = {"licenseNotice": notice, **_web_dates(doc, body)}
    # Exceptions can be in a byline, caption or note outside the prose div.
    # Check before cutting an approved excerpt or discarding quoted blocks.
    article_text = " ".join(" ".join(doc.xpath("//article//text()[not(ancestor::devsite-content-footer)]")).split())
    if _EXTERNAL.search(article_text):
        return None
    for link in doc.xpath("//a[@href] | //link[@href]"):
        href = link.get("href")
        if ("license" in link.get("rel", "").lower().split()
                or "creativecommons.org/licenses/" in href.lower()
                or "creativecommons.org/publicdomain/" in href.lower()) and href != _BY:
            return None
    # web.dev puts its actual licence notice inside a data-nosnippet element.
    for node in doc.xpath("//*[@data-nosnippet]"):
        node.drop_tree()
    title = _text(headings[0])
    if not title:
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
        return {"url": url, "title": title, "author": author, "markdown": markdown, **metadata}
    return None
