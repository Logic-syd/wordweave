import { wordCount } from "../../src/lib/learning-density";
import { instagramCaption } from "./instagram";
import { readingSite } from "./reading-sites";
import { MAX_BLOCKS, MAX_CHARACTERS, MAX_PAGE_BATCHES } from "./protocol";
export { MAX_BLOCKS, MAX_CHARACTERS, MAX_PAGE_BATCHES };
const MAX_ARTICLE_BLOCKS = 240;
const MAX_ARTICLE_CHARACTERS = 60000;
export function exceedsRound(count: number, characters: number) {
  return count > MAX_ARTICLE_BLOCKS || characters > MAX_ARTICLE_CHARACTERS;
}
export class ExtractionLimitError extends Error {}
// X renders posts/replies as nested div/span trees, not semantic paragraphs.
// Restrict feed extraction to the post body so names, timestamps and controls
// do not get mistaken for the text the user wants translated.
export const POST_SELECTOR = '[data-testid="tweetText"]';
export const X_ARTICLE_BODY_SELECTOR =
  '[data-testid="twitterArticleRichTextView"],[data-testid="longformRichTextComponent"]';
// X's semantic article renderer has no legacy test IDs or Draft editor.
// Only look for these markers on X detail routes, never on an arbitrary site.
const X_SEMANTIC_BODY = '[data-article-part="body"],.x-article-body';
const X_ARTICLE_TITLE_SELECTOR =
  '[data-testid="twitter-article-title"],[data-article-part="title"]';
const X_ARTICLE_VIEW_SELECTOR = '[data-testid="twitterArticleReadView"]';
const X_PREVIEW =
  '[data-testid="card.wrapper"],[data-testid="twitterArticlePreview"]';
const X_SIDEBAR = '[data-testid="sidebarColumn"]';
const X_DRAFT =
  ".public-DraftEditor-content:is([contenteditable=false],[aria-readonly=true])";
const X_OWNER =
  'article,[role=article],[data-testid="tweet"],[data-testid="cellInnerDiv"]';
const X_ARTICLE_SCOPE = `${X_ARTICLE_BODY_SELECTOR},${X_DRAFT},${X_SEMANTIC_BODY}`;
const X_DRAFT_BLOCK =
  "[data-block=true],.longform-unstyled,.public-DraftStyleDefault-block";
const X_NON_ARTICLE = `${POST_SELECTOR},${X_PREVIEW},${X_SIDEBAR},[role=toolbar],[data-testid="tweetPhoto"],.x-article-code,[data-slot="embedded-tweet-frame"],[data-engagement-action],[data-article-part="byline"],[data-article-part="cover"]`;
const X_PROSE =
  "p,[role=paragraph],blockquote,div.font-article.whitespace-pre-wrap";
const BLOCK_SELECTOR = `p,h1,h2,h3,h4,h5,h6,li,blockquote,${POST_SELECTOR}`;
const RICH_BLOCK_SELECTOR = `${BLOCK_SELECTOR},${X_DRAFT_BLOCK},[data-testid="longform-header"],${X_PROSE},figcaption`;
const ALWAYS_EXCLUDED =
  'nav,[role=navigation],header,footer,aside,[role=complementary],form,button,input,textarea,select,pre,script,style,noscript,[data-testid="markdown-code-block"],[data-testid="User-Name"],[role=textbox]:not([contenteditable=false]):not([aria-readonly=true]),[contenteditable]:not([contenteditable=false]),[hidden],[aria-hidden=true],[inert],[data-wordweave-ui]';
const EXCLUDED = `${ALWAYS_EXCLUDED},[role=button]`;
const INTERACTIVE =
  'input,textarea,select,pre,[data-testid="markdown-code-block"],iframe,video,audio,canvas,details';
const INLINE_WIDGET = "button,[role=button],svg";

export type ExtractedBlock = {
  id: string;
  markdown: string;
  wordOffset?: number;
  element: HTMLElement;
  snapshot: string;
  openingEnd?: ChildNode;
  heading: boolean;
  presentation: "replace" | "parallel";
  useMarkdownSnapshot?: boolean;
};
export type Extraction = {
  title: string;
  sourceUrl: string;
  blocks: ExtractedBlock[];
  characters: number;
  skippedMultilineCode: number;
  scope: "article" | "selection";
  contentType: "web" | "x-post" | "x-article";
  incomplete?: boolean;
  pauseBefore?: boolean;
};

