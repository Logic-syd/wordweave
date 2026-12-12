import {
  aiPermissionPattern,
  normalizeAIBaseUrl,
  sendMessage,
  type PublicExtensionConfig,
  type ExtensionConfigUpdate,
  type GlossMode,
  type Retention,
  type TranslationMode,
} from "./protocol";
import {
  AI_PROVIDERS,
  inferAIProvider,
  isAIProvider,
  validateProvider,
} from "./providers";
import { bindAppearancePage } from "./appearance-page";
import { bindAppearancePicker } from "./appearance-picker";

const embedded = new URLSearchParams(location.search).get("popup") === "ai";
if (embedded) {
  document.body.classList.add("embedded");
  // The popup keeps its own picker above this frame so AI drafts stay mounted.
  bindAppearancePage();
} else {
  bindAppearancePicker();
}

const form = document.querySelector<HTMLFormElement>("#config-form")!;
const key = document.querySelector<HTMLInputElement>("#ai-key")!;
const provider = document.querySelector<HTMLSelectElement>("#ai-provider")!;
const base = document.querySelector<HTMLInputElement>("#ai-base-url")!;
const model = document.querySelector<HTMLInputElement>("#ai-model")!;
const level = document.querySelector<HTMLSelectElement>("#retention")!;
const gloss = document.querySelector<HTMLSelectElement>("#gloss-mode")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const save = document.querySelector<HTMLButtonElement>("#save")!;
const test = document.querySelector<HTMLButtonElement>("#test")!;
const modes = [
  ...document.querySelectorAll<HTMLInputElement>(
    'input[name="translation-mode"]',
  ),
];
let savedConfig: PublicExtensionConfig = {
  translationMode: "free",
  aiProvider: "",
  aiBaseUrl: "",
  aiModel: "",
  retention: "medium",
  glossMode: "first",
  hasApiKey: false,
};
let ready = false;
let busy = false;
let replacingKey = false;
const forget = document.querySelector<HTMLButtonElement>("#forget-key")!;
const replaceKey = document.querySelector<HTMLButtonElement>("#replace-key")!;
const cancelKeyEdit =
  document.querySelector<HTMLButtonElement>("#cancel-key-edit")!;
