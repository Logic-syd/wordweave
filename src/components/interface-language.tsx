"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";

import {
  languagePreference,
  parsePreference,
  resolveLanguage,
  saveLanguagePreference,
  subscribeLanguageChange,
  translateUI,
  type InterfaceLanguage,
  type LanguagePreference,
  type UI,
} from "@/lib/ui";

type LanguageContext = {
  language: InterfaceLanguage;
  preference: LanguagePreference;
  setPreference: typeof saveLanguagePreference;
  ui: UI;
};
function contextFor(
  language: InterfaceLanguage,
  preference: LanguagePreference,
): LanguageContext {
  return {
    language,
    preference,
    setPreference: saveLanguagePreference,
    ui: translateUI.bind(null, language),
  };
}

const Context = createContext(contextFor("zh", "system"));
function snapshot() {
  const preference = languagePreference();
  return preference === "system"
    ? "system-" + resolveLanguage(preference)
    : preference;
}

export function InterfaceLanguageProvider({
  initial,
  preference,
  children,
}: {
  initial: InterfaceLanguage;
  preference: LanguagePreference;
  children: React.ReactNode;
}) {
  const state = useSyncExternalStore(subscribeLanguageChange, snapshot, () =>
    preference === "system" ? "system-" + initial : preference,
  );
  const language = resolveLanguage(
    parsePreference(state.replace(/^system-/, "")),
  );
  const value = useMemo(
    () =>
      contextFor(language, state.startsWith("system-") ? "system" : language),
    [state, language],
  );
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : language;
  }, [language]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useLanguage() {
  return useContext(Context);
}
export function useUI() {
  return useLanguage().ui;
}
export function UiText({ value, en }: { value: string; en?: string }) {
  const ui = useUI();
  return <>{ui(value, en)}</>;
}

export function LanguageSelect() {
  const { ui, language, setPreference } = useLanguage();
  return (
    <div
      role="group"
      className="interface-language"
      aria-label={ui("界面语言", "Interface language")}
    >
      {(["zh", "en", "de"] as const).map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          aria-pressed={language === code}
          aria-label={{ zh: "简体中文", en: "English", de: "Deutsch" }[code]}
          onClick={() => setPreference(code)}
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
