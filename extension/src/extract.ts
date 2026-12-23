export const MAX_BLOCKS = 80;
export const MAX_CHARACTERS = 20000;
const MAX_ARTICLE_BLOCKS = 240;
const MAX_ARTICLE_CHARACTERS = 60000;
// X renders posts/replies as nested div/span trees, not semantic paragraphs.
// Restrict feed extraction to the post body so names, timestamps and controls
// do not get mistaken for the text the user wants translated.
export const POST_SELECTOR = '[data-testid="tweetText"]';
export const X_ARTICLE_BODY_SELECTOR =
  '[data-testid="twitterArticleRichTextView"],[data-testid="longformRichTextComponent"]';
const X_ARTICLE_TITLE_SELECTOR =
  '[data-testid="twitter-article-title"],[data-article-part="title"]';
const X_ARTICLE_VIEW_SELECTOR = '[data-testid="twitterArticleReadView"]';
const BLOCK_SELECTOR = `p,h1,h2,h3,h4,h5,h6,li,blockquote,${POST_SELECTOR}`;
const RICH_BLOCK_SELECTOR = `${BLOCK_SELECTOR},[data-block=true],.longform-unstyled,.public-DraftStyleDefault-block,[data-testid="longform-header"]`;
const EXCLUDED =
  'nav,[role=navigation],header,footer,aside,[role=complementary],form,button,[role=button],input,textarea,select,pre,script,style,noscript,[data-testid="markdown-code-block"],[data-testid="User-Name"],[role=textbox]:not([contenteditable=false]):not([aria-readonly=true]),[contenteditable]:not([contenteditable=false]),[hidden],[aria-hidden=true],[inert],[data-wordweave-ui]';
const INTERACTIVE =
  'input,textarea,select,pre,[data-testid="markdown-code-block"],iframe,video,audio,canvas,details';
const INLINE_WIDGET = "button,[role=button],svg";

export type ExtractedBlock = {
  id: string;
  markdown: string;
  element: HTMLElement;
  snapshot: string;
  openingEnd?: ChildNode;
  heading: boolean;
  presentation: "replace" | "parallel";
  preserveInlineWidgets?: boolean;
};
export type Extraction = {
  title: string;
  sourceUrl: string;
  blocks: ExtractedBlock[];
  characters: number;
  skippedMultilineCode: number;
  scope: "article" | "selection";
  contentType: "web" | "x-post" | "x-article";
};

