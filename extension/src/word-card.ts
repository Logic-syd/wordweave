import type { OccurrenceView } from "../../src/lib/types";
import { expressionTitle, notebookFormIndex } from "./notebook-shared";
import { sendMessage } from "./protocol";
import { button, ui } from "./ui";

export class WordCard {
  private node: HTMLElement | null = null;
  private trigger: HTMLElement | null = null;
  private selected: OccurrenceView | null = null;
  private refreshNotebook?: () => void;
  private keyboard = (event: KeyboardEvent) => {
    if (event.key === "Escape" && this.node) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  };
  constructor(
    private root: ShadowRoot,
    private onClose: () => void = () => {},
  ) {
    root.addEventListener("keydown", this.keyboard as EventListener);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.refreshNotebook?.();
    });
  }
  open(occurrence: OccurrenceView, trigger: HTMLElement, jobId?: string) {
    this.node?.remove();
    this.selected = occurrence;
    this.trigger = trigger;
    this.refreshNotebook = undefined;
    this.render(jobId);
    this.node
      ?.querySelector<HTMLButtonElement>("button")
      ?.focus({ preventScroll: true });
  }
  refreshSavedState() {
    this.refreshNotebook?.();
  }
  close() {
    this.node?.remove();
    this.node = null;
    this.refreshNotebook = undefined;
    this.selected = null;
    if (this.trigger?.isConnected) this.trigger.focus({ preventScroll: true });
    this.trigger = null;
    this.onClose();
  }
  private render(jobId?: string) {
    const occurrence = this.selected;
    if (!occurrence) return;
    const { word, form, meaning, sentence, verifiedLemma } = occurrence;
    const title = expressionTitle(form, word.lemma);
    // Older articles may reuse a dictionary entry with different wording
    // or a different sense. Only attach its notes to the matching expression.
    const matchingForm =
      word.lemma === form ||
      (word.language === "en" &&
        title.replace(/^[A-Z]/, (c) => c.toLowerCase()) === word.lemma);
    const sameTerm =
      (matchingForm || verifiedLemma === word.lemma) &&
      word.meaning === meaning;
    const card = ui("section", undefined, "word-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", `词卡：${title}`);
    const topline = ui("div", undefined, "row between");
    const close = button("×", () => this.close(), "quiet close");
    close.setAttribute("aria-label", "关闭词卡");
    topline.append(
      ui(
        "span",
        word.language === "de" ? "DEUTSCH · 语境词卡" : "ENGLISH · 语境词卡",
        "muted",
      ),
      close,
    );
    const heading = ui("div", undefined, "row between");
    const feedback = ui("p", "", "message error");
    feedback.setAttribute("role", "status");
    const speak = button(
      "朗读",
      () => this.speak(title, word.language, feedback),
      "quiet speak",
    );
    const label = ui("h2", title);
    label.lang = word.language;
    heading.append(label, speak);
    card.append(topline, heading, ui("p", meaning, "meaning"));
    if (sameTerm && !matchingForm && verifiedLemma)
      card.append(ui("p", "原形 " + verifiedLemma, "muted"));
    if (jobId) card.append(this.notebookActions(occurrence, jobId));
    const original = ui("section", undefined, "section");
    original.append(
      ui("span", "原文完整句子", "muted"),
      ui("p", sentence, "sentence"),
    );
    card.append(original);
    if (sameTerm && word.explanation && word.explanation !== meaning) {
      const explanation = ui("section", undefined, "section");
      explanation.append(
        ui("span", "表达说明", "muted"),
        ui("p", word.explanation),
      );
      card.append(explanation);
    }
    if (sameTerm && word.example === sentence && word.exampleTranslation)
      original.append(ui("p", word.exampleTranslation, "muted"));
    if (
      sameTerm &&
      word.example &&
      word.example !== sentence &&
      notebookFormIndex(word.example, form) >= 0
    ) {
      const example = ui("section", undefined, "section");
      example.append(
        ui("span", "再看一个例句", "muted"),
        ui("p", word.example, "sentence"),
        ui("p", word.exampleTranslation, "muted"),
      );
      card.append(example);
    }
    if (sameTerm && word.grammar.note) {
      const grammar = ui("details", undefined, "section");
      grammar.append(ui("summary", "一点基础语法"), ui("p", word.grammar.note));
      card.append(grammar);
    }
    card.append(feedback);
    this.node?.replaceWith(card);
    if (!card.isConnected) this.root.append(card);
    this.node = card;
  }
  private notebookActions(occurrence: OccurrenceView, jobId: string) {
    // Capture only the current card. A late reply cannot change another word.
    const ref = {
      jobId,
      occurrenceId: occurrence.id,
      vocabularyId: occurrence.vocabularyId,
    };
    const box = ui("div", undefined, "notebook-actions");
    const feedback = ui("p", "", "message error");
    feedback.setAttribute("role", "status");
    let saved: boolean | undefined;
    let pending = false;
    const label = ui("span", "加入生词本");
    const toggle = button(
      "",
      () => void update(saved === undefined ? undefined : !saved),
      "bookmark",
    );
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 20 20");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(icon.namespaceURI, "path");
    path.setAttribute(
      "d",
      "M5 2h10a1 1 0 0 1 1 1v15l-6-4-6 4V3a1 1 0 0 1 1-1Z",
    );
    icon.append(path);
    toggle.append(icon, label);
    const open = button(
      "生词本 ↗",
      () => {
        void sendMessage({ type: "ww:notebook:open" }).catch(() => {
          feedback.textContent = "无法打开，请从插件弹窗进入生词本。";
        });
      },
      "quiet",
    );
    open.setAttribute("aria-label", "打开生词本");
    box.append(toggle, open, feedback);
    async function update(desired?: boolean) {
      if (pending) return;
      pending = true;
      toggle.disabled = true;
      feedback.textContent = "";
      try {
        const result = await sendMessage<{ saved: boolean }>(
          desired === undefined
            ? { type: "ww:notebook:state", ...ref }
            : { type: "ww:notebook:set", saved: desired, ...ref },
        );
        saved = result.saved;
        label.textContent = saved ? "已加入" : "加入生词本";
        toggle.title = saved ? "点击从本机生词本移除" : "仅保存在本机";
        toggle.setAttribute("aria-pressed", String(saved));
      } catch (error) {
        if (saved === undefined) label.textContent = "重试读取生词本";
        feedback.textContent =
          error instanceof Error
            ? error.message
            : "无法更新生词本，请稍后重试。";
      } finally {
        toggle.disabled = false;
        pending = false;
      }
    }
    this.refreshNotebook = () => void update();
    this.refreshNotebook();
    return box;
  }
  private speak(text: string, language: string, feedback: HTMLElement) {
    if (!("speechSynthesis" in window)) {
      feedback.textContent = "当前浏览器不支持朗读。";
      return;
    }
    const voice = window.speechSynthesis
      .getVoices()
      .find((voice) =>
        new RegExp(`^${language === "de" ? "de" : "en"}(?:-|_|$)`, "i").test(
          voice.lang,
        ),
      );
    if (!voice) {
      feedback.textContent = `没有可用的${language === "de" ? "德语" : "英语"}语音，请在设备设置中安装对应语音包。`;
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = 0.85;
    utterance.onerror = () => {
      feedback.textContent = "语音播放失败，请检查设备语音设置。";
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }
}
