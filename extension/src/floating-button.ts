import { button, spriteIcon, ui } from "./ui";
import type { PageState } from "./protocol";

export class FloatingButton {
  readonly element = ui("div", undefined, "launcher");
  private main: HTMLButtonElement;
  private hint = ui("span", "翻译本页", "launcher-hint");
  constructor(onClick: () => void, onDetails: () => void) {
    this.main = button("", onClick, "launcher-button");
    this.main.append(spriteIcon(), ui("span", "", "launcher-dot"));
    const dismiss = button(
      "×",
      () => {
        this.element.hidden = true;
      },
      "launcher-dismiss",
    );
    dismiss.setAttribute("aria-label", "本页隐藏悬浮按钮");
    const details = button("⋯", onDetails, "launcher-details");
    details.setAttribute("aria-label", "打开翻译控制面板");
    this.element.append(this.hint, this.main, dismiss, details);
    this.element.hidden = true;
    this.update({ phase: "original", hasResult: false });
  }
  show(enabled: boolean) {
    this.element.hidden = !enabled;
  }
  update(state: PageState) {
    const label =
      state.phase === "translating"
        ? "正在翻译 · 点击恢复原文"
        : state.phase === "translated"
          ? "恢复原文"
          : state.phase === "error"
            ? "查看翻译问题"
            : state.hasResult
              ? "显示翻译"
              : "翻译本页";
    this.main.setAttribute("aria-label", `语境：${label}`);
    this.main.title = label;
    this.main.dataset.state = state.phase;
    this.main.setAttribute(
      "aria-pressed",
      String(state.phase === "translated"),
    );
    this.hint.textContent = label;
  }
}

export const FLOATING_STYLE = `
.launcher{position:fixed;right:12px;top:55%;z-index:2147483647;pointer-events:auto;font:13px/1.4 system-ui,sans-serif}
.launcher[hidden]{display:none!important}.launcher-button{position:relative;display:grid;place-items:center;width:50px;height:50px;padding:6px;border:4px solid #fff;border-radius:50%;background:#f3a7c0;color:#73334c;box-shadow:0 3px 18px #5b263c29;transition:transform .16s,background .16s}
.launcher-button:hover{background:#f6b9ce;transform:scale(1.06)}.launcher-button .sprite{width:32px;height:32px}.launcher-button[data-state=translating]{border-color:#f8dce6;border-top-color:#a9426b;animation:ww-pulse 1s ease-in-out infinite alternate}
.launcher-dot{display:none;position:absolute;right:-2px;bottom:-1px;width:12px;height:12px;border:2px solid white;border-radius:50%;background:#5c9e78}.launcher-button[data-state=translated] .launcher-dot{display:block}.launcher-button[data-state=error] .launcher-dot{display:block;background:#c87346}
.launcher-hint{position:absolute;right:60px;top:12px;white-space:nowrap;padding:6px 10px;background:#fff;color:#654c57;border:1px solid #eedee5;border-radius:9px;box-shadow:0 2px 12px #48263310;opacity:0;pointer-events:none;transition:opacity .16s}
.launcher:hover .launcher-hint,.launcher:focus-within .launcher-hint{opacity:1}.launcher-dismiss,.launcher-details{position:absolute;width:22px;height:22px;min-height:0;line-height:1;padding:0;border:1px solid #eedee5;border-radius:50%;background:#fff;color:#826672;opacity:0;transition:opacity .16s}.launcher-dismiss{right:0;top:-18px}.launcher-details{right:0;bottom:-21px}.launcher:hover .launcher-dismiss,.launcher:hover .launcher-details,.launcher:focus-within .launcher-dismiss,.launcher:focus-within .launcher-details{opacity:1}
@keyframes ww-pulse{to{box-shadow:0 0 0 5px #f5c7d96b}}@media(prefers-reduced-motion:reduce){.launcher-button{animation:none!important;transition:none}.launcher-hint{transition:none}}
`;
