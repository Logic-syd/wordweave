import { blockSnapshot, extractPage, splitExtraction, type Extraction } from "./extract";
import { translationLanguages, type LanguagePair } from "./languages";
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
  sendMessage,
  type ContentMessage,
  type ExtensionPreferences,
  type JobRecord,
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
  private replacement: ReadingReplacement | null = null;
  private article: ArticleDetail | null = null;
  private queued: Extraction[] = [];
  private autoContinue = false;
  private history: {
    extraction: Extraction;
    article: ArticleDetail;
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
  private opening = false;
  private requestEpoch = 0;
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
        this.failed || this.message.classList.contains("error")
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
    this.article = null;
    this.extraction = null;
    this.queued = [];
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
    if (!this.message.classList.contains("error")) this.panel.hidden = true;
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
    if (this.busy || this.opening) {
      this.render();
      return;
    }
    if (this.restored) {
      this.showTranslation();
      if (this.busy) return;
    }
    if ((this.replacement || this.history.length) && scope === "article") {
      this.render();
      return;
    }
    await this.translateNew(scope);
  }
  private resetForRoute() {
    if (this.pageUrl !== location.href) {
      this.requestEpoch++;
      if (this.timer) clearTimeout(this.timer);
      this.replacement?.restore();
      this.history.forEach((entry) => entry.replacement?.restore());
      this.history = [];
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
  private async translateNew(scope: "article" | "selection") {
    if (this.busy || this.opening) return;
    this.resetForRoute();
    const epoch = this.requestEpoch;
    this.opening = true;
    try {
      const extraction = extractPage(scope);
      const batches = splitExtraction(extraction);
      // Capture selection before asynchronous messaging can shift focus.
      const preferences = await sendMessage<ExtensionPreferences>({
        type: "ww:preferences:get",
      });
      if (epoch !== this.requestEpoch || this.pageUrl !== location.href) return;
      this.history = this.history.filter((entry) =>
        entry.extraction.blocks.some((block) => block.element.isConnected),
      );
      // Bound the in-page result history as well as the background disk cache.
      if (this.history.length + (this.article ? 1 : 0) + batches.length > 20)
        throw new Error("本页已保留 20 组译文。请刷新网页后继续翻译新内容。");
      if (this.article && this.extraction)
        this.history.push({
          extraction: this.extraction,
          article: this.article,
          replacement: this.replacement,
        });
      this.extraction = batches[0];
      this.queued = batches.slice(1);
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
      if (this.replacement || this.history.length) this.render();
      else {
        this.extraction = null;
        this.title.textContent = "语境 · 等待原文正文";
        this.body.replaceChildren(
          button("重试识别正文", () => void this.open(scope), "primary"),
          this.message,
        );
      }
      this.showError(error);
    } finally {
      this.opening = false;
      this.launcher.update(this.pageState());
    }
  }
  restore() {
    this.requestEpoch++;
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
      entry.replacement ??= this.makeReplacement(
        entry.extraction,
        entry.article,
      );
    if (this.article && this.extraction)
      this.replacement ??= this.makeReplacement(this.extraction, this.article);
    this.busy = this.resumePolling;
    this.resumePolling = false;
    this.render();
    if (this.busy && this.jobId) void this.poll();
  }
  private makeReplacement(extraction: Extraction, article: ArticleDetail) {
    const replacement = new ReadingReplacement(
      extraction.blocks,
      article,
      this.prefs.glossMode,
      (occurrence, trigger) => {
        this.collapse(true);
        this.card.open(occurrence, trigger);
      },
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
  private async nextBatch() {
    if (this.busy || !this.queued.length || this.restored) return;
    if (this.article && this.extraction)
      this.history.push({
        extraction: this.extraction,
        article: this.article,
        replacement: this.replacement,
      });
    this.extraction = this.queued.shift()!;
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
  private render() {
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
    if (this.replacement || this.history.length) {
      const expectedBody = this.expectedBlocks.filter(
        (block) => !block.heading,
      ).length;
      const complete =
        !this.queued.length &&
        this.translatedCount === this.expectedBlocks.length &&
        (this.translatedBodyCount > 0 ||
          this.extraction?.scope === "selection");
      this.title.textContent = this.busy
        ? "语境 · 正在翻译"
        : this.failed
          ? "语境 · 部分翻译未完成"
          : complete
            ? "语境 · 翻译完成"
            : this.translatedCount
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
      const actions = ui("div", undefined, "row");
      actions.append(button("恢复原文", () => this.restore()));
      if (!this.busy)
        actions.append(
          button(
            "翻译新内容",
            () => void this.translateNew("article"),
            "primary",
          ),
        );
      if (!this.busy && !this.failed && this.queued.length)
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
      if (this.failed)
        actions.append(
          button(
            "重试翻译",
            () => {
              this.autoContinue = true;
              void this.start();
            },
            "primary",
          ),
        );
      this.body.append(
        actions,
        label,
        ui(
          "p",
          this.wordCount
            ? `已标注 ${this.wordCount} 处生词，点击原文词查看词卡。`
            : "暂未匹配到词典中的学习词语。",
          "muted",
        ),
        ui(
          "p",
          `${this.prefs.translationMode === "ai" ? "AI 翻译" : "免费翻译"} · 已翻译 ${this.translatedBodyCount} / ${expectedBody} 段正文。${this.queued.length ? `还有 ${this.queued.length} 批正文${this.autoContinue ? "等待处理" : "已暂停"}。` : ""}${this.replacement?.skipped ? ` ${this.replacement.skipped} 段已变化，保留原文。` : ""}`,
          "muted",
        ),
        this.message,
      );
      if (!this.busy && !this.translatedCount)
        this.message.textContent =
          "网页正文已更新，旧译文没有覆盖新内容。请点击「翻译新内容」。";
      return;
    }
    this.title.textContent = this.busy ? "语境 · 正在翻译" : "语境 · 网页学习";
    if (!this.extraction) return;
    const { blocks, characters, scope } = this.extraction;
    this.body.append(
      ui(
        "p",
        `找到 ${blocks.length} 段 · ${characters.toLocaleString()} 个字符`,
        "muted",
      ),
    );
    if (this.queued.length)
      this.body.append(
        ui(
          "p",
          `长文分 ${this.queued.length + 1} 批处理，按顺序翻译全部正文。`,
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
          ? this.prefs.translationMode === "ai"
            ? "重试 AI 翻译"
            : "重试免费翻译"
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
    this.card.close();
    this.revision = -1;
    if (
      this.pageUrl !== location.href ||
      this.extraction.blocks.some(
        (block) =>
          !block.element.isConnected ||
          blockSnapshot(block) !== block.snapshot,
      )
    ) {
      this.autoContinue = false;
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
    this.restored = false;
    this.render();
    this.collapse(true);
    this.requestEpoch++;
    const extraction = this.extraction;
    try {
      const retry =
        this.failed && this.jobId && this.jobRetention === this.prefs.retention;
      this.jobRetention = this.prefs.retention;
      const job =
        retry && this.jobId
          ? await sendMessage<JobRecord>({
              type: "ww:job:retry",
              id: this.jobId,
            })
          : await sendMessage<JobRecord>({
              type: "ww:job:start",
              ...translationLanguages(this.prefs),
              translationMode: this.prefs.translationMode ?? "free",
              input: {
                title: this.extraction.title,
                sourceUrl: this.extraction.sourceUrl,
                blocks: this.extraction.blocks.map(({ id, markdown }) => ({
                  id,
                  markdown,
                })),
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
      this.render();
      this.showError(error);
    }
  }
  private async poll() {
    if (!this.jobId || this.restored) return;
    const id = this.jobId;
    const epoch = this.requestEpoch;
    try {
      const job = await sendMessage<JobRecord>({
        type: "ww:job:get",
        id,
        ...(this.revision >= 0 ? { afterRevision: this.revision } : {}),
      });
      if (id !== this.jobId || epoch !== this.requestEpoch) return;
      if (this.pageUrl !== location.href) {
        this.resetForRoute();
        this.render();
        this.body.append(
          ui("p", "网页已切换，请在新页面重新点击翻译。", "notice"),
        );
        return;
      }
      const hadReplacement = !!this.replacement;
      if (job.article && this.extraction) {
        this.article = job.article;
        this.revision = job.revision ?? this.revision + 1;
        if (this.replacement) this.replacement.append(job.article);
        else {
          this.replacement = this.makeReplacement(this.extraction, job.article);
        }
      }
      this.busy = job.status === "pending" || job.status === "running";
      this.failed = job.status === "failed";
      this.launcher.update(this.pageState());
      if (
        job.status === "succeeded" &&
        this.autoContinue &&
        this.queued.length
      ) {
        await this.nextBatch();
        return;
      }
      if ((!hadReplacement && this.replacement) || !this.busy) this.render();
      if (this.failed) {
        this.collapse(false);
        this.showError(
          new Error(
            job.error || "部分翻译未完成，未处理的段落保留原文。请重试。",
          ),
        );
      } else if (this.busy) {
        const count = this.replacement?.count ?? 0;
        this.title.textContent = count
          ? `语境 · 已显示 ${count} 段`
          : "语境 · 正在翻译";
        if (job.progress?.total)
          this.message.textContent = `已处理 ${job.progress.completed} / ${job.progress.total} ${this.prefs.translationMode === "ai" ? "组" : "段"}，可以边读边等。`;
        this.timer = setTimeout(() => void this.poll(), 200);
      } else if (!this.replacement) {
        this.showError(new Error("未找到译文，请重新翻译。"));
      }
    } catch (error) {
      if (id !== this.jobId || epoch !== this.requestEpoch) return;
      this.busy = false;
      this.render();
      this.showError(error);
      const resume = button("重新查询结果", () => {
        this.busy = true;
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
