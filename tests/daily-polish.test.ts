import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import seed from "../src/content/daily-seed.json";
import { generationSchema } from "../src/lib/schemas";
import { parseSource } from "../src/lib/markdown";
import { validateDailyLearningVersion } from "../src/lib/daily-publication";
import { DailyModel } from "../scripts/daily-model";
import { polishDailyVersion } from "../scripts/daily-polish";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "daily-polish-test-"));
  vi.stubEnv("DAILY_DEEPSEEK_API_KEY", "fixture-polish-key");
  vi.stubEnv("DAILY_DEEPSEEK_MODEL", "fixture-model");
  vi.stubEnv("DAILY_DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

it("recovers from invalid polishing drafts on a later run without resetting usage", async () => {
  const article = seed[0].articles[0];
  const draft = generationSchema.parse(
    structuredClone(article.versions.medium.content),
  );
  const blocks = parseSource(article.sourceText).filter(
    (b) => !["code", "html", "definition", "thematicBreak"].includes(b.kind),
  );
  const paragraphs = structuredClone(draft.paragraphs).filter((p) =>
    blocks.some((b) => b.id === p.id),
  );
  for (const paragraph of paragraphs) {
    const block = blocks.find((b) => b.id === paragraph.id)!;
    for (const [token, literal] of Object.entries(block.protected)) {
      const segment = paragraph.segments.find(
        (s) => s.type === "text" && s.text.includes(literal),
      );
      if (segment?.type === "text")
        segment.text = segment.text.replace(literal, token);
      for (const term of paragraph.segments)
        if (term.type === "term")
          term.sentence = term.sentence.replaceAll(literal, token);
    }
  }
  const good = { paragraphs };
  const bad = { paragraphs: paragraphs.slice(1) }; // Valid schema, missing source paragraph.
  let response = bad;
  const fetcher = vi.fn(async () =>
    Response.json({
      id: "fixture-polish-completion",
      model: "fixture-model",
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify(response) },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 10 },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const run = () =>
    polishDailyVersion(
      new DailyModel(directory),
      "1",
      "medium",
      article.sourceText,
      draft,
      AbortSignal.timeout(5000),
    );
  await expect(run()).rejects.toThrow("段落数量");
  expect(fetcher).toHaveBeenCalledTimes(2);
  const failedJournal = JSON.parse(
    readFileSync(join(directory, "journal.json"), "utf8"),
  );
  expect(failedJournal.attempts).toBe(2);
  expect(failedJournal.checkpoints).toEqual({});

  response = good;
  const recovered = await run();
  expect(() =>
    validateDailyLearningVersion(recovered, article.sourceText),
  ).not.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(await run()).toEqual(recovered);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(new DailyModel(directory).statistics().requests).toBe(3);
});
