import type { AIConnection } from "../src/translation";
import { readBoundedJson, TranslationError } from "../src/translation-network";

export const requestLimits = Object.freeze({
  openai: 6,
  deepseek: 6,
  google: 48,
});

function tokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Construct once per evaluation, so directions, batches and retries share a cap.
export function liveProvider(
  provider: keyof typeof requestLimits,
  env: NodeJS.ProcessEnv,
  send: typeof fetch = fetch,
) {
  if (env.CI || env.GITHUB_ACTIONS) throw new Error("disabled-in-ci");
  if (!Object.hasOwn(requestLimits, provider))
    throw new Error("unsupported-provider");

  let ai: AIConnection | undefined;
  if (provider !== "google") {
    const prefix = provider.toUpperCase();
    const apiKey = env[`${prefix}_API_KEY`]?.trim();
    const model = env[`${prefix}_MODEL`]?.trim();
    if (!apiKey || !model)
      throw new Error(`set-${prefix}_API_KEY-and-${prefix}_MODEL`);
    ai = Object.freeze({
      provider,
      baseUrl: `https://api.${provider}.com/v1`,
      apiKey,
      model,
    });
  }

  let requests = 0,
    measured = 0,
    inputTokens = 0,
    outputTokens = 0;
  const fetcher: typeof fetch = async (input, init) => {
    if (requests >= requestLimits[provider]) throw new Error("request-limit");
    let url: URL;
    try {
      url = new URL(String(input));
      const auth = new Headers(init?.headers).get("authorization");
      const valid = ai
        ? url.href === ai.baseUrl + "/chat/completions" &&
          init?.method === "POST" &&
          auth === `Bearer ${ai.apiKey}` &&
          typeof init.body === "string" &&
          JSON.parse(init.body)?.model === ai.model
        : url.href.split("?")[0] ===
            "https://translate.googleapis.com/translate_a/single" &&
          !url.hash &&
          init?.method === "GET" &&
          !auth;
      if (!valid || init?.redirect !== "error") throw new Error();
    } catch {
      throw new Error("request-not-allowed");
    }

    // Reserve the attempt before awaiting I/O, even if it times out.
    requests++;
    let response: Response;
    try {
      response = await send(url, {
        ...init,
        credentials: "omit",
        redirect: "error",
      });
    } catch {
      throw new Error("request-failed");
    }
    if (!ai || !response.ok) return response;

    // Apply the same size bound as the translator before inspecting usage.
    const body = await readBoundedJson(response, 1024 * 1024).catch((error) => {
      throw new TranslationError(
        "request-failed",
        error instanceof TranslationError && error.retryable,
      );
    });
    const usage = (body as { usage?: Record<string, unknown> } | null)?.usage;
    if (
      tokenCount(usage?.prompt_tokens) &&
      tokenCount(usage?.completion_tokens)
    ) {
      measured++;
      inputTokens += usage.prompt_tokens;
      outputTokens += usage.completion_tokens;
    }
    return Response.json(body, { status: response.status });
  };

  function usage() {
    // A partial sum would understate the actual cost of this run.
    const complete = measured > 0 && measured === requests;
    return {
      requests,
      inputTokens: complete ? inputTokens : null,
      outputTokens: complete ? outputTokens : null,
    };
  }
  return { ai, fetcher, usage };
}