function escapeMarkdown(text: string) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([`*_{}\[\]<>#!|~.+&-])/g, "\\$1");
}

function inlineMarkdown(node: Node, prose?: string[]): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ");
    prose?.push(text);
    return escapeMarkdown(text);
  }
  if (!(node instanceof HTMLElement)) return "";
  if (node.matches(EXCLUDED)) return "";
  if (node.tagName === "BR" || node.tagName === "CODE") prose?.push(" ");
  if (node.tagName === "BR") return " ";
  if (node.tagName === "IMG") {
    const alt = node.getAttribute("alt") ?? "";
    prose?.push(alt);
    return escapeMarkdown(alt);
  }
  if (node.tagName === "CODE") {
    const value = node.textContent ?? "";
    const runs = value.match(/`+/g) ?? [];
    const delimiter = "`".repeat(
      Math.max(0, ...runs.map((run) => run.length)) + 1,
    );
    const pad =
      value.startsWith("`") ||
      value.endsWith("`") ||
      (/^ .* $/.test(value) && !/^ +$/.test(value))
        ? " "
        : "";
    return `${delimiter}${pad}${value}${pad}${delimiter}`;
  }
  const content = Array.from(node.childNodes, (child) =>
    inlineMarkdown(child, prose),
  ).join("");
  if (node.tagName === "A") {
    try {
      const url = new URL(node.getAttribute("href") ?? "", document.baseURI);
      if (["http:", "https:", "mailto:"].includes(url.protocol))
        return `[${content}](<${url.href.replace(/>/g, "%3E").replace(/</g, "%3C")}>)`;
    } catch {
      /* An invalid link remains readable text. */
    }
  }
  if (
    (["STRONG", "B"].includes(node.tagName) ||
      node.style.fontWeight === "bold" ||
      Number(node.style.fontWeight) >= 600) &&
    content.trim()
  )
    return `**${content}**`;
  if (
    (["EM", "I"].includes(node.tagName) || node.style.fontStyle === "italic") &&
    content.trim()
  )
    return `*${content}*`;
  return content;
}

/** X restyles inline links as the user scrolls. Compare what we actually
 * translated (including link destinations and code), ignoring presentation
 * attributes and interactive widget state. Replaced web DOM still uses HTML. */
export function extractionSnapshot(
  element: HTMLElement,
  useMarkdownSnapshot = false,
) {
  return useMarkdownSnapshot
    ? Array.from(element.childNodes, (node) => inlineMarkdown(node))
        .join("")
        .trim()
    : element.innerHTML;
}

// HN puts the first paragraph directly inside .commtext. Stop at the
// first block (including our own translation), leaving later <p>s independent.
function hnOpening(element: HTMLElement, intersects?: (node: Node) => boolean) {
  if (
    element.closest(EXCLUDED) ||
    !element.getClientRects().length ||
    getComputedStyle(element).visibility === "hidden"
  )
    return;
  const nodes: ChildNode[] = [];
  for (const node of element.childNodes) {
    if (node instanceof Element) {
      if (!node.matches("a,b,i,em,strong,s,code,br,span")) break;
      if (
        node.matches(EXCLUDED) ||
        node.querySelector(`${EXCLUDED},${INTERACTIVE},${BLOCK_SELECTOR}`) ||
        !node.getClientRects().length ||
        getComputedStyle(node).visibility === "hidden"
      )
        continue;
      if (node.matches("code") && /[\r\n]/.test(node.textContent ?? "")) return;
    } else if (node.nodeType !== Node.TEXT_NODE) continue;
    nodes.push(node);
  }
  const end = nodes.at(-1);
  if (!end || (intersects && !nodes.some(intersects))) return;
  const text = nodes.map((node) => node.textContent).join("");
  const latin = (text.match(/\p{Script=Latin}/gu) ?? []).length;
  if (latin < 3 || latin <= (text.match(/[\u3400-\u9fff]/g) ?? []).length)
    return;
  const prose: string[] = [];
  const markdown = nodes
    .map((node) => inlineMarkdown(node, prose))
    .join("")
    .trim();
  return { end, markdown, words: wordCount(prose.join("")) };
}

export function blockSnapshot(block: ExtractedBlock) {
  if (block.openingEnd) {
    const current = hnOpening(block.element);
    return current?.end === block.openingEnd ? current.markdown : "";
  }
  return extractionSnapshot(block.element, block.useMarkdownSnapshot);
}

function proseText(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  let text = "";
  while ((node = walker.nextNode())) {
    // candidates() has already checked the block and its ancestors. Only
    // suppress controls inside this paragraph, not a clickable reader shell.
    if (
      !element.contains(node.parentElement?.closest(`${EXCLUDED},svg`) ?? null)
    )
      text += node.textContent ?? "";
  }
  return text.trim();
}

