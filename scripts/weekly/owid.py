"""Find standalone prose by the Our World in Data team under CC BY 4.0."""

import json
import re
from datetime import date

from lxml import etree, html

_ROOT = "https://ourworldindata.org"
_URL = re.compile(r"https://ourworldindata\.org/([a-z0-9]+(?:-[a-z0-9]+)*)")
_TEAM = re.compile(r"/team/[a-z0-9]+(?:-[a-z0-9]+)*")
_LICENSE = "https://creativecommons.org/licenses/by/4.0/"
# Start with readable long-form pieces. These go through the same checks as new pages.
_SEEDS = (
    "loneliness-epidemic",
    "the-world-has-become-more-resilient-to-disasters-but-investment-is-needed-to-save-more-lives",
    "is-organic-farming-better-for-the-environment-than-conventional-farming",
    "great-global-redistributor-money-sent-brought-back-migrants-remittances",
    "social-media-wellbeing",
    "plastic-waste-trade",
    "learning-curve",
    "egg-production-kills-more-animals-than-beef-pork-and-lamb-combined",
    "talent-is-everywhere-opportunity-is-not",
    "mobile-money-why-it-matters",
    "less-meat-or-sustainable-meat",
    "climate-change-will-affect-food-production-things-can-adapt",
    "better-learning",
)
_NON_ARTICLE = re.compile(
    r"(?:^|-)(?:hiring|job|careers?|trustees|donate|newsletter|annual-report|"
    r"top-of-the-charts|topic-page|new-features?|press-release|survey-results|"
    r"whats-new|our-world-in-data|owid|appendix|changelog|updates?)(?:-|$)"
)
# An old survey of "today's" population or an unanchored "this year" can sound
# current when excerpts run without the original publication date.
_TIME_SENSITIVE = re.compile(
    r"\b(?:today['’]s|(?:this|last|next) (?:year|week|month)|currently|at the moment)\b", re.I
)
_CHART = r"(?:the|this) (?:chart|graph|map|visuali[sz]ation)(?: below| above| here)?"
_LEAD_IN = re.compile(
    rf"^(However, |But )?(?:as {_CHART} (?:shows|showed|illustrates), |"
    rf"{_CHART} (?:shows|illustrates) that )", re.I
)
_ASIDE = re.compile(
    rf", as {_CHART} (?:shows|showed|illustrates)(?=[.!?])|"
    rf" [—–] (?:barely visible on|shown in|in) {_CHART}"
    r"(?:, compared to [^,;.!?]+|,? this is shown in \w+)?(?=[.!?]$)", re.I
)
_DEPENDENT = re.compile(
    r"\b(?:charts?|graphs?|maps?|visuali[sz]ations?|infographics?|figures?|tables?|"
    r"pictured|videos?|(?:above|below)(?!\s+[$€£]?\d)|axis|axes|photo(?:graph)?s?|illustrations?|diagrams?|"
    r"footnotes?|endnotes?|we have another article|as we can see|the line is flat|subscribe to our newsletter|"
    r"visuali[sz]e[sd]?|you can (?:clearly )?see|on the (?:left|right)|(?:this|next) plot(?! of land)|"
    r"straight line|steepness of the line|point in the curve|"
    r"shown in|(?:in|some) (?:red|blue|pink|purple|yellow)|the visual|height of the curve|"
    r"information box|towards? the right|"
    r"(?:red|blue|gray|grey|green|dotted|dashed|orange|purple) (?:bars?|dots?|line|curve|square|rectangle)|"
    r"shown here|click here|read more|interactive|download)\b",
    re.I,
)
_EXTERNAL = re.compile(
    r"\b(?:guest (?:post|article|author)|(?:originally|previously|first) published (?:in|on|by|at)|"
    r"reprinted|republished|reproduced (?:from|with)|adapted from|all rights reserved|cc by-nc|cc by-nd)\b|©",
    re.I,
)


def discover(fetch):
    """Yield canonical candidates. Caller owns rate limits and past-selection checks."""
    seen = set()
    for slug in _SEEDS:
        url = f"{_ROOT}/{slug}"
        seen.add(url)
        yield url
    try:
        index = etree.fromstring(
            fetch(f"{_ROOT}/sitemap.xml"),
            parser=etree.XMLParser(resolve_entities=False, no_network=True),
        )
    except (OSError, ValueError, etree.XMLSyntaxError):
        return
    for loc in index.findall("{*}url/{*}loc"):
        url = (loc.text or "").strip()
        match = _URL.fullmatch(url)
        if not match or url in seen:
            continue
        slug = match[1]
        if slug.count("-") < 2 or _NON_ARTICLE.search(slug):
            continue
        seen.add(url)
        yield url


def _text(node):
    return " ".join(node.text_content().split())