function escapeMarkdown(text: string) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([`*_{}\[\]<>#!|~.+&-])/g, "\\$1");
}

function inlineMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE)
    return escapeMarkdown((node.textContent ?? "").replace(/\s+/g, " "));
  if (!(node instanceof HTMLElement)) return "";
  if (node.matches(EXCLUDED)) return "";
  if (node.tagName === "BR") return " ";
  if (node.tagName === "IMG")
    return escapeMarkdown(node.getAttribute("alt") ?? "");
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
  const content = Array.from(node.childNodes, inlineMarkdown).join("");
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

/** Ordinary prose can contain stock/annotation controls. Compare its source
 * Markdown, ignoring control-state changes, while preserving all native nodes. */
export function extractionSnapshot(
  element: HTMLElement,
  preserveInlineWidgets = false,
) {
  return preserveInlineWidgets
    ? Array.from(element.childNodes, inlineMarkdown).join("").trim()
    : element.innerHTML;
}

// HN puts the first paragraph directly inside .commtext. Stop at the
// first block (including our own translation), leaving later <p>s independent.
function hnOpening(
  element: HTMLElement,
  intersects?: (node: Node) => boolean,
) {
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
      if (node.matches("code") && /[\r\n]/.test(node.textContent ?? ""))
        return;
    } else if (node.nodeType !== Node.TEXT_NODE) continue;
    nodes.push(node);
  }
  const end = nodes.at(-1);
  if (!end || (intersects && !nodes.some(intersects))) return;
  const text = nodes.map((node) => node.textContent).join("");
  const latin = (text.match(/\p{Script=Latin}/gu) ?? []).length;
  if (latin < 3 || latin <= (text.match(/[\u3400-\u9fff]/g) ?? []).length)
    return;
  return { end, markdown: nodes.map(inlineMarkdown).join("").trim() };
}

export function blockSnapshot(block: ExtractedBlock) {
  if (block.openingEnd) {
    const current = hnOpening(block.element);
    return current?.end === block.openingEnd ? current.markdown : "";
  }
  return extractionSnapshot(block.element, block.preserveInlineWidgets);
}

function proseText(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  let text = "";
  while ((node = walker.nextNode())) {
    if (!node.parentElement?.closest(`${EXCLUDED},svg`))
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
  selector = BLOCK_SELECTOR,
  includeTranslated = false,
) {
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
      if (element.closest(EXCLUDED) || element.querySelector(INTERACTIVE))
        return false;
      if (!includeTranslated && translated(element)) return false;
      const post = element.closest(POST_SELECTOR);
      if (post && post !== element) return false;
      // An emoji image is part of a post's text; a photo/card is not prose.
      if (element.querySelector("img") && !post) return false;
      // Only replace leaf blocks. A list item wrapping paragraphs must stay intact.
      if (!post && element.querySelector(selector)) return false;
      if (
        element.getClientRects().length === 0 ||
        getComputedStyle(element).visibility === "hidden"
      )
        return false;
      if (selector === BLOCK_SELECTOR && insideClip(element)) return false;
      // Button labels and SVG titles are UI, not article prose. Their presence
      // must not veto an otherwise complete paragraph or qualify a controls row.
      const text = proseText(element);
      const english = (text.match(/[\p{Script=Latin}]/gu) ?? []).length;
      const chinese = (text.match(/[\u3400-\u9fff]/g) ?? []).length;
      return english >= 3 && english > chinese;
    },
  );
}

function headingLevel(element: HTMLElement) {
  if (element.matches(X_ARTICLE_TITLE_SELECTOR)) return 1;
  const heading = element.closest("h1,h2,h3,h4,h5,h6");
  if (heading) return Number(heading.tagName[1]);
  return element.closest('[data-testid="longform-header"]') ? 2 : 0;
}

/** Verify prose coverage before any provider request; a title alone is not an article. */
function assertRichTextCoverage(root: HTMLElement, blocks: HTMLElement[]) {
  let missing = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (
      !parent ||
      parent.closest(`${EXCLUDED},code,[role=button]`) ||
      !parent.getClientRects().length ||
      getComputedStyle(parent).visibility === "hidden"
    )
      continue;
    const letters = (node.textContent?.match(/[a-zA-Z]/g) ?? []).length;
    if (!blocks.some((block) => block.contains(node))) missing += letters;
  }
  // A percentage threshold would hide entire missing paragraphs in a long
  // article. Allow only small non-prose labels, independent of article length.
  if (missing > 24)
    throw new Error(
      "X 长文正文识别不完整，已停止翻译。请等页面加载后重试；若仍失败，请反馈页面链接。",
    );
}

export function extractPage(
  scope: "article" | "selection",
  selection = window.getSelection(),
): Extraction {
  if (!["http:", "https:"].includes(location.protocol))
    throw new Error("请在普通 HTTP 或 HTTPS 文章网页上使用语境。");
  let elements: HTMLElement[];
  let contentType: Extraction["contentType"] = "web";
  const xPage = /(^|\.)(x|twitter)\.com$/i.test(location.hostname);
  const articleScope = `${X_ARTICLE_BODY_SELECTOR},${X_ARTICLE_VIEW_SELECTOR} .public-DraftEditor-content[contenteditable=false]`;
  const roots = Array.from(
    document.querySelectorAll<HTMLElement>(articleScope),
  ).filter(
    (root) =>
      !root.parentElement?.closest(articleScope) &&
      !root.closest(EXCLUDED) &&
      root.getClientRects().length > 0,
  );
  const articlePresent = !!document.querySelector(
    `${articleScope},${X_ARTICLE_VIEW_SELECTOR},${X_ARTICLE_TITLE_SELECTOR}`,
  );
  const postsPresent = !!document.querySelector(POST_SELECTOR);
  if (articlePresent) {
    contentType = "x-article";
    const prose = roots.flatMap((root) => {
      const all = candidates(root, RICH_BLOCK_SELECTOR, true);
      if (scope === "article") assertRichTextCoverage(root, all);
      return all.filter((element) => !translated(element));
    });
    const titles = Array.from(
      document.querySelectorAll<HTMLElement>(X_ARTICLE_TITLE_SELECTOR),
    ).filter(
      (title) =>
        !title.closest(EXCLUDED) &&
        title.getClientRects().length > 0 &&
        !translated(title),
    );
    elements = [...new Set([...titles, ...prose])].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    if (scope === "article" && !prose.some((element) => !headingLevel(element)))
      throw new Error(
        "没有找到尚未翻译的 X 长文正文。请等正文加载出来后重试；界面标题不会被当作文章翻译。",
      );
  } else if (xPage || postsPresent) {
    contentType = "x-post";
    elements = candidates(document.body, POST_SELECTOR);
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
        ? candidates(document.body)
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
  }
  const hnItem =
    location.hostname === "news.ycombinator.com" &&
    location.pathname === "/item";
  const openings = new Map<HTMLElement, { end: ChildNode; markdown: string }>();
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
  const blocks = safeElements
    .map((element, index) => {
      const opening = openings.get(element);
      if (opening)
        return {
          id: `b${index}`,
          markdown: opening.markdown,
          element,
          openingEnd: opening.end,
          snapshot: opening.markdown,
          heading: false,
          presentation: "parallel" as const,
        };
      const content = Array.from(element.childNodes, inlineMarkdown)
        .join("")
        .trim();
      const level = headingLevel(element);
      const heading = level ? `${"#".repeat(level)} ` : "";
      const preserveInlineWidgets = !!element.querySelector(INLINE_WIDGET);
      return {
        id: `b${index}`,
        markdown: heading + content,
        element,
        snapshot: extractionSnapshot(element, preserveInlineWidgets),
        heading: !!level,
        presentation:
          contentType === "web" && !preserveInlineWidgets
            ? ("replace" as const)
            : ("parallel" as const),
        preserveInlineWidgets,
      };
    })
    .filter((block) => block.markdown.trim());
  const characters = blocks.reduce(
    (sum, block) => sum + block.markdown.length,
    0,
  );
  const longArticle =
    (contentType === "x-article" || hnItem) && scope === "article";
  const maxBlocks = longArticle ? MAX_ARTICLE_BLOCKS : MAX_BLOCKS;
  const maxCharacters = longArticle ? MAX_ARTICLE_CHARACTERS : MAX_CHARACTERS;
  if (blocks.length > maxBlocks || characters > maxCharacters)
    throw new Error(
      `找到 ${blocks.length} 段、${characters.toLocaleString()} 个字符，超过单次 ${maxBlocks} 段 / ${maxCharacters.toLocaleString()} 字符上限。请选中较短的一节后再试，正文没有被截断。`,
    );
  return {
    title: (document.title.trim() || "网页学习文章").slice(0, 120),
    sourceUrl: location.href,
    blocks,
    characters,
    skippedMultilineCode,
    scope,
    contentType,
  };
}

/** Provider limits stay unchanged. Long discussions and X articles are sent in ordered batches. */
export function splitExtraction(extraction: Extraction): Extraction[] {
  const batches: Extraction[] = [];
  let blocks: ExtractedBlock[] = [],
    characters = 0;
  const flush = () => {
    if (blocks.length) batches.push({ ...extraction, blocks, characters });
    blocks = [];
    characters = 0;
  };
  for (const block of extraction.blocks) {
    if (block.markdown.length > MAX_CHARACTERS)
      throw new Error(
        "一个段落超过 20,000 字符，请选取较短正文。正文没有被截断。",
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