function translated(element: Element) {
  return (
    !!element.querySelector(
      "[data-wordweave-learning],[data-wordweave-toggle]",
    ) || !!element.nextElementSibling?.matches("[data-wordweave-post]")
  );
}

function visible(element: HTMLElement) {
  return (
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden"
  );
}

// On X the paragraph itself may use display:contents. Its text still has
// layout rectangles, while a hidden tree has neither a box nor visible text.
function visibleArticleBlock(element: HTMLElement) {
  if (visible(element)) return true;
  const style = getComputedStyle(element);
  if (style.display !== "contents" || style.visibility !== "visible")
    return false;
  const range = document.createRange();
  range.selectNodeContents(element);
  return Array.from(range.getClientRects()).some(
    (rect) => rect.width && rect.height,
  );
}

// A thread may have another complete article above the requested post.
// Only a post's own timestamp or self-link identifies it, never links in prose.
function currentPermalink(href: string | null) {
  if (!href) return false;
  try {
    const url = new URL(href, location.origin);
    const detail = /\/(status|article)\/(\d+)(?:\/|$)/;
    const id = location.pathname.match(detail);
    const target = url.pathname.match(detail);
    return (
      !!id &&
      url.origin === location.origin &&
      id[1] === target?.[1] &&
      id[2] === target[2]
    );
  } catch {
    return false;
  }
}

function inArticleCard(element: Element) {
  const link = element.closest("[role=link]:not(a)");
  return (
    !!link &&
    (link !== element.closest(X_OWNER) ||
      !currentPermalink(link.getAttribute("data-href")))
  );
}

function focalPost() {
  for (const marker of document.querySelectorAll<HTMLElement>(
    "a[href] > time,article[role=link][data-href]",
  )) {
    const post = marker.closest<HTMLElement>(X_OWNER);
    if (
      !post ||
      marker.closest(
        `${ALWAYS_EXCLUDED},${X_NON_ARTICLE},${X_ARTICLE_SCOPE}`,
      ) ||
      post.parentElement?.closest("article,[role=article]") ||
      inArticleCard(marker) ||
      !currentPermalink(
        marker.closest("a")?.getAttribute("href") ??
          marker.dataset.href ??
          null,
      ) ||
      !visibleArticleBlock(marker)
    )
      continue;
    return post;
  }
}

// X can wrap the entire read-only editor in a clickable div or a group.
// Trust the boundary of the reader, never a button *inside* the prose.
function outsideArticle(root: Element, element: Element) {
  if (
    element.closest(
      `${ALWAYS_EXCLUDED},${X_NON_ARTICLE},${X_ARTICLE_TITLE_SELECTOR}`,
    ) ||
    element.closest(X_OWNER) !== root.closest(X_OWNER) ||
    inArticleCard(element)
  )
    return true;
  const control = element.closest("[role=button],[role=group]");
  if (!control || control === root || !root.contains(control)) return false;
  // X also groups consecutive paragraphs under a neutral layout wrapper.
  // An engagement group or a nested action remains excluded.
  if (
    control.matches("[role=group]") &&
    !control.closest("[role=button]") &&
    (control.matches("div.contents:not([aria-label])") ||
      !control.querySelector(
        "button,[role=button],[data-engagement-action]",
      )) &&
    control.querySelector(X_PROSE)
  )
    return false;
  const body = element.closest(`${X_ARTICLE_SCOPE},${X_DRAFT_BLOCK}`);
  return control === body || !control.contains(body);
}

function hasReadingText(element: HTMLElement) {
  const text = proseText(element);
  const latin = (text.match(/[\p{Script=Latin}]/gu) ?? []).length;
  const chinese = (text.match(/[\u3400-\u9fff]/g) ?? []).length;
  return latin >= 3 && latin > chinese;
}

// Screen-reader labels can have a real layout box and visibility:visible.
// Only reject fully clipped, tiny boxes. A class name or screen position
// alone is not evidence that the reader cannot see the text.
function clippedLabel(element: Element) {
  const style = getComputedStyle(element);
  if (style.clip === "auto" && style.clipPath === "none") return false;
  if (style.overflow !== "hidden" && style.overflow !== "clip") return false;
  const { width, height } = element.getBoundingClientRect();
  if (width > 1 || height > 1) return false;

  if (style.position === "absolute" || style.position === "fixed") {
    const rect = /^rect\((.+)\)$/.exec(style.clip);
    if (rect) {
      const [top, right, bottom, left] = rect[1].split(",").map(parseFloat);
      if (bottom <= top || right <= left) return true;
    }
  }
  const inset = /^inset\(([\d.%px ]+)\)$/.exec(style.clipPath);
  if (!inset) return false;
  const [top, right = top, bottom = top, left = right] = inset[1].split(" ");
  const percent = (s: string) => (s.endsWith("%") ? parseFloat(s) : 0);
  return (
    percent(top) + percent(bottom) >= 100 ||
    percent(left) + percent(right) >= 100
  );
}

