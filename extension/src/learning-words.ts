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
// Additional technical senses are eligible only when found in the translation.
// Do not assume every agent is an AI, or fall back to an unrelated first sense.
const technicalMeanings: Record<string, string[]> = {
  agent: ["智能体", "代理程序"],
  reasoning: ["推理", "推论", "论证"],
  handoff: ["交接", "移交"],
  algorithm: ["算法"],
  asynchronous: ["异步"],
  authentication: ["身份验证", "身份认证"],
  authorization: ["授权"],
  bandwidth: ["带宽"],
  benchmark: ["基准测试"],
  bytecode: ["字节码"],
  cache: ["缓存"],
  callback: ["回调"],
  compiler: ["编译器", "编译程序"],
  concurrency: ["并发性", "并发"],
  coroutine: ["协程"],
  database: ["数据库"],
  deadlock: ["死锁"],
  debugger: ["调试器", "调试程序"],
  deserialization: ["反序列化"],
  embedding: ["嵌入向量", "向量嵌入"],
  encryption: ["加密"],
  encapsulation: ["封装"],
  endpoint: ["端点", "接口端点"],
  firmware: ["固件"],
  hydration: ["水合", "注水"],
  idempotency: ["幂等性"],
  idempotent: ["幂等"],
  inference: ["推理", "推断"],
  interoperability: ["互操作性"],
  latency: ["延迟", "时延"],
  microservice: ["微服务"],
  middleware: ["中间件"],
  mutex: ["互斥锁", "互斥量"],
  observability: ["可观测性"],
  overfitting: ["过拟合"],
  parallelism: ["并行性", "并行"],
  parser: ["解析器"],
  polymorphism: ["多态性", "多态"],
  recursion: ["递归"],
  refactoring: ["重构"],
  rendering: ["渲染"],
  runtime: ["运行时"],
  scalability: ["可扩展性", "可伸缩性"],
  semaphore: ["信号量"],
  serialization: ["序列化"],
  sharding: ["分片"],
  telemetry: ["遥测"],
  throughput: ["吞吐量"],
  tokenization: ["分词", "词元化", "标记化"],
  vectorization: ["向量化", "矢量化"],
  virtualization: ["虚拟化"],
  volatility: ["波动率"],
  liquidity: ["流动性"],
  amortization: ["摊销"],
  depreciation: ["折旧"],
  diversification: ["多元化", "分散投资"],
  elasticity: ["弹性"],
  equilibrium: ["均衡", "平衡态"],
  entropy: ["熵", "信息熵"],
  genome: ["基因组"],
  genotype: ["基因型"],
  phenotype: ["表型", "表现型"],
  metabolism: ["新陈代谢", "代谢"],
  neurotransmitter: ["神经递质"],
  neuroplasticity: ["神经可塑性"],
  photosynthesis: ["光合作用"],
  placebo: ["安慰剂"],
  synapse: ["突触"],
};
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
