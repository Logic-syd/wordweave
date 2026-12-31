import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { DailyModel } from "../scripts/daily-model";

let directory: string;
let serial: number;
const key = "fixture-private-daily-key-never-published";
const schema = z.object({ text: z.string() });
beforeEach(() => {
  serial = 0;
  directory = mkdtempSync(join(tmpdir(), "wordweave-daily-test-"));
  vi.stubEnv("OPENAI_API_KEY", key);
  vi.stubEnv("DAILY_OPENAI_MODEL", "fixture-model");
  vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", undefined);
  vi.stubEnv("DAILY_OPENAI_BASE_URL", "https://api.openai.com/v1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});
function success(
  content = '{"text":"public article"}',
  model = "fixture-model",
) {
  return Response.json({
    id: "fixture-completion-" + ++serial,
    model,
    choices: [{ finish_reason: "stop", message: { content } }],
    usage: { prompt_tokens: 15, completion_tokens: 9 },
  });
}
describe("private daily publisher", () => {
  it("uses Luna for generation and Terra for independent review with a shared daily ledger", async () => {
    vi.stubEnv("DAILY_OPENAI_MODEL", undefined);
    const generation = await success(undefined, "gpt-6-luna").json();
    generation.usage.prompt_tokens_details = {
      cached_tokens: 4,
      cache_write_tokens: 7,
    };
    generation.usage.completion_tokens_details = { reasoning_tokens: 0 };
    const review = await success(undefined, "gpt-6.1-terra").json();
    review.id = "fixture-review";
    review.usage.prompt_tokens_details = {
      cached_tokens: 8,
      cache_write_tokens: 2,
    };
    review.usage.completion_tokens_details = { reasoning_tokens: 5 };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: "gpt-6-luna" }, { id: "gpt-6.1-terra" }],
        }),
      )
      .mockResolvedValueOnce(Response.json(generation))
      .mockResolvedValueOnce(Response.json(review));
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await model.checkAccess();
    const stage = "1.review-v4-fingerprint";
    await model.request("1.low", schema, "JSON", {});
    await model.review(stage, schema, "JSON", {});
    expect(fetcher).toHaveBeenCalledTimes(3);
    const [draft, verdict] = fetcher.mock.calls
      .slice(1)
      .map(([, options]) => JSON.parse(String(options?.body)));
    expect(draft).toMatchObject({
      model: "gpt-6-luna",
      reasoning_effort: "none",
    });
    expect(verdict).toMatchObject({
      model: "gpt-6.1-terra",
      reasoning_effort: "low",
    });
    for (const body of [draft, verdict]) {
      expect(body.max_completion_tokens).toBe(12000);
      expect(body).not.toHaveProperty("temperature");
    }
    const resumed = new DailyModel(directory);
    expect(resumed.receipt("1.low").model).toBe("gpt-6-luna");
    expect(resumed.receipt(stage).model).toBe("gpt-6.1-terra");
    expect(resumed.statistics()).toMatchObject({
      requests: 2,
      requestsWithoutUsage: 0,
      inputTokens: 30,
      cachedInputTokens: 12,
      cacheWriteTokens: 9,
      outputTokens: 18,
      reasoningTokens: 5,
    });
  });
  it.each(["gpt-6-luna", "gpt-6.1-terra"])(
    "stops before generation if only %s is available to the default daily publisher",
    async (available) => {
      vi.stubEnv("DAILY_OPENAI_MODEL", undefined);
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ data: [{ id: available }] }));
      vi.stubGlobal("fetch", fetcher);
      const model = new DailyModel(directory);
      await expect(model.checkAccess()).rejects.toMatchObject({
        kind: "configuration",
        retryable: false,
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledWith(
        "https://api.openai.com/v1/models",
        expect.objectContaining({ method: "GET" }),
      );
      expect(model.statistics().requests).toBe(0);
    },
  );
  it("keeps GPT-4.1 parameters for both stages when a custom generator has no reviewer override", async () => {
    vi.stubEnv("DAILY_OPENAI_MODEL", "gpt-4.1");
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => success(undefined, "gpt-4.1"));
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await model.request("1.low", schema, "JSON", {});
    await model.review("1.review-v4-fingerprint", schema, "JSON", {});
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, options] of fetcher.mock.calls) {
      const body = JSON.parse(String(options?.body));
      expect(body).toMatchObject({
        model: "gpt-4.1",
        temperature: 0.35,
        max_completion_tokens: 12000,
      });
      expect(body).not.toHaveProperty("reasoning_effort");
    }
  });
  it("honors the reviewer override independently of the generator", async () => {
    vi.stubEnv("DAILY_OPENAI_MODEL", "gpt-4.1");
    vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", "gpt-6-luna");
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(success(undefined, "gpt-6-luna"))
      .mockResolvedValueOnce(success(undefined, "gpt-4.1"));
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await model.review("2.review-v5-fingerprint", schema, "JSON", {});
    await model.request("2.high", schema, "JSON", {});
    const [review, draft] = fetcher.mock.calls.map(([, options]) =>
      JSON.parse(String(options?.body)),
    );
    expect(review).toMatchObject({
      model: "gpt-6-luna",
      reasoning_effort: "none",
    });
    expect(review).not.toHaveProperty("temperature");
    expect(draft).toMatchObject({ model: "gpt-4.1", temperature: 0.35 });
  });
  it("isolates weekly model settings, request parameters and usage from the daily publisher", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => success());
    vi.stubGlobal("fetch", fetcher);
    const weekly = new DailyModel(join(directory, "weekly"), {
      weeklySelection: true,
    });
    const daily = new DailyModel(directory);
    expect(weekly.model).toBe("gpt-5.4-mini");
    expect(daily.model).toBe("fixture-model");
    await weekly.request("weekly.selection", schema, "JSON", {});
    expect(daily.statistics().requests).toBe(0);
    await daily.request("1.source", schema, "JSON", {});
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [editorBody, dailyBody] = fetcher.mock.calls.map(([, options]) =>
      JSON.parse(String(options?.body)),
    );
    expect(editorBody).toMatchObject({
      model: "gpt-5.4-mini",
      reasoning_effort: "low",
      max_completion_tokens: 5500,
    });
    expect(editorBody).not.toHaveProperty("temperature");
    expect(dailyBody).toMatchObject({
      model: "fixture-model",
      temperature: 0.35,
      max_completion_tokens: 12000,
    });
    expect(dailyBody).not.toHaveProperty("reasoning_effort");
    expect(new DailyModel(directory).statistics().requests).toBe(1);
    expect(weekly.statistics().requests).toBe(1);
  });
  it("checks a real credential and model without generating or changing the day's budget", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ data: [{ id: "fixture-model" }] }),
    );
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await model.checkpoint("previous", schema, async () => ({
      text: "saved draft",
    }));
    const before = readFileSync(join(directory, "journal.json"), "utf8");
    await model.checkAccess();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.openai.com/v1/models",
      expect.objectContaining({
        method: "GET",
        redirect: "error",
        headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
      }),
    );
    expect(
      (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body,
    ).toBeUndefined();
    expect(model.statistics().requests).toBe(0);
    expect(readFileSync(join(directory, "journal.json"), "utf8")).toBe(before);
  });
  it("stops on rejected credentials without leaking the response or calling a model", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ error: { message: key } }, { status: 401 }),
    );
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    const failure = await model.checkAccess().catch((error: unknown) => error);
    expect(failure).toMatchObject({ kind: "authentication", retryable: false });
    expect((failure as Error).message).toContain("OPENAI_API_KEY");
    expect((failure as Error).message).not.toContain(key);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(model.statistics().requests).toBe(0);
  });
  it("rejects unavailable models before generating any article", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ data: [{ id: "different-model" }] }),
    );
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await expect(model.checkAccess()).rejects.toMatchObject({
      kind: "configuration",
      retryable: false,
    });
    expect(model.statistics().requests).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("resumes a successful checkpoint without billing twice or saving the key", async () => {
    const fetcher = vi.fn(async () => success());
    vi.stubGlobal("fetch", fetcher);
    let model = new DailyModel(directory);
    const action = () => model.request("1.source", schema, "JSON", {});
    expect(await model.checkpoint("source", schema, action)).toEqual({
      text: "public article",
    });
    model = new DailyModel(directory);
    expect(await model.checkpoint("source", schema, action)).toEqual({
      text: "public article",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(model.receipt("1.source").provider).toBe("openai");
    const [url, options] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    const payload = JSON.parse(String(options.body));
    expect(payload.max_completion_tokens).toBe(12000);
    expect(payload).not.toHaveProperty("thinking");
    expect(model.receipt("1.source").completionIds).toEqual([
      "fixture-completion-1",
    ]);
    expect(readFileSync(join(directory, "journal.json"), "utf8")).not.toContain(
      key,
    );
    const init = (
      fetcher.mock.calls as unknown as [string, RequestInit][]
    )[0][1];
    expect(init.redirect).toBe("error");
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${key}` });
  });
  it("counts a failed request, sanitizes provider errors and keeps the last checkpoint", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ error: { message: key } }, { status: 401 }),
    );
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await model.checkpoint("previous", schema, async () => ({
      text: "last success",
    }));
    await expect(
      model.request("1.source", schema, "JSON", {}),
    ).rejects.toMatchObject({ kind: "authentication", retryable: false });
    const reloaded = new DailyModel(directory);
    expect(reloaded.statistics().requests).toBe(1);
    expect(
      await reloaded.checkpoint("previous", schema, async () => {
        throw new Error("must not run");
      }),
    ).toEqual({ text: "last success" });
    expect(readFileSync(join(directory, "journal.json"), "utf8")).not.toContain(
      key,
    );
  });
  it("never checkpoints malformed JSON and refuses a response echoing credentials", async () => {
    const fetcher = vi.fn(async () => success('{"text":'));
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory);
    await expect(
      model.checkpoint("bad", schema, () =>
        model.request("1.low", schema, "JSON", {}),
      ),
    ).rejects.toThrow();
    expect(
      JSON.parse(readFileSync(join(directory, "journal.json"), "utf8"))
        .checkpoints,
    ).not.toHaveProperty("bad");
    fetcher.mockImplementation(async () =>
      success(JSON.stringify({ text: key })),
    );
    await expect(model.request("1.low", schema, "JSON", {})).rejects.toThrow(
      "Credential found",
    );
    expect(readFileSync(join(directory, "journal.json"), "utf8")).not.toContain(
      key,
    );
  });
  it("enforces persisted request and input budgets before sending another request", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    writeFileSync(
      join(directory, "journal.json"),
      JSON.stringify({
        version: 1,
        attempts: 50,
        inputCharacters: 100,
        calls: [],
        checkpoints: {},
      }),
    );
    await expect(
      new DailyModel(directory).request("next", schema, "JSON", {}),
    ).rejects.toThrow("budget");
    writeFileSync(
      join(directory, "journal.json"),
      JSON.stringify({
        version: 1,
        attempts: 0,
        inputCharacters: 1199999,
        calls: [],
        checkpoints: {},
      }),
    );
    await expect(
      new DailyModel(directory).request("next", schema, "JSON", {}),
    ).rejects.toThrow("budget");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects arbitrary API destinations before sending the owner's key", () => {
    for (const url of [
      "https://example.com/v1",
      "https://api.deepseek.com/v1",
      "http://api.openai.com/v1",
      "https://api.openai.com/v1?key=bad",
      "https://user@api.openai.com/v1",
    ]) {
      vi.stubEnv("DAILY_OPENAI_BASE_URL", url);
      expect(() => new DailyModel(directory)).toThrow("official OpenAI");
    }
  });
  it("keeps recovery opt-in, preserves usage, and stops after three additional calls", async () => {
    writeFileSync(
      join(directory, "journal.json"),
      JSON.stringify({
        version: 1,
        attempts: 40,
        inputCharacters: 1200000,
        calls: [],
        checkpoints: { previous: { text: "completed draft" } },
      }),
    );
    const fetcher = vi.fn(async () => success());
    vi.stubGlobal("fetch", fetcher);
    await expect(
      new DailyModel(directory).request("next", schema, "JSON", {}),
    ).rejects.toThrow("budget");
    expect(fetcher).not.toHaveBeenCalled();
    const model = new DailyModel(directory, { recoveryAllowance: true });
    for (let i = 0; i < 3; i++)
      await model.request("recovery", schema, "JSON", {});
    await expect(model.request("fourth", schema, "JSON", {})).rejects.toThrow(
      "budget",
    );
    const journal = JSON.parse(
      readFileSync(join(directory, "journal.json"), "utf8"),
    );
    expect(journal.attempts).toBe(43);
    expect(journal.inputCharacters).toBeGreaterThan(1200000);
    expect(journal.checkpoints.previous).toEqual({ text: "completed draft" });
    // A later scheduled run cannot inherit the manual allowance.
    await expect(
      new DailyModel(directory).request("scheduled", schema, "JSON", {}),
    ).rejects.toThrow("budget");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("never lets recovery exceed the fixed additional input or 50-request daily caps", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    for (const [attempts, inputCharacters] of [
      [40, 1300000],
      [50, 1200000],
    ]) {
      writeFileSync(
        join(directory, "journal.json"),
        JSON.stringify({
          version: 1,
          attempts,
          inputCharacters,
          calls: [],
          checkpoints: {},
        }),
      );
      await expect(
        new DailyModel(directory, { recoveryAllowance: true }).request(
          "next",
          schema,
          "JSON",
          {},
        ),
      ).rejects.toThrow("budget");
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("can restrict a resumed recovery to the one remaining authorized request", async () => {
    writeFileSync(
      join(directory, "journal.json"),
      JSON.stringify({
        version: 1,
        attempts: 42,
        inputCharacters: 1278931,
        calls: [],
        checkpoints: {},
      }),
    );
    const fetcher = vi.fn(async () => success());
    vi.stubGlobal("fetch", fetcher);
    const model = new DailyModel(directory, {
      recoveryAllowance: true,
      recoveryRequests: 1,
    });
    await model.request("final-review", schema, "JSON", {});
    await expect(model.request("extra", schema, "JSON", {})).rejects.toThrow(
      "budget",
    );
    expect(model.statistics().requests).toBe(43);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("requires a separate explicit input limit for newly authorized recovery without resetting counters", async () => {
    writeFileSync(
      join(directory, "journal.json"),
      JSON.stringify({
        version: 1,
        attempts: 43,
        inputCharacters: 1300000,
        calls: [],
        checkpoints: { saved: { text: "existing draft" } },
      }),
    );
    const fetcher = vi.fn(async () => success());
    vi.stubGlobal("fetch", fetcher);
    await expect(
      new DailyModel(directory, { recoveryAllowance: true }).request(
        "default",
        schema,
        "JSON",
        {},
      ),
    ).rejects.toThrow("budget");
    const model = new DailyModel(directory, {
      recoveryAllowance: true,
      recoveryRequests: 2,
      recoveryInputLimit: 1400000,
    });
    await model.request("authorized", schema, "JSON", {});
    const journal = JSON.parse(
      readFileSync(join(directory, "journal.json"), "utf8"),
    );
    expect(journal.attempts).toBe(44);
    expect(journal.inputCharacters).toBeGreaterThan(1300000);
    expect(journal.checkpoints.saved).toEqual({ text: "existing draft" });
    await expect(
      new DailyModel(directory, { recoveryInputLimit: 1400000 }).request(
        "scheduled",
        schema,
        "JSON",
        {},
      ),
    ).rejects.toThrow("budget");
    expect(
      () =>
        new DailyModel(directory, {
          recoveryAllowance: true,
          recoveryInputLimit: 9999999,
        }),
    ).toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

it("accounts for cached input and truncated completions once across resumes", async () => {
  const reply = await success().json();
  reply.choices[0].finish_reason = "length";
  reply.usage.prompt_tokens_details = { cached_tokens: 10 };
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(reply))
      .mockResolvedValueOnce(success()),
  );
  const m = new DailyModel(directory);
  await expect(m.request("1.source", schema, "JSON", {})).rejects.toMatchObject(
    { kind: "output_length" },
  );
  expect(new DailyModel(directory).statistics()).toMatchObject({
    requests: 1,
    inputTokens: 15,
    outputTokens: 9,
    cachedInputTokens: 10,
    requestsWithoutUsage: 0,
  });
  await m.request("1.source", schema, "JSON", {});
  expect(new DailyModel(directory).statistics()).toMatchObject({
    requests: 2,
    inputTokens: 30,
    outputTokens: 18,
    cachedInputTokens: 10,
    inputsWithoutCacheDetails: 15,
  });
});

describe("R15 persistent daily limits across restarts", () => {
  function remaining(attempts: number, inputCharacters = 562744) {
    const file = join(directory, "journal.json");
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        attempts,
        inputCharacters,
        calls: [],
        checkpoints: {},
      }),
    );
    return () => JSON.parse(readFileSync(file, "utf8"));
  }

  it("charges request 50 before sending and blocks request 51 before fetch on both paths", async () => {
    const read = remaining(49);
    const mock = vi.fn(async () => {
      expect(read().attempts).toBe(50);
      expect(read().inputCharacters).toBeGreaterThan(562744);
      return success();
    });
    vi.stubGlobal("fetch", mock);
    const model = new DailyModel(directory);
    await model.request("1.medium", schema, "JSON", {});
    const sealed = read();
    for (const instance of [model, new DailyModel(directory)]) {
      await expect(
        instance.review("1.review", schema, "JSON", {}),
      ).rejects.toThrow(/budget/);
      expect(read()).toEqual(sealed);
    }
    expect(mock).toHaveBeenCalledTimes(1);
    expect(sealed.calls).toHaveLength(1);
    expect(model.runUsage()).toMatchObject({
      addedAttempts: 1,
      cumulativeAttempts: 50,
    });
  });

  it.each(["TimeoutError", "AbortError", "TypeError"])(
    "retains a charged %s with no invented completion",
    async (name) => {
      const read = remaining(49);
      const mock = vi.fn(async () => {
        throw Object.assign(new Error("synthetic transport"), { name });
      });
      vi.stubGlobal("fetch", mock);
      await expect(
        new DailyModel(directory).request("1.medium", schema, "JSON", {}),
      ).rejects.toThrow();
      expect(read()).toMatchObject({ attempts: 50, calls: [] });
      const resumed = new DailyModel(directory);
      expect(resumed.statistics()).toMatchObject({
        requests: 50,
        requestsWithoutUsage: 50,
      });
      await expect(
        resumed.request("1.medium", schema, "JSON", {}),
      ).rejects.toThrow(/budget/);
      expect(mock).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    [49, 1199999, "short"],
    [31, 562744, "x".repeat(160001)],
  ] as const)(
    "rejects over-limit inputs before transport or accounting (prior attempts %i)",
    async (attempts, chars, text) => {
      const read = remaining(attempts, chars);
      const before = read();
      const mock = vi.fn();
      vi.stubGlobal("fetch", mock);
      await expect(
        new DailyModel(directory).request("1.medium", schema, "JSON", { text }),
      ).rejects.toThrow(/budget/);
      expect(read()).toEqual(before);
      expect(mock).not.toHaveBeenCalled();
    },
  );
});

it("Q57 reserves the attempt but never saves a duplicate provider receipt", async () => {
  const reply = await success().json();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(reply)),
  );
  const model = new DailyModel(directory);
  await model.request("1.source", schema, "JSON", {});
  await expect(
    model.request("2.source", schema, "JSON", {}),
  ).rejects.toMatchObject({ code: "journal" });
  expect(new DailyModel(directory).statistics()).toMatchObject({
    requests: 2,
    requestsWithoutUsage: 1,
    inputTokens: 15,
  });
});