function candidates(
  root: Element,
  kind: Extraction["contentType"] = "web",
  selected?: (element: HTMLElement) => boolean,
  extra?: string,
) {
  const selector = selected
    ? `${RICH_BLOCK_SELECTOR},div`
    : kind === "x-article"
      ? RICH_BLOCK_SELECTOR
      : kind === "x-post"
        ? POST_SELECTOR
        : extra
          ? `${BLOCK_SELECTOR},${extra}`
          : BLOCK_SELECTOR;
  // Scope the cache to this scan so a later style change can reveal text.
  const clipped = new Map<Element, boolean>();
  function insideClip(node: Element | null): boolean {
    if (!node) return false;
    const known = clipped.get(node);
    if (known !== undefined) return known;
    const result = clippedLabel(node) || insideClip(node.parentElement);
    clipped.set(node, result);
    return result;
  }
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (element) => {
      if (selected && !selected(element)) return false;
      const excluded =
        kind === "x-article"
          ? outsideArticle(root, element)
          : element.closest(EXCLUDED);
      if (excluded || element.querySelector(INTERACTIVE)) return false;
      // Chromium can report layout rectangles for a closed disclosure's
      // deferred content. Keep its summary, but wait for the user to expand it.
      if (
        kind === "web" &&
        element.closest("details:not([open])") &&
        !element.checkVisibility()
      )
        return false;
      if (
        selected &&
        (element.closest("[role=button],a") ||
          element.querySelector(
            `${ALWAYS_EXCLUDED},${X_NON_ARTICLE},[role=button]`,
          ))
      )
        return false;
      // X needs the complete set to distinguish empty and already translated.
      if (kind === "web" && translated(element)) return false;
      const post = element.closest(POST_SELECTOR);
      if (post && post !== element) return false;
      // Only a single pictograph can stand in for text in an X article.
      if (
        !post &&
        Array.from(element.querySelectorAll("img")).some(
          (img) =>
            kind !== "x-article" ||
            !/^\p{Extended_Pictographic}\uFE0F?$/u.test(img.alt),
        )
      )
        return false;
      if (
        kind === "x-article" &&
        element.querySelector(
          `${X_NON_ARTICLE},[role=link][data-href],article,[role=article]`,
        )
      )
        return false;
      // Only replace leaf blocks. A list item wrapping paragraphs must stay intact.
      if (!post && element.querySelector(selector)) return false;
      if (
        kind === "x-article" ? !visibleArticleBlock(element) : !visible(element)
      )
        return false;
      if (kind === "web" && insideClip(element)) return false;
      // Button labels and SVG titles are UI, not article prose. Their presence
      // must not veto an otherwise complete paragraph or qualify a controls row.
      return hasReadingText(element);
    },
  );
}

function headingLevel(element: HTMLElement) {
  if (element.matches(X_ARTICLE_TITLE_SELECTOR)) return 1;
  const heading = element.closest("h1,h2,h3,h4,h5,h6");
  if (heading) return Number(heading.tagName[1]);
  return element.closest('[data-testid="longform-header"]') ? 2 : 0;
}

// Some semantic readers render paragraphs as repeated bare DIVs. Recognize
// these only inside a marked X body, never from a post, thread or editor.
// One stray DIV still triggers the existing incomplete-coverage warning.
function articleBlocks(root: HTMLElement) {
  const blocks = candidates(root, "x-article");
  if (!root.matches(X_SEMANTIC_BODY) || blocks.some((b) => b.matches(X_PROSE)))
    return blocks;
  const groups = new Map<Element, HTMLElement[]>();
  const paragraphs = candidates(
    root,
    "x-article",
    (el) =>
      el.matches("div:not([role],[tabindex],[data-slot])") &&
      !!el.parentElement?.matches(`${X_SEMANTIC_BODY},div.contents`) &&
      !root.contains(el.closest("section,[role=dialog],[role=status]")),
  );
  for (const paragraph of paragraphs) {
    if (root.contains(paragraph.closest(RICH_BLOCK_SELECTOR))) continue;
    const parent = paragraph.parentElement!;
    const group = groups.get(parent) ?? [];
    group.push(paragraph);
    groups.set(parent, group);
  }
  for (const group of groups.values())
    if (
      group.filter(
        (p) => (p.textContent?.match(/\p{Script=Latin}+/gu)?.length ?? 0) >= 4,
      ).length >= 2
    )
      blocks.push(...group);
  return blocks;
}

