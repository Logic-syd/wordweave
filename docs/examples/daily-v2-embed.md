# 每日英语 V2 · 三档阅读对照

这篇虚构的技术短文沿用[阶段 B 的原稿、中文底稿和 17 个候选](daily-v2-base.md)。中英文、标记位置及词卡说明均为手写样例。程序实际执行了三档选词、英文还原、原句引用和词数核对。没有调用模型，也没有发布。

## 看同一句话的变化

中文底稿中，团队使用了功能开关，这样一旦错误率上升，就能回滚这次改动。

**少**　他们使用了 feature flag，这样一旦错误率上升，就能回滚这次改动。

**中**　他们使用了 feature flag，这样一旦 error rate 上升，就能回滚这次改动。

**多**　他们使用了 feature flag，这样一旦 error rate 上升，就能 roll back the change。

三档都保留了「一旦……就能……」的条件关系。中档增加了触发条件中的专业名词，多档还保留了描述回滚操作的完整搭配。

## 全文统计

| 保留量 | 计划学习词数 | 实际学习词数 | 英文表达出现次数 | 词卡数 |
| --- | ---: | ---: | ---: | ---: |
| 少 | 22 | 22 | 10 | 6 |
| 中 | 29 | 29 | 13 | 10 |
| 多 | 39 | 39 | 17 | 12 |

这是五段短文，三档都低于千词长文的参考区间。每个英文短语按实际单词数计入学习量。产品名 PostgreSQL、代码和链接不计入，词卡说明与例句也不计入。

## 少 · 历史订单页为什么这么慢

一次例行部署期间，一名技术支持工程师发现，order history page 有时要八秒才能加载完。大家用只有几笔订单的 test account 试了试，谁也没能复现这个延迟问题。

团队按账号的订单量对比了 request logs。有位客户下过数千笔订单。团队在 database replica 上运行了 `EXPLAIN`，想弄清楚 PostgreSQL 在查询这位客户的订单时为什么会选择顺序扫描。

如果没有设置 date filter，服务就会取回这位客户的全部订单。应用随后在内存中对整个 result set 排序，最后只展示最近的十笔订单。

团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个 composite index。他们还对照 [the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html) 检查了新的 query plan。

团队选了一个订单量大的账号做对照测试，median response time 从八秒降到了一秒。他们使用了 feature flag，这样一旦错误率上升，就能回滚这次改动。

## 中 · 历史订单页为什么这么慢

一次例行部署期间，一名技术支持工程师发现，order history page 有时要八秒才能加载完。大家用只有几笔订单的 test account 试了试，谁也没能 reproduce the delay。

团队按账号的订单量对比了 request logs。有位客户下过数千笔订单。团队在 database replica 上运行了 `EXPLAIN`，想弄清楚 PostgreSQL 在查询这位客户的订单时为什么会选择 sequential scan。

如果没有设置 date filter，服务就会取回这位客户的全部订单。应用随后在内存中对整个 result set 排序，最后只展示最近的十笔订单。

团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个 composite index。他们还对照 [the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html) 检查了新的 query plan。

团队选了一个订单量大的账号做对照测试，median response time 从八秒降到了一秒。他们使用了 feature flag，这样一旦 error rate 上升，就能回滚这次改动。

## 多 · 历史订单页为什么这么慢

一次 routine deployment 期间，一名 support engineer 发现，order history page 有时要八秒才能加载完。大家用只有几笔订单的 test account 试了试，谁也没能 reproduce the delay。

团队按账号的订单量对比了 request logs。有位客户下过数千笔订单。团队在 database replica 上运行了 `EXPLAIN`，想弄清楚 PostgreSQL 在查询这位客户的订单时为什么会选择 sequential scan。

如果没有设置 date filter，服务就会取回这位客户的全部订单。应用随后在内存中对整个 result set 排序，最后只展示最近的十笔订单。

团队修改了查询，让它只返回最近的十笔订单，又为客户编号和订单日期这两个字段建了一个 composite index。他们还对照 [the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html) 检查了新的 query plan。

团队选了一个订单量大的账号做 controlled test，median response time 从八秒降到了一秒。他们使用了 feature flag，这样一旦 error rate 上升，就能 roll back the change。

## 词卡示例

**feature flag**　功能开关

控制某项功能是否启用的配置开关。这里可以用它切回原来的查询方式。

> The team used a feature flag so they could roll back the change if the error rate rose.

团队使用了功能开关，这样一旦错误率上升，就能回滚这次改动。

英文例句取自原文最后一句。程序用表达出现的位置定位这句话，模型无需重写英文例句。

在仓库根目录运行 `npm run daily:v2:embed` 可以离线查看三档全文。[查看运行与审校说明](../daily-embedding-v2-plan.md#19-阶段-c-三档嵌入与审校)。
