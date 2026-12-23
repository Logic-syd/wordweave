// Manual offline reproducer for WW-FORUM-001/002. No stored model response
// or website HTML. All cases share a synthetic sentence and translation.
// Run with node --import tsx --test extension/tests/forum-draft-quality.ts
import assert from "node:assert/strict";
import test from "node:test";
import { translateArticle } from "../src/translation";

const clause =
  "A research project called Northwind tries to answer these questions";
const chinese = "一个叫北风的研究项目试图回答这些问题。";
const form = "research project";
const meaning = "研究项目";

async function replay(text: string, anchor: string, useWrongId = false) {
  let calls = 0;
  const article = await translateArticle(
    {
      title: "Test discussion",
      sourceUrl: "https://example.invalid/thread",
      blocks: [{ id: "b64", markdown: clause + "." }],
    },
    {
      id: "forum-replay",
      mode: "ai",
      retention: "medium",
      ai: {
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4.1-mini",
        apiKey: "fixture-only",
      },
    },
    async (_, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      const [block] = JSON.parse(body.messages.at(-1).content).blocks;
      const sentence = useWrongId ? "wws_b99_0" : block.sentences[0].id;
      const candidate = {
        text,
        anchor,
        sentence,
        lemma: text,
        category: "technical",
        partOfSpeech: "phrase",
        explanation: "围绕具体问题开展研究。",
        exampleTranslation: chinese,
      };
      const content = JSON.stringify({
        title: "测试讨论",
        paragraphs: [{ id: block.id, chinese, candidates: [candidate] }],
      });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content } }],
      });
    },
  );
  assert.equal(calls, 1);
  const segments = article.version!.paragraphs[0].segments;
  assert.equal(
    segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
    chinese,
  );
  return segments.map((s) => s.text).join("");
}

test("WW-FORUM-001 · an invalid sentence ID must not replace the translation", async () => {
  assert.equal(await replay(form, meaning, true), chinese);
});

test("WW-FORUM-002 · keep a useful phrase at the matching Chinese phrase", async () => {
  assert.equal(await replay(form, meaning), chinese.replace(meaning, form));
});

test("WW-FORUM-002 · a full clause cannot replace just the subject and repeat the predicate", async () => {
  const text = await replay(clause, "叫北风的研究项目");
  // Dropping the unsafe card or mapping only the verified term is acceptable.
  assert.ok(text === chinese || text === chinese.replace(meaning, form), text);
});