/** Verify prose coverage before any provider request; a title alone is not an article. */
function hasUnrecognizedProse(root: HTMLElement, blocks: HTMLElement[]) {
  let missing = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (
      !parent ||
      parent.closest("code,svg") ||
      outsideArticle(root, parent) ||
      blocks.some((block) => block.contains(node)) ||
      !visibleArticleBlock(parent)
    )
      continue;
    const letters = (node.textContent?.match(/[\p{Script=Latin}]/gu) ?? [])
      .length;
    missing += letters;
  }
  // A percentage threshold would hide entire missing paragraphs in a long
  // article. Allow only small non-prose labels, independent of article length.
  return missing > 24;
}

export class XArticleRecognitionError extends Error {
  constructor(
    message: string,
    readonly partial?: Extraction,
  ) {
    super(message);
  }
}

export class XArticleLoading extends XArticleRecognitionError {
  constructor(count: number, regions: number) {
    super(
      count
        ? `X 长文中检测到 ${count} 个可见段落，但没能识别出可翻译的英语或德语正文。请检查页面是否显示原文。`
        : `已识别 X 长文，未找到可见的正文段落。检测到 ${regions} 个正文区域。可以选中原文后单独翻译。`,
    );
  }
}

export class XAlreadyTranslated extends Error {
  constructor() {
    super(
      "页面上已有语境译文。如果看不到译文，请只启用一个版本的语境，再刷新当前网页。",
    );
  }
}

function visibleReaderParts(selector: string, post?: HTMLElement) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
    (part) =>
      (!post || part.closest(X_OWNER) === post) &&
      !inArticleCard(part) &&
      !part.closest(`${ALWAYS_EXCLUDED},${X_NON_ARTICLE}`) &&
      visibleArticleBlock(part),
  );
}

function outermost(parts: HTMLElement[]) {
  return parts.filter(
    (part) => !parts.some((other) => other !== part && other.contains(part)),
  );
}

function belongsToReader(view: HTMLElement, part: HTMLElement) {
  // X sometimes mounts the body beside the reader. A shared column alone
  // cannot establish ownership, since it also contains all the replies.
  if (view.closest(X_OWNER) !== part.closest(X_OWNER)) return false;
  return view.contains(part) || view.parentElement === part.parentElement;
}

// Some X status layouts keep the article title but omit the body marker.
// Only inspect the title's own contents branch inside a post. The surrounding
// virtual list item also owns author controls, prompts and unrelated sections.
function unmarkedArticleBody(title: HTMLElement) {
  const post = title.closest(X_OWNER);
  if (
    !post?.closest("[data-navigation-stop]") ||
    !title.matches('[data-article-part="title"],h1')
  )
    return;
  // A title can be wrapped separately. Stop at the owning post even if the
  // entire virtual list is itself display:contents. Ignore stale hidden bodies.
  for (
    let branch = title.parentElement;
    branch && branch !== post;
    branch = branch.parentElement
  ) {
    if (!branch.matches("div.contents")) continue;
    if (
      Array.from(branch.querySelectorAll<HTMLElement>(X_ARTICLE_SCOPE)).some(
        (part) =>
          part.closest(X_OWNER) === post &&
          !inArticleCard(part) &&
          visibleArticleBlock(part),
      )
    )
      return;
    const blocks = candidates(branch, "x-article").filter(
      (block) => block !== title,
    );
    if (
      blocks.some(
        (block) =>
          !(
            title.compareDocumentPosition(block) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ) ||
          branch.contains(block.closest("section,[role=dialog],[role=status]")),
      )
    )
      return;
    if (blocks.filter((block) => block.matches(X_PROSE)).length >= 2)
      return branch;
  }
}

