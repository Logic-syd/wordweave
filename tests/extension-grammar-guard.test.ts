import { describe, expect, it } from "vitest";
import { cases, fixtureReply } from "../extension/evaluation/cases";
import { germanPolicy } from "../extension/src/german-draft";
import { retainLearningExpressions } from "../extension/src/learning-retention";
import { englishPolicy } from "../src/lib/english-translation";
import {
  draftInputs,
  parseLearningDraft,
  type DraftPolicy,
} from "../src/lib/learning-draft";
import { parseSource } from "../src/lib/markdown";

const deZh = germanPolicy("zh-CN");
const deEn = germanPolicy("en");
const home = "Das letzte Heimspiel steht an! Wir sehen uns in München.";
const homeZh = "最后一场主场比赛即将到来！我们慕尼黑见。";
const kickoff = "Der erste Spieltag steht bevor.";
const kickoffZh = "首个比赛日即将到来。";
const penalty = "Der Torwart hielt einen Elfmeter.";
const penaltyEn = "The goalkeeper saved a penalty.";
const technical =
  "distributed database transaction isolation level configuration";

type Pair = readonly [text: string, anchor: string];

// The candidates all point to the first original sentence. Keep the second
// sentence in the Instagram sample so a whole-clause swap can pass hasProse.
function render(
  policy: DraftPolicy,
  source: string,
  draft: string,
  ...pairs: Pair[]
) {
  const inputs = draftInputs(
    parseSource(source),
    "medium",
    policy.sourceLanguage,
  );
  const { id, sentences } = inputs[0];
  const exampleTranslation =
    draft === homeZh ? "最后一场主场比赛即将到来！" : draft;
  const paragraph = {
    id,
    [policy.sourceLanguage === "en" ? "chinese" : "translation"]: draft,
    candidates: pairs.map(([text, anchor]) => ({
      sentence: sentences[0].id,
      text,
      anchor,
      lemma: text,
      partOfSpeech: text.includes(" ") ? "phrase" : "noun",
      category: "technical",
      explanation:
        policy.targetLanguage === "en" ? "In context." : "语境释义。",
      exampleTranslation,
    })),
  };
  const { paragraphs, terms } = parseLearningDraft(
    { title: "Test", paragraphs: [paragraph] },
    inputs,
    policy,
  );
  const { segments } = paragraphs[0];
  expect(
    segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
  ).toBe(draft);
  for (const card of terms) expect(card.example).toBe(sentences[0].text);
  return {
    text: segments.map((s) => s.text).join(""),
    cards: terms.map((t) => t.grammar.currentForm),
  };
}

