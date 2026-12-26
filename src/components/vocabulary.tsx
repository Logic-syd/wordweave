"use client";
import { useLanguage } from "@/components/interface-language";
import { ExtensionNotebookGuide } from "./extension-notebook-guide";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Heart,
  Headphones,
  Mic2,
  NotebookPen,
  Search,
} from "lucide-react";
import type { VocabularyView, UserWord } from "@/lib/types";
import { WordCard, statusLabels } from "./word-card";
import { practiceTitle } from "./daily-lesson";
import { sampleVocabulary } from "@/lib/sample-storage";
import { browserFetch } from "@/lib/browser-api";
import { learningAppearance, practicePath } from "@/lib/learning-links";
export function Vocabulary({ initial }: { initial: VocabularyView[] }) {
  const { language: interfaceLanguage, ui } = useLanguage();
  const [words, setWords] = useState(initial);
  const [language, setLanguage] = useState("all");
  const [status, setStatus] = useState("all");
  const [source, setSource] = useState("all");
  const [favorites, setFavorites] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const [selected, setSelected] = useState<VocabularyView | null>(null);
  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const response = await browserFetch("/api/vocabulary", {
          cache: "no-store",
        });
        const personal = response.ok ? await response.json() : null;
        if (!disposed)
          setWords((previous) => [
            ...(Array.isArray(personal)
              ? personal
              : previous.filter((w) => !w.id.startsWith("sample-"))),
            ...sampleVocabulary().filter((w) => w.user),
          ]);
      } catch {
        /* Keep the current list when offline. */
      }
    };
    void refresh();
    window.addEventListener("wordweave:vocabulary", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      window.removeEventListener("wordweave:vocabulary", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const search = query.toLocaleLowerCase();
  const filtered = words.filter(
    (w) =>
      (language === "all" || w.language === language) &&
      (status === "all" || w.user?.status === status) &&
      (source === "all" ||
        w.appearances.some(
          (a) => (learningAppearance(a).skill ?? "read") === source,
        )) &&
      (!favorites || w.user?.favorite) &&
      (!search ||
        `${w.lemma} ${w.meaning}`.toLocaleLowerCase().includes(search) ||
        w.appearances.some((a) => a.form.toLocaleLowerCase().includes(search))),
  );
  if (source === "extension") {
    const added = (word: VocabularyView) =>
      word.appearances.find((a) => a.skill === "extension")?.savedAt ?? 0;
    filtered.sort((a, b) => added(b) - added(a));
  }
  const visible = filtered.slice(0, limit).map((word) => ({
    ...word,
    appearances: word.appearances.map(learningAppearance),
  }));
  const due = words.filter(
    (w) =>
      w.language === "de" &&
      ["LEARNING", "KNOWN"].includes(w.user?.status ?? "") &&
      w.user?.dueAt &&
      new Date(w.user.dueAt) <= new Date(),
  );
  function update(user: UserWord) {
    if (!selected) return;
    setWords((prev) =>
      prev.map((w) => (w.id === selected.id ? { ...w, user } : w)),
    );
    setSelected((prev) => (prev ? { ...prev, user } : null));
  }
  return (
    <main className="page vocabulary-page">
      <div className="page-title-row">
        <div>
          <h1>{ui("单词库")}</h1>
          <p className="page-subtitle">{ui("听说读，共用一个单词库。")}</p>
        </div>
        <span className="word-count">
          {words.length}
          <small>
            {ui("个语境词条", words.length === 1 ? "entry" : "entries")}
          </small>
        </span>
      </div>
      <ExtensionNotebookGuide
        onImported={() => {
          setSource("extension");
          setLanguage("all");
          setStatus("all");
          setFavorites(false);
          setQuery("");
          setLimit(50);
        }}
      />
      {due.length > 0 && (
        <div className="review-invitation">
          <span>
            <strong>{due.length}</strong>{" "}
            {ui(
              "个德语词待复习",
              due.length === 1
                ? "German word due for review"
                : "German words due for review",
            )}
          </span>
          <Link href="/new?mode=german">
            {ui("读一篇复习故事")}
            <ArrowUpRight size={16} />
          </Link>
        </div>
      )}
      <div className="collection-toolbar">
        <div className="filter-tabs">
          {[
            ["all", ui("全部语言")],
            ["en", ui("英语")],
            ["de", ui("德语")],
          ].map(([v, l]) => (
            <button
              key={v}
              className={language === v ? "selected" : ""}
              aria-pressed={language === v}
              onClick={() => setLanguage(v)}
            >
              {l}
            </button>
          ))}
        </div>
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label={ui("搜索词条", "Search vocabulary")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={ui("搜索词语或含义…")}
          />
        </label>
      </div>
      <div className="vocabulary-filters">
        <label>
          {ui("遇见它的地方")}
          <select
            aria-label={ui("词条来源筛选", "Filter by source")}
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="all">{ui("全部来源")}</option>
            <option value="listen">{ui("听力")}</option>
            <option value="speak">{ui("口语")}</option>
            <option value="read">{ui("阅读")}</option>
            <option value="extension">
              {ui("插件生词本", "Extension notebook")}
            </option>
          </select>
        </label>
        <label>
          {ui("学习状态")}
          <select
            aria-label={ui("学习状态筛选", "Filter by learning status")}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">{ui("全部状态")}</option>
            {Object.entries(statusLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {ui(l)}
              </option>
            ))}
          </select>
        </label>
        <button
          className={`chip favorite-filter ${favorites ? "selected" : ""}`}
          aria-pressed={favorites}
          onClick={() => setFavorites(!favorites)}
        >
          <Heart size={15} fill={favorites ? "currentColor" : "none"} />
          {ui("只看收藏")}
        </button>
      </div>
      {filtered.length ? (
        <div className="vocabulary-list">
          {visible.map((w) => (
            <div className="vocabulary-row" key={w.id}>
              <button
                className="vocabulary-word"
                onClick={() => setSelected(w)}
              >
                <div className="vocabulary-word-top">
                  <span
                    className={`language-tag ${w.language === "de" ? "sage" : "rose"}`}
                  >
                    {w.language === "de" ? "DE" : "EN"}
                  </span>
                  <h2>
                    {w.language === "de" && w.grammar.article ? (
                      <span className="article-gender">
                        {w.grammar.article}{" "}
                      </span>
                    ) : null}
                    {w.lemma}
                  </h2>
                  {w.user?.favorite && (
                    <Heart
                      size={15}
                      className="favorite-heart"
                      fill="currentColor"
                    />
                  )}
                </div>
                <p>{w.meaning}</p>
                <div className="word-row-meta">
                  <span className={`status-tag status-${w.user?.status}`}>
                    {ui(statusLabels[w.user?.status ?? "NEW"])}
                  </span>
                  <span>
                    {ui(
                      `遇见 ${w.user?.exposureCount ?? 0} 次`,
                      `Seen ${w.user?.exposureCount ?? 0}×`,
                    )}
                  </span>
                  {[
                    ...new Set(w.appearances.map((a) => a.skill ?? "read")),
                  ].map((skill) => (
                    <span
                      key={skill}
                      className="word-source-badge"
                      data-skill={skill}
                    >
                      {skill === "extension"
                        ? ui("插件生词本", "Extension notebook")
                        : skill === "listen"
                          ? ui("听力")
                          : skill === "speak"
                            ? ui("口语")
                            : ui("阅读")}
                    </span>
                  ))}
                  {w.user?.dueAt && (
                    <span>
                      {new Date(w.user.dueAt) <= new Date()
                        ? ui("待复习")
                        : `${ui("下次：")} ${new Date(w.user.dueAt).toLocaleDateString(interfaceLanguage)}`}
                    </span>
                  )}
                </div>
              </button>
              <details className="appearance-details">
                <summary>
                  {ui("出现过的语境")}
                  <span>{w.appearances.length}</span>
                </summary>
                {w.appearances.length ? (
                  w.appearances.map((a, i) => (
                    <div className="appearance" key={`${a.articleId}-${i}`}>
                      {a.skill === "extension" ? (
                        <span
                          className="word-source-badge"
                          data-skill="extension"
                        >
                          {ui("插件生词本", "Extension notebook")}
                          {a.savedAt !== undefined &&
                            " · " +
                              new Date(a.savedAt).toLocaleDateString(
                                interfaceLanguage,
                              )}
                        </span>
                      ) : (
                        <a
                          href={a.href ?? `/read/${a.articleId}#${a.sourceId}`}
                        >
                          <span
                            className="word-source-badge"
                            data-skill={a.skill ?? "read"}
                          >
                            {a.skill === "listen"
                              ? ui("听力")
                              : a.skill === "speak"
                                ? ui("口语")
                                : ui("阅读")}
                          </span>
                          {a.skill === "listen" || a.skill === "speak"
                            ? practiceTitle(ui, a.articleId, a.title)
                            : a.title}
                          <ArrowUpRight size={14} />
                        </a>
                      )}
                      <p lang={w.language}>{a.sentence || a.form}</p>
                    </div>
                  ))
                ) : (
                  <p className="muted">
                    {ui("原文章已删除。你保存的词义、例句和学习记录仍然保留。")}
                  </p>
                )}
              </details>
              <div className="word-practice-actions">
                <Link
                  prefetch={false}
                  href={`/listen?word=${encodeURIComponent(w.id)}`}
                >
                  <Headphones size={14} />
                  {ui("听这个词")}
                </Link>
                <Link
                  prefetch={false}
                  href={`${practicePath("speak")}?word=${encodeURIComponent(w.id)}`}
                >
                  <Mic2 size={14} />
                  {ui("用它说一句")}
                </Link>
              </div>
            </div>
          ))}
          {filtered.length > limit && (
            <button
              type="button"
              className="button full"
              onClick={() => setLimit(limit + 50)}
            >
              {ui(
                `加载更多（还剩 ${filtered.length - limit} 条）`,
                `Show more (${filtered.length - limit} left)`,
              )}
            </button>
          )}
        </div>
      ) : (
        <div className="empty-state">
          <NotebookPen size={32} />
          <h3>
            {favorites ? ui("还没有收藏的词") : ui("这里还没有符合条件的词")}
          </h3>
          <p>{ui("听力、口语和阅读中收藏的表达，都会来到这里。")}</p>
          <Link href="/library" className="button primary">
            {ui("去读一篇")}
          </Link>
        </div>
      )}
      <p className="vocabulary-footnote">
        {ui(
          "“遇见”记录阅读和练习中的语境。只有你主动收藏或选择学习状态，才会改变复习安排。",
        )}
      </p>
      {selected && (
        <WordCard
          word={selected}
          onClose={() => setSelected(null)}
          onUpdate={update}
        />
      )}
    </main>
  );
}
