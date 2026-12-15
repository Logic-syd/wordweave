import german from "./ui-de.json";
import copy from "./ui-copy.json";

export type InterfaceLanguage = "zh" | "en" | "de";
export type LanguagePreference = "system" | InterfaceLanguage;
export type UI = (zh: string, english?: string) => string;

export const languageKey = "wordweave.ui-language";
const languageEvent = "wordweave:ui-language";
export function parsePreference(value?: string | null): LanguagePreference {
  return value === "zh" || value === "en" || value === "de" ? value : "system";
}

export function resolveLanguage(
  preference: LanguagePreference,
  languages: readonly string[] = typeof navigator === "undefined"
    ? []
    : navigator.languages?.length
      ? navigator.languages
      : [navigator.language],
): InterfaceLanguage {
  if (preference !== "system") return preference;
  for (const tag of languages) {
    const base = tag?.split(/[-_]/, 1)[0].toLowerCase();
    if (base === "zh" || base === "en" || base === "de") return base;
  }
  return "en";
}

export function acceptedLanguages(header: string | null) {
  return (header ?? "")
    .split(",")
    .map((entry) => {
      const [tag, q = "1"] = entry.trim().split(/\s*;\s*q=/i);
      return { tag, weight: Number(q) };
    })
    .filter(({ tag, weight }) => tag && weight > 0 && weight <= 1)
    .sort((a, b) => b.weight - a.weight)
    .map(({ tag }) => tag);
}

// Use one preference across Next.js and the standalone Read Along document.
// The cookie allows SSR to use the chosen language even on a direct link.
let temporary: LanguagePreference | undefined;
export function languagePreference(): LanguagePreference {
  if (temporary) return temporary;
  try {
    const saved = localStorage.getItem(languageKey);
    if (saved !== null) return parsePreference(saved);
  } catch {
    /* Storage is optional. */
  }
  try {
    const saved = document.cookie
      .split(/;\s*/)
      .find((s) => s.startsWith(languageKey + "="));
    return parsePreference(saved?.split("=")[1]);
  } catch {
    return "system";
  }
}

export function saveLanguagePreference(value: LanguagePreference) {
  const preference = parsePreference(value);
  try {
    localStorage.setItem(languageKey, preference);
    temporary = undefined;
  } catch {
    temporary = preference;
  }
  try {
    document.cookie =
      languageKey +
      "=" +
      preference +
      "; Path=/; SameSite=Lax; Max-Age=" +
      (preference === "system" ? 0 : 31536000);
  } catch {
    /* Browsers may disable cookies. */
  }
  window.dispatchEvent(new Event(languageEvent));
}

export function subscribeLanguageChange(callback: () => void) {
  function storage(event: StorageEvent) {
    if (event.key === languageKey || event.key === null) {
      temporary = undefined;
      callback();
    }
  }
  window.addEventListener("storage", storage);
  window.addEventListener(languageEvent, callback);
  window.addEventListener("languagechange", callback);
  window.addEventListener("pageshow", callback);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(languageEvent, callback);
    window.removeEventListener("languagechange", callback);
    window.removeEventListener("pageshow", callback);
  };
}

/** For authored UI strings only. Never pass learning material, code or user input. */
export function translateUI(
  language: InterfaceLanguage,
  value: string,
  english?: string,
): string {
  if (language === "de") {
    const key = value.trim().replace(/\s+/g, " ");
    if (Object.hasOwn(german, key))
      return value.replace(
        /\S[\s\S]*?(?=\s*$)/,
        () => german[key as keyof typeof german],
      );
    const status = key.match(/^模型服务返回 (\d{3})，/);
    if (status)
      return `Der Modelldienst meldet HTTP ${status[1]}. Prüfe deine Einstellungen oder kontaktiere den Anbieter.`;
    language = "en";
  }
  if (english !== undefined) return language === "zh" ? value : english;
  const key = value.trim().replace(/\s+/g, " ");
  if (!key) return value;
  const dictionary = copy as Record<string, string>;
  let zh = value.trim();
  let en = Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
  // Some browser services and legacy statuses already supply both languages.
  // Look up labels like "上传 TXT / Markdown" first to keep their slash.
  if (!en) {
    const pair = key.match(/^(.*\p{Script=Han}.*?) \/ ([^\p{Script=Han}]+)$/u);
    if (pair) {
      zh = pair[1];
      en = pair[2];
    }
    const response = key.match(
      /^模型服务返回 (\d{3})，请检查服务配置或联系供应商。$/,
    );
    if (response)
      en =
        "The model service returned HTTP " +
        response[1] +
        ". Check your settings or contact the provider.";
  }
  const translated = language === "en" && en ? en : zh;
  return (
    (value.match(/^\s*/)?.[0] ?? "") +
    translated +
    (value.match(/\s*$/)?.[0] ?? "")
  );
}
