import { unified } from "unified";
import remarkParse from "remark-parse";
import type { RootContent, PhrasingContent } from "mdast";
import type { OccurrenceView } from "../../src/lib/types";
import { DEFAULT_APPEARANCE, themeById, type ThemeId } from "./appearance";
import { highlightKey } from "./notebook-shared";
import { preservePosition } from "./reading-position";
import { POST_SELECTOR, blockSnapshot, type ExtractedBlock } from "./extract";
import {
  DEFAULT_REPEAT,
  type ArticleDetail,
  type GlossMode,
  type RepeatMode,
} from "./protocol";

type Paragraph = NonNullable<ArticleDetail["version"]>["paragraphs"][number];
type SavedSegment = Paragraph["segments"][number] & { occurrenceId?: string };
type DomRecord = {
  block: ExtractedBlock;
  original: DocumentFragment;
  translated: DocumentFragment;
  showing: "learning" | "original";
  currentSnapshot: string;
  learningNode: HTMLElement;
  toggle: HTMLButtonElement;
  postHost?: HTMLElement;
  observer?: MutationObserver;
  reattaching?: boolean;
};
type InlineTerm = {
  source: HTMLElement;
  first: boolean;
  node: HTMLElement;
  occurrence: OccurrenceView;
  wrapper: HTMLElement;
  paint: HTMLElement;
  translated: Text;
  retained: boolean;
  sense: string;
};

// A model's guessed lemma cannot combine unrelated words. Allow only the
// dictionary-attested form on the card, otherwise keep the actual spelling.
function readingSense(occurrence: OccurrenceView) {
  const language = occurrence.word.language;
  const form = (
    occurrence.verifiedLemma ||
    occurrence.form ||
    occurrence.vocabularyId
  )
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ");
  return JSON.stringify([
    language,
    language === "de" ? form : form.toLowerCase(),
    occurrence.meaning
      .normalize("NFKC")
      .trim()
      .replace(/\s+/gu, " ")
      .toLowerCase(),
  ]);
}

const parser = unified().use(remarkParse);
// Text lives on the site's background, which may be different from the UI's
// color scheme. Mix the theme with the surrounding text instead of assuming
// either a light or a dark page.
const textStyle = `
:host{font:inherit!important;color:inherit!important}
:host([hidden]){display:none!important}
a{color:inherit;text-decoration:underline;text-underline-offset:.16em}
code{font-family:ui-monospace,monospace;font-size:.88em;background:color-mix(in srgb,currentColor 8%,transparent);padding:.08em .2em;border-radius:3px}
.term{display:inline}
button{all:unset;font:inherit;cursor:pointer;color:inherit;border-bottom:1px dashed color-mix(in srgb,var(--ww-reading-accent) 80%,currentColor);border-radius:2px}
button:hover{background:color-mix(in srgb,var(--ww-reading-accent) 20%,transparent)}
button:focus-visible,a:focus-visible{outline:2px solid color-mix(in srgb,currentColor 45%,var(--ww-reading-accent));outline-offset:3px}
.gloss,button.term-toggle{color:color-mix(in srgb,currentColor 70%,var(--ww-reading-accent));opacity:.82}
.gloss{font-size:.88em;font-weight:400}
button.term-toggle{display:inline-block;font-size:clamp(11px,.76em,14px);line-height:1.8;font-weight:500;margin-left:8px;border:0;padding:0 4px}
button.term-toggle:is(:hover,:focus-visible){opacity:1;color:inherit}
`;

function element<K extends keyof HTMLElementTagNameMap>(
  name: K,
  text?: string,
) {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  return node;
}

