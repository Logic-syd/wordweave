"use client";

import { useEffect, useRef, useState } from "react";
import { BookMarked, CircleCheck, FileUp, X } from "lucide-react";
import { useUI } from "./interface-language";
import { claimNotebook, type NotebookClaim } from "@/lib/notebook-claim";
import { NotebookSync, type SyncPreview } from "./notebook-sync";
import {
  MAX_NOTEBOOK_FILE,
  parseNotebook,
  previewNotebookImport,
  previewNotebookSync,
  saveNotebookImport,
  type NotebookPlan,
} from "@/lib/notebook-import";
import styles from "./extension-notebook-guide.module.css";

type View =
  | { kind: "idle" | "loading" }
  | ({ kind: "sync" } & SyncPreview)
  | { kind: "synced"; web: number; plugin: number }
  | { kind: "error"; reason: "connection" | "size" | "format" | "storage" }
  | { kind: "preview"; plan: NotebookPlan; saving: boolean; failed?: boolean }
  | { kind: "done"; added: number; skipped: number };

export function NotebookImport({ onImported }: { onImported: () => void }) {
  const ui = useUI();
  const [view, setView] = useState<View>({ kind: "idle" });
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);

  async function prepare(source: Promise<unknown>, direct = false) {
    if (busy.current) return;
    busy.current = true;
    setView({ kind: "loading" });
    let reason: "connection" | "format" | "storage" = direct
      ? "connection"
      : "format";
    let claim: NotebookClaim | undefined;
    try {
      const raw = await source;
      if (direct) claim = raw as NotebookClaim;
      reason = "format";
      const batch = parseNotebook(claim ? claim.snapshot : raw);
      reason = "storage";
      if (claim?.link) {
        const initial = await previewNotebookSync(batch);
        setView({ kind: "sync", batch, link: claim.link, initial });
        return;
      }
      const plan = await previewNotebookImport(batch);
      setView({ kind: "preview", plan, saving: false });
    } catch {
      claim?.link?.close();
      setView({ kind: "error", reason });
    } finally {
      busy.current = false;
    }
  }

  useEffect(() => {
    // Defer until hydration is complete. Claiming also erases the one-use
    // fragment, so a second effect or a refresh cannot replay it.
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const request = claimNotebook();
      if (request) void prepare(request, true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const modal = dialog.current;
    if (view.kind !== "preview" || !modal) return;
    modal.showModal();
    return () => modal.close();
  }, [view.kind]);

  async function confirm() {
    if (busy.current || view.kind !== "preview" || !view.plan.additions.length)
      return;
    busy.current = true;
    setView({ ...view, saving: true, failed: false });
    try {
      // Only save what was actually shown as new in this preview.
      const result = await saveNotebookImport({
        entries: view.plan.additions,
        invalid: view.plan.invalid,
      });
      setView({
        kind: "done",
        added: result.additions.length,
        skipped: view.plan.duplicates + result.duplicates + result.invalid,
      });
      if (result.additions.length) onImported();
    } catch {
      setView({ ...view, saving: false, failed: true });
    } finally {
      busy.current = false;
    }
  }

  function cancel() {
    if (!busy.current) setView({ kind: "idle" });
  }

  const errors = {
    connection: ui(
      "授权已失效或无法连接。请回到插件生词本重新导入，或选择导出的 JSON 文件。",
      "Could not connect. Start again from the extension or choose an exported JSON file.",
    ),
    size: ui(
      "文件超出生词本的 4 MiB 容量，请选择插件导出的文件。",
      "This file exceeds the 4 MiB notebook limit. Choose an extension export.",
    ),
    format: ui(
      "无法读取此文件。请在插件生词本中点「导出 JSON」并选择原文件。",
      "Choose an unmodified JSON file exported from the extension notebook.",
    ),
    storage: ui(
      "无法读取单词库，请允许本站使用本地存储。",
      "Allow local storage for this site to read your vocabulary.",
    ),
  };

  const plan = view.kind === "preview" ? view.plan : null;
  const count = plan?.additions.length ?? 0;
  const english =
    plan?.additions.filter((e) => e.language === "en").length ?? 0;
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        accept=".json,application/json"
        aria-label={ui("选择生词本文件", "Choose notebook file")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file || busy.current) return;
          if (file.size > MAX_NOTEBOOK_FILE)
            return setView({ kind: "error", reason: "size" });
          void prepare(file.text().then((text) => JSON.parse(text)));
        }}
      />
      <button
        type="button"
        className={styles.upload}
        onClick={() => input.current?.click()}
        disabled={
          view.kind === "loading" ||
          view.kind === "preview" ||
          view.kind === "sync"
        }
      >
        <FileUp size={16} aria-hidden="true" />
        {ui("导入 JSON", "Import JSON")}
      </button>
      {view.kind === "loading" && (
        <p className={styles.notice} role="status">
          {ui("正在核对本机词条…", "Checking local entries…")}
        </p>
      )}
      {view.kind === "error" && (
        <p role="alert" className={styles.notice}>
          {errors[view.reason]}
        </p>
      )}
      {view.kind === "sync" && (
        <NotebookSync
          {...view}
          onCancel={cancel}
          onDone={(web, plugin) => {
            setView({ kind: "synced", web, plugin });
            if (web) onImported();
          }}
        />
      )}
      {(view.kind === "done" || view.kind === "synced") && (
        <div className={styles.notice} role="status">
          <CircleCheck size={17} aria-hidden="true" />
          <span>
            {view.kind === "synced"
              ? ui(
                  `网页新增 ${view.web} 条，插件新增 ${view.plugin} 条。`,
                  `Added ${view.web} on the web and ${view.plugin} in the extension.`,
                )
              : ui(
                  `已导入 ${view.added} 条，跳过 ${view.skipped} 条。原有学习记录已保留。`,
                  `Imported ${view.added}, skipped ${view.skipped}. Existing progress was preserved.`,
                )}
          </span>
          <button
            type="button"
            aria-label={ui("关闭提示", "Dismiss")}
            onClick={cancel}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {view.kind === "preview" && plan && (
        <dialog
          ref={dialog}
          aria-labelledby="notebook-preview-title"
          className={styles.preview}
          onCancel={(event) => {
            event.preventDefault();
            cancel();
          }}
        >
          <div className={styles.previewTitle}>
            <span className={styles.icon}>
              <BookMarked size={20} aria-hidden="true" />
            </span>
            <h2 id="notebook-preview-title">
              {ui("导入插件生词", "Import from notebook")}
            </h2>
          </div>
          <p className={styles.summary}>
            {count
              ? ui(
                  `新增 ${count} 条 · 英语 ${english}，德语 ${count - english}`,
                  `${count} new · English ${english}, German ${count - english}`,
                )
              : plan.duplicates
                ? ui(
                    "这些词都已在单词库中。",
                    "All valid entries are already in your vocabulary.",
                  )
                : plan.invalid
                  ? ui("没有可导入的有效词条。", "No valid entries to import.")
                  : ui("生词本还是空的。", "Your notebook is empty.")}
          </p>
          {plan.duplicates > 0 && (
            <p>
              {ui(
                `跳过重复词条 ${plan.duplicates} 条，保留原学习进度。`,
                `Skipping ${plan.duplicates} duplicates. Existing progress stays unchanged.`,
              )}
            </p>
          )}
          {plan.invalid > 0 && (
            <p className={styles.warning}>
              {ui(
                `有 ${plan.invalid} 条格式不正确，已跳过。`,
                `Skipping ${plan.invalid} invalid entries.`,
              )}
            </p>
          )}
          {count > 0 && (
            <>
              <ul className={styles.examples}>
                {plan.additions.slice(0, 4).map((entry, i) => (
                  <li key={i}>
                    <span>{entry.language.toUpperCase()}</span>
                    <strong lang={entry.language}>{entry.lemma}</strong>
                    <span>{entry.meaning}</span>
                  </li>
                ))}
              </ul>
              {count > 4 && (
                <p>{ui(`另有 ${count - 4} 条`, `Plus ${count - 4} more`)}</p>
              )}
              <p>
                {ui(
                  "新词和原句将收藏到此浏览器，标为「想学」。本次导入不上传数据，不调用 AI。两端不会自动同步。",
                  "New words and examples will be saved as favorites to learn in this browser. Importing uses no server or AI. Changes do not sync automatically.",
                )}
              </p>
            </>
          )}
          {view.failed && (
            <p role="alert" className={styles.warning}>
              {ui(
                "保存失败，本次没有写入。请检查浏览器存储空间后重试。",
                "Nothing was saved. Check browser storage and retry.",
              )}
            </p>
          )}
          <div className={styles.actions}>
            <button type="button" onClick={cancel} disabled={view.saving}>
              {count ? ui("取消", "Cancel") : ui("关闭", "Close")}
            </button>
            {count > 0 && (
              <button
                type="button"
                className={styles.primary}
                onClick={confirm}
                disabled={view.saving}
              >
                {view.saving
                  ? ui("正在保存…", "Saving…")
                  : ui(`确认导入 ${count} 条`, `Import ${count}`)}
              </button>
            )}
          </div>
        </dialog>
      )}
    </>
  );
}