export function extractPage(
  scope: "article" | "selection",
  selection = window.getSelection(),
): Extraction {
  if (!["http:", "https:"].includes(location.protocol))
    throw new Error("请在普通 HTTP 或 HTTPS 文章网页上使用语境。");
  if (!document.body) throw new Error("网页正在重新加载，请等正文显示后再试。");
  let elements: HTMLElement[];
  let incomplete = false;
  let contentType: Extraction["contentType"] = "web";
  const caption = instagramCaption(scope, selection);
  const site = readingSite();
  const xPage = /(^|\.)(x|twitter)\.com$/i.test(location.hostname);
  const detailPage =
    xPage && /\/(?:status|article)\/\d+/.test(location.pathname);
  if (
    scope === "article" &&
    location.hostname === "docs.google.com" &&
    location.pathname.startsWith("/spreadsheets/") &&
    document.querySelector(
      ".waffle-grid-container canvas, .grid-container canvas, [role=grid] canvas",
    )
  ) {
    throw new Error(
      "Google 表格用画布显示单元格，语境暂时无法直接读取。未发送表格内容。",
    );
  }
  // X keeps old views in the DOM and uses article titles in timeline cards.
  // Only a visible reader can take precedence over the current feed.
  const focal = detailPage ? focalPost() : undefined;
  const views = visibleReaderParts(X_ARTICLE_VIEW_SELECTOR, focal);
  const visibleTitles = visibleReaderParts(
    X_ARTICLE_TITLE_SELECTOR,
    focal,
  ).filter((title) =>
    views.length
      ? views.some((view) => belongsToReader(view, title))
      : !title.closest("a,[role=button]"),
  );
  if (detailPage && !views.length && !visibleTitles.length) {
    // The top virtual row can lack both the permalink and the title marker.
    // Never use headings from the surrounding timeline or replies.
    const headings = visibleReaderParts(
      focal
        ? "h1"
        : 'main li[data-index="0"] [data-navigation-stop] article h1',
      focal,
    );
    if (headings.length === 1 && unmarkedArticleBody(headings[0]))
      visibleTitles.push(headings[0]);
  }
  // Only the focal article is eligible. A reply can include its own full
  // article card below the title, even when the main body is still loading.
  const titles =
    detailPage && !views.length ? visibleTitles.slice(0, 1) : visibleTitles;
  const bodySelector = detailPage
    ? `${X_ARTICLE_BODY_SELECTOR},${X_SEMANTIC_BODY}`
    : X_ARTICLE_BODY_SELECTOR;
  const available = visibleReaderParts(
    views.length ? `${bodySelector},${X_DRAFT}` : bodySelector,
    focal,
  );
  const bodies = available.filter((body) =>
    views.length
      ? views.some((view) => belongsToReader(view, body))
      : detailPage
        ? !titles.length ||
          titles.some(
            (title) => title.closest(X_OWNER) === body.closest(X_OWNER),
          )
        : !body.closest("a,[role=link],[role=button]"),
  );
  const roots = outermost(bodies);
  // Some readers expose Draft or semantic paragraphs directly under the
  // reader. Never widen this fallback to the entire tweet or its replies.
  for (const view of views) {
    if (roots.some((root) => belongsToReader(view, root))) continue;
    // The title and read-only body can live in separately wrapped branches.
    // Only pair a unique body with a known post, never with an entire column.
    const owner = view.closest(X_OWNER);
    const alternatives =
      owner && views.length === 1
        ? outermost(
            available.filter(
              (body) =>
                body.closest(X_OWNER) === owner &&
                !body.closest("a,[role=link]") &&
                !body.contains(view),
            ),
          )
        : [];
    roots.push(alternatives.length === 1 ? alternatives[0] : view);
  }
  const postsPresent = !!document.querySelector(POST_SELECTOR);
  if (caption) {
    elements = !translated(caption) && hasReadingText(caption) ? [caption] : [];
  } else if (roots.length || (titles.length && (!postsPresent || detailPage))) {
    contentType = "x-article";
    // On a status page a title and read-only Draft body can arrive before
    // the reader wrappers. Never borrow a Draft editor from a reply.
    if (!roots.length && detailPage) {
      const owner = `${X_OWNER},[data-testid="primaryColumn"]`;
      const story = titles[0].closest(owner);
      if (story)
        roots.push(
          ...visibleReaderParts(X_DRAFT).filter(
            (draft) =>
              draft.closest(owner) === story && !draft.closest(POST_SELECTOR),
          ),
        );
      if (!roots.length) {
        const branch = unmarkedArticleBody(titles[0]);
        if (branch) roots.push(branch);
      }
    }
    const recognized = roots.flatMap((root) => {
      const all = articleBlocks(root);
      if (scope === "article" && hasUnrecognizedProse(root, all))
        incomplete = true;
      return all;
    });
    const prose = recognized.filter((element) => !translated(element));
    if (
      scope === "article" &&
      !prose.some(
        (element) => !headingLevel(element) && !element.matches("figcaption"),
      )
    ) {
      if (
        recognized.some(
          (element) =>
            !headingLevel(element) &&
            !element.matches("figcaption") &&
            translated(element),
        )
      )
        throw new XAlreadyTranslated();
      if (incomplete)
        throw new XArticleRecognitionError(
          "X 长文正文识别不完整，未发送正文。可以选中原文后单独翻译。",
        );
      // Count visible leaf blocks before the normal filters. Never include
      // text, page identifiers or post contents in a diagnostic.
      const count = roots.flatMap((root) =>
        Array.from(
          root.querySelectorAll<HTMLElement>(RICH_BLOCK_SELECTOR),
        ).filter(
          (block) =>
            !block.querySelector(RICH_BLOCK_SELECTOR) &&
            !headingLevel(block) &&
            !block.closest(
              `${X_NON_ARTICLE},${X_ARTICLE_TITLE_SELECTOR},${ALWAYS_EXCLUDED}`,
            ) &&
            visibleArticleBlock(block),
        ),
      ).length;
      throw new XArticleLoading(count, outermost(available).length);
    }
    elements = [
      ...new Set([...titles.filter((title) => !translated(title)), ...prose]),
    ].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  } else if (xPage || postsPresent) {
    contentType = "x-post";
    const posts = candidates(document.body, "x-post").filter(
      (post) => !post.closest(X_SIDEBAR),
    );
    elements = posts.filter((post) => !translated(post));
    if (scope === "article" && posts.length && !elements.length)
      throw new XAlreadyTranslated();
  } else if (site && scope === "article") {
    elements = candidates(site.root, "web", undefined, site.extra).filter(
      (element) =>
        element.matches(site.include) &&
        !(site.exclude && element.closest(site.exclude)) &&
        !element.closest("dialog,[role=dialog],[role=alertdialog]"),
    );
  } else {
    const roots = Array.from(
      document.querySelectorAll("article,main,[role=main]"),
    );
    const scored = roots
      .map((root) => ({ elements: candidates(root) }))
      .map((entry) => ({
        ...entry,
        score: entry.elements.reduce(
          (sum, node) => sum + (node.textContent?.length ?? 0),
          0,
        ),
      }))
      .sort((a, b) => b.score - a.score);
    elements =
      scope === "selection"
        ? candidates(document.body, "web", undefined, site?.extra)
        : scored[0]?.elements.length
          ? scored[0].elements
          : candidates(document.body);
  }
  let intersects: ((node: Node) => boolean) | undefined;
  if (scope === "selection") {
    if (!selection || selection.isCollapsed || !selection.rangeCount)
      throw new Error(
        "请先选中一些英语或德语正文，再从插件选择「翻译选中段落」。",
      );
    const ranges = Array.from({ length: selection.rangeCount }, (_, i) =>
      selection.getRangeAt(i).cloneRange(),
    );
    intersects = (node) => ranges.some((range) => range.intersectsNode(node));
    elements = elements.filter(intersects);
    // When the site changes its body markup, the user can still translate
    // deliberately selected leaf paragraphs in the post that owns the title.
    // Never use this wider selector for a full-page request or a whole column.
    if (!elements.length && detailPage && contentType === "x-article") {
      const owner =
        (titles[0] ?? views[0])?.closest(X_OWNER) ??
        (roots.length === 1 ? roots[0] : null);
      if (owner)
        elements = candidates(owner, "x-article", intersects).filter(
          (element) => !translated(element),
        );
    }
  }
  const hnItem =
    location.hostname === "news.ycombinator.com" &&
    location.pathname === "/item";
  const openings = new Map<
    HTMLElement,
    NonNullable<ReturnType<typeof hnOpening>>
  >();
  if (hnItem) {
    for (const comment of document.querySelectorAll<HTMLElement>(".commtext")) {
      const opening = hnOpening(comment, intersects);
      if (!opening) continue;
      const next = opening.end.nextSibling;
      if (next instanceof Element && next.matches("[data-wordweave-post]"))
        continue;
      openings.set(comment, opening);
    }
    elements = [...new Set([...elements, ...openings.keys()])].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  }
  if (!elements.length)
    throw new Error(
      "没有找到尚未翻译的英语或德语正文。请等帖子加载出来，或选中原文后重试；输入框和代码块会保持原样。",
    );
  const safeElements = elements.filter(
    (element) =>
      openings.has(element) ||
      !Array.from(element.querySelectorAll("code")).some((code) =>
        /[\r\n]/.test(code.textContent ?? ""),
      ),
  );
  const skippedMultilineCode = elements.length - safeElements.length;
  if (!safeElements.length)
    throw new Error(
      "这些段落包含多行行内代码，为保持代码原样已跳过。请选取其他正文段落。 ",
    );
  // Assign positions before the reader chooses a viewport. Gather only
  // visible prose during serialization, never link targets or inline code.
  let offset = 0;
  const blocks = safeElements
    .map((element, index) => {
      const opening = openings.get(element);
      const prose: string[] = [];
      const content =
        opening?.markdown ??
        Array.from(element.childNodes, (node) => inlineMarkdown(node, prose))
          .join("")
          .trim();
      const wordOffset = offset;
      offset += opening?.words ?? wordCount(prose.join(""));
      if (opening)
        return {
          id: `b${index}`,
          markdown: content,
          wordOffset,
          element,
          openingEnd: opening.end,
          snapshot: opening.markdown,
          heading: false,
          presentation: "parallel" as const,
        };
      const level = headingLevel(element);
      const heading = level ? `${"#".repeat(level)} ` : "";
      const useMarkdownSnapshot =
        contentType === "x-article" ||
        element === caption ||
        !!element.querySelector(INLINE_WIDGET);
      return {
        id: `b${index}`,
        markdown: heading + content,
        wordOffset,
        element,
        snapshot: useMarkdownSnapshot ? content : element.innerHTML,
        heading: !!level,
        presentation:
          contentType === "web" && !useMarkdownSnapshot
            ? ("replace" as const)
            : ("parallel" as const),
        useMarkdownSnapshot,
      };
    })
    .filter((block) => block.markdown.trim());
  const characters = blocks.reduce(
    (sum, block) => sum + block.markdown.length,
    0,
  );
  // Only an explicit whole-page request can span multiple jobs. A feed or
  // selection must never silently expand to send more content than before.
  if (scope === "selection" || contentType === "x-post") {
    if (blocks.length > MAX_BLOCKS || characters > MAX_CHARACTERS)
      throw new ExtractionLimitError(
        `找到 ${blocks.length} 段、${characters.toLocaleString()} 个字符。选区和帖子每次最多 80 段 / 20,000 字符。请选中较短的一节，正文没有被截断。`,
      );
  } else if (
    contentType === "x-article" &&
    exceedsRound(blocks.length, characters)
  ) {
    throw new ExtractionLimitError(
      `找到 ${blocks.length} 段、${characters.toLocaleString()} 个字符。X 长文每次最多 240 段 / 60,000 字符。请分节选中翻译，正文没有被截断。`,
    );
  }
  const extraction: Extraction = {
    title: (document.title.trim() || "网页学习文章").slice(0, 120),
    sourceUrl: location.href,
    blocks,
    characters,
    skippedMultilineCode,
    scope,
    contentType,
  };
  if (incomplete) {
    // Keep the initial request fail-closed. A separate trusted click may
    // authorize exactly the recognized snapshot, never the missing text.
    const body = blocks.filter((block) => !block.heading);
    throw new XArticleRecognitionError(
      "X 长文正文识别不完整，尚未发送。可以只翻译已识别的段落，其余内容保留原文。",
      body.length ? { ...extraction, incomplete: true } : undefined,
    );
  }
  return extraction;
}

