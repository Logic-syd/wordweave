import { AI_PROVIDERS, type AIProvider } from "./providers";

// Keep the same choices in the translation menu and in the editable setup form.
export function addProviderChoices(
  parent: HTMLSelectElement | HTMLOptGroupElement,
) {
  for (const [id, provider] of Object.entries(AI_PROVIDERS)) {
    parent.append(
      new Option(id === "custom" ? "自定义接口" : provider.label, id),
    );
  }
}

// Static links only. No account lookup or key detection on other sites.
export const keyPages: Record<AIProvider, string> = {
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://platform.claude.com/keys/api-keys",
  xai: "https://console.x.ai/",
  deepseek: "https://platform.deepseek.com/api_keys",
  custom: "",
};
