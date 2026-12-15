"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bookmark, Check } from "lucide-react";
import { useUI } from "./interface-language";
import type { UI } from "@/lib/ui";
import { practiceSamples } from "@/lib/practice-content";
import { dailyReadings } from "@/lib/daily";
import {
  lessonKey,
  savedLessons,
  saveLesson,
  type Lesson,
} from "@/lib/saved-lessons";

// Only localize built-in titles and the generated prefix, never learner input.
export function practiceTitle(ui: UI, id: string, title: string) {
  const prefix = "练一句 · ";
  if (id.startsWith("word:") && title.startsWith(prefix))
    return ui("练一句", "Practice") + " · " + title.slice(prefix.length);
  return practiceSamples.some(
    (sample) => sample.id === id && sample.title === title,
  )
    ? ui(title)
    : title;
}

export function SaveLessonButton({ lesson }: { lesson: Lesson }) {
  const ui = useUI();
  const [saved, setSaved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const key = lessonKey(lesson);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void savedLessons()
        .then((items) => {
          if (live) setSaved(items.some((item) => lessonKey(item) === key));
        })
        .catch(() => {
          if (live)
            setError(
              "无法读取收藏，请允许浏览器存储。 / Allow browser storage to save items.",
            );
        });
    };
    refresh();
    window.addEventListener("wordweave:local-data", refresh);
    return () => {
      live = false;
      window.removeEventListener("wordweave:local-data", refresh);
    };
  }, [key]);
  return (
    <div className="lesson-save">
      <button
        type="button"
        className="button secondary"
        disabled={saved || busy}
        onClick={async () => {
          if (lock.current) return;
          lock.current = true;
          setBusy(true);
          setError("");
          try {
            await saveLesson(lesson);
            setSaved(true);
          } catch (e) {
            setError(e instanceof Error ? e.message : "保存失败 / Save failed");
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        {saved ? <Check size={16} /> : <Bookmark size={16} />}{" "}
        {saved
          ? ui("已保存到我的库", "Saved")
          : busy
            ? ui("正在保存", "Saving")
            : ui("保存到我的库", "Save to my library")}
      </button>
      {error && <p role="alert">{ui(error)}</p>}
    </div>
  );
}
export function DailyLessonBar({
  day,
  lesson,
  readingPart,
  publication,
}: {
  day: string;
  lesson: Lesson;
  readingPart?: 0 | 1;
  publication?: { date: string; provider: string };
}) {
  const ui = useUI();
  const title = {
    listen: ui("今日听力", "Daily listening"),
    speak: ui("今日口语", "Daily speaking"),
    read: ui("今日阅读", "Daily reading"),
  }[lesson.skill];
  const readingParts =
    readingPart !== undefined && lesson.skill === "read"
      ? dailyReadings(publication?.date ?? day).map((_, index) => index)
      : [];
  return (
    <section
      className="daily-lesson"
      aria-label={ui("每日精选", "Daily selection")}
      data-day={day}
      data-content-id={lesson.contentId}
    >
      <div>
        <strong>
          {publication && publication.date < day
            ? ui("最近一期阅读", "Latest reading")
            : title}
        </strong>
        <small>
          <time>{publication?.date ?? day}</time> ·{" "}
          {publication
            ? publication.provider === "OpenAI"
              ? ui("OpenAI 编辑", "Processed with OpenAI")
              : ui("DeepSeek 编辑", "Processed with DeepSeek")
            : ui("精选轮换", "Curated rotation")}
        </small>
        {publication && publication.date < day && (
          <small className="daily-edition-status">
            {ui(
              "今日新内容尚未发布，先读最近一期。",
              "Today’s edition is not available yet. Here’s the latest one.",
            )}
          </small>
        )}
      </div>
      {readingParts.length > 1 && (
        <nav
          className="daily-reading-switch"
          aria-label={ui("今日英语阅读篇目", "Today's English articles")}
        >
          {readingParts.map((part) => (
            <Link
              key={part}
              href={part === 0 ? "/read" : "/read?part=2"}
              prefetch={false}
              onNavigate={(event) => {
                // Both articles are already loaded. Keep the reader shell and
                // viewport in place while updating the shareable URL.
                event.preventDefault();
                if (part !== readingPart)
                  window.history.pushState(
                    null,
                    "",
                    part === 0 ? "/read" : "/read?part=2",
                  );
              }}
              aria-current={readingPart === part ? "page" : undefined}
            >
              <span>
                {part === 0
                  ? ui("第一篇", "Article 1")
                  : ui("第二篇", "Article 2")}
              </span>
            </Link>
          ))}
        </nav>
      )}
      <SaveLessonButton key={lessonKey(lesson)} lesson={lesson} />
      <Link className="daily-library-link" href="/library">
        {ui("我的库", "My library")} →
      </Link>
    </section>
  );
}
