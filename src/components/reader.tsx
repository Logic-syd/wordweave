"use client";
import { useLanguage, useUI } from "./interface-language";
import type { UI } from "@/lib/ui";

import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  createContext,
  useContext,
  useMemo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Settings2,
  Sparkles,
  X,
  AlertCircle,
} from "lucide-react";
import type { ArticleDetail, OccurrenceView, UserWord } from "@/lib/types";
import { settingsSchema, type Settings, type Segment } from "@/lib/schemas";
import { useHydrated } from "./use-hydrated";
import { WordCard } from "./word-card";
import { SettingsFields } from "./settings-fields";
import { RetentionControl } from "./retention-control";
import { GenerationAllowance } from "./generation-allowance";
import { browserFetch } from "@/lib/browser-api";
import { LocalAiNotice } from "./browser-ai-settings";
import { sampleWithProgress, saveSampleProgress } from "@/lib/sample-storage";
import { saveLocalProgress } from "@/lib/browser-store";
import { ArticleInbox } from "./article-inbox";
import { rememberReading } from "@/lib/learning-entry";
import { DailyLessonBar, SaveLessonButton } from "./daily-lesson";
import { StudyIntro } from "./study-intro";
import { ReadingSource } from "./reading-source";
import { englishProseWordCount } from "@/lib/markdown";
type SavedSegment = Segment & { occurrenceId?: string };
const markdownPlugins = [remarkGfm];
const EMPTY_OCCURRENCES: OccurrenceView[] = [];
const GENERATION_STALE_MS = 6 * 60_000;
const generationStages = [
  {
    id: "preparing",
    label: "准备文章",
    description: "正在整理正文与学习目标",
  },
  {
    id: "translating",
    label: "生成内容",
    description: "正在生成学习版",
  },
  {
    id: "validating",
    label: "检查内容",
    description: "正在检查段落对应、代码与词卡",
  },
  {
    id: "saving",
    label: "保存文章",
    description: "正在保存学习版与词卡",
  },
];
function timestamp(value: string | null | undefined) {
  const result = value ? Date.parse(value) : NaN;
  return Number.isFinite(result) ? result : 0;
}
function elapsedTime(milliseconds: number, ui: UI) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return ui(`${seconds} 秒`, `${seconds} s`);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return ui(`${clock} 分钟`, `${clock} min`);
}