function hasSavedKey() {
  try {
    return (
      savedConfig.hasApiKey &&
      provider.value === savedConfig.aiProvider &&
      normalizeAIBaseUrl(base.value) === savedConfig.aiBaseUrl
    );
  } catch {
    return false;
  }
}
function showDestination() {
  const destination = document.querySelector<HTMLElement>("#ai-destination")!;
  const custom = provider.value === "custom";
  const preview = document.querySelector<HTMLElement>("#base-address-preview")!;
  preview.hidden = custom || !provider.value;
  preview.textContent = preview.hidden ? "" : base.value;
  document.querySelector<HTMLElement>("#custom-base-field")!.hidden = !custom;
  try {
    const url = new URL(normalizeAIBaseUrl(base.value));
    destination.textContent = `请求发送至：${url.origin}${provider.value === "custom" ? "（你指定的接口会接收 Key 和正文）" : "（官方接口）"}`;
  } catch {
    destination.textContent =
      provider.value === "custom"
        ? "请求发送至：请填写有效的接口地址"
        : "请求发送至：选择服务商后显示";
  }
  document.querySelector<HTMLElement>("#provider-help")!.textContent =
    provider.value === "anthropic"
      ? "使用 Claude 官方 Messages 接口。"
      : custom
        ? "填写你使用的 OpenAI 兼容接口地址。"
        : "选择常用地址即可；列表里没有，再选择「其他地址」。";
}
function clearCredentialForDestinationChange() {
  replacingKey = false;
  key.value = "";
  model.value = "";
  document.querySelector("#model-list")!.replaceChildren();
  show("接收地址已更改，请填写对应服务的 Key。");
}
provider.addEventListener("change", () => {
  clearCredentialForDestinationChange();
  base.value = isAIProvider(provider.value)
    ? AI_PROVIDERS[provider.value].baseUrl
    : "";
  base.readOnly = provider.value !== "custom";
  if (provider.value === "custom")
    document.querySelector<HTMLDetailsElement>("#ai-settings details")!.open =
      true;
  showDestination();
  updateMode();
});
base.addEventListener("input", () => {
  clearCredentialForDestinationChange();
  showDestination();
  updateMode();
});
function updateForget() {
  forget.hidden = !savedConfig.hasApiKey;
}
function setBusy(value: boolean) {
  busy = value;
  save.disabled = value || !ready;
  test.disabled = value;
  forget.disabled = value;
  replaceKey.disabled = value;
  cancelKeyEdit.disabled = value;
  document.querySelector<HTMLButtonElement>("#clear-cache")!.disabled = value;
  updateMode();
}
function show(message: string, error = false) {
  status.textContent = message;
  status.classList.toggle("error", error);
}
function selectedMode(): TranslationMode {
  return modes.find((radio) => radio.checked)?.value === "ai" ? "ai" : "free";
}
function updateMode() {
  const ai = selectedMode() === "ai";
  save.disabled = busy || !ready;
  form
    .querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")
    .forEach((input) => {
      input.disabled = busy || !ready;
    });
  document.querySelector<HTMLElement>("#ai-settings")!.hidden = !ai;
  document.querySelector<HTMLElement>("#free-description")!.hidden = ai;
  document.querySelector<HTMLElement>("#api-use-notice")!.hidden = !ai;
  const configured = hasSavedKey();
  const enteringKey = !configured || replacingKey;
  key.required = ai && enteringKey;
  document.querySelector<HTMLElement>("#key-entry")!.hidden = !enteringKey;
  document.querySelector<HTMLElement>("#key-state")!.textContent = configured
    ? "Key 已配置 · 仅本次浏览器会话"
    : "尚未配置 Key";
  replaceKey.hidden = !configured || replacingKey;
  cancelKeyEdit.hidden = !configured || !replacingKey;
  provider.required = ai;
  provider.disabled = !ai || busy || !ready;
  base.required = ai && provider.value === "custom";
  key.disabled = !ai || !enteringKey || busy || !ready;
  base.disabled = !ai || busy || !ready;
  model.disabled = !ai || busy || !ready;
  test.hidden = !ai;
  save.textContent = ai ? "知晓并保存 AI 设置" : "使用免费翻译";
}
function values(): ExtensionConfigUpdate {
  const ai = selectedMode() === "ai";
  return {
    translationMode: selectedMode(),
    aiProvider: ai
      ? validateProvider(
          isAIProvider(provider.value) ? provider.value : "",
          normalizeAIBaseUrl(base.value),
        )
      : savedConfig.aiProvider,
    aiBaseUrl: ai ? normalizeAIBaseUrl(base.value) : savedConfig.aiBaseUrl,
    ...(ai && (!hasSavedKey() || replacingKey)
      ? { aiApiKey: key.value.trim() }
      : {}),
    aiModel: ai ? model.value.trim() : savedConfig.aiModel,
    retention: level.value as Retention,
    glossMode: gloss.value as GlossMode,
  };
}
function applyConfig(config: PublicExtensionConfig) {
  savedConfig = {
    ...config,
    aiProvider: config.aiProvider || inferAIProvider(config.aiBaseUrl),
  };
  key.value = "";
  replacingKey = false;
  modes.forEach((radio) => {
    radio.checked = radio.value === (embedded ? "ai" : config.translationMode);
  });
  provider.value = savedConfig.aiProvider ?? "";
  base.value = config.aiBaseUrl;
  base.readOnly = provider.value !== "custom";
  model.value = config.aiModel;
  level.value = config.retention;
  gloss.value = config.glossMode;
  ready = true;
  updateForget();
  updateMode();
  showDestination();
}
replaceKey.addEventListener("click", () => {
  replacingKey = true;
  key.value = "";
  updateMode();
  key.focus();
});
cancelKeyEdit.addEventListener("click", () => {
  replacingKey = false;
  key.value = "";
  updateMode();
});
modes.forEach((radio) =>
  radio.addEventListener("change", () => {
    updateMode();
    show("");
  }),
);
void sendMessage<PublicExtensionConfig>({ type: "ww:config:get" })
  .then(applyConfig)
  .catch((error: unknown) =>
    show(
      error instanceof Error ? error.message : "无法读取设置，请重新打开。",
      true,
    ),
  );
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!ready || busy || !form.reportValidity()) return;
  let next: ExtensionConfigUpdate;
  try {
    next = values();
  } catch (error) {
    show(error instanceof Error ? error.message : "请检查 AI 地址。", true);
    return;
  }
  if (
    next.translationMode === "ai" &&
    next.aiApiKey !== undefined &&
    (!next.aiApiKey || /\s/.test(next.aiApiKey))
  ) {
    show("请填入自己的 API Key，不要包含空格。", true);
    key.focus();
    return;
  }
  setBusy(true);
  const ai = next.translationMode === "ai";
  const requestId = crypto.randomUUID();
  // Hand the consented save to the worker before a native permission prompt
  // can close this popup. No await before request: keep the original gesture.
  const prepared = sendMessage<PublicExtensionConfig>(
    ai
      ? { type: "ww:config:prepare", requestId, config: { ...next } }
      : { type: "ww:config:set", config: { ...next } },
  );
  key.value = "";
  delete next.aiApiKey;
  const permission = ai
    ? chrome.permissions.request({
        origins: [aiPermissionPattern(next.aiBaseUrl)],
      })
    : Promise.resolve(true);
  void Promise.all([prepared, permission])
    .then(async ([initial, granted]) => {
      const saved = ai
        ? await sendMessage<PublicExtensionConfig>({
            type: "ww:config:permission",
            requestId,
            granted,
          })
        : initial;
      if (!granted)
        throw new Error(
          "需要允许连接你的 AI 服务，才能保存。也可以使用免费翻译。",
        );
      if (
        ai &&
        (!saved.hasApiKey ||
          saved.aiProvider !== next.aiProvider ||
          saved.aiBaseUrl !== next.aiBaseUrl ||
          saved.translationMode !== "ai")
      )
        throw new Error("这次授权尚未完成或设置已变更，请重新保存。");
      applyConfig(saved);
      show(
        ai
          ? "已保存到本次浏览器会话，尚未发送正文。可以测试连接，或打开英文网页开始翻译。"
          : "已保存。打开英文网页，点小精灵就能翻译。",
      );
    })
    .catch(async (error: unknown) => {
      await prepared.catch(() => undefined);
      if (ai)
        await sendMessage({
          type: "ww:config:permission",
          requestId,
          granted: false,
        }).catch(() => undefined);
      show(error instanceof Error ? error.message : "保存失败，请重试。", true);
    })
    .finally(() => {
      setBusy(false);
    });
});

