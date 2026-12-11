import type { CandidatePoolV2 } from "../../scripts/daily-plan";
import type { VerifiedCandidateV2 } from "../../src/lib/daily-v2";

/** Handwritten reference patches for the original order-history fixture plan.
 * The sample has exactly one source occurrence of each quoted expression. */
export function examplePatchesV2(
  pool: CandidatePoolV2,
  level: "low" | "medium" | "high",
) {
  const marker = (surface: string) => {
    const candidate = pool.candidates.find((c) => c.surface === surface);
    if (!candidate) throw Error(`Missing reference expression: ${surface}`);
    return `⟦EXPR:${candidate.id}⟧`;
  };
  const incident =
    level === "high"
      ? `一次 ${marker("routine deployment")} 期间，一名 ${marker("support engineer")} 发现`
      : "一次例行部署期间，一名技术支持工程师发现";
  const reproduce =
    level === "low" ? "复现这个延迟问题" : ` ${marker("reproduce the delay")}`;
  const scan = level === "low" ? "顺序扫描" : ` ${marker("sequential scan")}`;
  const test = level === "high" ? ` ${marker("controlled test")}` : "对照测试";
  const errors = level === "low" ? "错误率" : ` ${marker("error rate")} `;
  const rollback =
    level === "high" ? ` ${marker("roll back the change")}` : "回滚这次改动";
  return [
    {
      paragraphId: "p0002",
      text: `${incident}，${marker("order history page")} 有时要八秒才能加载完。大家用只有几笔订单的 ${marker("test account")} 试了试，谁也没能${reproduce}。`,
    },
    {
      paragraphId: "p0003",
      text: `团队按账号的订单量对比了 ${marker("request logs")}。有位客户下过数千笔订单。团队在 ${marker("database replica")} 上运行了 ⟦PROTECTED_V2_p0003_0⟧，想弄清楚 PostgreSQL 在查询这位客户的订单时为什么会选择${scan}。`,
    },
    {
      paragraphId: "p0004",
      text: `如果没有设置 ${marker("date filter")}，服务就会取回这位客户的全部订单。应用随后在内存中对整个 ${marker("result set")} 排序，最后只展示最近的十笔订单。`,
    },
    {
      paragraphId: "p0005",
      text: `团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个 ${marker("composite index")}。他们还对照 ⟦PROTECTED_V2_p0005_0⟧ 检查了新的 ${marker("query plan")}。`,
    },
    {
      paragraphId: "p0006",
      text: `团队选了一个订单量大的账号做${test}，${marker("median response time")} 从八秒降到了一秒。他们使用了 ${marker("feature flag")}，这样一旦${errors}上升，就能${rollback}。`,
    },
  ];
}

const translations: Record<string, string> = {
  v2_sentence_p0002_0:
    "一次例行部署期间，一名技术支持工程师发现，历史订单页有时要八秒才能加载完。",
  v2_sentence_p0002_1:
    "大家用只有几笔订单的测试账号试了试，谁也没能复现这个延迟问题。",
  v2_sentence_p0003_0: "团队对比了订单量不同的账号各自的请求日志。",
  v2_sentence_p0003_1:
    "有位客户下过数千笔订单。团队在数据库副本上运行了 EXPLAIN，想弄清楚 PostgreSQL 在查询这位客户的订单时为什么会选择顺序扫描。",
  v2_sentence_p0004_0:
    "如果没有设置日期筛选条件，服务就会取回这位客户的全部订单。",
  v2_sentence_p0004_1:
    "应用随后在内存中对整个结果集排序，最后只展示最近的十笔订单。",
  v2_sentence_p0005_0:
    "团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个复合索引。",
  v2_sentence_p0005_1: "他们对照 PostgreSQL 文档检查了新的查询计划。",
  v2_sentence_p0006_0:
    "团队选了一个订单量大的账号做对照测试，响应时间中位数从八秒降到了一秒。",
  v2_sentence_p0006_1:
    "团队使用了功能开关，这样一旦错误率上升，就能回滚这次改动。",
};

const explanations: Record<string, string> = {
  "routine deployment":
    "按平时的流程把新版本部署到运行环境中。这里说明工程师是在一次常规操作中发现了异常。",
  "support engineer":
    "帮助用户排查技术问题的工程师。这里是这名工程师最先注意到页面加载缓慢。",
  "order history page":
    "用户用来查看过往订单的页面。这里的历史记录指用户以前下过的订单。",
  "reproduce the delay":
    "让同样的延迟再次出现，便于排查原因。原句说大家用测试账号都没能做到这一点。",
  "test account":
    "专门用来验证功能或排查问题的账号。这里测试账号的订单量很小，和出现延迟的账号不同。",
  "request logs":
    "记录每次请求处理情况的日志。团队可以借此对比不同账号的请求耗时。",
  "database replica":
    "从原数据库复制数据得到的另一个数据库实例。团队在这个副本上查看查询计划。",
  "sequential scan":
    "数据库依次读取表中的数据页，检查哪些记录符合查询条件。表很大时，这种扫描可能需要读取大量数据。",
  "date filter":
    "用来限定日期范围的筛选条件。这里没有设置范围，服务就取回了全部历史订单。",
  "result set":
    "一次查询返回的所有记录。这里应用先对整批记录排序，用户最终只看到十笔订单。",
  "composite index":
    "由多个字段共同组成的索引。这里将客户编号和订单日期放在一起，方便按客户查找最近的订单。",
  "query plan":
    "数据库为执行一条查询而选定的步骤，包括怎样查找记录、怎样排序。",
  "controlled test":
    "尽量保持其他条件相同，再比较改动前后的表现。这里观察的是订单量大的账号。",
  "median response time":
    "把多次请求的响应时间从短到长排列后，取中间的数值。少数特别慢的请求对它的影响较小。",
  "feature flag":
    "控制某项功能是否启用的配置开关。这里可以用它切回原来的查询方式。",
  "roll back the change":
    "撤销这次改动，恢复之前的行为。这里升高的错误率是触发回滚的条件。",
  "error rate":
    "出错的请求占全部请求的比例。团队用这个比例判断是否需要撤销改动。",
};

export function exampleCardV2(c: VerifiedCandidateV2) {
  const explanation = explanations[c.surface];
  const exampleTranslation = translations[c.sourceSentenceId];
  if (!explanation || !exampleTranslation) throw Error("Unknown example card.");
  return {
    occurrenceId: c.id,
    meaning: c.meaningZh,
    explanation,
    exampleTranslation,
  };
}
