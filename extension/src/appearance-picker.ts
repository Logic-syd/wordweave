import { themes, type Appearance } from "./appearance";
import { bindAppearancePage } from "./appearance-page";
import { spriteIcon, ui } from "./ui";

const icons = {
  palette:
    "M12 3a9 9 0 1 0 0 18c1.6 0 2.3-1.6 1.4-2.8-1-1.3-.1-3.2 1.6-3.2h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z M7.5 13h.2M9 8.8h.2M13.2 7.4h.2M17 10h.2",
  close: "M6 6l12 12M6 18 18 6",
  system: "M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Z M12 18v3M8 21h8",
  light:
    "M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  dark: "M20.7 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.7 14Z",
};

function icon(name: keyof typeof icons) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", icons[name]);
  svg.append(path);
  return svg;
}

export function bindAppearancePicker() {
  document.querySelector(".brand-mark")!.append(spriteIcon());
  const dialog = ui("dialog");
  dialog.id = "appearance-dialog";
  dialog.setAttribute("aria-labelledby", "appearance-title");
  dialog.setAttribute("closedby", "any");
  const header = ui("header");
  const title = ui("h2", "外观");
  title.id = "appearance-title";
  const close = ui("button");
  close.type = "button";
  close.id = "appearance-close";
  close.setAttribute("aria-label", "关闭外观设置");
  close.append(icon("close"));
  close.addEventListener("click", () => dialog.close());
  header.append(title, close);

  const palettes = ui("fieldset", undefined, "theme-choices");
  palettes.append(ui("legend", "主题色"));
  const modes = ui("fieldset", undefined, "mode-choices");
  modes.append(ui("legend", "显示模式"));
  const status = ui("p");
  status.id = "appearance-status";
  status.setAttribute("role", "status");
  dialog.append(header, palettes, modes, status);
  document.body.append(dialog);

  const inputs: HTMLInputElement[] = [];
  const revisions = { theme: 0, mode: 0 };
  let pending = 0;
  let opener: HTMLButtonElement;
  function choice<K extends keyof Appearance>(
    key: K,
    value: Appearance[K],
    name: string,
    symbol: Element,
  ) {
    const label = ui("label");
    const input = ui("input");
    input.type = "radio";
    input.name = key;
    input.value = value;
    input.setAttribute(`data-${key}-choice`, value);
    input.addEventListener("change", async () => {
      // A mode change must not hide a failed theme save, or vice versa.
      const request = ++revisions[key];
      if (pending === 0) {
        status.classList.remove("error");
        status.textContent = "正在保存…";
      }
      pending++;
      try {
        await update({ [key]: value });
      } catch {
        if (request !== revisions[key]) return;
        // bindAppearancePage has already restored the previous selection.
        if (!dialog.open) opener.closest("header")!.after(status);
        status.classList.add("error");
        status.textContent = "外观保存失败，未保存的选项已恢复。请重试。";
      } finally {
        pending--;
        if (pending === 0 && !status.classList.contains("error"))
          status.textContent = "已保存";
      }
    });
    inputs.push(input);
    label.append(input, symbol, name);
    return label;
  }
  for (const theme of themes) {
    const swatch = ui("span", undefined, "theme-swatch");
    swatch.style.backgroundColor = theme.swatch;
    palettes.append(choice("theme", theme.id, theme.name, swatch));
  }
  modes.append(
    choice("mode", "system", "跟随系统", icon("system")),
    choice("mode", "light", "浅色", icon("light")),
    choice("mode", "dark", "深色", icon("dark")),
  );
  const update = bindAppearancePage((appearance) => {
    for (const input of inputs)
      input.checked =
        appearance[input.name as keyof Appearance] === input.value;
  });

  for (const toggle of document.querySelectorAll<HTMLButtonElement>(
    ".appearance-toggle",
  )) {
    toggle.prepend(icon("palette"));
    toggle.setAttribute("aria-controls", dialog.id);
    toggle.addEventListener("click", () => {
      opener = toggle;
      dialog.append(status);
      if (pending === 0 && !status.classList.contains("error"))
        status.textContent = "选择后自动保存";
      dialog.showModal();
    });
  }
}
