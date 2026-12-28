import {
  MAX_NOTEBOOK_ROWS,
  NOTEBOOK_LIMIT,
  NOTEBOOK_VERSION,
  notebookSyncKey,
  parseNotebookEntry,
} from "../../src/lib/notebook-transfer";
import { expressionTitle } from "./notebook-shared";
import {
  sendMessage,
  type NotebookEntry,
  type NotebookSnapshot,
} from "./protocol";
import { button, ui } from "./ui";

async function preview(file: File) {
  if (file.size > NOTEBOOK_LIMIT + 1024)
    throw new Error("文件超过 4 MiB，请选择生词本导出的 JSON 文件。");
  const raw = await file.text().then((text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  });
  if (raw?.version !== NOTEBOOK_VERSION || !Array.isArray(raw.entries))
    throw new Error("无法识别文件，请选择语境生词本导出的 JSON 文件。");
  if (raw.entries.length > MAX_NOTEBOOK_ROWS)
    throw new Error("文件中的词条过多，请分批导入。");

  const { entries } = await sendMessage<NotebookSnapshot>({
    type: "ww:notebook:list",
  });
  const seen = new Set(entries.map(notebookSyncKey));
  const additions: NotebookEntry[] = [];
  let invalid = 0;
  for (const value of raw.entries) {
    const entry = parseNotebookEntry(value);
    if (!entry) {
      invalid++;
      continue;
    }
    const key = notebookSyncKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push(entry);
  }
  return {
    additions,
    invalid,
    duplicates: raw.entries.length - invalid - additions.length,
  };
}

function showImport(file: File) {
  // The close event is queued. A quick second file pick can precede it.
  document.querySelector("#notebook-file-dialog:not([open])")?.remove();
  const dialog = ui("dialog");
  dialog.id = "notebook-file-dialog";
  const heading = ui("h2", "正在核对生词…");
  heading.id = "notebook-file-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  const actions = ui("div");
  const close = button("取消", () => dialog.close());
  close.id = "cancel-file";
  actions.append(close);
  dialog.append(heading, actions);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("cancel", (event) => {
    if (close.disabled) event.preventDefault();
  });
  dialog.showModal();

  function finish(title: string, message: string) {
    heading.textContent = title;
    close.textContent = "关闭";
    close.id = "close-file";
    close.disabled = false;
    actions.replaceChildren(close);
    dialog.replaceChildren(heading, ui("p", message), actions);
    close.focus();
  }

  void preview(file).then(
    ({ additions, duplicates, invalid }) => {
      if (!dialog.open) return;
      const skipped = `重复 ${duplicates} 条，格式无效 ${invalid} 条。`;
      if (!additions.length) {
        finish(
          "没有可新增的生词",
          duplicates || invalid ? skipped : "文件里还没有生词。",
        );
        return;
      }
      heading.textContent = `可新增 ${additions.length} 条生词`;
      const examples = ui("ul");
      for (const entry of additions.slice(0, 4)) {
        const item = ui("li");
        const label = ui("strong", expressionTitle(entry.form, entry.lemma));
        label.lang = entry.language;
        item.append(
          ui("span", entry.language.toUpperCase()),
          label,
          ui("span", entry.meaning),
        );
        examples.append(item);
      }
      actions.before(ui("p", skipped), examples);
      if (additions.length > 4)
        actions.before(ui("p", `另有 ${additions.length - 4} 条。`));
      actions.before(
        ui(
          "p",
          "仅在本机添加新词，保留已有词条。旧文件可能包含你之前移除的词。",
        ),
      );
      const confirm = button(
        "确认导入",
        async () => {
          if (!dialog.open || confirm.disabled) return;
          close.disabled = confirm.disabled = true;
          confirm.textContent = "正在保存…";
          try {
            const result = await sendMessage<{
              added: number;
              duplicates: number;
            }>({
              type: "ww:notebook:merge",
              entries: additions,
            });
            finish(
              "导入完成",
              `已新增 ${result.added} 条，跳过 ${duplicates + invalid + result.duplicates} 条。`,
            );
          } catch (error) {
            finish(
              "导入失败",
              error instanceof Error
                ? error.message
                : "请检查本机存储空间后重试。",
            );
          }
        },
        "primary",
      );
      confirm.id = "confirm-file";
      actions.append(confirm);
    },
    (error) => {
      if (dialog.open)
        finish(
          "无法读取生词",
          error instanceof Error ? error.message : "请重新选择文件。",
        );
    },
  );
}

export function bindNotebookFile() {
  const trigger = document.querySelector<HTMLButtonElement>("#import-file")!;
  const input = ui("input");
  input.id = "notebook-file";
  input.type = "file";
  input.accept = ".json,application/json";
  input.hidden = true;
  document.body.append(input);
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.addEventListener("click", (event) => {
    if (event.isTrusted) input.click();
  });
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file && !document.querySelector("dialog[open]")) showImport(file);
  });
}
