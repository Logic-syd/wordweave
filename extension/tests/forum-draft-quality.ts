// Exercise translateArticle end to end with synthetic replies. Unlike the
// selector tests, this also checks the provider schema, fallback and card text.
import assert from "node:assert/strict";
import test from "node:test";
import type { LanguagePair } from "../src/languages";
import { translateArticle } from "../src/translation";

type Candidate = {
  text: string;
  anchor: string;
  sentence?: string;
  exampleTranslation?: string;
};

const english = { sourceLanguage: "en", targetLanguage: "zh-CN" } as const;

async function replay(
  source: string,
  translation: string,
  candidates: Candidate[],
  pair: LanguagePair = english,
) {
  // For P3/P4 the second paragraph raises the batch schema limit to two
  // candidates without increasing the first paragraph's one display slot.
  const blocks = [{ id: "b64", markdown: source }];
  if (candidates.length > 1) {
    blocks.push({
      id: "b65",
      markdown:
        "Visitors sit near the window every morning to watch the small boats return to the quiet village just before the sun comes up. They stay for breakfast and share stories with the people who live there.",
    });
  }
  let calls = 0;
  const article = await translateArticle(
    {
      title: "Test discussion",
      sourceUrl: "https://example.invalid/thread",
      blocks,
    },
    {
      ...pair,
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
      const request = JSON.parse(body.messages.at(-1).content);
      assert.equal(request.blocks.length, blocks.length);
      const [first, second] = request.blocks;
      if (pair.sourceLanguage === "en") {
        const { paragraphs } =
          body.response_format.json_schema.schema.properties;
        assert.ok(
          paragraphs.items.properties.candidates.maxItems >= candidates.length,
        );
      }
      const paragraphs = [
        {
          id: first.id,
          translationStatus: "translated",
          [pair.sourceLanguage === "en" ? "chinese" : "translation"]:
            translation,
          candidates: candidates.map(
            ({ text, anchor, sentence, exampleTranslation }) => ({
              text,
              anchor,
              sentence: sentence ?? first.sentences[0].id,
              lemma: text,
              category: "technical",
              partOfSpeech: text.includes(" ") ? "phrase" : "noun",
              explanation:
                pair.targetLanguage === "en"
                  ? "A technical expression."
                  : "专业表达。",
              exampleTranslation: exampleTranslation ?? translation,
            }),
          ),
        },
      ];
      if (second) {
        paragraphs.push({
          id: second.id,
          translationStatus: "translated",
          chinese: "每天早晨，游客们坐在窗边，看着小船在日出前回到安静的村庄。他们留下吃早餐，和当地人分享故事。",
          candidates: [],
        });
      }
      const content = JSON.stringify({ title: "Test", paragraphs });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content } }],
      });
    },
  );
  assert.equal(calls, 1);
  const segments = article.version!.paragraphs[0].segments;
  assert.equal(
    segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
    translation,
  );
  return segments.map((s) => s.text).join("");
}

const clause =
  "A research project called Northwind tries to answer these questions";
const chinese = "一个叫北风的研究项目试图回答这些问题。";
const phrase = { text: "research project", anchor: "研究项目" };
const tooWide = { text: clause, anchor: "叫北风的研究项目" };
const mixed = chinese.replace(phrase.anchor, phrase.text);

test("WW-FORUM-001 · an ID from another paragraph cannot supply a card", async () => {
  assert.equal(
    await replay(clause + ".", chinese, [{ ...phrase, sentence: "wws_b99_0" }]),
    chinese,
  );
});

// P, M and S keep the original WW-TERM-001 case IDs. An unsafe pair may be
// dropped or independently corrected. A known good candidate must remain.
for (const [name, candidates, allowed] of [
  ["P1 · match the noun phrase", [phrase], [mixed]],
  ["P2 · avoid a repeated predicate", [tooWide], [chinese, mixed]],
  ["P3 · prefer the phrase when given first", [phrase, tooWide], [mixed]],
  ["P4 · prefer the phrase when given last", [tooWide, phrase], [mixed]],
  [
    "P5 · reject a malformed ID",
    [{ ...phrase, sentence: "bad-id" }],
    [chinese],
  ],
] as const) {
  test("WW-FORUM-002 · " + name, async () => {
    const output = await replay(clause + ".", chinese, [...candidates]);
    assert.ok(
      allowed.some((text) => text === output),
      output,
    );
  });
}

const en = "We test encryption. Customers compare prices.";
const de = "Wir prüfen die Verschlüsselung. Kunden vergleichen die Preise.";
for (const [id, pair] of [
  ["M1", english],
  ["M2", { sourceLanguage: "de", targetLanguage: "zh-CN" }],
  ["M3", { sourceLanguage: "de", targetLanguage: "en" }],
] as const) {
  const source = pair.sourceLanguage === "en" ? en : de;
  const text = pair.sourceLanguage === "en" ? "encryption" : "Verschlüsselung";
  const zh = pair.targetLanguage === "zh-CN";
  const translation = zh ? "我们测试加密。客户比较价格。" : en;
  const exampleTranslation = zh ? "我们测试加密。" : "We test encryption.";
  const anchor = zh ? "加密" : "encryption";
  const expected = translation.replace(anchor, text);
  test(id + "a · keep the term in its source sentence", async () => {
    const output = await replay(
      source,
      translation,
      [{ text, anchor, exampleTranslation }],
      pair,
    );
    assert.equal(output, expected);
  });
  test(id + "b · reject a unique anchor from another sentence", async () => {
    const output = await replay(
      source,
      translation,
      [{ text, anchor: zh ? "价格" : "prices", exampleTranslation }],
      pair,
    );
    assert.ok(output === translation || output === expected, output);
  });
}

const records = "Encryption protects payment records.";
const draft = "加密能保护支付记录。";
const correct = "Encryption能保护支付记录。";
test("S1 · keep a known meaning in a single sentence", async () => {
  assert.equal(
    await replay(records, draft, [{ text: "Encryption", anchor: "加密" }]),
    correct,
  );
});
test("S2 · reject another noun in the same sentence", async () => {
  const output = await replay(records, draft, [
    { text: "Encryption", anchor: "支付记录" },
  ]);
  assert.ok(output === draft || output === correct, output);
});
