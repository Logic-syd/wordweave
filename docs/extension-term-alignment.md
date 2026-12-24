# 嵌词、原句和词卡的对齐

[WW-TERM-001 · GitHub #5](https://github.com/Logic-syd/wordweave/issues/5) 跟踪共用规则和未解决的语义问题。[旧版复盘](https://github.com/Logic-syd/wordweave/blob/6234f19/docs/extension-term-alignment.md)保留修复前的对照和实验记录。现在可直接运行[离线回放](../extension/tests/forum-draft-quality.ts)。

## 为什么还原底稿仍会出错

原句为 *A research project called Northwind tries to answer these questions.*，底稿为「一个叫北风的研究项目试图回答这些问题。」

| 候选 | 应有的处理 |
| --- | --- |
| `research project` 对应「研究项目」 | 只替换名词短语，保留中文谓语 |
| 整句英文对应「叫北风的研究项目」 | 拒绝过宽的候选，否则「试图回答」会出现两次 |
| 第一句的 `encryption` 对应第二句的「价格」 | 即使「价格」在整段仅出现一次，也要拒绝跨句替换 |

三种结果都可能用释义还原原始底稿。因此回归同时断言混排文本、完整底稿和调用次数。词卡原句、标题和释义还需分别核对。

## 实现顺序

1. [来源与密度](../src/lib/translation-source.ts)和[底稿处理](../src/lib/learning-draft.ts)为段落和句子分配编号。AI 路径按段计算有效原词数，排除保护标记及部分品牌，除以 35、20 或 12 后向上取整。中档 40 个有效原词对应 2 个表达名额。词组占一个名额。短段另有上限，缺少可靠对应时允许纯译。
2. 模型给出完整译文、原句编号 `sentence`、原文片段 `text` 与译词 `anchor`。[PR #8](https://github.com/Logic-syd/wordweave/pull/8) 在[受支持的 OpenAI 英译中请求](../extension/src/openai-draft-format.ts)里约束编号。仅在当前批次不超过 64 个编号且序列化长度不超过 1024 时枚举。其他请求仍执行本地校验。
3. [底稿处理](../src/lib/learning-draft.ts)检查原文词形、译文位置和句子归属。[PR #9](https://github.com/Logic-syd/wordweave/pull/9) 补充了[词对检查](../src/lib/term-alignment.ts)，覆盖部分中文句式、德语可分动词、英语冠词、否定和数字冲突。通过校验后再竞争名额。
4. [本地补词](../extension/src/draft-supplement.ts)在满足条件时利用已有词典和译文，不增加模型请求。免费路径由[本地选词](../extension/src/learning-retention.ts)处理。[词卡](../extension/src/word-card.ts)显示原句与词义，用户确认收藏后才写入[生词本](../extension/src/notebook-store.ts)。

## 离线复现

在仓库根目录执行。以下命令使用自写句子和模拟响应，不需要 Key。

```sh
node --import tsx --test extension/tests/forum-draft-quality.ts
npm run test:extension:unit -- tests/extension-draft-alignment.test.ts tests/extension-draft-supplement.test.ts tests/extension-ai-citations.test.ts
```

| 分组 | 检查点 |
| --- | --- |
| P1–P5 与 WW-FORUM-001 | 正确短语、过宽从句、两种候选顺序、格式错误和跨段编号。双候选通过同批第二段放宽请求的候选数限制，第一段仍只有一个展示名额 |
| M1a/b、M2a/b、M3a/b | 英译中、德译中、德译英各有一组正确映射与跨句错配 |
| S1、S2 | 同一句内的正确词对和错误名词替换 |

两个入口都已纳入 [test:extension:check](../extension/scripts/check.mjs)。离线用例检查确定性行为。评估真实翻译质量时另按[评测指南](extension-translation-evaluation.md)记录模型、题号和含义变化。

## 仍需人工核对

- **事实与条件。** 两次伤病不等于两名球员受伤。每次发布前的操作要保留时间条件。结构正确的回包也可能丢失这些信息。
- **词卡范围。** `latency exceeds 200 ms` 的整段释义不能直接用作单词 `exceed` 的释义。核对混排标记、标题和收藏后的语境。单词按词元展示时要保留原文词形。
- **词性。** `taste compounds` 中的 `compounds` 是动词。归一化为 `taste compound` 容易误读成名词短语。保留原句并检查语境。

跟踪结果时附上[最小复现信息](extension-regression-workflow.md#从用户反馈到可验证的修复)。对外只提供自写样本或可公开引用的短句，不上传用户文章、Key 或原始模型响应。
