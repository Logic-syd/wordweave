import type { CandidateProposalV2 } from "../../src/lib/daily-v2";

/** Handwritten English and Chinese for an offline rehearsal of Phase B. */
export const exampleSourceV2 = `# Why the order history page was slow

During a routine deployment, a support engineer noticed that the order history page sometimes took eight seconds to load. No one could reproduce the delay with a test account that had only a few orders.

The team compared request logs for accounts with different order volumes. On a database replica, they used \`EXPLAIN\` to see why PostgreSQL chose a sequential scan for a customer with thousands of orders.

If the date filter was empty, the service fetched every order for that customer. The application then sorted the entire result set in memory before showing the ten most recent orders.

The team changed the query to return only the ten most recent orders and added a composite index on the customer ID and order date. They checked the new query plan against [the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html).

In a controlled test with a large account, the median response time fell from eight seconds to one. The team used a feature flag so they could roll back the change if the error rate rose.`;

function phrase(
  paragraphId: string,
  sentence: number,
  quote: string,
  chineseAnchor: string,
  kind: CandidateProposalV2["kind"] = "technical",
  syntax: CandidateProposalV2["syntax"] = "noun_phrase",
): CandidateProposalV2 {
  return {
    paragraphId,
    sourceSentenceId: `v2_sentence_${paragraphId}_${sentence}`,
    quote,
    occurrenceIndex: 0,
    lemma: quote,
    partOfSpeech: "phrase",
    meaningZh: chineseAnchor,
    chineseAnchor,
    kind,
    syntax,
  };
}

export const exampleBaseResponseV2 = {
  paragraphs: [
    { paragraphId: "p0001", chinese: "# 历史订单页为什么这么慢" },
    {
      paragraphId: "p0002",
      chinese:
        "一次例行部署期间，一名技术支持工程师发现，历史订单页有时要八秒才能加载完。大家用只有几笔订单的测试账号试了试，谁也没能复现这个延迟问题。",
    },
    {
      paragraphId: "p0003",
      chinese:
        "团队对比了不同订单量账号的请求日志。他们在数据库副本上运行了 ⟦PROTECTED_V2_p0003_0⟧，想弄清楚在查询一位有数千笔订单的客户的记录时，PostgreSQL 为什么会选择顺序扫描。",
    },
    {
      paragraphId: "p0004",
      chinese:
        "如果没有设置日期筛选条件，服务就会取回这位客户的全部订单。应用随后在内存中对整个结果集排序，最后只展示最近的十笔订单。",
    },
    {
      paragraphId: "p0005",
      chinese:
        "团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个复合索引。他们还对照 ⟦PROTECTED_V2_p0005_0⟧ 检查了新的查询计划。",
    },
    {
      paragraphId: "p0006",
      chinese:
        "团队选了一个订单量大的账号做对照测试，响应时间中位数从八秒降到了一秒。他们使用了功能开关，这样一旦错误率上升，就能回滚这次改动。",
    },
  ],
  candidates: [
    phrase("p0002", 0, "routine deployment", "例行部署", "work_phrase"),
    phrase("p0002", 0, "support engineer", "技术支持工程师", "work_phrase"),
    phrase("p0002", 0, "order history page", "历史订单页"),
    phrase(
      "p0002",
      1,
      "reproduce the delay",
      "复现这个延迟问题",
      "work_phrase",
      "verb_phrase",
    ),
    phrase("p0002", 1, "test account", "测试账号"),
    phrase("p0003", 0, "request logs", "请求日志"),
    phrase("p0003", 1, "database replica", "数据库副本"),
    phrase("p0003", 1, "sequential scan", "顺序扫描"),
    phrase("p0004", 0, "date filter", "日期筛选条件"),
    phrase("p0004", 1, "result set", "结果集"),
    phrase("p0005", 0, "composite index", "复合索引"),
    phrase("p0005", 1, "query plan", "查询计划"),
    phrase("p0006", 0, "controlled test", "对照测试", "work_phrase"),
    phrase("p0006", 0, "median response time", "响应时间中位数"),
    phrase("p0006", 1, "feature flag", "功能开关"),
    phrase(
      "p0006",
      1,
      "roll back the change",
      "回滚这次改动",
      "work_phrase",
      "verb_phrase",
    ),
    phrase("p0006", 1, "error rate", "错误率"),
  ],
  entities: [],
};
