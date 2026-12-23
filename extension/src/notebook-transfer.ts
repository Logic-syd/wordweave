import {
  MAX_NOTEBOOK_ROWS,
  notebookPairProof,
  notebookTransfer,
  type NotebookEntry,
} from "../../src/lib/notebook-transfer";
import { sendMessage } from "./protocol";

const origin = "https://weavie.netlify.app";
const destination = origin + "/vocabulary";
const lifetime = 120_000;
const expired = "授权已过期。请重新同步，或使用 JSON 文件。";
const failed = "未能连接网页版。请重试，或使用 JSON 文件。";

type Grant = {
  token: string;
  tabId?: number;
  deadline: number;
  snapshot: ReturnType<typeof notebookTransfer>;
  sync?: { session: string; proof: string };
  claimed: boolean;
};

// Only this trusted notebook tab can start a grant. Reading its snapshot and
// adding favorites are separate, single-use capabilities for the new web tab.
export function bindNotebookTransfer() {
  const button = document.querySelector<HTMLButtonElement>("#transfer")!;
  const dialog = document.querySelector<HTMLDialogElement>("#transfer-dialog")!;
  const count = document.querySelector<HTMLElement>("#transfer-count")!;
  const code = document.querySelector<HTMLElement>("#pair-code")!;
  const status = document.querySelector<HTMLElement>("#transfer-status")!;
  const sendOnly =
    dialog.querySelector<HTMLButtonElement>("#confirm-transfer")!;
  let entries: readonly NotebookEntry[] | undefined;
  let pending: Grant | undefined;
  let timer: number | undefined;
  let saving = false;

  function finish(message: string) {
    pending = undefined;
    clearTimeout(timer);
    code.textContent = "";
    button.textContent = "同步生词";
    button.disabled = saving || !entries;
    status.textContent = message;
  }

  button.addEventListener("click", (event) => {
    if (!event.isTrusted || saving) return;
    if (pending) return finish("已取消本次授权。");
    if (!entries) return;
    count.textContent = String(entries.length);
    sendOnly.disabled = entries.length === 0;
    const random = crypto.getRandomValues(new Uint32Array(1))[0];
    code.textContent = String(random % 1000000).padStart(6, "0");
    dialog.showModal();
  });
  dialog
    .querySelector("#cancel-transfer")!
    .addEventListener("click", () => dialog.close());
  sendOnly.addEventListener("click", (event) => void open(event, false));
  dialog
    .querySelector("#confirm-sync")!
    .addEventListener("click", (event) => void open(event, true));

  function arm(grant: Grant) {
    clearTimeout(timer);
    grant.deadline = Date.now() + lifetime;
    timer = window.setTimeout(() => {
      if (pending === grant) finish(expired);
    }, lifetime);
  }

  async function open(event: Event, sync: boolean) {
    if (
      !event.isTrusted ||
      !dialog.open ||
      pending ||
      saving ||
      !entries ||
      (!sync && !entries.length)
    )
      return;
    dialog.close();
    if (
      !chrome.runtime.onMessageExternal ||
      !/^[a-p]{32}$/.test(chrome.runtime.id)
    )
      return finish(failed);
    const grant: Grant = {
      token: crypto.randomUUID(),
      deadline: 0,
      claimed: false,
      snapshot: notebookTransfer(entries),
    };
    pending = grant;
    arm(grant);
    button.textContent = "取消本次授权";
    status.textContent =
      "等待网页读取，授权 2 分钟内有效。请暂时保留此标签页。";
    try {
      if (sync) {
        const session = crypto.randomUUID();
        const proof = await notebookPairProof(
          chrome.runtime.id,
          grant.token,
          session,
          code.textContent!,
        );
        if (pending !== grant) return;
        grant.sync = { session, proof };
        status.textContent =
          "本次配对码 " + code.textContent + " · 请保留此页，在网页确认同步。";
      }
      const tab = await chrome.tabs.create({ url: "about:blank" });
      if (pending !== grant) return;
      if (tab.id === undefined || tab.id < 0) return finish(failed);
      grant.tabId = tab.id;
      await chrome.tabs.update(tab.id, {
        url:
          destination + "#ww-notebook=" + chrome.runtime.id + "." + grant.token,
      });
    } catch {
      if (pending === grant) finish(failed);
    }
  }

  // Never answer another tab's request. In particular a v1 read grant does
  // not grant permission to write, even if a page guesses the message type.
  chrome.runtime.onMessageExternal?.addListener((message, sender, reply) => {
    const grant = pending;
    if (
      grant?.tabId === undefined ||
      sender.tab?.id !== grant.tabId ||
      sender.id !== undefined ||
      sender.frameId !== 0 ||
      sender.origin !== origin ||
      (sender.url !== destination &&
        sender.url !==
          destination + "#ww-notebook=" + chrome.runtime.id + "." + grant.token)
    )
      return;
    if (Date.now() >= grant.deadline) return finish(expired);

    if (!grant.claimed) {
      if (
        message?.type !== "ww:notebook:claim" ||
        message.token !== grant.token
      )
        return;
      grant.claimed = true;
      if (grant.sync) {
        arm(grant);
        status.textContent =
          "本次配对码 " +
          code.textContent +
          " · 请在网页核对新增词条，2 分钟内有效。";
      } else finish("已交给网页预览。请在网页确认导入。");
      try {
        reply(
          grant.sync ? { ...grant.snapshot, sync: grant.sync } : grant.snapshot,
        );
      } catch {
        finish(failed);
      }
      return;
    }

    if (!grant.sync || message?.token !== grant.sync.session) return;
    if (message.type === "ww:notebook:close") {
      finish("已结束本次连接，插件生词未变。");
      reply({ ok: true });
      return;
    }
    if (message.type !== "ww:notebook:apply") return;
    if (
      !Array.isArray(message.entries) ||
      !message.entries.length ||
      message.entries.length > MAX_NOTEBOOK_ROWS
    ) {
      finish("词条格式无效，未写入。");
      reply({ ok: false });
      return;
    }
    // Consume first. The worker validates, deduplicates and commits in its
    // serialized write queue, even when two notebooks were open.
    saving = true;
    finish("正在将网页收藏加入生词本…");
    void sendMessage<{ added: number; duplicates: number }>({
      type: "ww:notebook:merge",
      entries: message.entries,
    }).then(
      (result) => {
        saving = false;
        finish(
          `插件新增 ${result.added} 条，跳过重复 ${result.duplicates} 条。`,
        );
        reply({ ok: true, ...result });
      },
      (error: unknown) => {
        saving = false;
        finish(error instanceof Error ? error.message : "插件保存失败。");
        reply({ ok: false });
      },
    );
    return true;
  });
  chrome.tabs?.onRemoved?.addListener((id) => {
    if (pending?.tabId === id) finish("网页已关闭，本次授权已取消。");
  });
  window.addEventListener("pagehide", () => finish(""));

  return (next?: readonly NotebookEntry[]) => {
    entries = next;
    button.disabled = saving || (!pending && !entries);
    if (dialog.open) {
      dialog.close();
      status.textContent = "生词本内容有变动，请重新确认。";
    }
  };
}
