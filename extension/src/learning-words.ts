import data from "../data/learning-words.json";
import type { Term } from "../../src/lib/schemas";

type Entry = [string[], Term["partOfSpeech"], number, string[]];
const dictionary = data as unknown as Record<string, Entry>;
// Additional technical senses are eligible only when found in the translation.
// Do not assume every agent is an AI, or fall back to an unrelated first sense.
const technicalMeanings: Record<string, string[]> = {
  agent: ["智能体", "代理程序"],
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
  const lemma = Object.hasOwn(dictionary, word) ? word : forms.get(word);
  if (!lemma) return null;
  const entry = dictionary[lemma];
  return {
    lemma,
    meanings: [
      ...(Object.hasOwn(technicalMeanings, lemma)
        ? technicalMeanings[lemma]
        : []),
      ...entry[0],
    ],
    partOfSpeech: entry[1],
    rank: entry[2],
  };
}

/** Frequency does not establish learning value. Only approved domain senses
 * are eligible for inline retention; ordinary senses stay in Chinese. */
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
