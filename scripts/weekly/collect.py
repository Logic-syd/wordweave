"""One bounded stream of public, licensed English text. No model or git access."""
from hashlib import sha256
import json
from datetime import date
import re
import sys
import time
from urllib.request import HTTPRedirectHandler, Request, build_opener

import owid


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


opener = build_opener(NoRedirect)
paths = {
    "tech": r"https://(?:web\.dev/(?:articles|blog)/[A-Za-z0-9_-]+|opensource\.guide/[a-z0-9-]+/)",
    "general": r"https://ourworldindata\.org/[a-z0-9-]+",
}


def fetch(url):
    # Discovery may also read the publisher's sitemap, feed or license.
    if not re.fullmatch(r"https://(?:web\.dev|opensource\.guide|ourworldindata\.org)/[a-zA-Z0-9_./-]*", url):
        raise ValueError("Unexpected publisher URL")
    time.sleep(0.35)
    req = Request(url, headers={"User-Agent": "Weavie/1.0 (+https://weavie.netlify.app/read)",
                                "Accept-Language": "en"})
    with opener.open(req, timeout=10) as response:
        data = response.read(8 * 1024 * 1024 + 1)
        if response.status != 200 or len(data) > 8 * 1024 * 1024:
            raise ValueError("Unexpected publisher response")
        return data


def collect(section, used, download=fetch):
    if section not in paths:
        raise ValueError("Unknown reading section")
    if section == "tech":
        import tech as source
    else:
        source = owid
    deadline = time.monotonic() + 600
    # Keep curated and recent entries first. Rotate through the rest of the
    # archive so a run of ineligible pages cannot permanently block discovery.
    guide_notice = None

    def discovery_page(url):
        nonlocal guide_notice
        page = download(url)
        if section == "tech" and url == "https://opensource.guide/notices/":
            guide_notice = source.guides_notice(page)
        return page

    # Previously the first 30 slots included already locked URLs. Reserve
    # half the existing request cap for unseen recent and curated articles.
    urls = list(dict.fromkeys(url for url in source.discover(discovery_page)
                             if url not in used and re.fullmatch(paths[section], url)))
    limit = 160
    recent, archive = urls[:limit // 2], urls[limit // 2:]
    offset = (date.today().toordinal() // 7 * 90) % max(1, len(archive))
    for url in (recent + archive[offset:] + archive[:offset])[:limit]:
        if time.monotonic() >= deadline:
            break
        used.add(url)
        try:
            page = download(url)
            article = source.extract(url, page)
        except (OSError, ValueError, IndexError, KeyError) as error:
            print(f"{section}: skipping page ({type(error).__name__})", file=sys.stderr)
            continue
        if article and article["url"] == url and len(article["markdown"]) >= 4000:
            # Keep the actual licence statement with the fetch result, never
            # copy it into the article or the translation prompt.
            notice = (guide_notice if url.startswith("https://opensource.guide/")
                      else article.get("licenseNotice"))
            if not notice:
                continue
            yield {**article, "license": "CC BY 4.0", "licenseNotice": notice,
                   "pageSha256": sha256(page).hexdigest()}


if __name__ == "__main__":
    for candidate in collect(sys.argv[1], set(json.load(sys.stdin))):
        print(json.dumps(candidate, ensure_ascii=False), flush=True)
