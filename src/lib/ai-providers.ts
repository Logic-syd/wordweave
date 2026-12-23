// Shared by the web and extension menus. Keep labels for custom endpoints,
// request protocols and URL/permission checks in the respective clients.
export const OFFICIAL_AI_PROVIDERS = {
  openai: { label: "GPT · OpenAI", baseUrl: "https://api.openai.com/v1" },
  anthropic: {
    label: "Claude · Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
  },
  xai: { label: "Grok · xAI", baseUrl: "https://api.x.ai/v1" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
} as const;

type OfficialProvider = keyof typeof OFFICIAL_AI_PROVIDERS;

/** Match exact preset addresses, including the original unversioned DeepSeek URL. */
export function providerForBaseUrl(
  baseUrl: string,
): OfficialProvider | "custom" | "" {
  const base = baseUrl.replace(/\/+$/, "");
  if (!base) return "";
  if (base === "https://api.deepseek.com") return "deepseek";
  for (const [id, provider] of Object.entries(OFFICIAL_AI_PROVIDERS)) {
    if (base === provider.baseUrl) return id as OfficialProvider;
  }
  return "custom";
}
