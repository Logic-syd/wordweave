import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { z } from "zod";
import seed from "../src/content/daily-seed.json";
import { generationSchema } from "../src/lib/schemas";
import { DailyModel } from "../scripts/daily-model";
import { reviseDailyVersion } from "../scripts/daily-revision";

const article = seed[0].articles[0];
let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "daily-revision-contract-"));
  vi.stubEnv("OPENAI_API_KEY", "fixture-key-for-revision-contract");
  vi.stubEnv("DAILY_OPENAI_MODEL", "gpt-6-luna");
  vi.stubEnv("DAILY_OPENAI_BASE_URL", "https://api.openai.com/v1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

function setup() {
  const draft = generationSchema.parse(article.versions.medium.content);
  const { id, segments } = structuredClone(draft.paragraphs[1]);
  segments[0].text = "举例来说，" + segments[0].text;
  const patch = { terms: [], paragraphs: [{ id, segments }] };
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      id: "fixture-response",
      model: "fixture",
      choices: [
        { finish_reason: "stop", message: { content: JSON.stringify(patch) } },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 10 },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const model = new DailyModel(directory);
  return {
    segments,
    model,
    fetcher,
    draft,
    request: () => JSON.parse(String(fetcher.mock.calls[0][1]?.body)),
    run: () =>
      reviseDailyVersion(
        model,
        "2",
        "medium",
        article.sourceText,
        draft,
        { minimum: 20, issues: [`${id} medium：修正正文语序`] },
        AbortSignal.timeout(10000),
        undefined,
        "a".repeat(20),
      ),
  };
}

function checkSchema(node: z.core.JSONSchema.JSONSchema) {
  for (const key of ["$schema", "oneOf", "default", "minLength", "maxLength"])
    expect(node).not.toHaveProperty(key);
  if (node.properties) {
    expect(node.required).toEqual(Object.keys(node.properties));
    expect(node.additionalProperties).toBe(false);
    for (const child of Object.values(node.properties))
      if (typeof child === "object") checkSchema(child);
  }
  if (typeof node.items === "object" && !Array.isArray(node.items))
    checkSchema(node.items);
  node.anyOf?.forEach(checkSchema);
}

it("Q24 requires complete prose and term fields on the wire and charges the schema once", async () => {
  const { run, model, request, segments, fetcher } = setup();
  const result = await run();
  expect(result.paragraphs[1].segments).toEqual(segments);
  const { messages, response_format: format } = request();
  expect(format).toMatchObject({
    type: "json_schema",
    json_schema: { strict: true },
  });
  const schema = format.json_schema.schema;
  checkSchema(schema);
  const row = schema.properties.paragraphs.items;
  expect(row.required).toEqual(["id", "segments"]);
  const [text, term] = row.properties.segments.items.anyOf;
  expect(text.required).toEqual(["type", "text"]);
  expect(new RegExp(text.properties.text.pattern).test("")).toBe(false);
  expect(new RegExp(text.properties.text.pattern).test("，")).toBe(true);
  expect(term.required).toEqual([
    "type",
    "text",
    "termId",
    "meaning",
    "sentence",
  ]);
  expect(model.runUsage().inputCharacters).toBe(
    JSON.stringify(messages).length + JSON.stringify(format).length,
  );
  await run();
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(["missing middle", "missing tail", "empty", "missing term"] as const)(
  "Q24 rejects a %s segment without losing content, saving a patch or buying another request",
  async (kind) => {
    const { run, segments, model, fetcher, draft } = setup();
    const before = structuredClone(draft);
    expect(segments.map((s) => s.type)).toEqual([
      "text",
      "term",
      "text",
      "term",
      "text",
    ]);
    if (kind === "empty") segments[2].text = "";
    else
      Reflect.deleteProperty(
        segments[
          kind === "missing middle" ? 2 : kind === "missing tail" ? 4 : 1
        ],
        "text",
      );
    await expect(run()).rejects.toThrow(/text/);
    expect(draft).toEqual(before);
    expect(model.savedCheckpoints()).toEqual({});
    expect(model.statistics().requests).toBe(1);
    expect(fetcher).toHaveBeenCalledOnce();
  },
);

it("Q24 preserves required text checks in JSON mode for a legacy override", async () => {
  vi.stubEnv("DAILY_OPENAI_MODEL", "fixture-legacy");
  const { run, segments, request } = setup();
  segments[2].text = "";
  await expect(run()).rejects.toThrow(/text/);
  expect(request().response_format).toEqual({ type: "json_object" });
  expect(request().messages[0].content).toContain('"required":["type","text"]');
});