/** No HTML strings from the model are ever interpreted as markup. */
function markdownFragment(
  markdown: string,
  terms: Map<string, () => Node>,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const markers = Array.from(terms.keys());
  function appendText(parent: Node, text: string) {
    let remaining = text;
    while (remaining) {
      const next = markers
        .map((marker) => ({ marker, index: remaining.indexOf(marker) }))
        .filter((entry) => entry.index >= 0)
        .sort((a, b) => a.index - b.index)[0];
      if (!next) {
        parent.appendChild(document.createTextNode(remaining));
        break;
      }
      parent.appendChild(
        document.createTextNode(remaining.slice(0, next.index)),
      );
      parent.appendChild(terms.get(next.marker)!());
      remaining = remaining.slice(next.index + next.marker.length);
    }
  }
  function append(parent: Node, node: RootContent | PhrasingContent) {
    if (node.type === "text") {
      appendText(parent, node.value);
      return;
    }
    if (node.type === "html") {
      parent.appendChild(document.createTextNode(node.value));
      return;
    }
    if (node.type === "inlineCode" || node.type === "code") {
      parent.appendChild(element("code", node.value));
      return;
    }
    if (node.type === "break") {
      parent.appendChild(element("br"));
      return;
    }
    if (node.type === "image") {
      parent.appendChild(document.createTextNode(node.alt ?? ""));
      return;
    }
    let target = parent;
    if (
      node.type === "strong" ||
      node.type === "emphasis" ||
      node.type === "delete"
    ) {
      const wrapper = element(
        node.type === "strong"
          ? "strong"
          : node.type === "emphasis"
            ? "em"
            : "s",
      );
      parent.appendChild(wrapper);
      target = wrapper;
    } else if (node.type === "link") {
      try {
        const url = new URL(node.url, document.baseURI);
        if (["http:", "https:", "mailto:"].includes(url.protocol)) {
          const link = element("a");
          link.href = url.href;
          link.rel = "noopener noreferrer";
          parent.appendChild(link);
          target = link;
        }
      } catch {
        /* Unsafe destinations become plain text. */
      }
    }
    if ("children" in node)
      node.children.forEach((child) =>
        append(target, child as RootContent | PhrasingContent),
      );
  }
  parser.parse(markdown).children.forEach((node) => append(fragment, node));
  // Terms replace Chinese spans without their surrounding English spaces.
  // Separate actual Latin word boundaries, including across emphasis/links;
  // leave Chinese punctuation, inline code and the term button text intact.
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  let previous: Text | undefined;
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const text = current as Text;
    if (!text.data || text.parentElement?.closest(".gloss,code")) continue;
    const term = text.parentElement?.closest(".term");
    const previousTerm = previous?.parentElement?.closest(".term");
    if (
      previous &&
      (term || previousTerm) &&
      term !== previousTerm &&
      /[\p{Script=Latin}0-9]$/u.test(previous.data) &&
      /^[\p{Script=Latin}0-9]/u.test(text.data)
    ) {
      const space = document.createTextNode(" ");
      // Synthetic spaces belong to the Latin expression, not its translation.
      if (term) term.prepend(space);
      else previousTerm?.append(space);
    }
    previous = text;
  }
  return fragment;
}

