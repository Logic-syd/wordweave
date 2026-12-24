import {
  aiPermissionPattern,
  sendMessage,
  type ContentMessage,
  type PublicExtensionConfig,
  type ExtensionConfigUpdate,
  type Retention,
  type GlossMode,
  type PageState,
} from "./protocol";
import { inferAIProvider, isAIProvider, type AIProvider } from "./providers";
import { addProviderChoices } from "./ai-setup";
import { bindAppearancePicker } from "./appearance-picker";
import {
  translationLanguages,
  sourceName,
  type SourceLanguage,
  type TargetLanguage,
} from "./languages";

bindAppearancePicker();

const sourceLanguage =
  document.querySelector<HTMLSelectElement>("#source-language")!;
const targetLanguage =
  document.querySelector<HTMLSelectElement>("#target-language")!;

const status = document.querySelector<HTMLParagraphElement>("#status")!;
const level = document.querySelector<HTMLSelectElement>("#retention")!;
const gloss = document.querySelector<HTMLSelectElement>("#gloss-mode")!;
const service = document.querySelector<HTMLSelectElement>(
  "#translation-service",
)!;
addProviderChoices(service.querySelector("optgroup")!);
const floating = document.querySelector<HTMLInputElement>("#floating-enabled")!;
floating.disabled = true;
const frame = document.querySelector<HTMLIFrameElement>("#settings-frame")!;
const actionControls = [
  ...document.querySelectorAll<HTMLButtonElement>(".actions button"),
];
let currentTab: chrome.tabs.Tab | undefined;
let config: PublicExtensionConfig;
let state: PageState = { phase: "original", hasResult: false };
let pending = false;
let needsPermission = false;
let preferences: Promise<unknown> = Promise.resolve();
function show(message: string, error = false) {
  status.textContent = message;
  status.classList.toggle("error", error);
}
function serviceValue() {
  return config.translationMode === "ai"
    ? config.aiProvider || "custom"
    : "free";
}
// A remembered provider can outlive both the session key and a Chrome grant.
async function loadService(settings: PublicExtensionConfig) {
  needsPermission = false;
  if (settings.hasApiKey) {
    try {
      needsPermission = !(await chrome.permissions.contains({
        origins: [aiPermissionPattern(settings.aiBaseUrl)],
      }));
    } catch {
      needsPermission = true;
    }
  }
  applyConfig({
    ...settings,
    aiProvider: settings.aiProvider || inferAIProvider(settings.aiBaseUrl),
  });
  service.disabled = false;
  refreshActions();
}
function applyConfig(settings: PublicExtensionConfig) {
  config = settings;
  const pair = translationLanguages(config);
  sourceLanguage.value = pair.sourceLanguage;
  targetLanguage.value = pair.targetLanguage;
  targetLanguage.querySelector<HTMLOptionElement>(
    'option[value="en"]',
  )!.disabled = pair.sourceLanguage === "en";
  document.querySelector('label[for="retention"]')!.textContent =
    `${sourceName(pair.sourceLanguage)}保留密度`;
  document.querySelector('label[for="gloss-mode"]')!.textContent =
    pair.targetLanguage === "en" ? "英语释义" : "中文释义";
  level.value = config.retention;
  gloss.value = config.glossMode;
  service.value = serviceValue();
  const ai = config.translationMode === "ai";
  const missingKey = ai && !config.hasApiKey;
  const reauthorize = ai && needsPermission;
  document.querySelector("#mode-badge")!.textContent = ai
    ? "AI 翻译"
    : "免费翻译";
  document.querySelector("#service-symbol")!.textContent = ai ? "AI" : "G";
  document.querySelector("#article-label")!.textContent = missingKey
    ? "补填 Key"
    : reauthorize
      ? "重新授权"
      : "翻译本页";
  document.querySelector("#privacy")!.textContent = missingKey
    ? "Key 仅保留在本次浏览器会话。请补填或切回 Google 免费翻译。"
    : reauthorize
      ? "Key 已保存，请重新允许连接所选服务。"
      : ai
        ? "点击翻译才发送正文，由你的 AI 服务商计费。"
        : "点击翻译，正文才会发送给 Google。";
}
function refreshActions() {
  actionControls.forEach((button) => {
    button.disabled = pending || service.disabled;
  });
  const restore = document.querySelector<HTMLButtonElement>("#restore")!;
  const display =
    document.querySelector<HTMLButtonElement>("#show-translation")!;
  const original = state.phase === "original" && state.hasResult;
  restore.hidden = original;
  restore.disabled =
    pending || (!state.hasResult && state.phase !== "translating");
  display.hidden = !original;
}
async function readPageState() {
  if (!currentTab?.id) return;
  try {
    const response = await chrome.tabs.sendMessage(currentTab.id, {
      type: "ww:page-state",
    });
    if (response?.ok && response.data?.phase) state = response.data;
  } catch {
    /* Content is only injected after a user action or launcher opt-in. */
  }
  refreshActions();
}
const initialized = Promise.all([
  chrome.tabs.query({ active: true, currentWindow: true }),
  sendMessage<PublicExtensionConfig>({ type: "ww:config:get" }),
  sendMessage<{ enabled: boolean }>({ type: "ww:launcher:get" }),
]).then(async ([tabs, settings, launcher]) => {
  currentTab = tabs[0];
  await loadService(settings);
  floating.checked = launcher.enabled;
  document.querySelector("#page-title")!.textContent =
    currentTab?.title || "当前网页";
  await readPageState();
  floating.disabled = false;
});
void initialized.catch((error: unknown) =>
  show(
    error instanceof Error ? error.message : "无法读取设置，请重新打开。",
    true,
  ),
);
function openSettings(provider?: AIProvider) {
  document.querySelector<HTMLElement>("#translation-view")!.hidden = true;
  document.querySelector<HTMLElement>("#settings-view")!.hidden = false;
  frame.src =
    "options.html?popup=ai" + (provider ? "&provider=" + provider : "");
  document.querySelector<HTMLButtonElement>("#back")!.focus();
}
document.querySelector("#settings")!.addEventListener("click", () => {
  void preferences.then(() => openSettings()).catch(() => undefined);
});
function returnToTranslation(saved: boolean) {
  service.disabled = true;
  refreshActions();
  frame.removeAttribute("src");
  document.querySelector<HTMLElement>("#settings-view")!.hidden = true;
  document.querySelector<HTMLElement>("#translation-view")!.hidden = false;
  void sendMessage<PublicExtensionConfig>({ type: "ww:config:get" })
    .then(loadService)
    .then(() => {
      if (saved) {
        show(
          config.aiModel
            ? "设置已保存，将使用指定模型。"
            : "设置已保存，首次翻译时自动选择模型。",
        );
        // Keep keyboard focus away from a billable action after pressing Enter.
        status.focus({ preventScroll: true });
      } else {
        show("");
        document.querySelector<HTMLButtonElement>("#settings")!.focus();
      }
    })
    .catch((error) => show(error.message, true));
}
document
  .querySelector("#back")!
  .addEventListener("click", () => returnToTranslation(false));
