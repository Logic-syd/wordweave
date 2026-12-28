import { notebookTransfer } from "../../src/lib/notebook-transfer";
import { bindAppearancePage } from "./appearance-page";
import {
  expressionTitle,
  NOTEBOOK_PREFIX,
  NOTEBOOK_HIGHLIGHT_KEY,
  NOTEBOOK_PRIORITY_KEY,
  notebookFormIndex,
} from "./notebook-shared";
import { bindNotebookFile } from "./notebook-file";
import {
  sendMessage,
  type NotebookEntry,
  type NotebookSnapshot,
} from "./protocol";
import { spriteIcon, ui } from "./ui";

bindAppearancePage();
document.querySelector(".brand-mark")!.append(spriteIcon());

const search = document.querySelector<HTMLInputElement>("#search")!;
const filters = document.querySelectorAll<HTMLButtonElement>("[data-language]");
const rows = document.querySelector<HTMLElement>("#entries")!;
const row = document.querySelector<HTMLTemplateElement>("#row")!;
const empty = document.querySelector<HTMLElement>("#empty")!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const previous = document.querySelector<HTMLButtonElement>("#previous")!;
const next = document.querySelector<HTMLButtonElement>("#next")!;
const dialog = document.querySelector<HTMLDialogElement>("#remove-dialog")!;
const remove = document.querySelector<HTMLButtonElement>("#confirm-remove")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel-remove")!;
const exportButton = document.querySelector<HTMLButtonElement>("#export")!;
bindNotebookFile();
void bindReadingSwitch("priority", NOTEBOOK_PRIORITY_KEY);
void bindReadingSwitch("highlight", NOTEBOOK_HIGHLIGHT_KEY);
const error = document.querySelector<HTMLElement>("#error")!;
const pageSize = 20;
const parts = new Map([
  ["noun", "名词"],
  ["verb", "动词"],
  ["phrase", "词组"],
  ["adjective", "形容词"],
  ["adverb", "副词"],
  ["other", "其他"],
]);
const date = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short" });

let entries: NotebookEntry[] = [];
let language = "all";
let page = 1;
let revision = 0;
let toRemove: NotebookEntry | undefined;
let stale = false;
let refreshTimer: number | undefined;

async function bindReadingSwitch(name: "priority" | "highlight", key: string) {
  const toggle = document.querySelector<HTMLInputElement>("#notebook-" + name)!;
  const warning = document.querySelector<HTMLElement>("#" + name + "-error")!;
  let saved: boolean | undefined;
  let changesSeen = 0;
  function display(value: unknown) {
    saved = value !== false;
    toggle.checked = saved;
    toggle.hidden = false;
    warning.textContent = "";
  }
  // An update from another notebook tab takes precedence over a delayed read or write.
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local" || !changes[key]) return;
    changesSeen++;
    display(changes[key].newValue);
  });
  toggle.addEventListener("change", async () => {
    const next = toggle.checked;
    const before = changesSeen;
    toggle.disabled = true;
    try {
      await chrome.storage.local.set({ [key]: next });
      if (before === changesSeen) display(next);
    } catch {
      toggle.checked = saved !== false;
      warning.textContent = "设置未保存，请重试。";
    } finally {
      toggle.disabled = false;
    }
  });
  try {
    const result = await chrome.storage.local.get(key);
    if (!changesSeen) display(result[key]);
  } catch {
    if (!changesSeen) warning.textContent = "暂时无法读取设置，请刷新后重试。";
  }
}

function makeRow(entry: NotebookEntry) {
  const article = row.content
    .querySelector("article")!
    .cloneNode(true) as HTMLElement;
  const heading = article.querySelector("h2")!;
  const title = expressionTitle(entry.form, entry.lemma);
  heading.lang = entry.language;
  heading.textContent = title;
  article.querySelector(".language")!.textContent =
    entry.language.toUpperCase();
  article.querySelector(".pos")!.textContent =
    parts.get(entry.partOfSpeech) ?? entry.partOfSpeech;
  article.querySelector(".meaning")!.textContent = entry.meaning;

  const context = article.querySelector<HTMLParagraphElement>(".context p")!;
  context.lang = entry.language;
  const start = notebookFormIndex(entry.sentence, entry.form);
  if (!entry.sentence) {
    context.textContent = "未附带原句";
    context.lang = "zh-CN";
    context.className = "no-example";
  } else if (start < 0) context.textContent = entry.sentence;
  else
    context.append(
      entry.sentence.slice(0, start),
      ui("mark", entry.form),
      entry.sentence.slice(start + entry.form.length),
    );

  const time = article.querySelector("time")!;
  time.dateTime = new Date(entry.savedAt).toISOString();
  time.textContent = date.format(entry.savedAt);
  time.title = new Date(entry.savedAt).toLocaleString("zh-CN");
  const button = article.querySelector("button")!;
  button.setAttribute("aria-label", "移除 " + title);
  button.addEventListener("click", () => {
    toRemove = entry;
    dialog.querySelector("#remove-text")!.textContent =
      `将删除「${title}」的释义和原文语境。`;
    dialog.querySelector("#remove-error")!.textContent = "";
    dialog.showModal();
  });
  return article;
}

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replaceAll("ß", "ss");
}

