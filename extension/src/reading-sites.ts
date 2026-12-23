// Look for a known article within the publisher's main content. On an index
// page (or after a redesign), leave ordinary web extraction in charge.
const zdfDetails =
  '[role=tabpanel][id$="-content-Details"]:not([data-state=inactive]) section[tabindex="0"]';

export function readingSite() {
  const host = location.hostname.replace(/^www\./, "");
  if (!["fcbayern.com", "bild.de", "zdfheute.de", "zdf.de"].includes(host))
    return;
  // BILD can leave the entire article mounted under its consent iframe.
  // Ignore a dismissed/hidden frame and never access its contents.
  if (
    host === "bild.de" &&
    document
      .elementFromPoint(innerWidth / 2, innerHeight / 2)
      ?.matches('iframe[id^="sp_message_iframe_"]')
  )
    throw new Error("请先在 BILD 页面处理隐私弹窗，等正文可见后重试。");
  const root = document.querySelector("main");
  if (
    !root ||
    root.closest("[inert],[hidden],[aria-hidden=true]") ||
    (host === "zdf.de" &&
      root.querySelector('[data-testid="hero"][aria-hidden=true]'))
  ) {
    if (document.querySelector("[role=dialog],dialog[open]"))
      throw new Error("请先在网站上处理弹窗，等正文可见后重试。");
    return;
  }

  if (
    host === "fcbayern.com" &&
    /\/de\/news\//.test(location.pathname) &&
    root.querySelector(".content-block-markdown")
  ) {
    // The only <article> can be a related story. Keep every markdown section.
    return { root, include: "h1, .content-block-markdown *" };
  }
  if (host === "bild.de" && root.querySelector("article > .article-body")) {
    return {
      root,
      include:
        "article > .document-title, article > .article-body *, article > .float-container figcaption p",
      exclude: ".tts-player-wrapper,.teaser",
    };
  }
  if (
    host === "zdfheute.de" &&
    root.querySelector(':scope > [data-testid="text-module"]')
  ) {
    // The lead precedes the body. Entire carousels of unrelated stories can
    // follow it in the same main, even on a short news story.
    return {
      root,
      include:
        'main > div:has(> :is(h1,h2)):has(~ [data-testid="text-module"]) > :is(h1,h2,p), [data-testid="text-module"] *',
      exclude: '[data-testid="player"],div:has(> form) > h2',
    };
  }
  if (
    host === "zdf.de" &&
    root.querySelector('[data-testid="hero"] [data-testid="short-description"]')
  ) {
    // Only the active show details use leaf divs as paragraphs. Never scan
    // arbitrary divs, hidden tabs, metadata, or the video player.
    return {
      root,
      include: `[data-testid="collection-title"],[data-testid="short-description"],${zdfDetails} > :is(h2,h3,p,div)`,
      extra: `${zdfDetails} > div:not(:has(div,ul,form,button,[role=button]))`,
    };
  }
}
