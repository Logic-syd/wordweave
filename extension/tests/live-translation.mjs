// Manual integration check. Run one provider at a time, never from CI.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const link = "https://example.invalid/release";
const code = "`npm run build`";
const blocks = [
  { id: "intro", markdown: "We rely on code review before each release." },
  {
    id: "link",
    markdown: `We agree on a plan.[ The release checklist](<${link}>) records each decision.`,
  },
  {
    id: "code",
    markdown: `We run ${code} before publishing the final version.`,
  },
];

async function extension() {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        export { translateArticle } from "../src/translation";
        export { AI_PROVIDERS } from "../src/providers";
        export { FREE_TRANSLATION_ENDPOINT } from "../src/free-translation";`,
    },
    platform: "node",
    conditions: ["worker"],
    format: "esm",
    bundle: true,
    write: false,
    logLevel: "silent",
  });
  const js = Buffer.from(outputFiles[0].contents).toString("base64");
  return import(`data:text/javascript;base64,${js}`);
}

// Only sanitized counts and fixed status codes leave this test. Never log
// provider errors, user-supplied strings, credentials, or request/response data.
export async function runLive(args, env, send) {
  const [provider] = args;
  if (args.length !== 1 || !["openai", "deepseek", "google"].includes(provider))
    return { ok: false, error: "choose-one-of-openai-deepseek-google" };
  if (env.CI || env.GITHUB_ACTIONS)
    return { ok: false, error: "disabled-in-ci" };

  const free = provider === "google";
  const prefix = provider.toUpperCase();
  const apiKey = free ? "" : env[`${prefix}_API_KEY`]?.trim();
  const model = free ? "" : env[`${prefix}_MODEL`]?.trim();
  if (!free && (!apiKey || !model))
    return { ok: false, error: `set-${prefix}_API_KEY-and-${prefix}_MODEL` };

  const stats = {
    provider,
    requests: 0,
    paragraphs: 0,
    parallel: 0,
    draft: null,
    cards: null,
  };
  const limit = free ? 6 : 2;
  let stage = "build";
  try {
    const { translateArticle, AI_PROVIDERS, FREE_TRANSLATION_ENDPOINT } =
      await extension();
    const ai = free
      ? undefined
      : { provider, apiKey, model, baseUrl: AI_PROVIDERS[provider].baseUrl };
    const endpoint = free
      ? FREE_TRANSLATION_ENDPOINT
      : ai.baseUrl + "/chat/completions";
    stage = "endpoint";
    assert.equal(
      endpoint,
      free
        ? "https://translate.googleapis.com/translate_a/single"
        : `https://api.${provider}.com/v1/chat/completions`,
    );
    stage = "translation";
    const article = await translateArticle(
      { title: "Release notes", sourceUrl: "https://example.invalid/", blocks },
      {
        id: "live",
        mode: free ? "free" : "ai",
        ai,
        retention: "medium",
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        // Count completed batches only. Google and legacy responses have no
        // draft diagnostics, which is different from observing zero candidates.
        onDraftIssue(id, reason) {
          const index = blocks.findIndex((b) => b.id === id);
          if (index < 0) return;
          stats.issues ??= [];
          stats.issues.push({ request: stats.requests, id: blocks[index].id, reason });
        },
        onCandidateRejected(_blockId, reason) {
          stats.rejected ??= {};
          stats.rejected[reason] = (stats.rejected[reason] ?? 0) + 1;
        },
        onDraftStats({ candidates, selected, supplemented }) {
          stats.draft ??= { candidates: 0, selected: 0, supplemented: 0 };
          stats.draft.candidates += candidates;
          stats.draft.selected += selected;
          stats.draft.supplemented += supplemented;
        },
      },
      async (url, init) => {
        if (stats.requests >= limit) {
          stage = "request-limit";
          throw new Error();
        }
        const target = new URL(url);
        assert.equal(
          free ? target.origin + target.pathname : target.href,
          endpoint,
        );
        assert.equal(init.method, free ? "GET" : "POST");
        assert.equal(init.redirect, "error");
        const payload = free ? target.searchParams.get("q") : init.body;
        assert.ok(
          !payload.includes("example.invalid") &&
            !payload.includes("npm run build"),
        );
        stats.requests++;
        return send(url, init);
      },
    );
    stage = "validation";
    const rows = article.version.paragraphs;
    assert.equal(rows.length, blocks.length);
    for (const [i, row] of rows.entries()) {
      assert.equal(row.sourceId, blocks[i].id);
      assert.equal(row.original, blocks[i].markdown);
      const text = row.segments.map((segment) => segment.text).join("");
      assert.match(text, /\p{Script=Han}/u);
      assert.doesNotMatch(text, /⟦|⟧|PROTECTED_|ZXQWW|QXZ/i);
      const parallel = article.parallelSourceIds?.includes(row.sourceId);
      if (parallel) {
        assert.equal(row.sourceId, "link");
        stats.parallel++;
      }
      // In parallel mode the clickable link stays in the unchanged original.
      const inline = row.sourceId === "link" && !parallel;
      assert.equal(text.split(link).length - 1, inline ? 1 : 0);
      assert.equal(
        text.split(code).length - 1,
        row.sourceId === "code" ? 1 : 0,
      );
      stats.paragraphs++;
    }
    // Check renderable data, not DOM clicks. This fixed technical sample
    // should yield a card. Failing here must never buy another translation.
    stage = "card-validation";
    const cards = new Map(article.version.occurrences.map((o) => [o.id, o]));
    let count = 0;
    for (const row of rows) {
      for (const segment of row.segments) {
        if (segment.type !== "term") continue;
        const card = cards.get(segment.occurrenceId);
        assert.ok(card?.word?.lemma && card.meaning && card.sentence);
        assert.equal(card.sourceId, row.sourceId);
        assert.equal(card.form, segment.text);
        assert.equal(card.meaning, segment.meaning);
        assert.equal(card.sentence, segment.sentence);
        cards.delete(segment.occurrenceId);
        count++;
      }
    }
    assert.equal(count, article.version.occurrences.length);
    stats.cards = count;
    if (!count) return { ok: false, error: "zero-cards", ...stats };
    return { ok: true, ...stats };
  } catch {
    return { ok: false, error: stage, ...stats };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = await runLive(process.argv.slice(2), process.env, fetch);
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
