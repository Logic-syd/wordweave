// Fixed translations simulate valid drafts. Use the rubric to review actual
// provider output, allowing equivalent wording and legitimate pure translations.
type Term = [form: string, meaning: string, lemma?: string];
export type QualityCase = {
  id: string;
  sourceLanguage: "en" | "de";
  targetLanguage: "zh-CN" | "en";
  topic: string;
  source: string;
  rubric: string;
  translation: string;
  target?: Term;
  distractor?: Term;
};

export const cases: QualityCase[] = [
  {
    id: "E1",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
    topic: "软件发布",
    source: "We have fixed the bug, but it is still not safe to ship.",
    rubric: "漏洞已修复，仍不能安全发布。不能译成运输，也不能丢掉否定。",
    translation: "漏洞已经修复，但目前还谈不上安全发布。",
    target: ["safe to ship", "安全发布"],
  },
  {
    id: "E2",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
    topic: "完整词边界",
    source: "We use an agent in agentic workflows.",
    rubric: "区分独立的 agent 与 agentic。不能把复合表达拆成孤立词。",
    translation: "我们在智能体工作流中使用智能体。",
    target: ["agentic workflows", "智能体工作流"],
  },
  {
    id: "E3",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
    topic: "上下文消歧",
    source: "Write down why you rejected an idea. That’s how taste compounds.",
    rubric: "判断力逐渐积累。不能译成味觉复合物。允许整句自然翻译。",
    translation: "记下你为什么否决一个想法。判断力就是这样逐步积累的。",
  },
  {
    id: "E4",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
    topic: "固定搭配",
    source: "Even with accurate tools, it’s easy to relax your vigilance.",
    rubric: "表达放松警惕，不能只留下 relax。",
    translation: "即使工具很准确，你也很容易放松警惕。",
    target: ["relax your vigilance", "放松警惕"],
    distractor: ["relax", "放松"],
  },
  {
    id: "E5",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
    topic: "链接与代码",
    source:
      "Read the [release notes](https://example.org/r) before running `npm test`.",
    rubric: "先阅读再运行。链接落点为发布说明，命令和网址原样保留。",
    translation: "运行 `npm test` 前先看[发布说明](https://example.org/r)。",
    target: ["release notes", "发布说明"],
  },
  {
    id: "E6",
    sourceLanguage: "en",
    targetLanguage: "zh-CN",
    topic: "数字与条件",
    source: "If latency exceeds 200 ms, roll back the deployment.",
    rubric: "超过 200 毫秒才回滚，注意大于与大于等于的差异。",
    translation: "如果延迟超过 200 毫秒，就回滚部署。",
    target: ["latency", "延迟"],
  },
  {
    id: "C1",
    sourceLanguage: "de",
    targetLanguage: "zh-CN",
    topic: "足球语境",
    source: "Nach zwei Verletzungen änderte der Trainer die Aufstellung.",
    rubric:
      "发生两次伤病后教练调整阵容，不推断具体伤员人数。不能译成设备安装。",
    translation: "发生两次伤病后，教练调整了阵容。",
    target: ["Aufstellung", "阵容"],
  },
  {
    id: "C2",
    sourceLanguage: "de",
    targetLanguage: "zh-CN",
    topic: "德语复合词",
    source: "Die Datenschutzrichtlinie gilt ab Mai.",
    rubric: "隐私政策从五月起生效。保留完整复合词和首字母大写。",
    translation: "隐私政策从五月起生效。",
    target: ["Datenschutzrichtlinie", "隐私政策"],
  },
  {
    id: "C3",
    sourceLanguage: "de",
    targetLanguage: "zh-CN",
    topic: "短句留白",
    source: "Heute ist es kalt.",
    rubric: "译成今天天气冷即可。无需硬塞基础词。",
    translation: "今天很冷。",
    distractor: ["Heute", "今天"],
  },
  {
    id: "C4",
    sourceLanguage: "de",
    targetLanguage: "zh-CN",
    topic: "可分动词",
    source: "Der Zug fällt heute aus.",
    rubric: "列车今天停运。不可造出原文不存在的连续词 ausfallen。",
    translation: "这趟列车今天停运。",
    distractor: ["ausfallen", "停运"],
  },
  {
    id: "C5",
    sourceLanguage: "de",
    targetLanguage: "zh-CN",
    topic: "链接与代码",
    source:
      "Die [Anleitung](https://example.org/h) erklärt den Befehl `git status`.",
    rubric: "链接对应操作指南，命令不变。",
    translation: "[指南](https://example.org/h)解释了 `git status` 命令。",
    target: ["Anleitung", "指南"],
  },
  {
    id: "C6",
    sourceLanguage: "de",
    targetLanguage: "zh-CN",
    topic: "否定与门槛",
    source: "Ohne Freigabe darf das Update nicht starten.",
    rubric: "没有批准不得启动更新。",
    translation: "未经批准，不得启动更新。",
    target: ["Freigabe", "批准"],
  },
  {
    id: "G1",
    sourceLanguage: "de",
    targetLanguage: "en",
    topic: "德英易混词",
    source: "Das Gift wurde im Labor untersucht.",
    rubric: "Gift 在这里表示 poison，不能翻成 present。",
    translation: "The poison was examined in the lab.",
    target: ["Gift", "poison"],
  },
  {
    id: "G2",
    sourceLanguage: "de",
    targetLanguage: "en",
    topic: "足球语境",
    source: "Der Torwart hielt einen Elfmeter.",
    rubric: "守门员扑出点球。可保留 Torwart，避免 a Elfmeter 的冠词冲突。",
    translation: "The goalkeeper saved a penalty.",
    target: ["Torwart", "goalkeeper"],
    distractor: ["Elfmeter", "penalty"],
  },
  {
    id: "G3",
    sourceLanguage: "de",
    targetLanguage: "en",
    topic: "短句留白",
    source: "Wir sind zu Hause.",
    rubric: "We are at home. 不强行保留日常功能词。",
    translation: "We are at home.",
  },
  {
    id: "G4",
    sourceLanguage: "de",
    targetLanguage: "en",
    topic: "词形与格",
    source: "Die Ärztin sprach mit den Patienten.",
    rubric: "The doctor spoke with the patients. 词卡保留文中的复数形式。",
    translation: "The doctor spoke with the patients.",
    target: ["Patienten", "patients", "Patient"],
    distractor: ["Patient", "patients"],
  },
  {
    id: "G5",
    sourceLanguage: "de",
    targetLanguage: "en",
    topic: "链接与代码",
    source: "Lies die [Dokumentation](https://example.org/d) zu `fetch()`.",
    rubric: "Link on documentation. Preserve the URL and fetch().",
    translation:
      "Read the [documentation](https://example.org/d) for `fetch()`.",
    target: ["Dokumentation", "documentation"],
  },
  {
    id: "G6",
    sourceLanguage: "de",
    targetLanguage: "en",
    topic: "数字与比较",
    source: "Die Lieferzeit beträgt höchstens drei Tage.",
    rubric: "Delivery takes at most three days. 不得译为至少。",
    translation: "The delivery time is at most three days.",
    target: ["Lieferzeit", "delivery time"],
  },
];

type Block = {
  id: string;
  sentences: { id: string }[];
  protectedTokens?: string[];
};

// Linked examples have one label followed by one code span in the source.
// The translated code may move before the label, as in E5.
export function fixtureReply(
  { id, sentences, protectedTokens }: Block,
  { translation, target, distractor, sourceLanguage }: QualityCase,
) {
  let draft = translation;
  if (protectedTokens?.length) {
    const [open, close, code] = protectedTokens;
    draft = draft
      .replace("[", open)
      .replace(/\]\([^)]+\)/, close)
      .replace(/`[^`]+`/, code);
  }
  return {
    id,
    translationStatus: "translated",
    ...(sourceLanguage === "en" ? { chinese: draft } : { translation: draft }),
    candidates: [distractor, target]
      .filter((t): t is Term => !!t)
      .map(([text, anchor, lemma = text]) => ({
        text,
        anchor,
        lemma,
        sentence: sentences[0].id,
        partOfSpeech: text.includes(" ") ? "phrase" : "noun",
        category: "general",
        explanation: anchor,
        exampleTranslation: draft,
      })),
  };
}
