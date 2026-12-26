import type {
  ArticleDetail as SharedArticle,
  UserWord,
} from "../../src/lib/types";
import type { NotebookEntry } from "../../src/lib/notebook-transfer";
import type { AIProvider } from "./providers";
import type { LanguagePair } from "./languages";
import type { Appearance } from "./appearance";

export const MAX_BLOCKS = 80;
export const MAX_CHARACTERS = 20_000;
export const MAX_PAGE_BATCHES = 20;

export type { UserWord };
export type ArticleDetail = SharedArticle & {
  /** Local rendering policy for translations whose original links must stay visible. */
  parallelSourceIds?: string[];
};

export type Retention = "low" | "medium" | "high";
export type RepeatMode = "once" | "twice" | "all";
export const DEFAULT_REPEAT: RepeatMode = "twice";
export type GlossMode = "all" | "first" | "click";
export type TranslationMode = "free" | "ai";
export type ExtensionPreferences = Partial<LanguagePair> & {
  retention: Retention;
  glossMode: GlossMode;
  repeatMode?: RepeatMode;
  translationMode?: TranslationMode;
  localOnly?: boolean;
};
export type ExtensionConfig = ExtensionPreferences & {
  translationMode: TranslationMode;
  aiProvider?: AIProvider | "";
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
  /** Old installations may retain these fields; local translation never uses them. */
  serverUrl: string;
  accessToken: string;
};
/** Public UI state never contains credentials, including legacy credentials. */
export type PublicExtensionConfig = Omit<
  ExtensionConfig,
  "aiApiKey" | "accessToken" | "serverUrl"
> & { hasApiKey: boolean };
export type ExtensionConfigUpdate = Omit<PublicExtensionConfig, "hasApiKey"> & {
  /** Omit to keep the current key at the same destination; empty clears it. */
  aiApiKey?: string;
};
export type ExtensionResponse<T = unknown> =
  { ok: true; data: T } | { ok: false; error: string; status?: number };
export type JobRecord = {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed";
  error?: string;
  /** Only errors isolated to specific rows may let later reading windows proceed. */
  paragraphFailure?: boolean;
  article?: ArticleDetail;
  progress?: { stage: string; completed: number; total: number };
  translationMode?: TranslationMode;
  title?: string;
  sourceUrl?: string;
  revision?: number;
};
// Ephemeral UI state, intentionally outside JobRecord and the persisted article.
export type ReadingResult = JobRecord & { savedHighlights?: string[] };
export type ArticleInput = {
  title: string;
  sourceUrl: string;
  blocks: { id: string; markdown: string; wordOffset?: number }[];
};
export type { NotebookEntry };
export type NotebookSnapshot = {
  entries: NotebookEntry[];
  bytes: number;
  maxBytes: number;
};
type CardReference = {
  jobId: string;
  occurrenceId: string;
  vocabularyId: string;
};
export type ExtensionMessage =
  | { type: "ww:notebook:marks"; jobIds: string[] }
  | ({ type: "ww:notebook:state" } & CardReference)
  | ({ type: "ww:notebook:set"; saved: boolean } & CardReference)
  | { type: "ww:notebook:open" }
  | { type: "ww:notebook:list" }
  | { type: "ww:notebook:merge"; entries: NotebookEntry[] }
  | { type: "ww:notebook:remove"; id: string }
  | { type: "ww:appearance:get" }
  | { type: "ww:appearance:set"; patch: Partial<Appearance> }
  | { type: "ww:config:get" }
  | { type: "ww:config:set"; config: ExtensionConfigUpdate }
  | {
      type: "ww:config:prepare";
      requestId: string;
      config: ExtensionConfigUpdate;
    }
  | { type: "ww:config:permission"; requestId: string; granted: boolean }
  | { type: "ww:key:clear" }
  | { type: "ww:status" }
  | { type: "ww:models:list" }
  | { type: "ww:launcher:get" }
  | { type: "ww:launcher:set"; enabled: boolean }
  | { type: "ww:launcher:prepare"; requestId: string; tabId?: number }
  | { type: "ww:launcher:permission"; requestId: string; granted: boolean }
  | { type: "ww:preferences:get" }
  | ({
      type: "ww:preferences:set";
      retention?: Retention;
      glossMode?: GlossMode;
      repeatMode?: RepeatMode;
    } & Partial<LanguagePair>)
  | {
      type: "ww:job:start";
      input: ArticleInput;
      /** Follow-up batches must keep the original page and translation service. */
      previousJobId?: string;
      retention: Retention;
      translationMode?: TranslationMode;
      sourceLanguage?: LanguagePair["sourceLanguage"];
      targetLanguage?: LanguagePair["targetLanguage"];
    }
  | {
      type: "ww:job:get";
      id: string;
      afterRevision?: number;
      includeHighlights?: boolean;
    }
  | { type: "ww:job:retry"; id: string }
  | { type: "ww:cache:clear" };
