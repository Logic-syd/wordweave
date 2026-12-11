# 每日英语 V2 · 中文底稿与候选表达

这篇短文用虚构的排查经历展示阶段 B。中英文和候选由手写样例提供，程序核对了原句位置、中文片段、代码和链接。未调用模型，未发布。

## 历史订单页为什么这么慢

一次例行部署期间，一名技术支持工程师发现，历史订单页有时要八秒才能加载完。大家用只有几笔订单的测试账号试了试，谁也没能复现这个延迟问题。

团队对比了不同订单量账号的请求日志。他们在数据库副本上运行了 `EXPLAIN`，想弄清楚在查询一位有数千笔订单的客户的记录时，PostgreSQL 为什么会选择顺序扫描。

如果没有设置日期筛选条件，服务就会取回这位客户的全部订单。应用随后在内存中对整个结果集排序，最后只展示最近的十笔订单。

团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个复合索引。他们还对照 [the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html) 检查了新的查询计划。

团队选了一个订单量大的账号做对照测试，响应时间中位数从八秒降到了一秒。他们使用了功能开关，这样一旦错误率上升，就能回滚这次改动。

## 可以放回译文的英文表达

程序核对通过了 17 个候选。比如最后一句中，条件「一旦错误率上升」和动作「就能回滚这次改动」都已经写进了中文底稿。之后可以选择保留其中的英文搭配，没选中的部分仍然是完整中文。

| 原文位置 | 英文表达 | 中文底稿中的对应文字 | 英文词数 |
| --- | --- | --- | ---: |
| 第 1 段第 1 句 | routine deployment | 例行部署 | 2 |
| 第 1 段第 1 句 | support engineer | 技术支持工程师 | 2 |
| 第 1 段第 1 句 | order history page | 历史订单页 | 3 |
| 第 1 段第 2 句 | reproduce the delay | 复现这个延迟问题 | 3 |
| 第 1 段第 2 句 | test account | 测试账号 | 2 |
| 第 2 段第 1 句 | request logs | 请求日志 | 2 |
| 第 2 段第 2 句 | database replica | 数据库副本 | 2 |
| 第 2 段第 2 句 | sequential scan | 顺序扫描 | 2 |
| 第 3 段第 1 句 | date filter | 日期筛选条件 | 2 |
| 第 3 段第 2 句 | result set | 结果集 | 2 |
| 第 4 段第 1 句 | composite index | 复合索引 | 2 |
| 第 4 段第 2 句 | query plan | 查询计划 | 2 |
| 第 5 段第 1 句 | controlled test | 对照测试 | 2 |
| 第 5 段第 1 句 | median response time | 响应时间中位数 | 3 |
| 第 5 段第 2 句 | feature flag | 功能开关 | 2 |
| 第 5 段第 2 句 | roll back the change | 回滚这次改动 | 4 |
| 第 5 段第 2 句 | error rate | 错误率 | 2 |

## 英文原稿

### Why the order history page was slow

During a routine deployment, a support engineer noticed that the order history page sometimes took eight seconds to load. No one could reproduce the delay with a test account that had only a few orders.

The team compared request logs for accounts with different order volumes. On a database replica, they used `EXPLAIN` to see why PostgreSQL chose a sequential scan for a customer with thousands of orders.

If the date filter was empty, the service fetched every order for that customer. The application then sorted the entire result set in memory before showing the ten most recent orders.

The team changed the query to return only the ten most recent orders and added a composite index on the customer ID and order date. They checked the new query plan against [the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html).

In a controlled test with a large account, the median response time fell from eight seconds to one. The team used a feature flag so they could roll back the change if the error rate rose.

在仓库根目录运行 `npm run daily:v2:base` 可离线复核[手写样例](../../tests/fixtures/daily-base-v2.ts)。[查看阶段 B 的实现和限制](../daily-embedding-v2-plan.md#18-阶段-b-底稿与候选)。