export class ReadingReplacement {
  private readonly textSheet = new CSSStyleSheet();
  private theme?: ThemeId;
  private separator = "currentColor";
  private records: DomRecord[] = [];
  private processed = new Set<string>();
  private view: "learning" | "original" = "learning";
  private occurrences = new Map<string, OccurrenceView>();
  private clicked = new Set<string>();
  private glosses: InlineTerm[] = [];
  private glossMode: GlossMode;
  readonly jobId: string;
  get hasTerms() {
    return this.glosses.length > 0;
  }
  private route = location.href;
  private skippedIds = new Set<string>();
  get skipped() {
    return this.skippedIds.size;
  }
  constructor(
    private blocks: ExtractedBlock[],
    article: ArticleDetail,
    glossMode: GlossMode,
    private openWord: (
      occurrence: OccurrenceView,
      trigger: HTMLElement,
    ) => void,
    private readonly orderWithinPage = false,
  ) {
    this.jobId = article.id;
    this.glossMode = glossMode;
    this.setTheme(DEFAULT_APPEARANCE.theme);
    this.append(article);
  }
  setTheme(theme: ThemeId) {
    if (this.theme === theme) return;
    this.theme = theme;
    const { swatch, ink } = themeById(theme);
    const accent = `color-mix(in srgb,${swatch} 55%,${ink})`;
    // Both shadow roots share this sheet, even in a detached translation
    // fragment. Updating host attributes would invalidate innerHTML snapshots.
    this.textSheet.replaceSync(
      `:host{--ww-reading-accent:${accent}!important}${textStyle}`,
    );
    this.separator = `color-mix(in srgb,${accent} 85%,currentColor)`;
    for (const { postHost } of this.records) {
      if (postHost) postHost.style.borderLeftColor = this.separator;
    }
  }
  append(article: ArticleDetail) {
    if (!article.version) throw new Error("学习版本尚未生成。");
    article.version.occurrences.forEach((occurrence) => {
      this.occurrences.set(occurrence.id, occurrence);
    });
    const paragraphs = new Map(
      article.version.paragraphs.map((p) => [p.sourceId, p]),
    );
    preservePosition(this.blocks, () => {
      for (const block of this.blocks) {
        const paragraph = paragraphs.get(block.id);
        if (!paragraph || this.processed.has(block.id)) continue;
        if (
          !block.element.isConnected ||
          blockSnapshot(block) !== block.snapshot
        ) {
          this.skippedIds.add(block.id);
          continue;
        }
        this.processed.add(block.id);
        this.skippedIds.delete(block.id);
        const host = element("span");
        host.dataset.wordweaveLearning = block.id;
        const shadow = host.attachShadow({ mode: "open" });
        shadow.adoptedStyleSheets = [this.textSheet];
        const terms = new Map<string, () => Node>();
        const nonce = Array.from(
          crypto.getRandomValues(new Uint32Array(4)),
          (value) => value.toString(16),
        ).join("");
        const markdown = paragraph.segments
          .map((segment: SavedSegment, index) => {
            if (segment.type !== "term") return segment.text;
            const marker = `\uE000${nonce}_${index}\uE001`;
            terms.set(marker, () => this.makeTerm(segment, block.element));
            return marker;
          })
          .join("");
        shadow.append(markdownFragment(markdown, terms));
        const toggle = element("button", "查看原文");
        toggle.type = "button";
        toggle.className = "term-toggle";
        toggle.setAttribute("aria-label", "切换本段原文与学习版");
        const original = document.createDocumentFragment();
        // Keep site-owned post nodes and inline stock/annotation controls in
        // place. A separate translation preserves their handlers and state.
        const postHost =
          block.presentation === "parallel" ||
          article.parallelSourceIds?.includes(block.id) ||
          block.element.matches(POST_SELECTOR)
            ? element("div")
            : undefined;
        const parent = postHost ?? block.element;
        if (postHost) {
          postHost.dataset.wordweavePost = block.id;
          postHost.dataset.wordweaveUi = "";
          const style = getComputedStyle(block.element);
          postHost.style.cssText = `display:block;margin:8px 0;padding:0 0 0 10px;border-left:2px solid ${this.separator};overflow-wrap:anywhere;`;
          postHost.style.font = style.font;
          postHost.style.color = style.color;
          // A sibling translation needs the post's own background when its
          // color scheme differs from the surrounding page.
          postHost.style.backgroundColor = style.backgroundColor;
          postHost.style.lineHeight = style.lineHeight;
          (block.openingEnd ?? block.element).after(postHost);
          toggle.textContent = "隐藏翻译";
        } else {
          while (block.element.firstChild)
            original.append(block.element.firstChild);
        }
        const translated = document.createDocumentFragment();
        parent.append(host);
        const record: DomRecord = {
          block,
          original,
          translated,
          showing: "learning",
          currentSnapshot: "",
          learningNode: host,
          toggle,
          postHost,
        };
        // Keep the toggle outside the generated content, also when showing original.
        const toggleHost = element("span");
        const toggleShadow = toggleHost.attachShadow({ mode: "open" });
        toggleShadow.adoptedStyleSheets = [this.textSheet];
        toggleShadow.append(toggle);
        toggleHost.dataset.wordweaveToggle = block.id;
        parent.append(toggleHost);
        record.currentSnapshot = blockSnapshot(block);
        toggle.addEventListener("click", () =>
          preservePosition(this.blocks, () =>
            this.swap(
              record,
              record.showing === "learning" ? "original" : "learning",
            ),
          ),
        );
        this.records.push(record);
        if (postHost) {
          // Feed cells can be edited/reused in place. Discard the stale result,
          // never overwrite the website's newer text, and never auto-send it.
          const observer = new MutationObserver(() => {
            if (!this.sourceMatches(record)) this.discardPost(record);
          });
          observer.observe(block.element, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
          });
          record.observer = observer;
        }
        if (this.view === "original") this.swap(record, "original");
      }
    });
    if (!this.orderWithinPage) ReadingReplacement.orderTerms([this]);
  }
  // The reader can start in the middle or repair an earlier gap. Count by
  // document order across jobs. Reuse the same buttons when a limit is lifted.
  static orderTerms(
    views: ReadingReplacement[],
    mode: RepeatMode = DEFAULT_REPEAT,
  ) {
    const limit = mode === "once" ? 1 : mode === "twice" ? 2 : Infinity;
    const blocks: ExtractedBlock[] = [];
    const terms = views.flatMap((view) => {
      const current = new Set<HTMLElement>();
      for (const record of view.records) {
        if (view.skippedIds.has(record.block.id) || !view.intact(record))
          continue;
        blocks.push(record.block);
        current.add(record.block.element);
      }
      return view.glosses.filter((term) => current.has(term.source));
    });
    // Terms inside one host are already in reading order. Terms in different
    // shadow roots can only be compared via their paragraph hosts.
    terms.sort((a, b) =>
      a.source === b.source
        ? 0
        : a.source.compareDocumentPosition(b.source) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
    );
    const counts = new Map<string, number>();
    return preservePosition(blocks, () => {
      for (const term of terms) {
        const count = counts.get(term.sense) ?? 0;
        counts.set(term.sense, count + 1);
        term.first = count === 0;
        const retain = count < limit;
        if (term.retained === retain) continue;
        term.retained = retain;
        if (term.retained) term.translated.replaceWith(term.wrapper);
        else term.wrapper.replaceWith(term.translated);
      }
      for (const view of views) view.updateGlosses();
    });
  }

  setHighlights(saved: ReadonlySet<string>) {
    for (const { paint, occurrence } of this.glosses) {
      const marked = saved.has(highlightKey(occurrence));
      if (marked === !!paint.title) continue;
      paint.title = marked ? "已收藏" : "";
      paint.style.cssText = marked
        ? "background:color-mix(in srgb,var(--ww-reading-accent) 26%,transparent);box-shadow:inset 0 -.105em color-mix(in srgb,var(--ww-reading-accent) 82%,currentColor);border-radius:.15em;-webkit-box-decoration-break:clone;box-decoration-break:clone"
        : "";
    }
  }
  private discardPost(record: DomRecord) {
    record.observer?.disconnect();
    record.postHost?.remove();
    this.skippedIds.add(record.block.id);
  }
  // X can remove our sibling while keeping the exact original paragraph.
  // Reuse only our own nodes, never a new/recycled source or a stale result.
  reconcileXPosts() {
    for (const record of this.records) {
      const { postHost, block } = record;
      if (!postHost || block.openingEnd || this.skippedIds.has(block.id))
        continue;
      if (!this.sourceMatches(record)) {
        this.discardPost(record);
      } else if (
        !postHost.parentNode &&
        postHost.contains(record.learningNode) &&
        !block.element.nextElementSibling?.hasAttribute("data-wordweave-post")
      ) {
        // A site observer may be actively rejecting inserted siblings. Avoid
        // a mutation loop that would prevent the page from painting.
        if (record.reattaching) {
          this.discardPost(record);
          continue;
        }
        record.reattaching = true;
        block.element.after(postHost);
        requestAnimationFrame(() => {
          record.reattaching = false;
        });
      }
    }
  }
  get count() {
    return this.records.filter((record) => this.intact(record)).length;
  }
  get bodyCount() {
    return this.records.filter(
      (record) => !record.block.heading && this.intact(record),
    ).length;
  }
  get wordCount() {
    const sources = new Set(
      this.records
        .filter((record) => this.intact(record))
        .map((record) => record.block.id),
    );
    return this.glosses.filter(
      ({ occurrence, retained }) =>
        retained && sources.has(occurrence.sourceId),
    ).length;
  }
  private makeTerm(segment: SavedSegment, source: HTMLElement) {
    const occurrence = segment.occurrenceId
      ? this.occurrences.get(segment.occurrenceId)
      : undefined;
    if (!occurrence) return document.createTextNode(segment.text);
    const wrapper = element("span");
    wrapper.className = "term";
    const button = element("button");
    // All terms expose identical markup. Paint inside a private layer rather
    // than putting saved flags, IDs or tooltips in the page-readable tree.
    const label = element("span", segment.text);
    const paint = element("span");
    paint.append(element("slot"));
    label.attachShadow({ mode: "closed" }).append(paint);
    button.append(label);
    button.type = "button";
    button.dataset.occurrence = occurrence.id;
    button.setAttribute("aria-label", `查看词卡：${segment.text}`);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      // The card can reveal saved state. Do not let a page probe it by clicking
      // every term programmatically in our open shadow DOM.
      if (!event.isTrusted) return;
      this.clicked.add(occurrence.id);
      this.updateGlosses();
      this.openWord(occurrence, button);
    });
    const gloss = element("span", `（${occurrence.meaning}）`);
    gloss.className = "gloss";
    wrapper.append(button, gloss);
    this.glosses.push({
      node: gloss,
      occurrence,
      wrapper,
      paint,
      translated: document.createTextNode(occurrence.meaning),
      sense: readingSense(occurrence),
      retained: true,
      source,
      first: false,
    });
    return wrapper;
  }
  private sourceMatches(record: DomRecord) {
    return (
      location.href === this.route &&
      record.block.element.isConnected &&
      blockSnapshot(record.block) === record.currentSnapshot
    );
  }
  private intact(record: DomRecord) {
    return (
      (!record.postHost ||
        (record.postHost.isConnected &&
          (record.block.openingEnd
            ? record.postHost.previousSibling === record.block.openingEnd
            : record.postHost.previousElementSibling ===
              record.block.element) &&
          record.postHost.contains(record.learningNode))) &&
      this.sourceMatches(record)
    );
  }
  private swap(record: DomRecord, target: "learning" | "original") {
    if (record.showing === target || !this.intact(record)) return;
    if (record.postHost) {
      record.learningNode.hidden = target === "original";
      record.showing = target;
      record.toggle.textContent =
        target === "original" ? "显示翻译" : "隐藏翻译";
      return;
    }
    const parent = record.block.element;
    const toggleHost = parent.lastChild!;
    const outgoing =
      record.showing === "learning" ? record.translated : record.original;
    while (parent.firstChild && parent.firstChild !== toggleHost)
      outgoing.append(parent.firstChild);
    parent.insertBefore(
      target === "learning" ? record.translated : record.original,
      toggleHost,
    );
    record.showing = target;
    record.toggle.textContent = target === "learning" ? "查看原文" : "查看译文";
    record.currentSnapshot = blockSnapshot(record.block);
  }
  setView(view: "learning" | "original") {
    this.view = view;
    preservePosition(this.blocks, () =>
      this.records.forEach((record) => this.swap(record, view)),
    );
  }
  setGlossMode(mode: GlossMode) {
    this.glossMode = mode;
    preservePosition(this.blocks, () => this.updateGlosses());
  }
  private updateGlosses() {
    for (const { node, occurrence, first } of this.glosses) {
      const hidden = !(
        this.glossMode === "all" ||
        (this.glossMode === "first" && first) ||
        (this.glossMode === "click" && this.clicked.has(occurrence.id))
      );
      if (node.hidden !== hidden) node.hidden = hidden;
    }
  }
  restore() {
    let skipped = 0;
    preservePosition(this.blocks, () => {
      for (const record of this.records) {
        if (record.postHost) {
          if (!this.intact(record)) skipped++;
          record.observer?.disconnect();
          record.postHost.remove();
          continue;
        }
        if (!this.intact(record)) {
          skipped++;
          continue;
        }
        if (record.showing === "learning")
          record.block.element.replaceChildren(record.original);
        else record.block.element.lastChild?.remove();
      }
    });
    this.records = [];
    this.glosses = [];
    this.processed.clear();
    this.skippedIds.clear();
    return skipped;
  }
}