// A same-origin frame sends an empty notification. Read the actual settings
// from the worker. Never forward a key or resume a billable action here.
frame.addEventListener("ww-ai-saved", () => returnToTranslation(true));
function savePreference() {
  const next = {
    sourceLanguage: sourceLanguage.value as SourceLanguage,
    targetLanguage: targetLanguage.value as TargetLanguage,
    retention: level.value as Retention,
    glossMode: gloss.value as GlossMode,
  };
  preferences = preferences
    .catch(() => undefined)
    .then(async () => {
      await initialized;
      await sendMessage({ type: "ww:preferences:set", ...next });
      const changed =
        JSON.stringify(translationLanguages(config)) !==
        JSON.stringify(translationLanguages(next));
      applyConfig({ ...config, ...next });
      if (changed && currentTab?.id) {
        await chrome.tabs
          .sendMessage(currentTab.id, {
            type: "ww:languages",
            ...translationLanguages(next),
          })
          .catch(() => undefined);
        await readPageState();
      }
      if (currentTab?.id)
        await chrome.tabs
          .sendMessage(currentTab.id, {
            type: "ww:gloss",
            glossMode: next.glossMode,
          })
          .catch(() => undefined);
      show("");
    })
    .catch((error) => {
      show(error instanceof Error ? error.message : "保存失败，请重试。", true);
      throw error;
    });
  void preferences.catch(() => undefined);
}
level.addEventListener("change", savePreference);
gloss.addEventListener("change", savePreference);
sourceLanguage.addEventListener("change", () => {
  if (sourceLanguage.value === "en") targetLanguage.value = "zh-CN";
  targetLanguage.querySelector<HTMLOptionElement>(
    'option[value="en"]',
  )!.disabled = sourceLanguage.value === "en";
  savePreference();
});
targetLanguage.addEventListener("change", savePreference);
service.addEventListener("change", () => {
  const selected = service.value;
  service.disabled = true;
  refreshActions();
  void initialized
    .then(async () => {
      try {
        await preferences;
        if (
          isAIProvider(selected) &&
          (selected !== config.aiProvider ||
            !config.hasApiKey ||
            needsPermission)
        ) {
          // Cancelling setup must leave the previous service untouched.
          service.value = serviceValue();
          openSettings(selected);
          return;
        }
        const next: ExtensionConfigUpdate = {
          translationMode: selected === "free" ? "free" : "ai",
          aiProvider: config.aiProvider,
          aiBaseUrl: config.aiBaseUrl,
          aiModel: config.aiModel,
          ...translationLanguages(config),
          retention: config.retention,
          glossMode: config.glossMode,
        };
        applyConfig(
          await sendMessage<PublicExtensionConfig>({
            type: "ww:config:set",
            config: next,
          }),
        );
        show("");
      } catch (error) {
        service.value = serviceValue();
        show(
          error instanceof Error ? error.message : "切换失败，请重试。",
          true,
        );
      } finally {
        service.disabled = false;
        refreshActions();
      }
    })
    .catch((error) =>
      show(error instanceof Error ? error.message : "无法读取设置。", true),
    );
});
floating.addEventListener("change", () => {
  const enabled = floating.checked;
  floating.disabled = true;
  const requestId = crypto.randomUUID();
  // Dispatch intent before the browser can destroy this popup. Do not await it:
  // permissions.request must still run directly in the checkbox gesture.
  const prepared = enabled
    ? sendMessage({
        type: "ww:launcher:prepare",
        requestId,
        tabId: currentTab?.id,
      })
    : Promise.resolve();
  const permission = enabled
    ? chrome.permissions.request({ origins: ["https://*/*"] })
    : Promise.resolve(true);
  void Promise.all([prepared, permission])
    .then(async ([, granted]) => {
      const saved = await sendMessage<{ enabled: boolean }>(
        enabled
          ? { type: "ww:launcher:permission", requestId, granted }
          : { type: "ww:launcher:set", enabled: false },
      );
      floating.checked = saved.enabled;
      if (!granted) throw new Error("未开启悬浮按钮，仍可点上方按钮翻译。");
      show(
        saved.enabled
          ? "已开启。网页右侧点小精灵即可翻译。"
          : "悬浮按钮已关闭。",
      );
    })
    .catch(async (error) => {
      await prepared.catch(() => undefined);
      if (enabled)
        await sendMessage({
          type: "ww:launcher:permission",
          requestId,
          granted: false,
        }).catch(() => undefined);
      const actual = await sendMessage<{ enabled: boolean }>({
        type: "ww:launcher:get",
      }).catch(() => ({ enabled: !enabled }));
      floating.checked = actual.enabled;
      show(error instanceof Error ? error.message : "无法开启，请重试。", true);
    })
    .finally(() => {
      floating.disabled = false;
    });
});

