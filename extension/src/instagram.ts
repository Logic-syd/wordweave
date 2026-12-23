const postPath = /^\/(?:([a-z0-9._]+)\/)?p\/([\w-]+)\/?$/i;
const unavailable =
  "暂未找到可见的 Instagram 帖子说明。请关闭弹窗，打开单条图文帖子，等正文显示后重试。";

// A short /p/id permalink lacks the author. Public pages also identify the
// post by URL in the head. Never read a caption from metadata or scripts.
function postAuthor() {
  const route = location.pathname.match(postPath);
  if (!route) return;
  let author = route[1]?.toLowerCase();
  const urls = [
    document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href,
    document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content,
  ];
  if (!urls.some(Boolean)) return;
  for (const href of urls) {
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return;
    }
    const ref = url.pathname.match(postPath);
    if (
      !/^(www\.)?instagram\.com$/i.test(url.hostname) ||
      ref?.[2] !== route[2]
    )
      return;
    const name = ref[1]?.toLowerCase();
    if (name && author && name !== author) return;
    author ??= name;
  }
  return author;
}

/** Never fall back to generic headings on a login screen, profile or inbox. */
export function instagramCaption(
  scope: "article" | "selection",
  selection: Selection | null,
): HTMLElement | null {
  if (!/(^|\.)instagram\.com$/i.test(location.hostname)) return null;
  const author = postAuthor();
  if (!author) throw new Error(unavailable);
  if (
    Array.from(
      document.querySelectorAll("dialog[open],[aria-modal=true]"),
    ).some((el) =>
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
    )
  )
    throw new Error(unavailable);
  // The caption follows the author and an unlinked timestamp. Comment
  // timestamps sit inside permalinks to /p/id/c/comment-id/ instead.
  const matches = Array.from(
    document.querySelectorAll<HTMLElement>(
      'main span[dir="auto"] > div > div:has(> span > time[datetime]) + span',
    ),
  ).filter((caption) => {
    const profile =
      caption.previousElementSibling?.querySelector<HTMLAnchorElement>(
        ":scope > a[href]",
      );
    return (
      profile?.origin === location.origin &&
      profile.pathname.toLowerCase() === `/${author}/` &&
      !caption.closest(
        'dialog,[role="dialog"],[role="alertdialog"],[role="textbox"],[contenteditable],form,nav,header,aside,footer,li,a,button,[role="button"],[hidden],[inert],[aria-hidden="true"]',
      ) &&
      !caption.querySelector(
        "form,button,textarea,[contenteditable],[role=textbox]",
      ) &&
      caption.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      }) &&
      !Array.from(caption.querySelectorAll("*")).some(
        (el) =>
          el.textContent?.trim() &&
          !el.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) &&
          getComputedStyle(el).display !== "contents",
      )
    );
  });
  if (matches.length !== 1) throw new Error(unavailable);
  const [caption] = matches;
  if (
    scope === "selection" &&
    (!selection ||
      selection.isCollapsed ||
      !selection.rangeCount ||
      !selection.getRangeAt(0).intersectsNode(caption))
  )
    throw new Error("请选中 Instagram 帖子说明中的正文后再试。");
  return caption;
}