/** Split only between intact DOM blocks. Validate all batches before dispatch. */
export function splitExtraction(
  extraction: Extraction,
  roundBlocks = 0,
  roundCharacters = 0,
): Extraction[] {
  const batches: Extraction[] = [];
  let blocks: ExtractedBlock[] = [],
    characters = 0;
  const flush = () => {
    if (!blocks.length) return;
    if (batches.length === MAX_PAGE_BATCHES)
      throw new ExtractionLimitError(
        `这页需要超过 ${MAX_PAGE_BATCHES} 批翻译。请分节选中翻译，正文没有被截断。`,
      );
    const batch = { ...extraction, blocks, characters };
    if (
      exceedsRound(roundBlocks + blocks.length, roundCharacters + characters)
    ) {
      batch.pauseBefore = true;
      roundBlocks = roundCharacters = 0;
    }
    roundBlocks += blocks.length;
    roundCharacters += characters;
    batches.push(batch);
    blocks = [];
    characters = 0;
  };
  for (const [index, block] of extraction.blocks.entries()) {
    if (block.markdown.length > MAX_CHARACTERS)
      throw new ExtractionLimitError(
        `第 ${index + 1} 段单独超过 20,000 个字符。为保留链接和代码，本次未发送正文。请选中其他完整段落翻译。`,
      );
    if (
      blocks.length >= MAX_BLOCKS ||
      characters + block.markdown.length > MAX_CHARACTERS
    )
      flush();
    blocks.push(block);
    characters += block.markdown.length;
  }
  flush();
  return batches;
}
