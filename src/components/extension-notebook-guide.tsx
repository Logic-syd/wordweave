"use client";

import Link from "next/link";
import { ArrowRight, BookMarked, ChevronDown, Puzzle } from "lucide-react";
import { useUI } from "./interface-language";
import { SpriteIcon } from "./sprite-icon";
import { NotebookExport } from "./notebook-export";
import { NotebookImport } from "./notebook-import";
import styles from "./extension-notebook-guide.module.css";

export function ExtensionNotebookGuide({
  onImported,
}: {
  onImported?: () => void;
}) {
  const ui = useUI();
  return (
    <div className={styles.guide}>
      <details>
        <summary>
          <span className={styles.icon}>
            <SpriteIcon size={25} />
          </span>
          <span className={styles.caption}>
            <strong>{ui("插件生词本", "Extension notebook")}</strong>
            <span>
              {ui(
                "手动补齐两边的收藏，不会自动同步或联动删除。",
                "Add missing favorites manually. Changes won’t sync automatically, including deletions.",
              )}
            </span>
          </span>
          <span className={styles.toggle}>
            <span>{ui("怎么同步", "How to sync")}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        </summary>
        <div className={styles.body}>
          <p>
            {ui(
              "在电脑浏览器右上角，依次点击",
              "In the top right of your desktop browser, select",
            )}
          </p>
          <ol className={styles.path}>
            <li>
              <Puzzle size={16} aria-hidden="true" />
              {ui("扩展程序", "Extensions")}
            </li>
            <li>
              <ArrowRight size={14} aria-hidden="true" />{" "}
              <SpriteIcon size={20} />
              {ui("语境", "Wordweave")}
            </li>
            <li>
              <ArrowRight size={14} aria-hidden="true" />{" "}
              <BookMarked size={16} aria-hidden="true" />
              {ui("生词本", "Notebook")}
            </li>
          </ol>
          <p>
            {ui(
              "插件 1.4.0 起，点「同步生词」，选「双向同步」或「只导入网页」。首次向插件发送收藏时，在网页输入插件显示的配对码。",
              "In version 1.4.0 or later, select Sync words, then Two-way sync or Import to web only. The first time you send favorites to the extension, enter its pairing code on the website.",
            )}
          </p>
          <p>
            {ui(
              "核对新增词条后再确认。如果另一边还收藏着已移除的词，同步时可能会重新加入。",
              "Check the proposed additions before confirming. A removed word may return if it’s still saved on the other side.",
            )}
          </p>
          <p>
            {ui(
              "插件 1.3.0 可点「导入网页单词库」。从 1.2.0 起，也可在插件点「导出 JSON」，再到网页点「导入 JSON」。",
              "In version 1.3.0, choose Import to web vocabulary. From version 1.2.0, you can also export JSON from the extension and import it on the website.",
            )}
          </p>
          <p>
            {ui(
              "要把网页收藏复制到插件，先在单词库点「导出网页收藏」，再到插件 1.4.0 或更高版本点「导入 JSON」。文件不含原句和学习进度。",
              "To copy web favorites to the extension, select Export web favorites in Vocabulary, then Import JSON in version 1.4.0 or later. The file excludes examples and learning progress.",
            )}
          </p>
          {onImported ? (
            <NotebookExport />
          ) : (
            <Link href="/vocabulary">
              {ui("打开网页单词库", "Open web vocabulary")}{" "}
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </div>
      </details>
      {onImported && <NotebookImport onImported={onImported} />}
    </div>
  );
}
