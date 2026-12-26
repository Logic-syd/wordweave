"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useUI } from "./interface-language";
import type { NotebookLink } from "@/lib/notebook-claim";
import {
  previewNotebookSync,
  saveNotebookImport,
  type NotebookBatch,
} from "@/lib/notebook-import";
import type { NotebookEntry } from "@/lib/notebook-transfer";
import styles from "./extension-notebook-guide.module.css";

export type SyncPreview = {
  link: NotebookLink;
  batch: NotebookBatch;
  initial: Awaited<ReturnType<typeof previewNotebookSync>>;
};

// Some older words have no timestamp. Their export time changes on each read.
function comparable(entries: NotebookEntry[]) {
  return JSON.stringify(entries.map((entry) => ({ ...entry, savedAt: 0 })));
}

function Entries({
  entries,
  title,
  showContext,
}: {
  entries: NotebookEntry[];
  title: string;
  showContext: boolean;
}) {
  const [limit, setLimit] = useState(4);
  const ui = useUI();
  return (
    <section>
      <p className={styles.summary}>
        {title} · {entries.length}
      </p>
      {!!entries.length && (
        <ul className={styles.examples}>
          {entries.slice(0, limit).map((entry, i) => (
            <li key={i}>
              <span>{entry.language.toUpperCase()}</span>
              <strong lang={entry.language}>{entry.lemma}</strong>
              <span>{entry.meaning}</span>
              {showContext && entry.sentence && (
                <small lang={entry.language}>{entry.sentence}</small>
              )}
            </li>
          ))}
          {entries.length > limit && (
            <li>
              <button
                type="button"
                className={styles.inlineAction}
                onClick={() => setLimit(limit + 25)}
              >
                {ui(
                  `查看更多（剩余 ${entries.length - limit} 条）`,
                  `Show more (${entries.length - limit} left)`,
                )}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

export function NotebookSync({
  link,
  batch,
  initial,
  onDone,
  onCancel,
}: SyncPreview & {
  onDone: (web: number, plugin: number) => void;
  onCancel: () => void;
}) {
  const ui = useUI();
  const dialog = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState(initial);
  const [paired, setPaired] = useState(link.paired);
  const [pin, setPin] = useState("");
  const [includeContext, setIncludeContext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [broken, setBroken] = useState(false);
  const [written, setWritten] = useState<number | null>(null);
  const changed = plan.additions.length + plan.outgoing.length > 0;
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  function cancel() {
    if (busy) return;
    link.close();
    onCancel();
  }

  async function toggle(enabled: boolean) {
    if (busy || written !== null) return;
    setBusy(true);
    setIncludeContext(enabled);
    setError("");
    try {
      setPlan(await previewNotebookSync(batch, enabled));
    } catch {
      setIncludeContext(!enabled);
      setError(
        ui(
          "无法重新读取网页收藏，请检查本机存储。",
          "Could not read favorites. Check browser storage.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (busy || broken || !changed) return;
    setBusy(true);
    setError("");
    let added = written;
    try {
      if (added === null) {
        const fresh = await previewNotebookSync(batch, includeContext);
        if (
          comparable(plan.outgoing) !== comparable(fresh.outgoing) ||
          comparable(plan.additions) !== comparable(fresh.additions)
        ) {
          setPlan(fresh);
          setError(
            ui(
              "本机词条有变动，请重新核对。",
              "Local words changed. Review the updated list.",
            ),
          );
          return;
        }
        if (plan.outgoing.length) {
          try {
            added = await link.apply(plan.outgoing, pin);
          } catch (e) {
            if (e instanceof Error && e.message === "pin") {
              setPaired(false);
              setError(
                ui(
                  "配对码不匹配。请核对插件生词本中的 6 位数字。",
                  "Check the six digits in your extension notebook.",
                ),
              );
            } else {
              setBroken(true);
              setError(
                ui(
                  "未收到插件保存成功的确认。网页未写入，请检查插件容量并从生词本重新同步。",
                  "Could not confirm the extension write. No web changes. Check notebook space and restart from the extension.",
                ),
              );
            }
            return;
          }
        } else {
          added = 0;
          link.close();
        }
        // Separate local stores cannot share a transaction. Retry only the
        // website if the extension already acknowledged its part.
        setWritten(added);
      }
      const result = plan.additions.length
        ? await saveNotebookImport({ entries: plan.additions, invalid: 0 })
        : null;
      onDone(result?.additions.length ?? 0, added);
    } catch {
      setError(
        added === null
          ? ui(
              "无法读取网页收藏，请检查本机存储。",
              "Could not read local favorites.",
            )
          : ui(
              `插件已新增 ${added} 条。网页保存失败，请检查存储空间后重试。`,
              `Added ${added} in the extension. Check browser storage and retry the web save.`,
            ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className={styles.preview + " " + styles.sync}
      aria-labelledby="sync-title"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <div className={styles.previewTitle}>
        <span className={styles.icon}>
          <ArrowLeftRight size={20} aria-hidden="true" />
        </span>
        <h2 id="sync-title">{ui("同步生词", "Sync vocabulary")}</h2>
      </div>
      <p>
        {changed
          ? ui(
              "只补新词，保留学习进度。单边移除的词可能再次加入。",
              "Add missing words locally. Meanings and progress stay intact. Words removed on one side may return.",
            )
          : ui("两边没有需要补充的词条。", "There are no new words to add.")}
      </p>
      <Entries
        title={ui("插件 → 网页", "Extension → Web")}
        entries={plan.additions}
        showContext={false}
      />
      <Entries
        title={ui("网页收藏 → 插件", "Web favorites → Extension")}
        entries={plan.outgoing}
        showContext={includeContext}
      />
      {plan.invalid + plan.skipped > 0 && (
        <p className={styles.warning}>
          {ui(
            `已跳过 ${plan.invalid + plan.skipped} 条格式异常、含敏感信息或超限的词条。`,
            `Skipped ${plan.invalid + plan.skipped} invalid, sensitive or oversized entries.`,
          )}
        </p>
      )}
      {!!plan.outgoing.length && written === null && (
        <>
          <label className={styles.contextToggle}>
            <input
              type="checkbox"
              checked={includeContext}
              aria-label={ui("附带网页原句", "Include web examples")}
              disabled={busy || broken}
              onChange={(e) => void toggle(e.target.checked)}
            />
            {ui("附带网页原句", "Include web examples")}
          </label>
          {!paired && (
            <div className={styles.pin}>
              <label>
                {ui("配对码", "Pairing code")}
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  placeholder="000000"
                  aria-label={ui("配对码", "Pairing code")}
                  value={pin}
                  disabled={busy || broken}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                />
              </label>
              <p>
                {ui(
                  "配对码在插件生词本中，2 分钟内有效。成功后本机会记住插件。",
                  "Check the extension notebook tab. Approval lasts two minutes. This browser will remember the extension after a successful transfer.",
                )}
              </p>
            </div>
          )}
        </>
      )}
      {paired && written === null && (
        <p>
          {ui("本机已配对。", "Paired on this device. ")}
          <button
            type="button"
            className={styles.inlineAction}
            disabled={busy}
            onClick={() => {
              try {
                link.forget();
                setPin("");
                setPaired(false);
              } catch {
                setError(
                  ui(
                    "无法解除配对，请检查本机存储。",
                    "Check browser storage to forget the pairing.",
                  ),
                );
              }
            }}
          >
            {ui("解除配对", "Forget pairing")}
          </button>
        </p>
      )}
      {error && (
        <p className={styles.warning} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={cancel}>
          {changed && !broken && written === null
            ? ui("取消", "Cancel")
            : ui("关闭", "Close")}
        </button>
        {changed && !broken && (
          <button
            className={styles.primary}
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
          >
            {busy
              ? ui("核对中…", "Checking…")
              : written !== null
                ? ui("重试网页保存", "Retry web save")
                : ui("确认同步", "Confirm sync")}
          </button>
        )}
      </div>
    </dialog>
  );
}