function render() {
  const query = normalize(search.value.trim());
  const matches = entries.filter(
    (entry) =>
      (language === "all" || entry.language === language) &&
      (!query ||
        [entry.lemma, entry.form, entry.meaning].some((value) =>
          normalize(value).includes(query),
        )),
  );
  for (const button of filters) {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.language === language),
    );
    button.querySelector("span")!.textContent = String(
      button.dataset.language === "all"
        ? entries.length
        : entries.filter((entry) => entry.language === button.dataset.language)
            .length,
    );
  }
  const pages = Math.ceil(matches.length / pageSize);
  page = Math.min(page, Math.max(1, pages));
  rows.replaceChildren(
    ...matches.slice((page - 1) * pageSize, page * pageSize).map(makeRow),
  );
  document.querySelector<HTMLElement>(".columns")!.hidden = !matches.length;
  document.querySelector<HTMLElement>("nav")!.hidden = pages <= 1;
  previous.disabled = page === 1;
  next.disabled = page >= pages;
  document.querySelector("#page")!.textContent = `${page} / ${pages}`;
  document.querySelector("#status")!.textContent =
    `共 ${matches.length} 条` + (pages > 1 ? `，第 ${page} 页` : "");
  empty.hidden = !!matches.length;
  empty.querySelector("h2")!.textContent = entries.length
    ? "没找到匹配的生词"
    : "还没有收藏生词";
  empty.querySelector("p")!.textContent = entries.length
    ? "试试其他关键词或语言。"
    : "点击译文中的词语，再点「加入生词本」。";
  reset.hidden = !entries.length;
}

function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  const large = bytes >= 1024 * 1024;
  return (
    Number((bytes / (large ? 1024 * 1024 : 1024)).toFixed(2)) +
    (large ? " MiB" : " KiB")
  );
}

async function load() {
  clearTimeout(refreshTimer);
  stale = false;
  const current = ++revision;
  try {
    const snapshot = await sendMessage<NotebookSnapshot>({
      type: "ww:notebook:list",
    });
    if (revision !== current) return;
    entries = snapshot.entries;
    const meter = document.querySelector<HTMLProgressElement>("#meter")!;
    meter.max = snapshot.maxBytes;
    meter.value = snapshot.bytes;
    document.querySelector("#usage")!.textContent =
      size(snapshot.bytes) + " / " + size(snapshot.maxBytes);
    render();
    error.hidden = true;
    exportButton.disabled = !entries.length;
    document.querySelector<HTMLElement>("#notebook")!.hidden = false;
  } catch {
    if (revision !== current) return;
    error.hidden = false;
    entries = [];
    rows.replaceChildren();
    exportButton.disabled = true;
    document.querySelector<HTMLElement>("#notebook")!.hidden = true;
    document.querySelector<HTMLElement>("nav")!.hidden = true;
  }
}

function showPage(number: number) {
  page = number;
  render();
  if (document.querySelector(".tools")!.getBoundingClientRect().top < 0)
    document.querySelector(".tools")!.scrollIntoView({ block: "start" });
}

search.addEventListener("input", () => showPage(1));
for (const button of filters)
  button.addEventListener("click", () => {
    language = button.dataset.language!;
    showPage(1);
  });
reset.addEventListener("click", () => {
  search.value = "";
  language = "all";
  showPage(1);
  search.focus();
});
previous.addEventListener("click", () => showPage(page - 1));
next.addEventListener("click", () => showPage(page + 1));
cancel.addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", (event) => {
  if (remove.disabled) event.preventDefault();
});
remove.addEventListener("click", async () => {
  if (!toRemove || remove.disabled) return;
  remove.disabled = cancel.disabled = true;
  try {
    await sendMessage<void>({ type: "ww:notebook:remove", id: toRemove.id });
    dialog.close();
    await load();
  } catch {
    dialog.querySelector("#remove-error")!.textContent = "移除失败，请重试。";
  } finally {
    remove.disabled = cancel.disabled = false;
  }
});
exportButton.addEventListener("click", () => {
  const file = new Blob([JSON.stringify(notebookTransfer(entries))], {
    type: "application/json",
  });
  const link = ui("a");
  link.download = `wordweave-vocabulary-${date.format(new Date())}.json`;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
document.querySelector("#retry")!.addEventListener("click", () => void load());
// Do not reload the entire book for every saved word in background tabs.
chrome.storage?.onChanged?.addListener((changes, area) => {
  if (
    area !== "local" ||
    !Object.keys(changes).some((key) => key.startsWith(NOTEBOOK_PREFIX))
  )
    return;
  stale = true;
  exportButton.disabled = true;
  clearTimeout(refreshTimer);
  if (!document.hidden) refreshTimer = window.setTimeout(load, 80);
});
document.addEventListener("visibilitychange", () => {
  if (stale && !document.hidden) void load();
});
void load();
