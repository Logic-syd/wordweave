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
.launcher[hidden]{display:none!important}
.launcher-button{position:relative;display:grid;place-items:center;width:50px;height:50px;padding:6px;border:4px solid var(--ww-surface);border-radius:50%;background:var(--ww-accent);color:var(--ww-on-accent);box-shadow:0 3px 18px var(--ww-shadow);transition:transform .16s,background .16s}
.launcher-button:hover{background:var(--ww-accent-hover);transform:scale(1.06)}
.launcher-button .sprite{color:inherit;width:32px;height:32px}
.launcher-button[data-state=translating]{border-color:var(--ww-tint);border-top-color:var(--ww-strong);animation:ww-pulse 1s ease-in-out infinite alternate}
.launcher-dot{display:none;position:absolute;right:-2px;bottom:-1px;width:12px;height:12px;border:2px solid var(--ww-surface);border-radius:50%;background:var(--ww-success)}
.launcher-button[data-state=translated] .launcher-dot{display:block}
.launcher-button[data-state=error] .launcher-dot{display:block;background:var(--ww-danger)}
.launcher-hint{position:absolute;right:60px;top:12px;white-space:nowrap;padding:6px 10px;background:var(--ww-surface);color:var(--ww-text);border:1px solid var(--ww-line);border-radius:9px;box-shadow:0 2px 12px var(--ww-shadow);opacity:0;pointer-events:none;transition:opacity .16s}
.launcher:hover .launcher-hint,.launcher:focus-within .launcher-hint{opacity:1}
.launcher-dismiss,.launcher-details{position:absolute;width:22px;height:22px;min-height:0;line-height:1;padding:0;border-radius:50%;color:var(--ww-muted);opacity:0;transition:opacity .16s}
.launcher-dismiss{right:0;top:-18px}
.launcher-details{right:0;bottom:-21px}
.launcher:hover .launcher-dismiss,.launcher:hover .launcher-details,.launcher:focus-within .launcher-dismiss,.launcher:focus-within .launcher-details{opacity:1}
@keyframes ww-pulse{to{box-shadow:0 0 0 5px color-mix(in srgb,var(--ww-accent) 42%,transparent)}}
@media(prefers-reduced-motion:reduce){.launcher-button{animation:none!important;transition:none}.launcher-hint,.launcher-dismiss,.launcher-details{transition:none}}
`;
