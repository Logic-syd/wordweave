/** Conservative matches in an existing Chinese translation, never word-for-word replacement. */
const meanings: Record<string, string[]> = {
  "critical thinking": ["批判性思维", "批判性思考"],
  "cognitive load": ["认知负荷", "认知负担"],
  "confirmation bias": ["确认偏误", "确认偏差", "证实偏见"],
  "attention span": ["注意力持续时间", "注意力跨度"],
  "learning curve": ["学习曲线"],
  "agentic workflow": [
    "智能体工作流",
    "智能体工作流程",
    "代理工作流",
    "代理工作流程",
    "代理式工作流",
    "代理式工作流程",
  ],
  "autonomous agent": ["自主智能体", "自主代理"],
  "large language model": ["大型语言模型", "大语言模型", "大型语言模式"],
  "language model": ["语言模型"],
  "retrieval-augmented generation": ["检索增强生成", "检索增强型生成"],
  "prompt injection": ["提示注入", "提示词注入"],
  "prompt engineering": ["提示工程", "提示词工程"],
  "context window": ["上下文窗口"],
  "generative ai": ["生成式人工智能", "生成式 AI", "生成式AI"],
  "model hallucination": ["模型幻觉"],
  "tool calling": ["工具调用"],
  "neural network": ["神经网络"],
  "machine learning": ["机器学习"],
  "deep learning": ["深度学习"],
  "reinforcement learning": ["强化学习"],
  "fine-tuning": ["微调"],
  "re-render": ["重新渲染", "重渲染"],
  "opportunity cost": ["机会成本"],
  "compound interest": ["复利"],
  "cash flow": ["现金流", "现金流量"],
  "marginal cost": ["边际成本"],
  "confidence interval": ["置信区间"],
  "statistical significance": ["统计显著性", "统计学意义"],
  "standard deviation": ["标准差"],
  "selection bias": ["选择偏差", "选择偏倚"],
  "randomized controlled trial": ["随机对照试验", "随机对照实验"],
  "working memory": ["工作记忆"],
  "executive function": ["执行功能"],
  "state update": ["状态更新"],
  "race condition": ["竞态条件", "竞争条件"],
  "side effect": ["副作用"],
  "event loop": ["事件循环"],
  "call stack": ["调用栈", "调用堆栈"],
  "memory leak": ["内存泄漏"],
  "garbage collection": ["垃圾回收", "垃圾收集"],
  "dependency injection": ["依赖注入"],
  "error handling": ["错误处理"],
  "type safety": ["类型安全"],
  "type inference": ["类型推断", "类型推理"],
  "type checking": ["类型检查"],
  "runtime error": ["运行时错误"],
  "compile time": ["编译时"],
  "run time": ["运行时"],
  "build time": ["构建时"],
  "source code": ["源代码"],
  "open source": ["开源"],
  "pull request": ["拉取请求", "合并请求"],
  "code review": ["代码审查", "代码评审"],
  "unit test": ["单元测试"],
  "integration test": ["集成测试"],
  "end-to-end test": ["端到端测试"],
  "test coverage": ["测试覆盖率"],
  "design pattern": ["设计模式"],
  "data structure": ["数据结构"],
  "time complexity": ["时间复杂度"],
  "space complexity": ["空间复杂度"],
  "performance bottleneck": ["性能瓶颈"],
  "rendering performance": ["渲染性能"],
  "user experience": ["用户体验"],
  "edge case": ["边界情况", "边缘情况"],
  "use case": ["用例", "使用场景"],
  "single source of truth": ["单一事实来源", "唯一事实来源", "单一数据源"],
  "separation of concerns": ["关注点分离"],
  "higher-order function": ["高阶函数"],
  "higher order function": ["高阶函数"],
  "pure function": ["纯函数"],
  "immutable data": ["不可变数据"],
  "mutable state": ["可变状态"],
  "asynchronous operation": ["异步操作"],
  "concurrent request": ["并发请求"],
  "lazy loading": ["延迟加载", "懒加载"],
  "code splitting": ["代码分割", "代码拆分"],
  "tree shaking": ["摇树优化", "摇树"],
  "server-side rendering": ["服务器端渲染", "服务端渲染"],
  "client-side rendering": ["客户端渲染"],
  "static analysis": ["静态分析"],
  "continuous integration": ["持续集成"],
  "continuous deployment": ["持续部署"],
  "version control": ["版本控制"],
  "distributed system": ["分布式系统"],
  "load balancing": ["负载均衡", "负载平衡"],
  "rate limiting": ["速率限制", "限流"],
  "request lifecycle": ["请求生命周期"],
  "connection pooling": ["连接池"],
  "database transaction": ["数据库事务"],
  "database query": ["数据库查询"],
  "query optimization": ["查询优化"],
  "access control": ["访问控制"],
  "security vulnerability": ["安全漏洞"],
  "environment variable": ["环境变量"],
  "configuration file": ["配置文件"],
  "command line": ["命令行"],
  "standard library": ["标准库"],
  "public api": ["公共 API", "公共API", "公开 API"],
  "return value": ["返回值"],
  "default value": ["默认值"],
  "function call": ["函数调用"],
  "function parameter": ["函数参数"],
  "optional parameter": ["可选参数"],
  "reference type": ["引用类型"],
  "primitive type": ["基本类型", "原始类型"],
  "strict mode": ["严格模式"],
  "object reference": ["对象引用"],
  "event handler": ["事件处理程序", "事件处理器"],
  "event listener": ["事件监听器", "事件侦听器"],
  "callback function": ["回调函数"],
  "promise chain": ["Promise 链", "Promise链"],
  "async function": ["异步函数"],
  "nested loop": ["嵌套循环"],
  "infinite loop": ["无限循环", "死循环"],
  "network request": ["网络请求"],
  "http request": ["HTTP 请求", "HTTP请求"],
  "response header": ["响应标头", "响应头"],
  "request header": ["请求标头", "请求头"],
  "response body": ["响应正文", "响应体"],
  "request body": ["请求正文", "请求体"],
  "cache invalidation": ["缓存失效", "缓存无效化"],
  "data fetching": ["数据获取"],
  "data flow": ["数据流"],
  "state management": ["状态管理"],
  "business logic": ["业务逻辑"],
  "technical debt": ["技术债务", "技术债"],
  "release note": ["发布说明", "发行说明", "版本说明", "更新说明"],
  "release candidate": ["候选版本", "发布候选版"],
  "regression test": ["回归测试"],
  "phased rollout": ["分阶段发布", "分阶段上线", "分阶段推出"],
  "backward compatibility": ["向后兼容性", "向后兼容"],
  "backwards compatibility": ["向后兼容性", "向后兼容"],
  "breaking change": ["破坏性更改", "重大更改", "破坏性变更"],
};