describe("grammar before term selection", () => {
  it.each([
    [
      "delegated the decision",
      "把决定交给",
      englishPolicy,
      "I delegated the decision to an AI.",
      "我把决定交给了人工智能。",
    ],
    [
      "what changes affect what users",
      "哪些改动会影响哪些用户",
      englishPolicy,
      "We discussed what changes affect what users.",
      "我们讨论了哪些改动会影响哪些用户。",
    ],
    [
      "whether it's safe to ship",
      "发布是否安全",
      englishPolicy,
      "We checked whether it's safe to ship.",
      "我们检查了发布是否安全。",
    ],
    // Actual accepted spans from the fixed OpenAI evaluation (E2, E4, E6, C3).
    [
      "agent in agentic workflows",
      "代理式工作流中使用代理",
      englishPolicy,
      "We use an agent in agentic workflows.",
      "我们在代理式工作流中使用代理。",
    ],
    [
      "easy to relax your vigilance",
      "很容易放松警惕",
      englishPolicy,
      "Even with accurate tools, it’s easy to relax your vigilance.",
      "即使有准确的工具，也很容易放松警惕。",
    ],
    [
      "If latency exceeds 200 ms",
      "如果延迟超过200毫秒",
      englishPolicy,
      "If latency exceeds 200 ms, roll back the deployment.",
      "如果延迟超过200毫秒，请回滚部署。",
    ],
    ["kalt", "很冷", deZh, "Heute ist es kalt.", "今天天气很冷。"],
    [
      "beauftragte",
      "把任务交给",
      deZh,
      "Er beauftragte das Team.",
      "他把任务交给团队。",
    ],
    [
      "was assigned",
      "被分配给",
      englishPolicy,
      "This task was assigned to our team.",
      "这个任务被分配给我们团队。",
    ],
    [
      "provided the team with",
      "给团队提供了",
      englishPolicy,
      "They provided the team with more data.",
      "他们给团队提供了更多数据。",
    ],
    [
      "Das letzte Heimspiel steht an",
      "最后一场主场比赛即将到来",
      deZh,
      home,
      homeZh,
    ],
    ["bevor", "即将到来", deZh, kickoff, kickoffZh],
    ["fällt", "停运", deZh, "Der Zug fällt heute aus.", "这趟列车今天停运。"],
    [
      "findet",
      "举行",
      deZh,
      "Die Sitzung findet morgen statt.",
      "会议明天举行。",
    ],
    ["Elfmeter", "penalty", deEn, penalty, penaltyEn],
    [
      "Fehler",
      "error",
      deEn,
      "Das Programm meldet einen Fehler.",
      "The program reports an error.",
    ],
  ] as const)(
    "leaves the draft intact for %s → %s",
    (text, anchor, policy, source, draft) => {
      expect(render(policy, source, draft, [text, anchor])).toEqual({
        text: draft,
        cards: [],
      });
    },
  );

  it.each([
    [
      "agentic workflows",
      "代理式工作流",
      englishPolicy,
      "We use an agent in agentic workflows.",
      "我们在代理式工作流中使用代理。",
    ],
    [
      "relax your vigilance",
      "放松警惕",
      englishPolicy,
      "Even with accurate tools, it’s easy to relax your vigilance.",
      "即使有准确的工具，也很容易放松警惕。",
    ],
    [
      "latency",
      "延迟",
      englishPolicy,
      "If latency exceeds 200 ms, roll back the deployment.",
      "如果延迟超过200毫秒，请回滚部署。",
    ],
    [
      "passive voice",
      "被动语态",
      englishPolicy,
      "We discussed the passive voice.",
      "我们讨论了被动语态。",
    ],
    ["Heimspiel", "主场比赛", deZh, home, homeZh],
    ["Spieltag", "比赛日", deZh, kickoff, kickoffZh],
    ["Torwart", "goalkeeper", deEn, penalty, penaltyEn],
    ["User", "user", deEn, "Ein User meldet sich an.", "A user logs in."],
    ["Stand", "摊位", deZh, "Er kommt am Stand an.", "他到达了摊位。"],
    [
      "Datenbank",
      "database",
      deEn,
      "Die Datenbank ist verfügbar.",
      "The database is available.",
    ],
    [
      "Datenbank",
      "database",
      deEn,
      "Wir brauchen eine Datenbank.",
      "We need a database.",
    ],
    [
      "Algorithmus",
      "algorithm",
      deEn,
      "Ein Algorithmus hilft uns.",
      "An algorithm helps us.",
    ],
    [
      "decision",
      "决定",
      englishPolicy,
      "I delegated the decision to an AI.",
      "我把决定交给了人工智能。",
    ],
    [
      technical,
      "分布式数据库事务隔离级别配置",
      englishPolicy,
      "We document " + technical + ".",
      "我们记录分布式数据库事务隔离级别配置。",
    ],
    [
      "non-blocking",
      "非阻塞",
      englishPolicy,
      "We use non-blocking operations.",
      "我们使用非阻塞操作。",
    ],
    [
      "approve",
      "批准",
      englishPolicy,
      "They did not approve the release.",
      "他们没有批准这次发布。",
    ],
  ] as const)("keeps %s in %s", (text, anchor, policy, source, draft) => {
    expect(render(policy, source, draft, [text, anchor])).toEqual({
      text: draft.replace(anchor, text),
      cards: [text],
    });
  });

  it("allows a safe alternative to win the same budget slot", () => {
    expect(
      render(
        deZh,
        home,
        homeZh,
        ["Das letzte Heimspiel steht an", "最后一场主场比赛即将到来"],
        ["Heimspiel", "主场比赛"],
      ),
    ).toEqual({
      text: "最后一场Heimspiel即将到来！我们慕尼黑见。",
      cards: ["Heimspiel"],
    });
  });

  it("rejects the conflicting G2 article before choosing the other candidate", () => {
    const sample = cases.find((c) => c.id === "G2")!;
    const inputs = draftInputs(parseSource(sample.source), "medium", "de");
    const paragraph = fixtureReply(inputs[0], sample);
    expect(paragraph.candidates.map((c) => c.text)).toEqual([
      "Elfmeter",
      "Torwart",
    ]);
    const { paragraphs, terms } = parseLearningDraft(
      { title: "Test", paragraphs: [paragraph] },
      inputs,
      deEn,
    );
    expect(paragraphs[0].segments.map((s) => s.text).join("")).toBe(
      "The Torwart saved a penalty.",
    );
    expect(terms.map((t) => t.grammar.currentForm)).toEqual(["Torwart"]);
  });

  it.each([
    [penalty, penaltyEn, "The Torwart saved a penalty."],
    [
      "Er bekam einen Elfmeter.",
      "He was awarded a penalty.",
      "He was awarded a penalty.",
    ],
    [
      "Wir brauchen eine Datenbank.",
      "We need a database.",
      "We need a Datenbank.",
    ],
  ])(
    "also checks the free dictionary path for %s",
    (source, draft, expected) => {
      const { segments } = retainLearningExpressions(
        parseSource(source)[0],
        [{ type: "text", text: draft }],
        "medium",
        "p",
        "免费翻译",
        deEn,
      );
      expect(segments.map((s) => s.text).join("")).toBe(expected);
      expect(
        segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
      ).toBe(draft);
    },
  );
});