// Persisted progress and error strings come from the browser and server
// generators. Translate them only when displaying them, never in the request.
function readerMessage(message: string, ui: UI) {
  const progress = message.match(
    /^已处理 (\d+) \/ (\d+) 个分块(，部分段落保留原文)?$/,
  );
  if (progress)
    return ui(
      message,
      `Processed ${progress[1]} of ${progress[2]} sections.${progress[3] ? " Some paragraphs remain in the original language." : ""}`,
    );
  const retry = message.match(/^(.+) 等待约 (\d+) 秒后重试一次。$/);
  if (retry)
    return ui(
      message,
      `${ui(retry[1])} Retrying once in about ${retry[2]} seconds.`,
    );
  const validation = message.match(
    /^模型输出未通过校验：(.+)。已有版本未受影响。$/,
  );
  if (validation)
    return ui(
      message,
      `Validation failed. ${ui(validation[1])} Your previous version is unchanged.`,
    );
  const words = message.match(
    /^实际覆盖 (\d+) 个新词，与设置的 (\d+) 个不一致，已拒绝保存。可重试或调整设置。$/,
  );
  if (words)
    return ui(
      message,
      `The model used ${words[1]} new words instead of ${words[2]}. Nothing was saved. Try again or adjust your settings.`,
    );
  const density = message.match(
    /^模型把短段落拆成了过多零散词。该段最多保留 (\d+) 个连续完整表达，其他内容请自然翻译成中文。$/,
  );
  if (density)
    return ui(
      message,
      `The model kept too many isolated words. This paragraph allows up to ${density[1]} complete expressions.`,
    );
  return ui(message);
}
function GenerationElapsed({ startedAt }: { startedAt: number }) {
  const ui = useUI();
  const hydrated = useHydrated();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return (
    <span className="reader-generation-elapsed">
      {ui("已用时")}{" "}
      {hydrated && startedAt ? elapsedTime(now - startedAt, ui) : "—"}
    </span>
  );
}
type TermContextValue = {
  occurrences: OccurrenceView[];
  firstIds: Map<string, string>;
  gloss: string;
  clickedGloss: Set<string>;
  hydrated: boolean;
  open: (o: OccurrenceView) => void;
};
const TermContext = createContext<TermContextValue | null>(null);
function MarkdownLink({
  href,
  children,
}: {
  href?: string;
  children?: React.ReactNode;
}) {
  const ui = useUI();
  const context = useContext(TermContext);
  if (context && href?.startsWith("/__term/")) {
    const occurrence = context.occurrences.find((o) => o.id === href.slice(8));
    if (!occurrence) return <span>{children}</span>;
    const show =
      occurrence.word.user?.status !== "KNOWN" &&
      (context.gloss === "all" ||
        (context.gloss === "first" &&
          context.firstIds.get(occurrence.vocabularyId) === occurrence.id) ||
        (context.gloss === "click" && context.clickedGloss.has(occurrence.id)));
    return (
      <span className="annotated-term">
        <button
          className={`term-button ${occurrence.word.user?.favorite ? "favorited" : ""}`}
          data-occurrence={occurrence.id}
          disabled={!context.hydrated}
          aria-label={ui("查看词卡：", "View word card: ") + occurrence.form}
          onClick={() => context.open(occurrence)}
        >
          {children}
        </button>
        {show && <span className="gloss">（{occurrence.meaning}）</span>}
      </span>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
function ImagePlaceholder({ alt }: { alt?: string }) {
  const ui = useUI();
  return (
    <span className="reader-image-placeholder">
      {ui("[图片", "[Image")}
      {alt ? ui("：", ": ") + alt : ""}]
    </span>
  );
}
// Stable component identities keep terms, code and keyboard focus mounted while
// progress feedback or a wordcard updates elsewhere in the reader.
const readingComponents: Components = {
  a: MarkdownLink,
  // Article and model image URLs are not fetched automatically: they may track
  // readers or be instructions embedded in untrusted source material.
  img: ImagePlaceholder,
  pre: ({ children }) => (
    <div className="code-scroll">
      <pre>{children}</pre>
    </div>
  ),
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
};
function readerFetch(path: string, options?: RequestInit) {
  return path.includes("/local-article-")
    ? browserFetch(path, options)
    : fetch(path, options);
}
export function Reader({
  initial,
  configured,
  autoGenerate,
  initialSettings,
  local = false,
  daily,
  dailyPart,
}: {
  initial: ArticleDetail;
  configured: boolean;
  autoGenerate: boolean;
  initialSettings: Settings;
  local?: boolean;
  daily?: string;
  dailyPart?: 0 | 1;
}) {
  const hydrated = useHydrated();
  const ui = useUI();
  const { language } = useLanguage();
  const locale = language === "zh" ? "zh-CN" : language;
  const browserLocal = initial.id.startsWith("local-article-");
  useEffect(() => {
    rememberReading(initial.id);
  }, [initial.id]);
  const [article, setArticle] = useState(initial);
  const attribution = article.publication?.attribution;
  const proseWords = useMemo(
    () =>
      article.language === "en"
        ? englishProseWordCount(article.sourceBlocks)
        : 0,
    [article.language, article.sourceBlocks],
  );
  const [view, setView] = useState(initial.progress?.view ?? "learning");
  const [gloss, setGloss] = useState(
    initial.progress?.glossMode ?? initial.defaultGlossMode,
  );
  const [selected, setSelected] = useState<OccurrenceView | null>(null);
  const [settings, setSettings] = useState(initialSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [inboxExpanded, setInboxExpanded] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [progressError, setProgressError] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const [localGenerationStart, setLocalGenerationStart] = useState(0);
  const [saveState, setSaveState] = useState("");
  const [completed, setCompleted] = useState(
    initial.progress?.completed ?? false,
  );
  const active = useRef(initial.progress?.paragraphId ?? "p0001");
  const autoStarted = useRef(false);
  const genLock = useRef(false);
  const generationRequest = useRef<AbortController | null>(null);
  const generationVersionBeforeRequest = useRef(initial.version?.id ?? null);
  const observedServerGeneration = useRef(Boolean(initial.generationStartedAt));
  const terminalGeneration = useRef<ArticleDetail | null>(null);

  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgress = useRef<Record<string, unknown>>({});
  const [clickedGloss, setClickedGloss] = useState<Set<string>>(
    () => new Set(),
  );
  const generationProgress = article.generationProgress;
  const startedAt =
    timestamp(generationProgress?.startedAt) ||
    timestamp(article.generationStartedAt) ||
    localGenerationStart;
  const lastProgressAt = timestamp(generationProgress?.updatedAt) || startedAt;
  const hasGeneration = generating || Boolean(article.generationStartedAt);
  const staleGeneration =
    hasGeneration &&
    Boolean(lastProgressAt && clock - lastProgressAt >= GENERATION_STALE_MS);
  const pending = hasGeneration && !staleGeneration;
  const persist = useCallback(
    (data: Record<string, unknown>) => {
      if (local) {
        try {
          saveSampleProgress(initial.id, data);
          setSaveState("进度保存在这个浏览器");
        } catch (error) {
          setSaveState(error instanceof Error ? error.message : "保存失败");
        }
        return;
      }
      if (browserLocal) {
        void saveLocalProgress(initial.id, data)
          .then(() => setSaveState("进度保存在这个浏览器"))
          .catch(() => setSaveState("本地保存失败，请检查浏览器存储空间"));
        return;
      }
      pendingProgress.current = { ...pendingProgress.current, ...data };
      if (progressTimer.current) clearTimeout(progressTimer.current);
      progressTimer.current = setTimeout(() => {
        const payload = pendingProgress.current;
        pendingProgress.current = {};
        void readerFetch(`/api/articles/${initial.id}/progress`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          keepalive: true,
        })
          .then((r) => {
            setSaveState(r.ok ? "阅读进度已保存" : "进度保存失败，请检查连接");
          })
          .catch(() => setSaveState("进度保存失败，请检查连接"));
      }, 400);
    },
    [initial.id, local, browserLocal],
  );
  useEffect(
    () => () => {
      if (progressTimer.current) clearTimeout(progressTimer.current);
      if (initial.id.startsWith("local-article-"))
        generationRequest.current?.abort("page-closed");
      if (Object.keys(pendingProgress.current).length)
        void readerFetch(`/api/articles/${initial.id}/progress`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pendingProgress.current),
          keepalive: true,
        });
    },
    [initial.id],
  );
  const refresh = useCallback(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const r = await readerFetch(`/api/articles/${initial.id}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!r.ok) throw new Error("无法查询文章状态");
      const data = (await r.json()) as ArticleDetail;
      setArticle(data);
      setProgressError("");
      if (data.generationStartedAt) observedServerGeneration.current = true;
      const savedNewVersion = Boolean(
        data.version &&
        data.version.id !== generationVersionBeforeRequest.current &&
        !data.generationStartedAt &&
        !data.generationError,
      );
      const recordedFailure = Boolean(
        observedServerGeneration.current &&
        !data.generationStartedAt &&
        data.generationError,
      );
      if (savedNewVersion) setError("");
      if ((savedNewVersion || recordedFailure) && generationRequest.current) {
        // The server can finish even if a proxy keeps the original POST open.
        terminalGeneration.current = data;
        generationRequest.current.abort("generation-finished");
      }
      return data;
    } catch {
      setProgressError("暂时无法读取最新生成进度，请稍后重试。");
      return undefined;
    } finally {
      clearTimeout(timeout);
      window.dispatchEvent(new Event("wordweave:generation-budget"));
    }
  }, [initial.id]);
  const runGeneration = useCallback(async () => {
    if (genLock.current) return;
    genLock.current = true;
    generationVersionBeforeRequest.current = article.version?.id ?? null;
    observedServerGeneration.current = false;
    terminalGeneration.current = null;
    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), GENERATION_STALE_MS);
    generationRequest.current = controller;
    setLocalGenerationStart(start);
    setClock(start);
    setGenerating(true);
    setError("");
    setProgressError("");
    setArticle((previous) => ({
      ...previous,
      generationStartedAt: new Date(start).toISOString(),
      generationError: null,
      generationProgress: {
        stage: "preparing",
        completed: 0,
        total: 0,
        startedAt: new Date(start).toISOString(),
        updatedAt: new Date(start).toISOString(),
      },
    }));
    const showSuccessfulVersion = (
      latest: ArticleDetail | null | undefined,
    ) => {
      if (
        latest?.version &&
        !latest.generationStartedAt &&
        !latest.generationError
      ) {
        setSettings(settingsSchema.parse(latest.version.settings));
        setView("learning");
        persist({ view: "learning" });
        setShowSettings(false);
      }
    };
    try {
      const r = await readerFetch(`/api/articles/${initial.id}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
        signal: controller.signal,
      });
      const result = await r.json().catch(() => null);
      if (!r.ok && r.status !== 409)
        throw new Error(
          result?.error || "生成请求中断，正在读取最新保存结果。",
        );
      const latest = await refresh();
      showSuccessfulVersion(latest);
    } catch (e) {
      if (controller.signal.reason === "generation-finished") {
        showSuccessfulVersion(terminalGeneration.current);
      } else {
        setError(
          controller.signal.aborted
            ? "本次等待已结束，正在读取最新保存结果。"
            : e instanceof Error
              ? e.message
              : "生成失败，请稍后重试",
        );
        await refresh();
      }
    } finally {
      clearTimeout(timeout);
      window.dispatchEvent(new Event("wordweave:generation-budget"));
      generationRequest.current = null;
      genLock.current = false;
      setGenerating(false);
    }
  }, [initial.id, article.version?.id, settings, refresh, persist]);
  useEffect(() => {
    if (autoGenerate && !autoStarted.current) {
      autoStarted.current = true;
      window.history.replaceState(null, "", `/read/${initial.id}`);
      if (!initial.generationStartedAt)
        queueMicrotask(() => void runGeneration());
    }
  }, [autoGenerate, initial.id, initial.generationStartedAt, runGeneration]);
  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!cancelled) timer = setTimeout(() => void poll(), 2000);
    };
    timer = setTimeout(() => void poll(), 700);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pending, refresh]);
  useEffect(() => {
    if (!hasGeneration || !lastProgressAt) return;
    // The elapsed label ticks independently; do not reparse the entire Markdown
    // article every second just to advance a clock.
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.max(0, lastProgressAt + GENERATION_STALE_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [hasGeneration, lastProgressAt]);
  useLayoutEffect(() => {
    const hash = window.location.hash.slice(1);
    // Library links still resume saved progress. The daily switch must never
    // jump to a paragraph selected by a previous IntersectionObserver.
    const target = hash || (!daily && initial.progress?.paragraphId);
    if (target) {
      document
        .getElementById(target)
        ?.scrollIntoView({ block: "start", behavior: "instant" });
      active.current = target;
    }
    if (!daily) return;

    const key = "wordweave.daily-viewport";
    const previous = history.scrollRestoration;
    history.scrollRestoration = "manual";
    try {
      const raw = sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      const navigation = performance.getEntriesByType("navigation")[0] as
        PerformanceNavigationTiming | undefined;
      if (!hash && raw && (!navigation || navigation.type === "reload")) {
        const saved = JSON.parse(raw);
        if (
          saved.id === initial.id &&
          saved.width === innerWidth &&
          Number.isFinite(saved.y)
        )
          window.scrollTo({ top: saved.y, behavior: "instant" });
      }
    } catch {
      /* Storage is optional. */
    }

    function saveViewport() {
      try {
        sessionStorage.setItem(
          key,
          JSON.stringify({ id: initial.id, width: innerWidth, y: scrollY }),
        );
      } catch {
        /* Storage is optional. */
      }
    }
    window.addEventListener("pagehide", saveViewport);
    return () => {
      window.removeEventListener("pagehide", saveViewport);
      history.scrollRestoration = previous;
    };
  }, [daily, initial.id, initial.progress?.paragraphId]);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries
          .filter((e) => e.isIntersecting)
          .sort(
            (a, b) => a.boundingClientRect.top - b.boundingClientRect.top,
          )[0];
        if (first && first.target.id !== active.current) {
          active.current = first.target.id;
          persist({ paragraphId: first.target.id });
        }
      },
      { rootMargin: "-20% 0px -60% 0px", threshold: 0 },
    );
    document
      .querySelectorAll("[data-paragraph]")
      .forEach((e) => observer.observe(e));
    return () => observer.disconnect();
  }, [article.version?.id, view, persist]);
  function switchView(next: string) {
    if (view === next) return;
    const id = active.current;
    const before = document.getElementById(id)?.getBoundingClientRect().top;
    setView(next);
    persist({ view: next, paragraphId: id });
    requestAnimationFrame(() => {
      const after = document.getElementById(id)?.getBoundingClientRect().top;
      if (before !== undefined && after !== undefined)
        window.scrollBy({ top: after - before, behavior: "instant" });
    });
  }
  function changeRetention(retention: Settings["retention"]) {
    if (settings.retention === retention) return;
    if (!local) {
      setSettings((previous) => ({ ...previous, retention }));
      setShowSettings(true);
      return;
    }
    const id = active.current;
    const before = document.getElementById(id)?.getBoundingClientRect().top;
    try {
      saveSampleProgress(initial.id, { retention, paragraphId: id });
      const next = sampleWithProgress(initial);
      setArticle(next);
      setSettings(next.version!.settings);
      setSelected(null);
      setClickedGloss(new Set());
      setError("");
      setSaveState("进度保存在这个浏览器");
      requestAnimationFrame(() => {
        const after = document.getElementById(id)?.getBoundingClientRect().top;
        if (before !== undefined && after !== undefined)
          window.scrollBy({ top: after - before, behavior: "instant" });
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败");
    }
  }
  function updateWord(user: UserWord) {
    if (!selected) return;
    setArticle((prev) => ({
      ...prev,
      version: prev.version
        ? {
            ...prev.version,
            occurrences: prev.version.occurrences.map((o) =>
              o.vocabularyId === selected.vocabularyId
                ? { ...o, word: { ...o.word, user } }
                : o,
            ),
          }
        : null,
    }));
    setSelected((prev) =>
      prev ? { ...prev, word: { ...prev.word, user } } : null,
    );
  }
  const occurrences = article.version?.occurrences ?? EMPTY_OCCURRENCES;
  const firstIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of article.version?.paragraphs ?? [])
      for (const segment of p.segments as SavedSegment[]) {
        if (segment.type !== "term") continue;
        const occurrence = occurrences.find(
          (o) => o.id === segment.occurrenceId,
        );
        if (occurrence && !map.has(occurrence.vocabularyId))
          map.set(occurrence.vocabularyId, occurrence.id);
      }
    return map;
  }, [article.version?.paragraphs, occurrences]);
  const openWord = useCallback(
    (occurrence: OccurrenceView) => {
      setSelected(occurrence);
      if (gloss === "click")
        setClickedGloss((prev) => new Set(prev).add(occurrence.id));
    },
    [gloss],
  );
  const termContext = useMemo(
    () => ({
      occurrences,
      firstIds,
      gloss,
      clickedGloss,
      hydrated,
      open: openWord,
    }),
    [occurrences, firstIds, gloss, clickedGloss, hydrated, openWord],
  );
  const definitions = article.sourceBlocks
    .filter((b) => b.kind === "definition")
    .map((b) => b.original)
    .join("\n\n");
  function renderMarkdown(markdown: string, interactive = false) {
    return (
      <TermContext.Provider value={interactive ? termContext : null}>
        <ReactMarkdown
          remarkPlugins={markdownPlugins}
          skipHtml
          components={readingComponents}
        >
          {markdown + "\n\n" + definitions}
        </ReactMarkdown>
      </TermContext.Provider>
    );
  }
  function learningMarkdown(segments: Segment[]) {
    return (segments as SavedSegment[])
      .map((s) =>
        s.type === "text"
          ? s.text
          : `[${s.text.replace(/[\\[\]]/g, "\\$&")}](/__term/${s.occurrenceId})`,
      )
      .join("");
  }
  const stageIndex = Math.max(
    0,
    generationStages.findIndex(
      (stage) => stage.id === generationProgress?.stage,
    ),
  );
  const currentStage = generationStages[stageIndex];
  const totalBlocks = Math.max(0, Math.floor(generationProgress?.total ?? 0));
  const completedBlocks = Math.min(
    totalBlocks,
    Math.max(0, Math.floor(generationProgress?.completed ?? 0)),
  );
  const completionLabel = ui(
    `已完成 ${completedBlocks} / ${totalBlocks} 块`,
    `${completedBlocks} of ${totalBlocks} sections complete`,
  );
  const de = article.mode === "german";
  const coverage = article.version?.coverage;
  const untranslated = new Map(
    (coverage?.untranslated ?? []).map((item) => [item.sourceId, item.reason]),
  );
  function revealGenerationSettings() {
    setShowSettings(true);
    setInboxExpanded(true);
    requestAnimationFrame(() => {
      document
        .querySelector(".inbox-reading-options")
        ?.scrollIntoView({ block: "start" });
    });
  }
  return (
    <main
      className="reader-page reader-workspace study-frame study-grid"
      data-skill="read"
    >
      <StudyIntro skill="read" />
      <ArticleInbox
        mode={de ? "german" : "tech"}
        expanded={inboxExpanded}
        onExpandedChange={setInboxExpanded}
        daily={Boolean(daily)}
      >
        <div className="reader-toolbar">
          <div className="segmented reader-views">
            <button
              className={view === "learning" ? "selected" : ""}
              onClick={() => switchView("learning")}
            >
              {de ? ui("中文嵌词版") : ui("学习版")}
            </button>
            <button
              className={view === "original" ? "selected" : ""}
              onClick={() => switchView("original")}
            >
              {de
                ? ui("德语全文")
                : attribution
                  ? ui("英文节选")
                  : ui("英文原文")}
            </button>
          </div>
          {!de && (
            <RetentionControl
              value={settings.retention}
              onChange={changeRetention}
              disabled={pending}
              hint={
                local
                  ? ui(
                      "少：中文更多；多：英文更多。范文立即切换，无需 API。",
                      "Low keeps less English, high keeps more. Samples switch instantly without an API call.",
                    )
                  : undefined
              }
            />
          )}
          <label className="gloss-control">
            {ui("释义")}
            <select
              aria-label={ui("释义显示方式", "Display meanings")}
              value={gloss}
              onChange={(e) => {
                setGloss(e.target.value);
                persist({ glossMode: e.target.value });
              }}
            >
              <option value="all">{ui("全部显示")}</option>
              <option value="first">{ui("首次出现显示")}</option>
              <option value="click">{ui("点击显示")}</option>
            </select>
          </label>
        </div>
        {!local && (
          <button
            className="button secondary full"
            aria-label={ui("生成设置", "Generation settings")}
            aria-expanded={showSettings}
            onClick={() => setShowSettings(!showSettings)}
          >
            <Settings2 size={17} />
            {ui("调整当前学习版")}
          </button>
        )}
        {showSettings && !local && (
          <section className="reader-settings">
            <div className="section-heading">
              <h3>{ui("调整这篇学习材料")}</h3>
              <button
                className="icon-button"
                aria-label={ui("关闭生成设置", "Close generation settings")}
                onClick={() => setShowSettings(false)}
              >
                <X size={17} />
              </button>
            </div>
            {browserLocal && <LocalAiNotice />}
            {de ? (
              <SettingsFields
                mode={article.mode}
                value={settings}
                onChange={setSettings}
                disabled={pending}
                compact
              />
            ) : article.version &&
              settings.retention !== article.version.settings.retention ? (
              <p className="retention-pending" role="status">
                {ui(
                  "当前仍是上一次的学习版。点击下方重新生成后生效。",
                  "Your current version stays the same until you regenerate it below.",
                )}
              </p>
            ) : null}
            <p className="field-hint">
              {de
                ? ui("已有原文会保留，重新生成同一内容的学习版。")
                : ui("重新生成会使用完整原文，代码不会交给模型。")}{" "}
              {ui(
                "此操作会调用 API；失败会保留当前成功版本。语言内容可能有误，请对照原文。",
              )}
            </p>
            {!configured && (
              <p className="field-hint">
                {browserLocal
                  ? ui(
                      "请在右上角「更多功能 → 我的 API」填写自己的 Key 和模型，保存后即可生成。",
                    )
                  : ui("旧私人模式的服务端 AI 默认已关闭。")}
              </p>
            )}
            <button
              className="button primary"
              disabled={pending || !configured}
              onClick={() => void runGeneration()}
            >
              {pending ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Sparkles size={16} />
              )}
              {ui("明确重新生成")}
            </button>
          </section>
        )}
      </ArticleInbox>
      <div className="reader-document study-panel">
        {daily ? (
          <DailyLessonBar
            day={daily}
            readingPart={dailyPart}
            publication={article.publication}
            lesson={{
              skill: "read",
              contentId: article.id,
              title: article.title,
            }}
          />
        ) : local ? (
          <SaveLessonButton
            lesson={{
              skill: "read",
              contentId: article.id,
              title: article.title,
            }}
          />
        ) : null}
        {pending && (
          <section
            className="reader-generation-status"
            aria-label={ui("生成进度", "Generation progress")}
          >
            <div className="reader-generation-heading">
              <div role="status" aria-live="polite">
                <LoaderCircle className="spin" size={19} />
                <strong>{ui(currentStage.description)}</strong>
              </div>
              <GenerationElapsed startedAt={startedAt} />
            </div>
            <ol
              className="reader-generation-stages"
              aria-label={ui("生成步骤", "Generation steps")}
            >
              {generationStages.map((stage, index) => (
                <li
                  key={stage.id}
                  className={
                    index < stageIndex
                      ? "complete"
                      : index === stageIndex
                        ? "current"
                        : ""
                  }
                  aria-current={index === stageIndex ? "step" : undefined}
                >
                  <span aria-hidden="true">
                    {index < stageIndex ? <Check size={12} /> : index + 1}
                  </span>
                  {ui(stage.label)}
                </li>
              ))}
            </ol>
            {totalBlocks > 0 && (
              <div className="reader-generation-blocks">
                <div>
                  <strong>{completionLabel}</strong>
                  <span>{ui("按实际完成的内容更新")}</span>
                </div>
                <progress
                  value={completedBlocks}
                  max={totalBlocks}
                  aria-label={ui(
                    `已完成 ${completedBlocks} 块，共 ${totalBlocks} 块`,
                    completionLabel,
                  )}
                />
              </div>
            )}
            {generationProgress?.message && (
              <p className="reader-generation-detail">
                {readerMessage(generationProgress.message, ui)}
              </p>
            )}
            <p className="reader-generation-help">
              {ui(
                "你可以先读原文或已有学习版，刷新页面后仍可查看进度。模型耗时取决于内容长度与服务负载；长文章可先选几段体验。",
              )}
            </p>
            {progressError && (
              <p className="reader-generation-connection" role="status">
                {ui(progressError)} {ui("正在自动重试查询，请勿重复提交。")}
              </p>
            )}
          </section>
        )}
        {staleGeneration && (
          <section
            className="reader-generation-status reader-generation-stale"
            aria-label={ui("生成任务状态", "Generation status")}
          >
            <div className="reader-generation-heading">
              <strong role="status">{ui("进度较长时间没有更新")}</strong>
              <GenerationElapsed startedAt={startedAt} />
            </div>
            <p>
              {ui("任务可能已中断。最后记录：")} {ui(currentStage.label)}
              {totalBlocks ? ` · ${completionLabel}` : ""}
              {ui("。可以先检查最新状态，再决定是否重新生成。")}
            </p>
            {progressError && (
              <p className="reader-generation-connection">
                {ui(progressError)}
              </p>
            )}
            <div className="reader-generation-actions">
              <button className="text-button" onClick={() => void refresh()}>
                {ui("检查最新进度")}
              </button>
              <button
                className="text-button"
                onClick={() => {
                  generationRequest.current?.abort();
                  revealGenerationSettings();
                }}
              >
                {ui("检查设置并重新生成")}
              </button>
            </div>
            <p className="reader-generation-help">
              {ui("重新生成会再次调用模型。已保存的成功版本会保留。")}
            </p>
          </section>
        )}
        {!browserLocal && !local && configured && <GenerationAllowance />}
        {(error || article.generationError) && (
          <div className="error-box reader-error" role="alert">
            <AlertCircle size={17} />
            <div>
              {readerMessage(article.generationError || error, ui)}
              <button
                className="text-button"
                onClick={() =>
                  pending ? void refresh() : revealGenerationSettings()
                }
              >
                {pending ? ui("查看最新进度") : ui("检查设置并重试")}{" "}
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
        <article className="reading-content">
          <header className="article-heading">
            <div className="eyebrow">
              {de
                ? ui("德语日常")
                : attribution
                  ? ui("英语阅读")
                  : ui("技术英语")}{" "}
              <span className="meta-dot">·</span>{" "}
              {de
                ? (article.version?.settings.level ?? settings.level)
                : ui("语境阅读", "Contextual reading")}
            </div>
            <h1>{article.title}</h1>
            <div className="reading-meta">
              <span>
                {local && !article.publication
                  ? ui("公开范文 · ")
                  : article.origin.startsWith("demo")
                    ? ui("结构化演示 · ")
                    : ""}
                {article.origin.startsWith("daily-")
                  ? attribution
                    ? ui("开放许可选文")
                    : ui("免费原创长文", "Free original article")
                  : article.origin === "demo-authored-long"
                    ? ui(
                        "原创练习长文（AI 辅助）",
                        "AI-assisted practice article",
                      )
                    : article.origin.includes("generated")
                      ? ui("生成短文")
                      : de
                        ? ui("导入原文 · 学习改写版")
                        : ui("英文原文 · 中文学习版")}
              </span>
              {proseWords > 0 && (
                <span className="reading-length" data-word-count={proseWords}>
                  {proseWords.toLocaleString(locale)}{" "}
                  {ui("英文词", "English words")}
                </span>
              )}
              {article.publication && !daily && (
                <span
                  className="daily-processing"
                  title={`${article.publication.model} · ${article.publication.processedAt}`}
                >
                  {article.publication.provider} · {article.publication.date}
                </span>
              )}
              {article.version && (
                <span>
                  {coverage?.newWords.length ?? 0} {ui("个学习表达")}
                  {coverage?.reviewWords.length
                    ? ` · ${coverage.reviewWords.length} ${ui("个复习词", "review words")}`
                    : ""}
                </span>
              )}
            </div>
            <ReadingSource
              sourceUrl={article.sourceUrl}
              attribution={attribution}
              ui={ui}
            />
            <div className="reading-hint">
              <BookOpen size={15} />
              {view === "learning"
                ? ui("点击带下划线的外语表达，打开语境词卡。")
                : attribution
                  ? ui("点击上方英文标题，阅读完整原文。")
                  : ui(
                      "完整原文已保存。随时切换回学习版，段落位置会尽量保持。",
                    )}
            </div>
          </header>
          {!article.version && view === "learning" && (
            <div className="notice no-version">
              <Sparkles size={19} />
              <div>
                <strong>
                  {pending
                    ? ui("原文已保存，学习版正在生成。")
                    : ui("原文已保存，学习版尚未生成。")}
                </strong>
                <p>
                  {pending
                    ? ui("下方保留完整原文，完成后会自动显示学习版。")
                    : configured
                      ? ui("在左侧阅读设置中生成你的学习材料。")
                      : ui(
                          "演示文章无需 API。生成自己的学习版，请先在「我的 API」填写自己的 Key。",
                        )}
                </p>
                {article.sourceText && (
                  <button
                    className="text-button"
                    onClick={() => switchView("original")}
                  >
                    {ui("先阅读原文 →")}
                  </button>
                )}
              </div>
            </div>
          )}
          {untranslated.size > 0 && (
            <div
              className="notice no-version"
              role="status"
              aria-label={ui("翻译完成情况", "Translation status")}
            >
              <AlertCircle size={19} />
              <div>
                <strong>
                  {ui("部分翻译完成 ·")} {untranslated.size} {ui("段保留原文")}
                </strong>
                <p>
                  {ui(
                    "模型拒绝了部分内容，或已达到分段定位的请求上限。未翻译的段落逐段标明，其余译文可以正常阅读；原文没有删减。",
                  )}
                </p>
              </div>
            </div>
          )}
          <div className="paragraphs">
            {(article.version
              ? article.version.paragraphs
              : article.sourceBlocks.map((b, i) => ({
                  id: b.id,
                  sourceId: b.id,
                  position: i,
                  original: b.original,
                  segments: [{ type: "text" as const, text: b.original }],
                }))
            ).map((p) => (
              <section
                id={p.sourceId}
                data-paragraph
                key={p.sourceId}
                className={`reading-paragraph ${view === "original" ? "original-view" : ""}`}
                lang={
                  view === "original" || untranslated.has(p.sourceId)
                    ? de
                      ? "de"
                      : "en"
                    : "zh-CN"
                }
              >
                {view === "learning" && untranslated.has(p.sourceId) && (
                  <p className="field-hint" lang={locale}>
                    {untranslated.get(p.sourceId) === "content_refused"
                      ? ui("模型拒绝翻译本段，已保留原文。")
                      : ui(
                          "已达到分段定位的请求上限，本段暂未翻译，已保留原文。",
                        )}
                  </p>
                )}
                {renderMarkdown(
                  view === "original"
                    ? p.original
                    : learningMarkdown(p.segments),
                  view === "learning",
                )}{" "}
                {view === "learning" &&
                  article.version &&
                  ![
                    "code",
                    "heading",
                    "thematicBreak",
                    "html",
                    "definition",
                  ].includes(
                    article.sourceBlocks.find((b) => b.id === p.sourceId)
                      ?.kind ?? "",
                  ) && (
                    <details className="original-details">
                      <summary lang={locale}>
                        <ChevronDown size={12} />
                        {de ? ui("对照德语") : ui("查看英文原文")}
                      </summary>
                      <div lang={de ? "de" : "en"}>
                        {renderMarkdown(p.original)}
                      </div>
                    </details>
                  )}
              </section>
            ))}
          </div>
          {article.sourceText && (
            <footer className="reading-end">
              <span className="end-line" />
              <span>{ui("读到这里，刚刚好。")}</span>
              <button
                className={`button ${completed ? "secondary" : "primary"}`}
                onClick={() => {
                  setCompleted(!completed);
                  persist({
                    completed: !completed,
                    paragraphId: active.current,
                  });
                }}
              >
                <Check size={17} />
                {completed ? ui("已读完 · 再读一遍也很好") : ui("标记读完")}
              </button>
              <p>
                {ui("阅读是一种接触，不等于掌握。想学的词，记得在词卡里留下。")}
              </p>
            </footer>
          )}
          {de && coverage && (
            <details className="coverage-panel">
              <summary>
                {ui("本篇词汇覆盖")}
                <ChevronDown size={15} />
              </summary>
              <p>
                {ui("新词", "New words")} {coverage.newWords.length}{" "}
                {ui("/ 目标")} {coverage.requestedNew} ·{" "}
                {coverage.newWords.join(ui("、", ", ")) || ui("无（只复习）")}
              </p>
              <p>
                {ui("复习", "Review words")} {coverage.reviewWords.length}{" "}
                {ui("/ 待复习目标")} {coverage.requestedReview} ·{" "}
                {coverage.reviewWords.join(ui("、", ", ")) || ui("无")}
              </p>
              {coverage.missing.length > 0 && (
                <p className="error-text">
                  {ui("未覆盖：")} {coverage.missing.join(ui("、", ", "))}
                  {ui("。未计入本篇出现记录。")}
                </p>
              )}
              <p className="muted">
                {ui("覆盖只根据学习版中实际出现的标注词统计；不代表已掌握。")}
              </p>
            </details>
          )}
          <div className="reader-save-state" role="status">
            {ui(saveState) ||
              (local
                ? ui("范文免费阅读，收藏与进度保存在这个浏览器")
                : ui("进度与偏好会自动保存"))}
          </div>
        </article>
      </div>
      {selected && (
        <WordCard
          key={selected.id}
          word={selected.word}
          context={{ meaning: selected.meaning, sentence: selected.sentence }}
          onClose={() => setSelected(null)}
          onUpdate={updateWord}
        />
      )}
    </main>
  );
}