test.addEventListener("click", () => {
  if (!ready || busy) return;
  let current: ExtensionConfigUpdate;
  try {
    current = values();
  } catch (error) {
    show(error instanceof Error ? error.message : "请先保存设置。", true);
    return;
  }
  if (
    current.aiApiKey !== undefined ||
    Object.entries(current).some(
      ([name, value]) =>
        savedConfig[name as keyof PublicExtensionConfig] !== value,
    )
  ) {
    show("请先保存修改，再测试连接。", true);
    return;
  }
  setBusy(true);
  show("正在检查 AI 连接…");
  void sendMessage<{ models: string[] }>({ type: "ww:models:list" })
    .then(({ models }) => {
      const list = document.querySelector<HTMLDataListElement>("#model-list")!;
      list.replaceChildren(
        ...models.map((name) => {
          const option = document.createElement("option");
          option.value = name;
          return option;
        }),
      );
      show(
        models.length
          ? `连接成功。${current.aiModel ? "将使用你指定的模型。" : "翻译时会自动选择可用模型。"}`
          : "服务已响应，但没有返回可用模型。请在高级设置中填写服务支持的模型名称。",
        !models.length,
      );
    })
    .catch((error: unknown) =>
      show(
        error instanceof Error ? error.message : "连接失败，请检查 Key。",
        true,
      ),
    )
    .finally(() => {
      setBusy(false);
    });
});
document.querySelector("#clear-cache")!.addEventListener("click", () => {
  if (busy || !window.confirm("清除翻译缓存？下次翻译将重新请求服务。")) return;
  setBusy(true);
  void sendMessage({ type: "ww:cache:clear" })
    .then(() => show("翻译缓存已清除。"))
    .catch((error: unknown) =>
      show(error instanceof Error ? error.message : "清除失败，请重试。", true),
    )
    .finally(() => setBusy(false));
});
updateMode();

forget.addEventListener("click", () => {
  if (
    !ready ||
    busy ||
    !window.confirm("清除 Key 并切回免费翻译？翻译缓存会保留。")
  )
    return;
  setBusy(true);
  key.value = "";
  void sendMessage<PublicExtensionConfig>({ type: "ww:key:clear" })
    .then((config) => {
      applyConfig(config);
      show(
        "已清除 Key，并停止 AI 任务。已发送的请求无法撤回；要让 Key 失效，请到服务商控制台撤销。",
      );
    })
    .catch((error: unknown) => {
      show(error instanceof Error ? error.message : "删除失败，请重试。", true);
    })
    .finally(() => setBusy(false));
});
