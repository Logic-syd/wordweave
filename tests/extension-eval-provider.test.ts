import { describe, expect, it, vi } from "vitest";
import { liveProvider, requestLimits } from "../extension/evaluation/provider";
import { translateArticle } from "../extension/src/translation";

const env: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  OPENAI_API_KEY: "fake-key",
  DEEPSEEK_API_KEY: "fake-key",
  OPENAI_MODEL: "explicit-model",
  DEEPSEEK_MODEL: "explicit-model",
  OPENAI_BASE_URL: "https://example.invalid",
};
const post: RequestInit = {
  method: "POST",
  redirect: "error",
  headers: { Authorization: "Bearer fake-key" },
  body: JSON.stringify({ model: "explicit-model" }),
};
const get: RequestInit = { method: "GET", redirect: "error" };
const endpoint = {
  openai: "https://api.openai.com/v1/chat/completions",
  deepseek: "https://api.deepseek.com/v1/chat/completions",
  google: "https://translate.googleapis.com/translate_a/single?q=sample",
};
const payload = { usage: { prompt_tokens: 11, completion_tokens: 5 } };
const unknown = { inputTokens: null, outputTokens: null };

describe("manual translation evaluation transport", () => {
  it("fails closed in CI, for unknown providers, and without an explicit key and model", () => {
    const send = vi.fn<typeof fetch>();
    for (const flag of ["CI", "GITHUB_ACTIONS"])
      expect(() =>
        liveProvider("google", { ...env, [flag]: "1" }, send),
      ).toThrow("disabled-in-ci");
    expect(() => liveProvider("custom" as "openai", env, send)).toThrow(
      "unsupported-provider",
    );
    for (const provider of ["openai", "deepseek"] as const) {
      const prefix = provider.toUpperCase();
      for (const field of ["API_KEY", "MODEL"])
        expect(() =>
          liveProvider(provider, { ...env, [`${prefix}_${field}`]: " " }, send),
        ).toThrow(`set-${prefix}_API_KEY-and-${prefix}_MODEL`);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("blocks alternate hosts, paths, redirects, credentials and model changes before dispatch", async () => {
    const send = vi.fn<typeof fetch>();
    const ai = liveProvider("openai", env, send);
    for (const url of [
      "invalid",
      endpoint.deepseek,
      endpoint.openai + "?query",
      "https://api.openai.com/v1/models",
    ])
      await expect(ai.fetcher(url, post)).rejects.toThrow(
        "request-not-allowed",
      );
    for (const override of [
      { redirect: "follow" as const },
      { headers: {} },
      { body: "bad-json" },
      { body: '{"model":"other"}' },
    ])
      await expect(
        ai.fetcher(endpoint.openai, { ...post, ...override }),
      ).rejects.toThrow("request-not-allowed");
    const google = liveProvider("google", env, send);
    await expect(
      google.fetcher(endpoint.google, { ...get, headers: post.headers }),
    ).rejects.toThrow("request-not-allowed");
    await expect(
      google.fetcher(
        endpoint.google.replace("googleapis.com", "googleapis.com.invalid"),
        get,
      ),
    ).rejects.toThrow("request-not-allowed");
    expect(send).not.toHaveBeenCalled();
    expect(ai.usage()).toEqual({ requests: 0, ...unknown });
  });

  it.each(["openai", "deepseek", "google"] as const)(
    "accepts the real %s translator request with a stubbed response",
    async (provider) => {
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 401 }));
      const live = liveProvider(provider, env, send);
      await expect(
        translateArticle(
          {
            title: "Test",
            sourceUrl: "https://example.invalid",
            blocks: [
              {
                id: "p",
                markdown: "We rely on code review before each release.",
              },
            ],
          },
          {
            id: "test",
            mode: live.ai ? "ai" : "free",
            ai: live.ai,
            retention: "medium",
          },
          live.fetcher,
        ),
      ).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(1);
      expect(live.usage()).toEqual({ requests: 1, ...unknown });
    },
  );

  it.each(["openai", "deepseek", "google"] as const)(
    "caps concurrent attempts across a whole %s run and preserves responses",
    async (provider) => {
      const send = vi.fn<typeof fetch>(async () => Response.json(payload));
      const { ai, fetcher, usage } = liveProvider(provider, env, send);
      const limit = provider === "google" ? 48 : 6;
      expect(requestLimits[provider]).toBe(limit);
      const run = () => fetcher(endpoint[provider], ai ? post : get);
      const requests = Array.from({ length: limit }, run);
      await expect(run()).rejects.toThrow("request-limit");
      const results = await Promise.all(requests);
      expect(await results[0].json()).toEqual(payload);
      expect(send).toHaveBeenCalledTimes(limit);
      expect(usage()).toEqual({
        requests: limit,
        ...(ai ? { inputTokens: 66, outputTokens: 30 } : unknown),
      });
    },
  );

  it.each([
    {},
    { usage: { prompt_tokens: 12 } },
    { usage: { prompt_tokens: -1, completion_tokens: 0 } },
  ])("never reports partial usage as a total", async (missing) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(missing))
      .mockResolvedValueOnce(Response.json(payload));
    const live = liveProvider("deepseek", env, send);
    await live.fetcher(endpoint.deepseek, post);
    await live.fetcher(endpoint.deepseek, post);
    expect(live.usage()).toEqual({ requests: 2, ...unknown });
  });

  it("charges failed attempts against the same budget without exposing transport errors", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("fake-key private-body"));
    const live = liveProvider("openai", env, send);
    for (let i = 0; i < 6; i++)
      await expect(live.fetcher(endpoint.openai, post)).rejects.toThrow(
        /^request-failed$/,
      );
    await expect(live.fetcher(endpoint.openai, post)).rejects.toThrow(
      "request-limit",
    );
    expect(live.usage()).toEqual({ requests: 6, ...unknown });
  });

  it("counts explicit zeros but never trusts usage in failed or malformed responses", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ usage: { prompt_tokens: 7, completion_tokens: 0 } }),
      )
      .mockResolvedValueOnce(Response.json(payload, { status: 500 }))
      .mockResolvedValueOnce(new Response("fake-key private-body"));
    const live = liveProvider("openai", env, send);
    const run = () => live.fetcher(endpoint.openai, post);
    await run();
    expect(live.usage()).toEqual({
      requests: 1,
      inputTokens: 7,
      outputTokens: 0,
    });
    expect((await run()).status).toBe(500);
    expect(live.usage()).toEqual({ requests: 2, ...unknown });
    await expect(run()).rejects.toMatchObject({
      message: "request-failed",
      retryable: true,
    });
    expect(live.usage()).toEqual({ requests: 3, ...unknown });
  });
});
