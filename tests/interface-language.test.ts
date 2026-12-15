import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptedLanguages,
  languageKey,
  languagePreference,
  parsePreference,
  resolveLanguage,
  saveLanguagePreference,
  subscribeLanguageChange,
  translateUI,
} from "../src/lib/ui";

afterEach(() => vi.unstubAllGlobals());

describe("interface language", () => {
  it("uses the first supported language, including regional variants", () => {
    expect(resolveLanguage("system", ["de-DE", "zh-Hant-TW", "en"])).toBe("de");
    expect(resolveLanguage("system", ["EN_gb", "zh-CN"])).toBe("en");
    expect(resolveLanguage("system", ["de"])).toBe("de");
    expect(resolveLanguage("system", [])).toBe("en");
    expect(resolveLanguage("zh", ["en"])).toBe("zh");
    expect(resolveLanguage("en", ["zh"])).toBe("en");
  });

  it("honors Accept-Language priorities and ignores invalid or excluded choices", () => {
    const tags = acceptedLanguages(
      "en;q=0.1, en-US;q=0, de, zh-CN;q=0.8, en-GB;q=x",
    );
    expect(tags).toEqual(["de", "zh-CN", "en"]);
    expect(resolveLanguage("system", tags)).toBe("de");
    expect(acceptedLanguages(null)).toEqual([]);
    expect(parsePreference("de")).toBe("de");
    expect(parsePreference(null)).toBe("system");
  });

  it("keeps literal slashes, spacing and one language per label", () => {
    expect(translateUI("de", " 阅读 ", "Read")).toBe(" Lesen ");
    expect(translateUI("zh", " 阅读 ")).toBe(" 阅读 ");
    expect(translateUI("en", " 阅读 ")).toBe(" Read ");
    expect(translateUI("zh", "上传 TXT / Markdown")).toBe(
      "上传 TXT / Markdown",
    );
    expect(translateUI("en", "上传 TXT / Markdown")).toBe(
      "Upload TXT / Markdown",
    );
    expect(translateUI("en", "任意", "Override")).toBe("Override");
    expect(translateUI("en", "无法读取音频 / Unable to load audio")).toBe(
      "Unable to load audio",
    );
    expect(translateUI("zh", "无法读取音频 / Unable to load audio")).toBe(
      "无法读取音频",
    );
    expect(
      translateUI("en", "模型服务返回 404，请检查服务配置或联系供应商。"),
    ).toContain("HTTP 404");
  });

  it("falls back to the request cookie and still switches if storage is blocked", () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new Error("disabled");
      },
      setItem() {
        throw new Error("disabled");
      },
    });
    vi.stubGlobal("document", { cookie: "other=1; " + languageKey + "=zh" });
    expect(languagePreference()).toBe("zh");
    const onChange = vi.fn();
    const unsubscribe = subscribeLanguageChange(onChange);
    try {
      saveLanguagePreference("en");
      expect(languagePreference()).toBe("en");
      target.dispatchEvent(new Event("languagechange"));
      expect(onChange).toHaveBeenCalledTimes(2);
      unsubscribe();
      target.dispatchEvent(new Event("languagechange"));
      expect(onChange).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      vi.stubGlobal("localStorage", { setItem: vi.fn() });
      saveLanguagePreference("system");
    }
    expect(document.cookie).toContain("Max-Age=0");
  });
});
