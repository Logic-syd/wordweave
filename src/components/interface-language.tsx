"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { Globe2 } from "lucide-react";
import {
  languagePreference,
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
  const language = state.endsWith("zh") ? "zh" : "en";
  const value = useMemo(
    () =>
      contextFor(language, state.startsWith("system-") ? "system" : language),
    [state, language],
  );
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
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
  const { ui, language, preference, setPreference } = useLanguage();
  return (
    <label
      className="interface-language"
      title={ui("界面语言", "Interface language")}
    >
      <Globe2 size={16} aria-hidden="true" />
      <span aria-hidden="true">{language === "zh" ? "中" : "EN"}</span>
      <select
        aria-label={ui("界面语言", "Interface language")}
        value={preference}
        onChange={(event) =>
          setPreference(event.currentTarget.value as LanguagePreference)
        }
      >
        <option value="system">{ui("跟随系统", "System default")}</option>
        <option value="zh" lang="zh-CN">
          简体中文
        </option>
        <option value="en" lang="en">
          English
        </option>
      </select>
    </label>
  );
}