async function invoke(message: ContentMessage) {
  pending = true;
  refreshActions();
  try {
    await initialized;
    await preferences;
    if (
      message.type === "ww:open" &&
      config.translationMode === "ai" &&
      (!config.hasApiKey || needsPermission)
    ) {
      openSettings();
      return;
    }
    if (!currentTab?.id || !/^https?:\/\//.test(currentTab.url ?? ""))
      throw new Error(
        "请先打开一篇英语或德语网页。浏览器设置页和 PDF 暂不支持。",
      );
    await chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      files: ["content.js"],
    });
    const response = await chrome.tabs.sendMessage(currentTab.id, message);
    if (response?.ok === false)
      throw new Error(response.error || "无法打开翻译工具。");
    await readPageState();
    window.close();
  } catch (error) {
    const message = error instanceof Error ? error.message : "无法打开插件。";
    show(
      /Cannot access|Missing host|extensions gallery|Receiving end/.test(
        message,
      )
        ? "这个页面暂时无法翻译，请刷新或换一篇英语或德语文章。"
        : message,
      true,
    );
  } finally {
    pending = false;
    refreshActions();
  }
}
document.querySelector("#convert-article")!.addEventListener("click", () => {
  void invoke({ type: "ww:open", scope: "article" });
});
document.querySelector("#convert-selection")!.addEventListener("click", () => {
  void invoke({ type: "ww:open", scope: "selection" });
});
document.querySelector("#restore")!.addEventListener("click", () => {
  void invoke({ type: "ww:restore" });
});
document.querySelector("#show-translation")!.addEventListener("click", () => {
  void invoke({ type: "ww:show-translation" });
});
