"use client";
import { useEffect, useState } from "react";
import { loadPublishedSample } from "@/lib/daily-feed";
import type { ArticleDetail } from "@/lib/types";
import { SampleReader } from "./sample-reader";
import { useUI } from "./interface-language";

export function PublishedReader({ id }: { id: string }) {
  const ui = useUI();
  const [article, setArticle] = useState<ArticleDetail | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    void loadPublishedSample(id)
      .then((result) => {
        if (!live) return;
        if (result) setArticle(result);
        else setError(true);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [id, retry]);
  if (article) return <SampleReader article={article} />;
  return (
    <main className="page entry-loading">
      <p role={error ? "alert" : "status"}>
        {error
          ? ui(
              "暂时无法下载这篇文章，请检查网络后重试。收藏与进度仍然保留。",
              "Could not download this article. Check your connection and try again. Your bookmarks and progress are saved.",
            )
          : ui("正在打开每日文章…", "Opening the daily article…")}
      </p>
      {error && (
        <button
          className="button secondary"
          onClick={() => {
            setError(false);
            setRetry((n) => n + 1);
          }}
        >
          {ui("重试", "Retry")}
        </button>
      )}
    </main>
  );
}
