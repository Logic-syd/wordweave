"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { previewNotebookSync } from "@/lib/notebook-import";
import {
  NOTEBOOK_LIMIT,
  notebookSyncKey,
  notebookTransfer,
  type NotebookEntry,
} from "@/lib/notebook-transfer";
import { useUI } from "./interface-language";
import styles from "./extension-notebook-guide.module.css";

async function downloadFavorites(entries: NotebookEntry[]) {
  const file = notebookTransfer(entries);
  const encoder = new TextEncoder();
  // Hash a bounded batch at a time. Never reuse web record IDs in a file.
  const batchSize = 32;
  for (let i = 0; i < file.entries.length; i += batchSize) {
    await Promise.all(
      file.entries.slice(i, i + batchSize).map(async (word) => {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          encoder.encode(notebookSyncKey(word)),
        );
        word.id = Array.from(new Uint8Array(digest, 0, 16), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
      }),
    );
  }
  const blob = new Blob([JSON.stringify(file)], { type: "application/json" });
  if (blob.size > NOTEBOOK_LIMIT) throw new Error("size");
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    link.download = "wordweave-web-favorites.json";
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function NotebookExport() {
  const ui = useUI();
  const [result, setResult] = useState<
    "busy" | "failed" | { count: number; skipped: number } | null
  >(null);

  async function exportFavorites() {
    if (result === "busy") return;
    setResult("busy");
    try {
      const { outgoing, skipped } = await previewNotebookSync(
        { entries: [], invalid: 0 },
        false,
      );
      if (outgoing.length) await downloadFavorites(outgoing);
      setResult({ count: outgoing.length, skipped });
    } catch {
      setResult("failed");
    }
  }

  return (
    <>
      <button
        type="button"
        className={styles.upload}
        onClick={exportFavorites}
        disabled={result === "busy"}
      >
        <FileDown size={16} aria-hidden="true" />
        {result === "busy"
          ? ui("正在导出…", "Exporting…")
          : ui("导出网页收藏", "Export web favorites")}
      </button>
      {result === "failed" && (
        <p role="alert" className={styles.notice}>
          {ui(
            "导出失败，请检查浏览器的存储和下载权限。",
            "Export failed. Check browser storage and download permissions.",
          )}
        </p>
      )}
      {result && typeof result === "object" && (
        <p role="status">
          {result.count
            ? ui(
                `已导出 ${result.count} 条网页收藏。`,
                result.count === 1
                  ? "Exported 1 favorite."
                  : `Exported ${result.count} favorites.`,
              )
            : ui("没有可导出的网页收藏。", "No web favorites to export.")}
          {result.skipped > 0 &&
            ui(
              `另有 ${result.skipped} 条因格式、隐私保护或 4 MiB 大小限制未导出。`,
              ` ${result.skipped} omitted due to formatting, privacy checks or the 4 MiB limit.`,
            )}
        </p>
      )}
    </>
  );
}
