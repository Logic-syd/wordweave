import {
  extractPage,
  ExtractionLimitError,
  blockSnapshot,
  MAX_PAGE_BATCHES,
  splitExtraction,
  XAlreadyTranslated,
  XArticleLoading,
  XArticleRecognitionError,
  type Extraction,
} from "./extract";
import { translationLanguages, type LanguagePair } from "./languages";
import { ReadingPosition } from "./reading-position";
import { ReadingReplacement } from "./render";
import {
  bindAppearance,
  DEFAULT_APPEARANCE,
  readAppearance,
  type Appearance,
} from "./appearance";
import { WordCard } from "./word-card";
import { button, ui, UI_STYLE, spriteIcon } from "./ui";
import { FloatingButton, FLOATING_STYLE } from "./floating-button";
import {
  DEFAULT_REPEAT,
  sendMessage,
  type ContentMessage,
  type RepeatMode,
  type ExtensionPreferences,
  type JobRecord,
  type ReadingResult,
  type Retention,
  type GlossMode,
  type ArticleDetail,
  type PageState,
} from "./protocol";

declare global {
  interface Window {
    __wordweaveContentInstalled?: boolean;
  }
}

class ContentController {
  private root: ShadowRoot;
  private readonly paintAppearance: (value: Appearance) => void;
  private appearance?: Appearance;
  private panel = ui("section", undefined, "panel");
  private body = ui("div", undefined, "panel-body stack");
  private title = ui("strong", "语境 · 网页学习");
  private minimize: HTMLButtonElement;
  private message = ui("p", "", "message");
  private prefs: ExtensionPreferences = {
    translationMode: "free",
    retention: "medium",
    glossMode: "first",
  };
  private extraction: Extraction | null = null;
  // Keep the original article targets across batches. X can remount a row
  // at the same URL while a job is pending or after its result was displayed.
  private xArticleBlocks: Extraction["blocks"] = [];
  private xRowObserver?: MutationObserver;
  private replacement: ReadingReplacement | null = null;
  private article: ArticleDetail | null = null;
  private queued: Extraction[] = [];
  private reading?: ReadingPosition;
  private previousJobId?: string;
  private batchCount = 1;
  private autoContinue = false;
  // Gaps belong to their original jobs, even when reading another window.
  private gaps = new Map<string, Extraction["blocks"]>();
  private repairs: string[] = [];
  private gapIndex = 0;
  private history: {
    jobId: string;
    extraction: Extraction;
    article: ArticleDetail | null;
    replacement: ReadingReplacement | null;
  }[] = [];
  private card: WordCard;
  private jobId: string | null = null;
  private revision = -1;
  private busy = false;
  private failed = false;
  private pageUrl = location.href;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private restored = false;
  private resumePolling = false;
  private restoreSkipped = 0;
  // Identify the opening request so an old wait cannot clear a newer one.
  private opening = 0;
  private requestEpoch = 0;
  private marksEpoch = 0;
  private jobRetention: Retention = "medium";
  private launcher: FloatingButton;
  private quiet = false;
  private launcherRevision = 0;
  constructor() {
    const host = ui("div");
    host.dataset.wordweaveUi = "";
    // The host carries no credential or model data into the page's DOM.
    host.style.cssText =
      "all:initial!important;position:fixed!important;z-index:2147483647!important;pointer-events:none!important;";
    this.paintAppearance = bindAppearance(host);
    this.root = host.attachShadow({ mode: "open" });
    this.root.append(
      ui(
        "style",
        UI_STYLE + FLOATING_STYLE + ".panel,.word-card{pointer-events:auto}",
      ),
    );
    const top = ui("div", undefined, "row between");
    const brand = ui("div", undefined, "row");
    brand.append(spriteIcon(), this.title);
    this.minimize = button(
      "收起",
      () => this.collapse(!this.panel.classList.contains("collapsed")),
      "quiet",
    );
    const close = button(
      "×",
      () => {
        this.xRowObserver?.disconnect();
        if (this.reading) {
          this.reading.stop();
          this.autoContinue = false;
          this.render();
          this.xRowObserver?.disconnect();
        }
        if (this.opening && !this.busy) {
          this.requestEpoch++;
          this.opening = 0;
          this.launcher.update(this.pageState());
        }
        this.panel.hidden = true;
        this.card.close();
      },
      "quiet close",
    );
    close.setAttribute("aria-label", "关闭学习控制面板");
    const controls = ui("div", undefined, "row");
    controls.append(this.minimize, close);
    top.append(brand, controls);
    this.message.setAttribute("role", "status");
    this.panel.append(top, this.body);
    this.root.append(this.panel);
    this.card = new WordCard(this.root);
    this.launcher = new FloatingButton(
      () => void this.quickToggle(),
      () => {
        this.quiet = false;
        this.panel.hidden = false;
        this.collapse(false);
        if (!this.extraction) {
          this.body.replaceChildren(
            button("翻译本页", () => void this.open("article"), "primary"),
          );
        }
      },
    );
    this.root.append(this.launcher.element);
    document.documentElement.append(host);
    this.panel.hidden = true;
    void sendMessage<Appearance>({ type: "ww:appearance:get" })
      .then((value) => {
        if (!this.appearance) this.applyAppearance(value);
      })
      .catch(() => undefined);
    void sendMessage<{ enabled: boolean }>({ type: "ww:launcher:get" })
      .then(({ enabled }) => {
        if (this.launcherRevision === 0) this.showLauncher(enabled);
      })
      .catch(() => undefined);
  }
  applyAppearance(value: Appearance) {
    const next = readAppearance(value);
    const changed = this.appearance?.theme !== next.theme;
    this.appearance = next;
    this.paintAppearance(next);
    if (changed) {
      this.replacement?.setTheme(next.theme);
      for (const entry of this.history) entry.replacement?.setTheme(next.theme);
    }
  }
  showLauncher(enabled: boolean) {
    this.launcherRevision++;
    this.launcher.show(enabled);
  }
  pageState(): PageState {
    return {
      phase:
        this.failed ||
        this.message.classList.contains("error") ||
        (!this.busy && !this.restored && this.gaps.size > 0)
          ? "error"
          : this.busy || this.opening
            ? "translating"
            : !this.restored && this.translatedCount > 0
              ? "translated"
              : "original",
      hasResult: !!(
        this.article ||
        this.history.length ||
        this.jobId ||
        this.resumePolling
      ),
    };
  }
  applyGloss(glossMode: GlossMode) {
    this.prefs.glossMode = glossMode;
    this.replacement?.setGlossMode(glossMode);
    this.history.forEach((entry) => entry.replacement?.setGlossMode(glossMode));
    this.render();
  }
  async refreshLanguages() {
    const preferences = await sendMessage<ExtensionPreferences>({
      type: "ww:preferences:get",
    });
    this.applyLanguages(translationLanguages(preferences));
  }
  applyLanguages(pair: LanguagePair) {
    pair = translationLanguages(pair);
    if (
      JSON.stringify(translationLanguages(this.prefs)) === JSON.stringify(pair)
    )
      return;
    this.restore();
    this.history = [];
    this.gaps.clear();
    this.repairs = [];
    this.article = null;
    this.extraction = null;
    this.xArticleBlocks = [];
    this.queued = [];
    this.reading = undefined;
    this.previousJobId = undefined;
    this.jobId = null;
    this.revision = -1;
    this.resumePolling = false;
    this.failed = false;
    this.restored = false;
    this.prefs = { ...this.prefs, ...pair };
    this.render();
  }
  private async quickToggle() {
    try {
      await this.refreshLanguages();
    } catch (error) {
      this.showError(error);
      return;
    }
    this.resetForRoute();
    if (this.pageState().phase === "error") {
      this.panel.hidden = false;
      this.quiet = false;
      this.collapse(false);
      return;
    }
    this.quiet = true;
    if (!this.restored && (this.busy || this.opening || this.translatedCount))
      this.restore();
    else await this.open("article", true);
    if (this.quiet && !this.message.classList.contains("error"))
      this.panel.hidden = true;
    this.launcher.update(this.pageState());
  }
  async open(scope: "article" | "selection", quiet = false) {
    try {
      await this.refreshLanguages();
    } catch (error) {
      this.showError(error);
      return;
    }
    this.quiet = quiet;
    this.panel.hidden = false;
    this.collapse(false);
    this.resetForRoute();
    if (this.opening && !this.busy) return;
    if (this.busy) {
      this.render();
      return;
    }
    if (this.restored) {
      this.showTranslation();
      if (this.busy) return;
    }
    if (
      (this.replacement || this.history.length || this.gaps.size) &&
      scope === "article"
    ) {
      this.render();
      return;
    }
    await this.translateNew(scope);
  }
  private resetForRoute() {
    if (this.pageUrl !== location.href) {
      this.xRowObserver?.disconnect();
      this.xArticleBlocks = [];
      this.reading?.stop();
      this.reading = undefined;
      this.previousJobId = undefined;
      this.requestEpoch++;
      this.opening = 0;
      if (this.timer) clearTimeout(this.timer);
      this.replacement?.restore();
      this.history.forEach((entry) => entry.replacement?.restore());
      this.history = [];
      this.gaps.clear();
      this.repairs = [];
      this.replacement = null;
      this.article = null;
      this.queued = [];
      this.autoContinue = false;
      this.extraction = null;
      this.busy = false;
      this.failed = false;
      this.restored = false;
      this.resumePolling = false;
      this.jobId = null;
      this.revision = -1;
      this.pageUrl = location.href;
    }
  }
  private async readForTranslation(
    scope: "article" | "selection",
    epoch: number,
  ) {
    let lastFailure: XArticleLoading;
    try {
      return extractPage(scope);
    } catch (error) {
      if (
        !(error instanceof XArticleLoading) ||
        this.extraction ||
        scope !== "article"
      )
        throw error;
      lastFailure = error;
    }

    // One explicit click covers a short hydration delay, not future posts.
    // Never switch from an opening article to a feed or its replies.
    this.title.textContent = "语境 · 等待原文正文";
    this.message.textContent = "";
    this.message.classList.remove("error");
    this.body.replaceChildren(
      ui(
        "p",
        "正在等 X 加载长文，正文出现后将自动翻译。关闭面板可取消。",
        "notice",
      ),
    );
    this.launcher.update(this.pageState());
    const deadline = performance.now() + 4000;
    for (const delay of [200, 400, 600, 800, 1000]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (epoch !== this.requestEpoch) return;
      if (this.pageUrl !== location.href) {
        this.resetForRoute();
        this.panel.hidden = true;
        return;
      }
      if (performance.now() > deadline) break;
      try {
        const result = extractPage("article");
        if (result.contentType !== "x-article")
          throw new Error("长文已关闭，请在当前页面重新点击翻译。");
        return result;
      } catch (error) {
        if (!(error instanceof XArticleLoading)) throw error;
        lastFailure = error;
      }
    }
    throw lastFailure;
  }
  private async translateNew(
    scope: "article" | "selection",
    confirmed?: Extraction,
  ) {
    if (this.busy || this.opening) return;
    this.resetForRoute();
    const epoch = ++this.requestEpoch;
    this.opening = epoch;
    try {
      if (confirmed && confirmed.sourceUrl !== location.href)
        throw new Error("网页已切换，请在当前页面重新点击翻译。");
      const extraction =
        confirmed ?? (await this.readForTranslation(scope, epoch));
      if (!extraction || epoch !== this.requestEpoch) return;
      const batches = splitExtraction(extraction);
      // Capture selection before asynchronous messaging can shift focus.
      const preferences = await sendMessage<ExtensionPreferences>({
        type: "ww:preferences:get",
      });
      if (epoch !== this.requestEpoch || this.pageUrl !== location.href) return;
      this.history = this.history.filter((entry) => {
        if (entry.extraction.blocks.some((block) => block.element.isConnected))
          return true;
        this.gaps.delete(entry.jobId);
        return false;
      });
      // Count ordinary batches, not scroll events, towards the page limit.
      const retained = this.history.flatMap((entry) => entry.extraction.blocks);
      if (this.article && this.extraction)
        retained.push(...this.extraction.blocks);
      if (
        splitExtraction({ ...extraction, blocks: retained }).length +
          batches.length >
        MAX_PAGE_BATCHES
      )
        throw new ExtractionLimitError(
          `本页最多保留 ${MAX_PAGE_BATCHES} 批译文。请选中较短的一节，或刷新网页后重试。`,
        );
      const reading =
        scope === "article" && extraction.contentType !== "x-post"
          ? new ReadingPosition(() => this.readNearby())
          : undefined;
      const first = reading ? reading.take(batches, true) : batches.shift();
      if (!first) throw new Error("暂时未找到可见正文，请滚动到正文后再试。");
      this.reading?.stop();
      this.reading = batches.length ? reading : undefined;
      this.previousJobId = undefined;
      if (this.gaps.size) {
        // An explicitly rescanned article owns these paragraphs now. Never
        // offer to submit an older snapshot of the same or a detached node.
        const fresh = new Set(extraction.blocks.map((block) => block.element));
        for (const [id, blocks] of this.gaps)
          if (
            blocks.every((b) => !b.element.isConnected || fresh.has(b.element))
          )
            this.gaps.delete(id);
      }
      this.rememberWindow();
      this.extraction = first;
      this.xArticleBlocks =
        extraction.contentType === "x-article" && scope === "article"
          ? extraction.blocks
          : [];
      this.batchCount = batches.length + 1;
      this.queued = batches;
      this.autoContinue = true;
      this.article = null;
      this.replacement = null;
      this.prefs = {
        ...preferences,
        translationMode: preferences.translationMode ?? "free",
      };
      this.failed = false;
      this.restored = false;
      this.jobId = null;
      this.revision = -1;
      this.render();
      await this.start();
    } catch (error) {
      if (epoch !== this.requestEpoch) return;
      if (error instanceof XAlreadyTranslated) {
        if (this.translatedCount) {
          this.render();
          this.message.textContent = "当前没有需要翻译的新正文。";
        } else {
          this.quiet = false;
          this.panel.hidden = false;
          this.title.textContent = "语境 · 页面已有译文";
          this.message.classList.remove("error");
          this.message.textContent = error.message;
          this.body.replaceChildren(this.message);
        }
        return;
      }
      if (this.replacement || this.history.length) this.render();
      else {
        this.extraction = null;
        const tooLarge = error instanceof ExtractionLimitError;
        const partial =
          error instanceof XArticleRecognitionError ? error.partial : undefined;
        this.title.textContent = partial
          ? "语境 · 已识别部分正文"
          : tooLarge
            ? "语境 · 内容过长"
            : "语境 · 未能识别正文";
        this.body.replaceChildren(
          partial
            ? button(
                `翻译已识别的 ${partial.blocks.filter((block) => !block.heading).length} 段正文`,
                () => void this.translateNew("article", partial),
                "primary",
              )
            : tooLarge
              ? button(
                  "翻译选中段落",
                  () => void this.open("selection"),
                  "primary",
                )
              : button("重新识别正文", () => void this.open(scope), "primary"),
          this.message,
        );
        if (error instanceof XArticleRecognitionError) {
          const selection = button("翻译选中段落", () => {
            if (window.getSelection()?.isCollapsed) {
              this.showError(
                new Error("先用鼠标选中正文，再点「翻译选中段落」。"),
              );
              return;
            }
            void this.open("selection");
          });
          // Keep the user's page selection when the panel receives a click.
          selection.addEventListener("mousedown", (event) =>
            event.preventDefault(),
          );
          const actions = ui("div", undefined, "row");
          if (partial)
            actions.append(button("重新识别正文", () => void this.open(scope)));
          actions.append(selection);
          this.body.insertBefore(actions, this.message);
        }
      }
      this.showError(error);
    } finally {
      if (this.opening === epoch) this.opening = 0;
      this.launcher.update(this.pageState());
    }
  }
  restore() {
    this.marksEpoch++;
    this.reading?.stop();
    this.requestEpoch++;
    this.opening = 0;
    this.autoContinue = false;
    this.restoreSkipped = this.replacement?.restore() ?? 0;
    for (const entry of this.history) {
      this.restoreSkipped += entry.replacement?.restore() ?? 0;
      entry.replacement = null;
    }
    this.replacement = null;
    this.card.close();
    this.panel.hidden = false;
    this.collapse(false);
    // A pending request may populate the cache, but must never rewrite the restored page.
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Already submitted work can be read back, but restoring cancels queued repairs.
    this.repairs = this.repairs.slice(0, 1);
    this.resumePolling = this.busy || this.resumePolling;
    this.busy = false;
    this.restored = true;
    this.render();
  }
  showTranslation() {
    this.panel.hidden = false;
    this.collapse(false);
    this.resetForRoute();
    if (!this.restored && (this.replacement || this.busy)) {
      this.render();
      return;
    }
    if (
      !this.article &&
      !this.history.length &&
      !this.jobId &&
      !this.resumePolling
    ) {
      this.restored = true;
      this.render();
      return;
    }
    this.requestEpoch++;
    this.restored = false;
    for (const entry of this.history)
      if (entry.article)
        entry.replacement ??= this.makeReplacement(
          entry.extraction,
          entry.article,
        );
    if (this.article && this.extraction)
      this.replacement ??= this.makeReplacement(this.extraction, this.article);
    this.orderTerms();
    void this.refreshHighlights();
    this.busy = this.resumePolling;
    this.resumePolling = false;
    this.render();
    if (this.busy && this.jobId) void this.poll();
  }
  private get views() {
    const views = this.history.flatMap((e) =>
      e.replacement ? [e.replacement] : [],
    );
    if (this.replacement) views.push(this.replacement);
    return views;
  }
  private orderTerms() {
    const scroller = ReadingReplacement.orderTerms(
      this.views,
      this.prefs.repeatMode,
    );
    this.reading?.anchored(scroller);
  }
  notebookChanged() {
    this.card.refreshSavedState();
    void this.refreshHighlights();
  }
  private async refreshHighlights() {
    const epoch = ++this.marksEpoch;
    const views = this.views.filter((view) => view.hasTerms);
    for (let i = 0; i < views.length; i += MAX_PAGE_BATCHES) {
      const batch = views.slice(i, i + MAX_PAGE_BATCHES);
      // Ask only about existing jobs. Never send page-supplied word strings.
      const keys = await sendMessage<string[]>({
        type: "ww:notebook:marks",
        jobIds: batch.map((view) => view.jobId),
      }).catch(() => []);
      if (epoch !== this.marksEpoch || this.pageUrl !== location.href) return;
      const saved = new Set(Array.isArray(keys) ? keys : []);
      for (const view of batch) view.setHighlights(saved);
    }
  }
  private makeReplacement(extraction: Extraction, article: ArticleDetail) {
    const replacement = new ReadingReplacement(
      extraction.blocks,
      article,
      this.prefs.glossMode,
      (occurrence, trigger) => {
        this.collapse(true);
        this.card.open(occurrence, trigger, article.id);
      },
      true,
    );
    replacement.setTheme(this.appearance?.theme ?? DEFAULT_APPEARANCE.theme);
    return replacement;
  }
  private get translatedCount() {
    return (
      (this.replacement?.count ?? 0) +
      this.history.reduce(
        (sum, entry) => sum + (entry.replacement?.count ?? 0),
        0,
      )
    );
  }
  private get translatedBodyCount() {
    return (
      (this.replacement?.bodyCount ?? 0) +
      this.history.reduce(
        (sum, entry) => sum + (entry.replacement?.bodyCount ?? 0),
        0,
      )
    );
  }
  private repeatControl(updateCount: () => void) {
    const label = ui("label", "同一词义保留次数");
    const select = ui("select");
    select.setAttribute("aria-label", "同一词义保留次数");
    for (const [value, text] of [
      ["once", "每页仅 1 次"],
      ["twice", "每页最多 2 次"],
      ["all", "不限制"],
    ]) {
      const option = ui("option", text);
      option.value = value;
      select.append(option);
    }
    select.value = this.prefs.repeatMode ?? DEFAULT_REPEAT;
    select.addEventListener("change", async () => {
      const previous = this.prefs.repeatMode ?? DEFAULT_REPEAT;
      const repeatMode = select.value as RepeatMode;
      select.disabled = true;
      this.prefs.repeatMode = repeatMode;
      this.orderTerms();
      updateCount();
      try {
        await sendMessage({ type: "ww:preferences:set", repeatMode });
      } catch {
        if (select.isConnected) {
          select.value = this.prefs.repeatMode = previous;
          this.orderTerms();
          updateCount();
          this.message.textContent = "次数设置未保存，请重试。";
        }
      } finally {
        select.disabled = false;
      }
    });
    label.append(select);
    return label;
  }
  private get wordCount() {
    return (
      (this.replacement?.wordCount ?? 0) +
      this.history.reduce(
        (sum, entry) => sum + (entry.replacement?.wordCount ?? 0),
        0,
      )
    );
  }
  private get expectedBlocks() {
    const blocks = [
      ...this.history.map((entry) => entry.extraction),
      ...(this.extraction ? [this.extraction] : []),
      ...this.queued,
    ]
      .flatMap((entry) => entry.blocks)
      .filter((block) => block.element.isConnected);
    // X can reuse the same node for edited text. Only the latest snapshot of
    // that element counts toward completion, not the stale history entry.
    return [...new Map(blocks.map((block) => [block.element, block])).values()];
  }
  private get batchLabel() {
    if (this.repairs.length) return "正在补译";
    if (this.reading) return "随读随译";
    return this.batchCount > 1
      ? `第 ${this.batchCount - this.queued.length} / ${this.batchCount} 批`
      : "";
  }
  private get retryJobId() {
    return this.failed && this.jobRetention === this.prefs.retention
      ? this.jobId
      : null;
  }
  private retryAction() {
    const title = "语境 · 部分翻译未完成";
    if (!this.jobId && this.previousJobId)
      return { title, label: "重新识别正文", rescan: true };
    if (
      this.prefs.translationMode !== "ai" ||
      !this.retryJobId ||
      !this.extraction
    )
      return {
        title,
        label:
          this.previousJobId || this.batchCount > 1 ? "重译本批" : "重新翻译",
      };

    // Match the worker's saved IDs, not the number of translations visible
    // in the DOM. Headings, other batches and remounted rows can differ.
    const saved = new Set(
      this.article?.version?.paragraphs.map((p) => p.sourceId),
    );
    const missing = this.extraction.blocks.filter((b) => !saved.has(b.id));
    const continues =
      !this.reading && this.queued.length && !this.queued[0].pauseBefore;
    if (!missing.length)
      return {
        title: "语境 · 译文未保存",
        label: continues ? "保存并继续" : "重新保存译文",
      };
    if (continues) return { title, label: "继续翻译" };
    if (missing.every((b) => b.heading)) return { title, label: "补译标题" };
    if (missing.some((b) => b.heading)) return { title, label: "补译剩余内容" };
    return { title, label: `补译剩余 ${missing.length} 段` };
  }
  private rememberWindow() {
    if (
      !this.jobId ||
      !this.extraction ||
      (!this.article && !this.gaps.has(this.jobId))
    )
      return;
    this.history.push({
      jobId: this.jobId,
      extraction: this.extraction,
      article: this.article,
      replacement: this.replacement,
    });
  }
  private locateGap() {
    const blocks = [...this.gaps.values()]
      .flat()
      .filter(
        (block) =>
          block.element.isConnected && blockSnapshot(block) === block.snapshot,
      )
      .sort((a, b) =>
        a.element.compareDocumentPosition(b.element) &
        Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      );
    if (!blocks.length) {
      this.showError(new Error("网页正文已变化，请重新识别正文。"));
      return;
    }
    const { element } = blocks[this.gapIndex++ % blocks.length];
    element.scrollIntoView({ block: "center" });
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      element.animate(
        [
          { outline: "2px solid currentColor" },
          { outline: "2px solid transparent" },
        ],
        1500,
      );
  }
  private async repairNext() {
    const id = this.repairs[0];
    const missing = this.gaps.get(id);
    const epoch = this.requestEpoch;
    try {
      if (
        !missing ||
        this.pageUrl !== location.href ||
        missing.some(
          (b) => !b.element.isConnected || blockSnapshot(b) !== b.snapshot,
        )
      )
        throw new Error("网页正文已变化，请重新识别正文。");
      this.busy = true;
      this.revision = -1;
      this.render();
      await sendMessage({ type: "ww:job:retry", id });
      if (epoch === this.requestEpoch) await this.poll();
    } catch (error) {
      if (epoch !== this.requestEpoch) return;
      this.stopRepair(error);
    }
  }
  private stopRepair(error: unknown) {
    this.busy = this.autoContinue = false;
    this.repairs = [];
    this.reading?.stop();
    this.render();
    this.showError(error);
  }
  private readNearby() {
    const reading = this.reading;
    if (
      !reading ||
      this.busy ||
      this.opening ||
      this.failed ||
      this.restored ||
      !this.autoContinue ||
      !this.queued.length ||
      document.hidden
    )
      return;
    reading.consumeScroll();
    if (this.pageUrl !== location.href) {
      this.resetForRoute();
      this.panel.hidden = true;
      return;
    }
    if (this.xArticleBlocks.some((b) => !b.element.isConnected)) {
      reading.stop();
      this.autoContinue = false;
      this.render();
      return;
    }
    const next = reading.take(this.queued);
    if (next) void this.nextBatch(next);
    else if (reading.paused) {
      reading.stop();
      this.autoContinue = false;
      this.quiet = false;
      this.panel.hidden = false;
      this.collapse(false);
      this.render();
    }
  }
  private translateRest() {
    if (this.busy || this.restored || this.failed || !this.queued.length)
      return;
    this.reading?.stop();
    this.reading = undefined;
    this.autoContinue = true;
    this.batchCount = this.queued.length;
    void this.nextBatch();
  }
  private async nextBatch(nearby?: Extraction) {
    if (this.busy || this.restored) return;
    const batch = nearby ?? this.queued.shift();
    if (!batch) return;
    if (!this.queued.length) this.reading?.stop();
    this.rememberWindow();
    this.previousJobId = this.jobId ?? undefined;
    this.extraction = batch;
    this.article = null;
    this.replacement = null;
    this.jobId = null;
    this.revision = -1;
    this.failed = false;
    await this.start();
  }
  private collapse(collapsed: boolean) {
    this.panel.classList.toggle("collapsed", collapsed);
    this.minimize.textContent = collapsed ? "展开" : "收起";
    this.minimize.setAttribute("aria-expanded", String(!collapsed));
  }
  private showError(error: unknown) {
    this.message.textContent =
      error instanceof Error ? error.message : "操作失败，请重试。";
    this.message.classList.add("error");
    this.quiet = false;
    this.panel.hidden = false;
    this.collapse(false);
    this.launcher.update(this.pageState());
  }
  private rescanXArticle() {
    try {
      if (this.pageUrl !== location.href)
        throw new Error("网页已切换，请在当前页面重新点击翻译。");
      const current = extractPage("article");
      // Scrolling can leave only replies mounted at the same status URL.
      if (current.contentType !== "x-article")
        throw new Error("请回到长文正文，再点「重新识别正文」。");
      void this.translateNew("article", current);
    } catch (error) {
      this.showError(error);
    }
  }
  private render() {
    this.xRowObserver?.disconnect();
    this.body.replaceChildren();
    this.message.textContent = "";
    this.message.classList.remove("error");
    this.launcher.update(this.pageState());
    if (this.quiet && !this.failed) this.panel.hidden = true;
    if (this.restored) {
      const cached =
        this.article || this.history.length || this.jobId || this.resumePolling;
      this.title.textContent = "语境 · 原文";
      this.body.append(
        ui(
          "p",
          cached
            ? "正在显示原文。译文已保留，可随时切回。"
            : "当前显示原文，还没有译文。",
          "notice",
        ),
        button(
          cached ? "显示翻译" : "翻译本页",
          () => (cached ? this.showTranslation() : void this.open("article")),
          "primary",
        ),
        this.message,
      );
      if (this.restoreSkipped)
        this.message.textContent = `${this.restoreSkipped} 段已被网页更新，语境没有覆盖这些内容。`;
      return;
    }
    if (this.replacement || this.history.length || this.gaps.size) {
      const detached = this.xArticleBlocks.filter(
        (block) => !block.element.isConnected,
      );
      const rescan =
        !this.busy &&
        !this.failed &&
        (detached.length > 0 ||
          [...this.gaps.values()].some((blocks) =>
            blocks.some(
              (b) => !b.element.isConnected || blockSnapshot(b) !== b.snapshot,
            ),
          ));
      if (this.xArticleBlocks.length) {
        this.replacement?.reconcileXPosts();
        for (const entry of this.history)
          if (entry.extraction.contentType === "x-article")
            entry.replacement?.reconcileXPosts();
      }
      const expectedBody =
        this.expectedBlocks.filter((block) => !block.heading).length +
        detached.filter((block) => !block.heading).length;
      const incomplete =
        this.extraction?.incomplete ||
        this.history.some((entry) => entry.extraction.incomplete);
      const gapCount = [...this.gaps.values()].reduce(
        (sum, blocks) => sum + blocks.length,
        0,
      );
      const complete =
        !gapCount &&
        !detached.length &&
        !incomplete &&
        !this.queued.length &&
        this.translatedCount === this.expectedBlocks.length &&
        (this.translatedBodyCount > 0 ||
          this.extraction?.scope === "selection");
      const retry = this.failed && !this.busy ? this.retryAction() : null;
      this.title.textContent = this.busy
        ? `语境 · ${this.batchLabel || "正在翻译"}`
        : retry
          ? retry.title
          : complete
            ? "语境 · 翻译完成"
            : this.reading && this.autoContinue && this.queued.length && !rescan
              ? "语境 · 随读随译"
              : this.translatedCount || rescan
                ? "语境 · 正文尚未译完"
                : "语境 · 未显示译文";
      const label = ui("label", "保留原文词的释义");
      const select = ui("select");
      select.setAttribute("aria-label", "译文释义");
      for (const [value, text] of [
        ["all", "全部显示"],
        ["first", "每词首次显示"],
        ["click", "点击显示"],
      ]) {
        const option = ui("option", text);
        option.value = value;
        select.append(option);
      }
      select.value = this.prefs.glossMode;
      select.addEventListener("change", () => {
        this.prefs.glossMode = select.value as GlossMode;
        this.replacement?.setGlossMode(this.prefs.glossMode);
        this.history.forEach((entry) =>
          entry.replacement?.setGlossMode(this.prefs.glossMode),
        );
        void sendMessage({
          type: "ww:preferences:set",
          glossMode: this.prefs.glossMode,
        }).catch((error) => this.showError(error));
      });
      label.append(select);
      const actions = ui("div", undefined, retry ? "row between" : "row");
      actions.append(
        button("恢复原文", () => this.restore(), retry ? "quiet" : ""),
      );
      if (rescan)
        actions.append(
          button(
            "重新识别正文",
            () =>
              this.xArticleBlocks.length
                ? this.rescanXArticle()
                : void this.translateNew(this.extraction?.scope ?? "article"),
            "primary",
          ),
        );
      else if (!this.busy && !this.queued.length && !gapCount)
        actions.append(
          button(
            "翻译新内容",
            () => void this.translateNew("article"),
            retry ? "quiet" : "primary",
          ),
        );
      if (!rescan && !this.busy && !this.failed && this.queued.length) {
        if (this.reading) {
          if (!this.autoContinue)
            actions.append(
              button(
                "继续随读随译",
                () => {
                  this.autoContinue = true;
                  this.reading?.resume();
                  this.render();
                  this.readNearby();
                },
                "primary",
              ),
            );
          actions.append(button("翻译剩余全文", () => this.translateRest()));
        } else
          actions.append(
            button(
              "继续翻译剩余正文",
              () => {
                this.autoContinue = true;
                void this.nextBatch();
              },
              "primary",
            ),
          );
      }
      const pending =
        !this.queued.length || this.failed || rescan
          ? ""
          : this.reading
            ? this.autoContinue
              ? "滚动时继续翻译。"
              : this.reading.paused
                ? "本轮已达上限，请确认继续。"
                : "随读随译已暂停。"
            : `还有 ${this.queued.length} 批正文${this.autoContinue ? "等待处理" : "已暂停"}。`;
      const progress = ui(
        "p",
        `${this.prefs.translationMode === "ai" ? "AI 翻译" : "免费翻译"} · 已翻译 ${this.translatedBodyCount} / ${expectedBody} 段正文。${pending}${this.replacement?.skipped ? ` ${this.replacement.skipped} 段已变化，保留原文。` : ""}`,
        "muted",
      );
      if (retry) {
        this.body.append(
          progress,
          this.message,
          button(
            retry.label,
            () => {
              if (retry.rescan) {
                void this.translateNew("article");
                return;
              }
              this.autoContinue = true;
              void this.start();
            },
            "primary",
          ),
          actions,
        );
      } else {
        this.body.append(actions);
      }
      this.body.append(label);
      const summary = ui("p", "", "muted");
      const updateCount = () => {
        const count = this.wordCount;
        summary.textContent = count
          ? `已标注 ${count} 处生词，点击原文词查看词卡。`
          : "暂未匹配到词典中的学习词语。";
        return count;
      };
      if (updateCount() || !retry)
        this.body.append(this.repeatControl(updateCount), summary);
      if (!retry) this.body.append(progress, this.message);
      if (gapCount && !this.busy && !this.failed && !rescan) {
        this.message.textContent = gapCount + " 段未完成，已保留原文。";
        const fixes = ui("div", undefined, "row");
        fixes.append(
          button("定位未译", () => this.locateGap(), "quiet"),
          button(
            "补译缺失 " + gapCount + " 段",
            () => {
              if (this.busy || this.restored) return;
              this.repairs = [...this.gaps.keys()];
              void this.repairNext();
            },
            "primary",
          ),
        );
        this.body.append(fixes);
      }
      if (incomplete && !gapCount && !this.busy && !this.failed)
        this.message.textContent =
          "仅翻译了已识别的段落，未识别的内容保留原文。";
      if (
        !this.busy &&
        !this.failed &&
        !this.translatedCount &&
        !gapCount &&
        !this.queued.length
      )
        this.message.textContent =
          "网页正文已更新，旧译文没有覆盖新内容。请点击「翻译新内容」。";
      if (rescan) {
        this.message.textContent = detached.length
          ? "X 已重新加载正文。点击「重新识别正文」后，仅翻译尚未显示译文的段落。"
          : "网页正文已变化，请重新识别正文。";
        this.quiet = false;
        this.panel.hidden = false;
        this.collapse(false);
      } else if (this.xArticleBlocks.length && !this.busy && !this.failed) {
        // Reconcile missing translation siblings and refresh the count on
        // source edits. A remount still needs an explicit click to translate.
        this.xRowObserver ??= new MutationObserver((changes) => {
          if (this.pageUrl !== location.href)
            return this.xRowObserver?.disconnect();
          if (
            changes.some((change) => change.removedNodes.length) &&
            (this.xArticleBlocks.some((block) => !block.element.isConnected) ||
              changes.some((change) =>
                Array.from(change.removedNodes).some(
                  (node) =>
                    node instanceof HTMLElement &&
                    node.hasAttribute("data-wordweave-post"),
                ),
              ))
          )
            this.render();
        });
        this.xRowObserver.observe(document.body, {
          childList: true,
          subtree: true,
        });
      }
      return;
    }
    this.title.textContent = this.busy
      ? `语境 · ${this.batchLabel || "正在翻译"}`
      : "语境 · 网页学习";
    if (!this.extraction) return;
    const { blocks, scope } = this.extraction;
    const total = this.queued.reduce(
      (n, batch) => n + batch.blocks.length,
      blocks.length,
    );
    const characters = this.queued.reduce(
      (n, batch) => n + batch.characters,
      this.extraction.characters,
    );
    this.body.append(
      ui(
        "p",
        `找到 ${total} 段 · ${characters.toLocaleString()} 个字符`,
        "muted",
      ),
    );
    if (this.queued.length)
      this.body.append(
        ui(
          "p",
          this.reading
            ? "优先翻译当前屏幕和附近段落，滚动时继续。"
            : `长文分 ${this.queued.length + 1} 批，按原文顺序翻译。${this.queued.some((b) => b.pauseBefore) ? "内容较长，每轮结束后请确认继续。" : ""}`,
          "notice",
        ),
      );
    if (this.extraction.skippedMultilineCode)
      this.body.append(
        ui(
          "p",
          `${this.extraction.skippedMultilineCode} 段包含复杂代码，保留原文。`,
          "muted",
        ),
      );
    if (scope === "selection")
      this.body.append(ui("p", "只翻译选中的完整段落。", "muted"));
    this.body.append(
      ui(
        "p",
        blocks
          .slice(0, 2)
          .map((block) =>
            block.openingEnd ? block.markdown : block.element.textContent,
          )
          .join("\n")
          .slice(0, 280),
        "preview",
      ),
    );
    const label = ui("label", "原文词保留量");
    const select = ui("select");
    select.setAttribute("aria-label", "原文词保留量");
    for (const [value, text] of [
      ["low", "少"],
      ["medium", "中"],
      ["high", "多"],
    ]) {
      const option = ui("option", text);
      option.value = value;
      select.append(option);
    }
    select.value = this.prefs.retention;
    select.disabled = this.busy;
    select.addEventListener("change", () => {
      this.prefs.retention = select.value as Retention;
      void sendMessage({
        type: "ww:preferences:set",
        retention: this.prefs.retention,
      }).catch((error) => this.showError(error));
    });
    label.append(select);
    this.body.append(
      label,
      ui(
        "p",
        this.prefs.translationMode === "ai"
          ? "正文交给你选的 AI，使用自己的 Key 计费。"
          : "正文交给 Google 免费翻译，代码保持原样。",
        "notice",
      ),
    );
    const start = button(
      this.busy
        ? "翻译中…"
        : this.failed
          ? "重新翻译"
          : this.prefs.translationMode === "ai"
            ? "开始 AI 翻译"
            : "开始免费翻译",
      () => {
        this.autoContinue = true;
        void this.start();
      },
      "primary",
    );
    start.disabled = this.busy;
    this.body.append(start, this.message);
    if (this.busy) {
      this.message.textContent = "正在翻译，完成的段落会直接显示。";
      this.body.append(button("恢复原文", () => this.restore(), "quiet"));
    }
  }
  private async start() {
    if (this.busy || !this.extraction) return;
    // A failed request can leave verified paragraphs visible. Retry from original DOM.
    this.replacement?.restore();
    this.replacement = null;
    this.article = null;
    if (!this.reading || !this.previousJobId) this.card.close();
    this.revision = -1;
    if (
      this.pageUrl !== location.href ||
      this.extraction.blocks.some(
        (block) =>
          !block.element.isConnected || blockSnapshot(block) !== block.snapshot,
      )
    ) {
      this.autoContinue = false;
      this.reading?.stop();
      this.render();
      this.showError(
        new Error("网页正文已经变化，请重新点击插件的「翻译本页」。"),
      );
      this.body.append(
        button(
          "重新识别正文",
          () => void this.translateNew("article"),
          "primary",
        ),
      );
      return;
    }
    this.busy = true;
    if (this.autoContinue && this.queued.length) this.reading?.watch();
    this.restored = false;
    this.render();
    if (!this.reading || !this.previousJobId) this.collapse(true);
    this.requestEpoch++;
    const extraction = this.extraction;
    try {
      const retryId = this.retryJobId;
      this.jobRetention = this.prefs.retention;
      const job = retryId
        ? await sendMessage<JobRecord>({
            type: "ww:job:retry",
            id: retryId,
          })
        : await sendMessage<JobRecord>({
            type: "ww:job:start",
            previousJobId: this.previousJobId,
            ...translationLanguages(this.prefs),
            translationMode: this.prefs.translationMode ?? "free",
            input: {
              title: this.extraction.title,
              sourceUrl: this.extraction.sourceUrl,
              blocks: this.extraction.blocks.map(
                ({ id, markdown, wordOffset }) => ({
                  id,
                  markdown,
                  wordOffset,
                }),
              ),
            },
            retention: this.prefs.retention,
          });
      if (this.extraction !== extraction || this.pageUrl !== location.href)
        return;
      this.jobId = job.id;
      this.failed = false;
      // Restoring while the start message is in flight must not lose the job
      // or later rewrite the original view. A subsequent Show translation can
      // query this same job without issuing another provider request.
      if (this.restored) {
        this.resumePolling = true;
        this.render();
        return;
      }
      await this.poll();
    } catch (error) {
      if (this.extraction !== extraction || this.pageUrl !== location.href)
        return;
      this.resumePolling = false;
      this.busy = false;
      this.failed = true;
      this.reading?.stop();
      this.render();
      this.showError(error);
    }
  }
  private async poll() {
    const repairing = this.repairs.length > 0;
    const id = this.repairs[0] ?? this.jobId;
    if (!id || this.restored) return;
    const epoch = this.requestEpoch;
    try {
      const marksEpoch = this.marksEpoch;
      const job = await sendMessage<ReadingResult>({
        type: "ww:job:get",
        includeHighlights: true,
        id,
        ...(this.revision >= 0 ? { afterRevision: this.revision } : {}),
      });
      if (id !== (this.repairs[0] ?? this.jobId) || epoch !== this.requestEpoch)
        return;
      if (this.pageUrl !== location.href) {
        this.resetForRoute();
        this.render();
        this.body.append(
          ui("p", "网页已切换，请在新页面重新点击翻译。", "notice"),
        );
        return;
      }
      const past =
        id === this.jobId
          ? undefined
          : this.history.find((entry) => entry.jobId === id);
      const extraction = past?.extraction ?? this.extraction;
      const hadReplacement = !!(past ? past.replacement : this.replacement);
      if (job.article && extraction) {
        this.revision = job.revision ?? this.revision + 1;
        let view = past ? past.replacement : this.replacement;
        if (view) view.append(job.article);
        else view = this.makeReplacement(extraction, job.article);
        if (past) {
          past.article = job.article;
          past.replacement = view;
        } else {
          this.article = job.article;
          this.replacement = view;
        }
        this.orderTerms();
        if (marksEpoch === this.marksEpoch)
          view.setHighlights(new Set(job.savedHighlights));
        else void this.refreshHighlights();
      }
      this.busy = job.status === "pending" || job.status === "running";
      const partial = job.status === "failed" && job.paragraphFailure;
      if (!this.busy && extraction && (partial || repairing)) {
        const article = past ? past.article : this.article;
        const saved = new Set(
          article?.version?.paragraphs.map((p) => p.sourceId),
        );
        const missing = extraction.blocks.filter((b) => !saved.has(b.id));
        if (missing.length) this.gaps.set(id, missing);
        else this.gaps.delete(id);
        this.gapIndex = 0;
      }
      const blocked = job.status === "failed" && !partial;
      if (repairing && !this.busy) {
        if (blocked) {
          this.stopRepair(new Error(job.error || "补译已暂停。"));
          return;
        }
        this.repairs.shift();
        if (this.repairs.length) return this.repairNext();
      }
      this.failed = blocked;
      this.launcher.update(this.pageState());
      if (!this.busy && !blocked && this.autoContinue && this.queued.length) {
        const stale = this.xArticleBlocks.some(
          (block) => !block.element.isConnected,
        );
        if (!stale && this.reading) {
          // Finishing a job alone never authorizes another reading window.
          this.reading.idle();
        } else if (!stale && !this.queued[0].pauseBefore) {
          await this.nextBatch();
          return;
        } else {
          this.reading?.stop();
          this.autoContinue = false;
          this.quiet = false;
          this.panel.hidden = false;
          this.collapse(false);
        }
      }
      if (
        !this.busy &&
        !this.queued.length &&
        this.gaps.size &&
        !this.panel.hidden
      )
        this.collapse(false);
      if ((!hadReplacement && this.replacement) || !this.busy) this.render();
      if (this.failed) {
        this.reading?.stop();
        this.collapse(false);
        this.showError(
          new Error(
            job.error || "部分翻译未完成，未处理的段落保留原文。请重试。",
          ),
        );
      } else if (this.busy) {
        const count = this.translatedCount;
        this.title.textContent = count
          ? `语境 · 已显示 ${count} 段`
          : `语境 · ${this.batchLabel || "正在翻译"}`;
        if (job.progress?.total)
          this.message.textContent = `${this.batchLabel ? this.batchLabel + " · " : ""}已处理 ${job.progress.completed} / ${job.progress.total} ${this.prefs.translationMode === "ai" ? "组" : "段"}，可以边读边等。`;
        this.timer = setTimeout(() => void this.poll(), 200);
      } else if (!this.replacement && !this.history.length && !this.gaps.size) {
        this.showError(new Error("未找到译文，请重新翻译。"));
      }
    } catch (error) {
      if (id !== (this.repairs[0] ?? this.jobId) || epoch !== this.requestEpoch)
        return;
      if (repairing) {
        this.stopRepair(error);
        return;
      }
      this.busy = false;
      this.reading?.stop();
      this.render();
      this.showError(error);
      const resume = button("重新查询结果", () => {
        this.busy = true;
        if (this.autoContinue && this.queued.length) this.reading?.watch();
        this.render();
        void this.poll();
      });
      this.body.append(resume);
    }
  }
}

