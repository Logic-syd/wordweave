"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useUI } from "@/components/interface-language";
import { practiceTitle } from "./daily-lesson";
import {
  lessonHref,
  lessonKey,
  removeSavedLesson,
  savedLessons,
  type SavedLesson,
} from "@/lib/saved-lessons";
export function SavedLessons() {
  const ui = useUI();
  const labels = {
    read: ui("阅读"),
    listen: ui("听力"),
    speak: ui("口语"),
  };
  const [items, setItems] = useState<SavedLesson[]>([]),
    [filter, setFilter] = useState("all"),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<"load" | "remove" | null>(null);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void savedLessons()
        .then((v) => {
          if (live) {
            setItems(v);
            setError(null);
          }
        })
        .catch(() => {
          if (live) setError("load");
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    };
    refresh();
    window.addEventListener("wordweave:local-data", refresh);
    return () => {
      live = false;
      window.removeEventListener("wordweave:local-data", refresh);
    };
  }, []);
  const shown = items.filter(
    (item) => filter === "all" || item.skill === filter,
  );
  return (
    <section
      className="page saved-lessons"
      aria-label={ui("我的听说读收藏", "Saved lessons")}
    >
      <h1>{ui("我的库", "My library")}</h1>
      <p>
        {ui(
          "这里收录你保存的阅读、听力和口语练习。",
          "Find your saved reading, listening and speaking exercises here.",
        )}
      </p>
      <div className="filter-tabs">
        {Object.entries({ all: ui("全部", "All"), ...labels }).map(
          ([value, label]) => (
            <button
              key={value}
              className={filter === value ? "selected" : ""}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ),
        )}
      </div>
      {error && (
        <p role="alert">
          {error === "load"
            ? ui("无法读取收藏", "Unable to load your library.")
            : ui("移除失败，请重试", "Could not remove this item. Try again.")}
        </p>
      )}
      {loading ? (
        <p role="status">{ui("正在读取…")}</p>
      ) : shown.length ? (
        <div className="saved-lesson-grid">
          {shown.map((item) => {
            const title =
              item.skill === "listen"
                ? practiceTitle(ui, item.contentId, item.title)
                : item.title;
            return (
              <article key={lessonKey(item)} className="saved-lesson-card">
                <small>{labels[item.skill]}</small>
                <h2>
                  <Link href={lessonHref(item)}>{title}</Link>
                </h2>
                <div>
                  <Link href={lessonHref(item)}>
                    {ui("继续学习", "Continue")} →
                  </Link>
                  <button
                    type="button"
                    aria-label={ui(
                      `移出我的库：${title}`,
                      `Remove “${title}” from my library`,
                    )}
                    onClick={() => {
                      void removeSavedLesson(item).catch(() =>
                        setError("remove"),
                      );
                    }}
                  >
                    {ui("移出", "Remove")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="saved-empty">
          {ui(
            "还没有保存。遇到想留的内容，点击「保存到我的库」。",
            "Nothing saved yet. Select “Save to my library” to keep a lesson.",
          )}
        </p>
      )}
    </section>
  );
}
