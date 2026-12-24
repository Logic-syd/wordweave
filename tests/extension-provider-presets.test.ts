import { describe, expect, it } from "vitest";
import {
  AI_PROVIDERS,
  inferAIProvider,
  isAIProvider,
  validateProvider,
} from "../extension/src/providers";
import { BROWSER_AI_PROVIDERS, browserAiProvider } from "../src/lib/browser-ai";

describe("web and extension provider presets", () => {
  const presets = [
    ["openai", "GPT · OpenAI", "https://api.openai.com/v1"],
    ["anthropic", "Claude · Anthropic", "https://api.anthropic.com/v1"],
    ["xai", "Grok · xAI", "https://api.x.ai/v1"],
    ["deepseek", "DeepSeek", "https://api.deepseek.com/v1"],
  ] as const;

  it("keeps menu order and the two custom labels", () => {
    const expected = [...presets.map(([id]) => id), "custom"];
    expect(Object.keys(BROWSER_AI_PROVIDERS)).toEqual(expected);
    expect(Object.keys(AI_PROVIDERS)).toEqual(expected);
    expect(BROWSER_AI_PROVIDERS.custom).toEqual({
      label: "自定义 / Custom · OpenAI compatible",
      baseUrl: "",
    });
    expect(AI_PROVIDERS.custom).toEqual({
      label: "自定义 · OpenAI 兼容",
      baseUrl: "",
    });
  });

  for (const [id, label, baseUrl] of presets) {
    it(`recognizes only the official ${id} base and supported aliases`, () => {
      expect(BROWSER_AI_PROVIDERS[id]).toEqual({ label, baseUrl });
      expect(AI_PROVIDERS[id]).toEqual({ label, baseUrl });
      const addresses = [baseUrl, baseUrl + "///"];
      if (id === "deepseek") addresses.push("https://api.deepseek.com/");
      for (const address of addresses) {
        expect(browserAiProvider(address)).toBe(id);
        expect(inferAIProvider(address)).toBe(id);
        expect(validateProvider(id, address)).toBe(id);
      }
      for (const address of [
        baseUrl.replace("/v1", ".example.org/v1"),
        baseUrl + "/proxy",
        baseUrl + "?model=test",
        baseUrl.replace("https:", "http:"),
      ]) {
        expect(browserAiProvider(address)).toBe("custom");
        expect(inferAIProvider(address)).toBe("custom");
        expect(() => validateProvider(id, address)).toThrow(/不一致/);
      }
    });
  }

  it("preserves the separate handling of unselected, raw and custom input", () => {
    for (const empty of ["", "  "]) {
      expect(browserAiProvider(empty)).toBe("");
      expect(inferAIProvider(empty)).toBe("");
    }
    expect(browserAiProvider(" https://api.openai.com/v1/ ")).toBe("openai");
    expect(inferAIProvider(" https://api.openai.com/v1/ ")).toBe("custom");
    expect(browserAiProvider("/")).toBe("");
    expect(inferAIProvider("/")).toBe("custom");
    expect(validateProvider("custom", "https://api.openai.com/v1")).toBe(
      "custom",
    );
    expect(() => validateProvider("", "https://api.openai.com/v1")).toThrow(
      /选择/,
    );
    expect(isAIProvider("toString")).toBe(false);
  });
});