if (!window.__wordweaveContentInstalled) {
  window.__wordweaveContentInstalled = true;
  const controller = new ContentController();
  chrome.runtime.onMessage.addListener(
    (message: ContentMessage, sender, respond) => {
      if (
        sender.id !== chrome.runtime.id ||
        sender.tab ||
        (sender.url !== undefined &&
          !sender.url.startsWith(chrome.runtime.getURL("")))
      )
        return false;
      if (message.type === "ww:page-state") {
        respond({ ok: true, data: controller.pageState() });
      } else if (message.type === "ww:notebook:changed") {
        controller.notebookChanged();
        respond({ ok: true, data: null });
      } else if (message.type === "ww:appearance:changed") {
        controller.applyAppearance(message.appearance);
        respond({ ok: true, data: null });
      } else if (
        message.type === "ww:launcher:show" &&
        typeof message.enabled === "boolean"
      ) {
        controller.showLauncher(message.enabled);
        respond({ ok: true, data: null });
      } else if (
        message.type === "ww:gloss" &&
        ["all", "first", "click"].includes(message.glossMode)
      ) {
        controller.applyGloss(message.glossMode);
        respond({ ok: true, data: null });
      } else if (message.type === "ww:languages") {
        try {
          controller.applyLanguages(translationLanguages(message));
          respond({ ok: true, data: null });
        } catch {
          respond({ ok: false, error: "翻译语言无效。" });
        }
      } else if (message.type === "ww:open") {
        void controller.open(message.scope);
        respond({ ok: true, data: null });
      } else if (message.type === "ww:restore") {
        controller.restore();
        respond({ ok: true, data: null });
      } else if (message.type === "ww:show-translation") {
        void controller
          .refreshLanguages()
          .then(() =>
            controller.pageState().hasResult
              ? controller.showTranslation()
              : controller.open("article"),
          );
        respond({ ok: true, data: null });
      }
      return false;
    },
  );
}
