import { technicalMeanings } from "../../src/lib/technical-meanings";
import data from "../data/learning-words.json";
import type { Term } from "../../src/lib/schemas";

type Entry = [string[], Term["partOfSpeech"], number, string[]];
const dictionary = data as unknown as Record<string, Entry>;
// Frequent academic/workplace senses and verbs omitted by the compact
// dictionary's primary-part-of-speech export. They still require alignment.
const contextualWords: Record<
  string,
  [string[], Term["partOfSpeech"], string[]]
> = {
  go: [["前往", "去往"], "verb", ["went", "gone", "goes", "going"]],
  delegate: [
    ["委托", "委派", "授权", "代表"],
    "verb",
    ["delegated", "delegates", "delegating"],
  ],
  review: [
    ["审查", "审阅", "审核", "评估", "评论", "复习", "回顾"],
    "verb",
    ["reviewed", "reviews", "reviewing"],
  ],
  recording: [["录制", "录音", "录像"], "noun", ["recordings"]],
  select: [
    ["选择", "选取", "挑选"],
    "verb",
    ["selected", "selecting", "selects"],
  ],
  manually: [["手动", "人工", "手工"], "adverb", []],
  career: [["职业生涯", "职业发展", "事业"], "noun", ["careers"]],
  handoff: [["交接", "移交"], "noun", ["handoffs"]],
  consequence: [["后果", "结果", "影响"], "noun", ["consequences"]],
  reasoning: [["推理", "推论", "论证"], "noun", []],
  ship: [
    ["交付", "发布", "发货", "航运", "船舶"],
    "verb",
    ["ships", "shipped", "shipping"],
  ],
  vigilance: [["警惕", "警觉", "警戒"], "noun", []],
  skepticism: [["怀疑态度", "怀疑精神", "怀疑论"], "noun", []],
  assumption: [["假设", "假定"], "noun", ["assumptions"]],
  evidence: [["证据", "依据"], "noun", []],
  evaluate: [
    ["评估", "评价"],
    "verb",
    ["evaluated", "evaluating", "evaluates"],
  ],
  assess: [
    ["评估", "评定", "评价"],
    "verb",
    ["assessed", "assessing", "assesses"],
  ],
  interpret: [
    ["解读", "解释", "理解", "诠释"],
    "verb",
    ["interpreted", "interpreting", "interprets"],
  ],
  advocate: [
    ["提倡", "倡导", "主张"],
    "verb",
    ["advocated", "advocating", "advocates"],
  ],
  mitigate: [
    ["减轻", "缓解", "降低"],
    "verb",
    ["mitigated", "mitigating", "mitigates"],
  ],
  verify: [
    ["验证", "核实", "检验"],
    "verb",
    ["verified", "verifying", "verifies"],
  ],
  constraint: [["约束", "限制", "制约"], "noun", ["constraints"]],
  implication: [["含义", "影响", "启示"], "noun", ["implications"]],
  incentive: [["激励", "动机", "诱因"], "noun", ["incentives"]],
  accountability: [["问责", "责任", "负责制"], "noun", []],
  uncertainty: [["不确定性", "不确定因素"], "noun", ["uncertainties"]],
  insurance: [["保险"], "noun", []],
  itinerary: [["行程", "旅行计划"], "noun", ["itineraries"]],
  luggage: [["行李"], "noun", []],
  reservation: [["预订", "预约", "保留意见"], "noun", ["reservations"]],
};
const contextualForms = new Map(
  Object.entries(contextualWords).flatMap(([lemma, entry]) =>
    entry[2].map((form) => [form, lemma] as const),
  ),
);
const forms = new Map<string, string | null>();
for (const [lemma, entry] of Object.entries(dictionary))
  for (const form of entry[3]) {
    // Ambiguous inflections must not silently acquire a guessed lemma.
    if (!forms.has(form)) forms.set(form, lemma);
    else if (forms.get(form) !== lemma) forms.set(form, null);
  }

export function learningWord(text: string) {
  // Proper names of common software/products are not ordinary dictionary verbs.
  if (
    [
      "React",
      "Python",
      "Java",
      "Rust",
      "Swift",
      "Apple",
      "Amazon",
      "Windows",
      "Excel",
    ].includes(text)
  )
    return null;
  const word = text.toLowerCase();
  const lemma = Object.hasOwn(contextualWords, word)
    ? word
    : (contextualForms.get(word) ??
      (Object.hasOwn(dictionary, word) ? word : forms.get(word)));
  if (!lemma) return null;
  const entry = dictionary[lemma];
  const contextual = Object.hasOwn(contextualWords, lemma)
    ? contextualWords[lemma]
    : undefined;
  if (!entry && !contextual) return null;
  return {
    lemma,
    meanings: [
      ...(Object.hasOwn(technicalMeanings, lemma)
        ? technicalMeanings[lemma]
        : []),
      ...(contextual?.[0] ?? []),
      ...(entry?.[0] ?? []),
    ],
    partOfSpeech: contextual?.[1] ?? entry[1],
    rank: entry?.[2] ?? 5000,
  };
}

/** Use only the approved domain senses for technical candidates, rather than
 * falling back to an unrelated dictionary sense (e.g. agent → 代理商). */
export function professionalWord(text: string) {
  const word = learningWord(text);
  const spelling = text.toLowerCase();
  const lemma =
    word?.lemma ??
    (Object.hasOwn(technicalMeanings, spelling)
      ? spelling
      : Object.hasOwn(technicalMeanings, spelling.replace(/s$/, ""))
        ? spelling.replace(/s$/, "")
        : "");
  if (!Object.hasOwn(technicalMeanings, lemma)) return null;
  const meanings = technicalMeanings[lemma];
  return {
    lemma,
    meanings,
    partOfSpeech: word?.partOfSpeech ?? ("noun" as const),
  };
}
