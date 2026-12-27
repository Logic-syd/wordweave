import assert from "node:assert/strict";
import test from "node:test";
import { runLive } from "./live-translation.mjs";

const key = "test-only-private-key";
const model = "test-only-model";
const fakeEnv = { OPENAI_API_KEY: key, OPENAI_MODEL: model };
function chinese(tokens = []) {
  if (tokens.length === 2)
    return `我们商定计划。${tokens[0]}发布清单${tokens[1]}记录每个决定。`;
  if (tokens.length === 1) return `发布最终版本前，我们会运行${tokens[0]}。`;
  return "每次发布前，我们都依靠代码审查。";
}

function draftResponse(request, { candidate = true, aligned = true } = {}) {
  const { blocks } = JSON.parse(request.messages[1].content);
  const paragraphs = blocks.map(({ id, protectedTokens, sentences }) => ({
    id,
    translationStatus: "translated",
    chinese:
      id === "intro" && !aligned
        ? "每次上线前，团队都会先审查代码。"
        : chinese(protectedTokens),
    candidates:
      id === "intro" && candidate
        ? [
            {
              text: "code review",
              lemma: "code review",
              sentence: sentences[0].id,
              anchor: "代码审查",
              partOfSpeech: "phrase",
              category: "technical",
              explanation: "团队检查提交的代码。",
              exampleTranslation: "",
            },
          ]
        : [],
  }));
  const content = JSON.stringify({ title: "发布", paragraphs });
  return Response.json({ choices: [{ message: { content } }] });
}

test("missing or multiple providers, missing model or key, and CI cannot send", async () => {
  let calls = 0;
  for (const [args, env] of [
    [[], fakeEnv],
    [["openai", "google"], fakeEnv],
    [[key], fakeEnv],
    [["openai"], { OPENAI_API_KEY: key }],
    [["deepseek"], { DEEPSEEK_MODEL: model }],
    [["google"], { CI: "true" }],
  ]) {
    const result = await runLive(args, env, () => calls++);
    assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes(key));
  }
  assert.equal(calls, 0);
});

for (const provider of ["openai", "deepseek", "google"]) {
  test(`${provider} translates ordered blocks with masked links and code`, async () => {
    const free = provider === "google";
    const env = {
      ...fakeEnv,
      DEEPSEEK_API_KEY: key,
      DEEPSEEK_MODEL: model,
    };
    const result = await runLive([provider], env, async (url, init) => {
      if (free) {
        assert.equal(url.origin, "https://translate.googleapis.com");
        assert.ok(!new Headers(init.headers).has("Authorization"));
        const tokens = url.searchParams.get("q").match(/ZXQWW\w+QXZ/g);
        return Response.json([[[chinese(tokens ?? [])]]]);
      }
      assert.equal(url.href, `https://api.${provider}.com/v1/chat/completions`);
      assert.equal(init.headers.Authorization, "Bearer " + key);
      const request = JSON.parse(init.body);
      assert.equal(request.model, model);
      return draftResponse(request);
    });
    assert.deepEqual(result, {
      ok: true,
      provider,
      requests: free ? 3 : 1,
      paragraphs: 3,
      parallel: 0,
      draft: free ? null : { candidates: 1, selected: 1, supplemented: 0 },
      // 26 visible words, two medium-density slots across the three blocks.
      cards: free ? 2 : 1,
    });
  });
}

test("a local card does not inflate the AI candidate count or buy a retry", async () => {
  const result = await runLive(["openai"], fakeEnv, async (_, init) =>
    draftResponse(JSON.parse(init.body), { candidate: false }),
  );
  assert.deepEqual(result, {
    ok: true,
    provider: "openai",
    requests: 1,
    paragraphs: 3,
    parallel: 0,
    draft: { candidates: 0, selected: 0, supplemented: 1 },
    cards: 1,
  });
});

for (const candidate of [false, true]) {
  test(`translated draft with ${candidate ? "unaligned" : "empty"} candidates reports zero cards without retry`, async () => {
    const result = await runLive(["openai"], fakeEnv, async (_, init) =>
      draftResponse(JSON.parse(init.body), { candidate, aligned: false }),
    );
    assert.deepEqual(result, {
      ok: false,
      error: "zero-cards",
      ...(candidate && { rejected: { "anchor-match": 1 } }),
      provider: "openai",
      requests: 1,
      paragraphs: 3,
      parallel: 0,
      draft: {
        candidates: candidate ? 1 : 0,
        selected: 0,
        supplemented: 0,
      },
      cards: 0,
    });
  });
}

test("layout failures report only request number, safe row ID and reason", async () => {
  const result = await runLive(["openai"], fakeEnv, async (_, init) => {
    const response = await draftResponse(JSON.parse(init.body)).json();
    const message = response.choices[0].message;
    const draft = JSON.parse(message.content);
    draft.paragraphs[0].chinese = "1. 这是未通过结构验证的译文。";
    message.content = JSON.stringify(draft);
    return Response.json(response);
  });
  assert.equal(result.ok, false);
  assert.equal(result.requests, 2);
  assert.deepEqual(
    result.issues,
    [1, 2].map((request) => ({
      request,
      id: "intro",
      reason: "markdown-structure",
    })),
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /private-key|未通过结构|代码审查|test-only-model/,
  );
});

test("rejected output retries only once without exposing response or credentials", async () => {
  let calls = 0;
  const result = await runLive(["openai"], fakeEnv, () => {
    calls++;
    return Response.json({
      choices: [{ message: { content: "private-response" } }],
    });
  });
  assert.equal(calls, 2);
  assert.deepEqual(result, {
    ok: false,
    error: "translation",
    provider: "openai",
    requests: 2,
    paragraphs: 0,
    parallel: 0,
    draft: null,
    cards: null,
  });
});

test("Google can recover markers within the six-request budget", async () => {
  let calls = 0;
  const result = await runLive(["google"], {}, async (url) => {
    calls++;
    if (url.searchParams.get("q").includes("code review"))
      return Response.json([[[chinese()]]]);
    // Omit all markers: link stays on the original, code is translated around.
    return Response.json([[["我们会先确认每一项改动。"]]]);
  });
  assert.equal(calls, 6);
  assert.deepEqual(result, {
    ok: true,
    provider: "google",
    requests: 6,
    paragraphs: 3,
    parallel: 1,
    draft: null,
    cards: 1,
  });
});

test("transport errors never expose payloads, key or model", async () => {
  const result = await runLive(["openai"], fakeEnv, async (url, init) => {
    throw new Error(JSON.stringify([url, init]));
  });
  assert.equal(result.ok, false);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private-key|test-only-model|api\.openai|release|messages|Error/,
  );
});