export type PageState = {
  phase: "original" | "translating" | "translated" | "error";
  hasResult: boolean;
};
export type ContentMessage =
  | { type: "ww:notebook:changed" }
  | { type: "ww:appearance:changed"; appearance: Appearance }
  | { type: "ww:open"; scope: "article" | "selection" }
  | { type: "ww:restore" }
  | { type: "ww:show-translation" }
  | { type: "ww:page-state" }
  | { type: "ww:launcher:show"; enabled: boolean }
  | { type: "ww:gloss"; glossMode: GlossMode }
  | ({ type: "ww:languages" } & LanguagePair);

export const DEFAULT_CONFIG: ExtensionConfig = {
  sourceLanguage: "en",
  targetLanguage: "zh-CN",
  translationMode: "free",
  aiProvider: "",
  aiBaseUrl: "",
  aiApiKey: "",
  aiModel: "",
  serverUrl: "",
  accessToken: "",
  retention: "medium",
  glossMode: "first",
  repeatMode: DEFAULT_REPEAT,
};

export function normalizeAIBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("请输入完整的 AI Base URL。");
  }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new Error("AI 地址必须使用 HTTPS；本机调试可使用 http://localhost。");
  if (url.username || url.password || url.search || url.hash)
    throw new Error("AI Base URL 不能包含账号、密码、查询参数或片段。");
  if (
    /\/(?:chat\/completions|models|messages|responses)\/?$/.test(url.pathname)
  )
    throw new Error(
      "请填写 API Base URL（例如 /v1），不要填写具体的模型或聊天接口。",
    );
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function aiPermissionPattern(value: string): string {
  const url = new URL(normalizeAIBaseUrl(value));
  return `${url.protocol}//${url.hostname}/*`;
}

/** Only a server origin is configurable; request paths remain fixed in the worker. */
export function normalizeServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(
      "请输入完整的网站地址，例如 https://wordweave-production.up.railway.app",
    );
  }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error(
      "服务器地址必须使用 HTTPS；本机调试可使用 http://localhost。",
    );
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/*$/.test(url.pathname)
  ) {
    throw new Error("请仅填写网站地址，不要添加账号、路径或查询参数。");
  }
  return url.origin;
}

/** Chromium host permissions are host-wide; the actual API URL still keeps its port. */
export function permissionPattern(serverUrl: string): string {
  const url = new URL(normalizeServerUrl(serverUrl));
  return `${url.protocol}//${url.hostname}/*`;
}

export async function sendMessage<T>(message: ExtensionMessage): Promise<T> {
  const response = (await chrome.runtime.sendMessage(
    message,
  )) as ExtensionResponse<T>;
  if (!response || !response.ok) {
    throw new Error(
      response && !response.ok
        ? response.error
        : "插件连接中断，请刷新网页后重试。",
    );
  }
  return response.data;
}