def _prose(text):
    # Keep factual sentences beside an illustration. Strip only recognisable
    # references, never the number itself (e.g. "fees below 3%").
    if re.search(r'https?://|[“"][^”"]{80,}[”"]|: [“"].{80,}', text):
        return ""
    kept = []
    for sentence in re.split(r"(?<=[.!?]) (?=[A-Z(])", text):
        sentence = _ASIDE.sub("", sentence)
        sentence = _LEAD_IN.sub(r"\1", sentence)
        if sentence.endswith((",", ":", ";", "—")) or _DEPENDENT.search(sentence):
            continue
        kept.append(sentence[:1].upper() + sentence[1:])
    return " ".join(kept)


def _credits(doc, article, url):
    # A site-wide footer alone doesn't establish the licence of an article.
    links = article.xpath('./section[@id="article-licence"]//p/a[contains(@href,"/licenses/")]')
    if (
        len(links) != 1 or links[0].get("href") != _LICENSE
        or "articles produced by Our World in Data" not in _text(links[0].getparent())
        or any(href != _LICENSE for href in doc.xpath('//*[@rel="license"]/@href'))
    ):
        return None
    scripts = doc.xpath('//script[@type="application/ld+json"]')
    if len(scripts) != 1:
        return None
    try:
        data = json.loads(scripts[0].text or "")
        if (
            not isinstance(data, dict) or data["@type"] != "Article"
            or data.get("license", _LICENSE) != _LICENSE
            or data["mainEntityOfPage"]["@id"] != url
            or data["publisher"]["name"] != "Our World in Data"
            or data["publisher"]["url"] != _ROOT
        ):
            return None
        published = data.get("dateModified") or data.get("datePublished")
        if published and date.today().year - date.fromisoformat(published[:10]).year >= 5:
            if any(_TIME_SENSITIVE.search(_text(n)) for n in article.xpath("./header | ./p")):
                return None
        # Require the visible byline and structured author records to agree,
        # including a team profile for every co-author.
        byline = article.xpath('./header//*[contains(@class,"centered-article-header__byline")]')
        if len(byline) != 1:
            return None
        names = []
        visible = byline[0].xpath(".//a")
        if not visible or len(visible) != len(data["author"]):
            return None
        for link, author in zip(visible, data["author"]):
            path, name = link.get("href", ""), _text(link)
            if (
                not _TEAM.fullmatch(path) or not name
                or author["@type"] != "Person" or author["name"] != name
                or author["url"] != _ROOT + path
            ):
                return None
            names.append(name)
        # Do not silently drop an unlinked guest listed beside team authors.
        printed = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
        if _text(byline[0]).replace(", and ", " and ") != "By " + printed:
            return None
        return ", ".join(names)
    except (KeyError, TypeError, ValueError):
        return None


def extract(url: str, page: bytes):
    """Return original English prose, without figures, captions, quotes or endnotes."""
    if not _URL.fullmatch(url):
        return None
    try:
        doc = html.fromstring(page, parser=html.HTMLParser(encoding="utf-8", no_network=True))
    except (ValueError, etree.ParserError):
        return None
    if doc.get("lang") != "en" or doc.xpath('//link[@rel="canonical"]/@href') != [url]:
        return None
    articles = doc.xpath("//article")
    if len(articles) != 1 or "centered-article-container--article" not in articles[0].classes:
        return None
    article = articles[0]
    author = _credits(doc, article, url)
    titles = article.xpath("./header//h1")
    if not author or len(titles) != 1 or not _text(titles[0]):
        return None
    if any(_EXTERNAL.search(_text(n)) for n in article.xpath("./header | ./p | ./aside")):
        return None

    blocks = []
    heading = None
    paragraphs = omitted = dependent = 0
    # OWID uses direct child paragraphs for editorial prose. Nested paragraphs
    # include data widgets, pull quotes, sidebars and subscription notices.
    for node in article:
        if node.tag not in ("p", "h1", "h2", "h3", "h4"):
            continue
        for ref in node.xpath('.//a[@class="ref"] | .//script | .//style | .//svg'):
            ref.drop_tree()
        text = _text(node)
        if text.lower() in ("acknowledgments", "acknowledgements", "a technical note", "references"):
            break
        if "article-block__heading" in node.classes:
            heading = text if not _DEPENDENT.search(text) else None
        elif text and node.tag == "p" and "article-block__text" in node.classes:
            paragraphs += 1
            if _DEPENDENT.search(text):
                dependent += 1
            text = _prose(text)
            if not text or node.xpath(".//q | .//cite | .//iframe | .//img | .//sup"):
                omitted += 1
                continue
            if heading:
                blocks.append("## " + heading)
                heading = None
            blocks.append(text)
    # Reject chart-led pieces even if their remaining prose is long enough.
    if not blocks or omitted * 5 > paragraphs or dependent * 4 > paragraphs:
        return None
    return {"url": url, "title": _text(titles[0]), "author": author, "markdown": "\n\n".join(blocks)}
