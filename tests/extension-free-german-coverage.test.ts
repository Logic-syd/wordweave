import { describe, expect, it, vi } from "vitest";
import type { TargetLanguage } from "../extension/src/languages";
import { translateArticle } from "../extension/src/translation";

// Exercise the free path with a supplied translation, including the final
// cards. The local vocabulary pass must not issue word-by-word requests.
async function translate(
  source: string,
  targetLanguage: TargetLanguage,
  draft: string,
) {
  const fetcher = vi.fn(async () => Response.json([[[draft]]]));
  const article = await translateArticle(
    {
      title: "Deutsch",
      sourceUrl: "https://offline.invalid/",
      blocks: [{ id: "de", markdown: source }],
    },
    {
      id: "lexicon",
      mode: "free",
      retention: "medium",
      sourceLanguage: "de",
      targetLanguage,
    },
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  const { paragraphs, occurrences } = article.version!;
  const plain = paragraphs[0].segments
    .map((s) => (s.type === "term" ? s.meaning : s.text))
    .join("");
  expect(plain).toBe(draft);
  return occurrences;
}

describe("German free translation aligns whole nouns to the supplied translation", () => {
  it.each([
    [
      "Der Patient wartet draußen.",
      "en",
      "The patient is waiting outside.",
      "Patient",
      "patient",
      "Patient",
    ],
    [
      "Sie hilft dem Patienten.",
      "en",
      "She helps the patient.",
      "Patienten",
      "patient",
      "Patient",
    ],
    [
      "Drei Patienten warten draußen.",
      "en",
      "Three patients are waiting outside.",
      "Patienten",
      "patients",
      "Patient",
    ],
    [
      "Wir helfen den Patientinnen.",
      "zh-CN",
      "我们帮助这些患者。",
      "Patientinnen",
      "患者",
      "Patientin",
    ],
    [
      "Die Wirkung des Giftes ist unklar.",
      "en",
      "The effect of the poison is unclear.",
      "Giftes",
      "poison",
      "Gift",
    ],
    [
      "Die Startaufstellungen stehen fest.",
      "zh-CN",
      "双方的首发阵容已经确定。",
      "Startaufstellungen",
      "首发阵容",
      "Startaufstellung",
    ],
    [
      "Nach zwei Elfmetern stand es unentschieden.",
      "en",
      "After two penalty kicks it was a draw.",
      "Elfmetern",
      "penalty kicks",
      "Elfmeter",
    ],
    [
      "Vergleiche die Datenschutzrichtlinien.",
      "en",
      "Compare the privacy policies.",
      "Datenschutzrichtlinien",
      "privacy policies",
      "Datenschutzrichtlinie",
    ],
    [
      "Die Dokumentation enthält Beispiele.",
      "zh-CN",
      "文档里有示例。",
      "Dokumentation",
      "文档",
      "Dokumentation",
    ],
    [
      "Hier findest du zwei Anleitungen.",
      "en",
      "Here are two guides.",
      "Anleitungen",
      "guides",
      "Anleitung",
    ],
    [
      "Beide Freigaben fehlen noch.",
      "en",
      "Both approvals are still missing.",
      "Freigaben",
      "approvals",
      "Freigabe",
    ],
    [
      "Die Lieferzeiten ändern sich.",
      "zh-CN",
      "配送时间有变。",
      "Lieferzeiten",
      "配送时间",
      "Lieferzeit",
    ],
    [
      "Die Lieferzeiten schwanken je nach Region.",
      "en",
      "Delivery times vary by region.",
      "Lieferzeiten",
      "Delivery times",
      "Lieferzeit",
    ],
  ] as const)(
    "%s → %s",
    async (source, target, draft, form, meaning, lemma) => {
      expect(await translate(source, target, draft)).toMatchObject([
        {
          form,
          meaning,
          sentence: source,
          word: { lemma, language: "de", partOfSpeech: "noun" },
        },
      ]);
    },
  );

  it.each([
    [
      "Hier steht nur das Wort patient.",
      "en",
      "Only the word patient is written here.",
    ],
    [
      "Diese Patientenakte fehlt noch.",
      "en",
      "This patient file is still missing.",
    ],
    [
      "Das Elfmeter-Training beginnt jetzt.",
      "en",
      "The penalty training starts now.",
    ],
    [
      "Die Aufstellung der Geräte dauert lange.",
      "zh-CN",
      "安装设备需要很长时间。",
    ],
    [
      "Die Dokumentation lief gestern.",
      "en",
      "The documentary aired yesterday.",
    ],
    ["Das Gift ist gefährlich.", "en", "The present is dangerous."],
    ["Die Lieferzeit ist unklar.", "en", "The delivery date is unclear."],
    ["Der Patient wartet draußen.", "en", "The patients are waiting outside."],
    ["Die Anleitung ist online.", "en", "The guidelines are online."],
    ["Die Anleitung ist online.", "en", "The guide links to another guide."],
    [
      "Wir baten die Patienten um Geduld.",
      "en",
      "We asked the patients to be patient.",
    ],
  ] as const)(
    "skips unmatched or ambiguous spans in %s → %s",
    async (source, target, draft) => {
      expect(await translate(source, target, draft)).toEqual([]);
    },
  );
});