// Match whole concepts first, including plural and space/hyphen variants. Word
// boundaries alone would match "self" inside "self-correct" or part of a name.
const learningMeanings: Record<string, string[]> = {
  "recording location": ["录制地点", "录音地点", "拍摄地点"],
  "manual review": ["人工审核", "手动审查", "人工审查"],
  "manually review": ["手动审查", "人工审核", "手动查看", "人工审查"],
  "similarly-rated": ["类似评级的", "评分相近的", "评级相似的"],
  "informed decision": ["明智的决定", "知情决策", "明智决策"],
  "decision making": ["决策制定", "决策"],
  "critical assessment": ["批判性评估", "审慎评估"],
  "underlying assumption": ["潜在假设", "基本假设", "隐含假设"],
  "supporting evidence": ["支持证据", "佐证", "支持性证据"],
  "unintended consequence": ["意想不到的后果", "非预期后果", "意外后果"],
  "long-term impact": ["长期影响"],
  "short-term gain": ["短期收益", "短期利益"],
  "professional judgment": ["专业判断"],
  "professional judgement": ["专业判断"],
  "career development": ["职业发展", "职业生涯发展"],
  "risk assessment": ["风险评估"],
  "mutual understanding": ["相互理解", "互相理解"],
  "constructive feedback": ["建设性反馈", "建设性的反馈"],
  "practical implication": ["实际影响", "实践意义"],
  "trade-off": ["权衡", "取舍"],
  "take responsibility": ["承担责任", "负责"],
  "draw a conclusion": ["得出结论"],
  "draw conclusions": ["得出结论"],
  "weigh the evidence": ["权衡证据", "评估证据"],
  "make assumptions": ["做出假设", "作出假设"],
  "deal with": ["处理", "应对", "承担"],
};
const variants = new Map<string, string[]>();
const categories = new Map<string, "technical" | "general">();
for (const [phrase, senses] of Object.entries({
  ...learningMeanings,
  ...meanings,
})) {
  const normalized = phrase.replace(/-/g, " ");
  variants.set(normalized, senses);
  categories.set(
    normalized,
    Object.hasOwn(meanings, phrase) ? "technical" : "general",
  );
  const plural = /[^aeiou]y$/.test(normalized)
    ? normalized.replace(/y$/, "ies")
    : normalized + "s";
  variants.set(plural, senses);
  categories.set(plural, categories.get(normalized)!);
}
// These expressions do not form plurals by adding "s" to the final word.
for (const [phrase, senses] of Object.entries({
  "safe to ship": ["安全发布", "安全上线", "安全交付"],
  "safe to deploy": ["安全部署", "安全上线"],
  "ready to deploy": ["准备好部署", "已准备好部署"],
})) {
  variants.set(phrase, senses);
  categories.set(phrase, "technical");
}
for (const possessive of ["your", "our", "their", "his", "her", "my"]) {
  const phrase = "relax " + possessive + " vigilance";
  variants.set(phrase, ["放松警惕", "放松戒备"]);
  categories.set(phrase, "general");
}
// Standalone programming modifier. No fabricated plural "asyncs".
variants.set("async", ["异步"]);
categories.set("async", "technical");
export const learningExpressionPattern = new RegExp(
  "(?<![\\w'’\\-])(?:" +
    [...variants.keys()]
      .sort((a, b) => b.length - a.length)
      .map((phrase) =>
        phrase
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/ /g, "[\\s\\-]+"),
      )
      .join("|") +
    ")(?![\\w'’\\-])",
  "gi",
);

export function expressionMeanings(expression: string): string[] {
  return variants.get(expression.toLowerCase().replace(/[\s-]+/g, " ")) ?? [];
}

/** Only explicit variants of one dictionary entry, not coincidentally similar
 * Chinese meanings. Singular/plural variants share that entry's array. */
export function sameLearningExpression(left: string, right: string) {
  const entry = expressionMeanings(left);
  return entry.length > 0 && entry === expressionMeanings(right);
}

export function expressionCategory(expression: string) {
  return (
    categories.get(expression.toLowerCase().replace(/[\s-]+/g, " ")) ??
    "general"
  );
}
