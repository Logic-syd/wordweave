"""Find standalone prose by the Our World in Data team under CC BY 4.0."""

import json
import re
from datetime import date, datetime

from lxml import etree, html

_ROOT = "https://ourworldindata.org"
_URL = re.compile(r"https://ourworldindata\.org/([a-z0-9]+(?:-[a-z0-9]+)*)")
_TEAM = re.compile(r"/team/[a-z0-9]+(?:-[a-z0-9]+)*")
_LICENSE = "https://creativecommons.org/licenses/by/4.0/"
# Start with readable long-form pieces. These go through the same checks as new pages.
_SEEDS = (
    "how-much-energy-do-data-centers-and-artificial-intelligence-use",
    "wild-mammal-biomass-dominance",
    "biofuel-land-solar-electric-vehicles",
    "material-footprint-limitations",
    "egg-production-kills-more-animals-than-beef-pork-and-lamb-combined",
    "air-pollution-sources",
    "loneliness-epidemic",
    "the-world-has-become-more-resilient-to-disasters-but-investment-is-needed-to-save-more-lives",
    "is-organic-farming-better-for-the-environment-than-conventional-farming",
    "great-global-redistributor-money-sent-brought-back-migrants-remittances",
    "social-media-wellbeing",
    "plastic-waste-trade",
    "learning-curve",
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
    rf"{_CHART} (?:shows|illustrates) that |"
    r"on the (?:left|right), (?=we have the (?:amount|number|share|rate) of ))", re.I
)
_ASIDE = re.compile(
    rf", as {_CHART} (?:shows|showed|illustrates)(?=[.!?])|"
    rf" at the (?:bottom|top) of {_CHART}(?= [—–] between )|"
    rf" [—–] (?:barely visible on|shown in|in) {_CHART}"
    r"(?:, compared to [^,;.!?]+|,? this is shown in \w+)?(?=[.!?]$)", re.I
)
_DEPENDENT = re.compile(
    r"\b(?:charts?|graphs?|maps?|visuali[sz]ations?|infographics?|tables?|"
    r"(?:figures?|fig\.) \d+|(?:see|in|on) (?:this|the) figure|figures? (?:show|illustrate)s?|"
    r"each (?:box|line|dot|bar) represents|"
    r"pictured|screenshots?|videos?|(?:above|below)(?!\s+[$€£]?\d)|axis|axes|photo(?:graph)?s?|illustrations?|diagrams?|"
    r"footnotes?|endnotes?|we have another article|as we can see|the line is flat|subscribe to our newsletter|"
    r"visuali[sz]e[sd]?|you can (?:clearly )?see|on the (?:left|right)|(?:this|next) plot(?! of land)|"
    r"straight line|steepness of the line|point in the curve|"
    r"shown in|(?:in|some) (?:red|blue|pink|purple|yellow)|the visual|height of the curve|"
    r"information box|towards? the right|"
    r"(?:red|blue|gray|grey|green|dotted|dashed|orange|purple) (?:bars?|dots?|line|curve|square|rectangle)|"
    r"shown here|click here|read more|interactive|download|the vertical scale measures|"
    r"you can explore data)\b",
    re.I,
)
# Only consider a missing antecedent when the extraction just lost a sentence.
_FOLLOWUP = re.compile(
    r"^(?:(?:however|but|and|so|yet),? )?(?:(?:this|that) comparison|"
    r"(?:this|that) (?:equates|corresponds|amounts) to|"
    r"(?:(?:bringing|taking) (?:these|those) (?:definitions|estimates|figures) together)|"
    r"(?:these|those|they) (?:are|were|have|had))\b", re.I
)
_BOUNDARY = re.compile(
    r"[()]|(?:(?<=[.!?])|(?<=[.!?]\)))(?<!\b[a-zA-Z]\.)(?<!\bFig\.)(?<!\bet al\.)(?<!\bNo\.) "
    r"(?=[A-Z(\d])"
)
_QUOTED = re.compile(
    r'https?://|[“"][^”"]{80,}[”"]|(?::|\bsays?|\bwrites?) [“"]|'
    r'\b(?:suggests?|estimates?|says?|wrote|called for)\b[^.!?]{0,100}[“"][^”"]{25,}[”"]', re.I
)
_EXTERNAL = re.compile(
    r"\b(?:guest (?:post|article|author)|(?:originally|previously|first) published (?:in|on|by|at)|"
    r"reprinted|republished|reproduced (?:from|with)|adapted from|all rights reserved|cc[- ]by[- ](?:nc|nd|sa))\b|©",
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


def _sentences(text):
    # A note like "(NB. This interactive map ...)" must stay in one piece.
    start = depth = 0
    for boundary in _BOUNDARY.finditer(text):
        if boundary[0] == "(":
            depth += 1
        elif boundary[0] == ")":
            depth = max(0, depth - 1)
        elif not depth and not re.fullmatch(r"\d+\.", text[start:boundary.start()]):
            yield text[start:boundary.start()]
            start = boundary.end()
    yield text[start:]


def _filter_prose(text, gap):
    # Keep factual sentences beside an illustration. Strip only recognisable
    # references, never the number itself (e.g. "fees below 3%").
    if _QUOTED.search(text):
        return "", True
    kept = []
    for sentence in _sentences(text):
        sentence = _ASIDE.sub("", sentence)
        sentence = _LEAD_IN.sub(r"\1", sentence)
        if sentence.endswith((",", ":", ";", "—")) or _DEPENDENT.search(sentence):
            if not re.match(r"^(?:explore|see|click|download|read more)\b", sentence, re.I):
                gap = True
            continue
        if gap and _FOLLOWUP.match(sentence):
            raise ValueError("missing antecedent after removing dependent content")
        gap = False
        kept.append(sentence[:1].upper() + sentence[1:])
    return " ".join(kept), gap


def _prose(text):
    return _filter_prose(text, False)[0]


def _list_block(node):
    # Keep only complete, flat editorial lists, never fragments of a comparison.
    if not {"article-block__list", "article-block__numbered-list"}.intersection(node.classes):
        return None
    for ref in node.xpath('.//a[@class="ref"] | .//a/svg[contains(@class,"span-linked-chart-icon")]'):
        ref.drop_tree()
    if any(n.tag not in ("li", "a", "span", "em", "strong", "b", "i") for n in node.iterdescendants()):
        return None
    lines = [_text(li) for li in node.xpath("./li")]
    if not lines or any(not s or _DEPENDENT.search(s) or _EXTERNAL.search(s)
                        or _QUOTED.search(s) or s.startswith(('“', '"')) for s in lines):
        return None
    return "\n".join("- " + s for s in lines)


def _iso_day(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:T.+)?", value):
        raise ValueError("invalid article date")
    return datetime.fromisoformat(value.replace("Z", "+00:00")).date()


def _editorial_blocks(article):
    # OWID wraps ordinary paragraphs beside a repeated pull quote or
    # clickable chart. Keep these siblings in order, never the asset itself.
    for node in article:
        if node.tag == "div" and any(c.startswith("article-block__pull-quote--") for c in node.classes):
            yield from node.xpath("./p")
        elif node.tag == "div" and "pull-chart" in node.classes:
            yield from node.xpath('./div[@class="pull-chart__content"]/p')
        elif node.tag in ("p", "h1", "h2", "h3", "h4", "ul", "ol"):
            yield node


def _credits(doc, article, url, nodes):
    # A site-wide footer alone doesn't establish the licence of an article.
    links = article.xpath('./section[@id="article-licence"]//p/a[contains(@href,"/licenses/")]')
    if len(links) != 1 or links[0].get("href") != _LICENSE:
        return None
    notice = _text(links[0].getparent())
    if (
        not re.search(r"articles produced by Our World in Data are (?:completely open access|licensed) "
                      r"under (?:the )?(?:Creative Commons BY license|CC BY)\b", notice)
        or _text(links[0]) not in ("Creative Commons BY license", "CC BY")
        or _EXTERNAL.search(notice)
        or any(href != _LICENSE for href in doc.xpath(
            '//*[@rel="license"]/@href | //article//a[contains(@href,"creativecommons.org/")]/@href'))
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
        dates = {
            field: _iso_day(data[key])
            for key, field in (("datePublished", "publishedAt"), ("dateModified", "updatedAt"))
            if data.get(key) is not None
        }
        latest = dates.get("updatedAt") or dates.get("publishedAt")
        if latest and date.today().year - latest.year >= 5:
            if any(_TIME_SENSITIVE.search(_text(n)) for n in article.xpath("./header") + nodes):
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
        return {
            "author": ", ".join(names),
            "licenseNotice": notice[:500],
            **{field: day.isoformat() for field, day in dates.items()},
        }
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
    nodes = list(_editorial_blocks(article))
    credits = _credits(doc, article, url, nodes)
    titles = article.xpath("./header//h1")
    if not credits or len(titles) != 1 or not _text(titles[0]):
        return None
    if any(_EXTERNAL.search(_text(n)) for n in article.xpath("./header | ./aside") + nodes
           if n.tag not in ("ol", "ul")):
        return None

    blocks = []
    heading = None
    gap = False
    paragraphs = omitted = dependent = 0
    lists = {node: _list_block(node) for node in article.xpath("./ul | ./ol")}
    for node in nodes:
        if node in lists and lists[node]:
            if heading:
                blocks.append("## " + heading)
                heading = None
            blocks.append(lists[node])
            gap = False
            continue
        if node.tag not in ("p", "h1", "h2", "h3", "h4"):
            continue
        for ref in node.xpath('.//a[@class="ref"] | .//script | .//style | .//svg'):
            ref.drop_tree()
        text = _text(node)
        if text.lower() in ("acknowledgments", "acknowledgements", "a technical note", "references"):
            break
        if "article-block__heading" in node.classes:
            heading = text if not _DEPENDENT.search(text) else None
            gap = not heading
        elif text and node.tag == "p" and "article-block__text" in node.classes:
            paragraphs += 1
            if _DEPENDENT.search(text):
                dependent += 1
            # Keep the lead-in and list together even when the excerpt ends here.
            following = lists.pop(node.getnext(), None) if text.endswith(":") else None
            if node.xpath(".//q | .//cite | .//iframe | .//img | .//sup | .//blockquote"):
                omitted += 1
                gap = True
                continue
            if following and not _DEPENDENT.search(text) and not _QUOTED.search(text):
                text += "\n" + following
                gap = False
            else:
                try:
                    text, gap = _filter_prose(text, gap)
                except ValueError:
                    return None
            if not text:
                omitted += 1
                continue
            if heading:
                blocks.append("## " + heading)
                heading = None
            blocks.append(text)
    # Reject chart-led pieces even if their remaining prose is long enough.
    if not blocks or omitted * 5 > paragraphs or dependent * 4 > paragraphs:
        return None
    return {"url": url, "title": _text(titles[0]), **credits, "markdown": "\n\n".join(blocks)}
