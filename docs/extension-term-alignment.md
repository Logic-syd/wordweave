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

1. [来源与密度](../src/lib/translation-source.ts)和[底稿处理](../src/lib/learning-draft.ts)为段落和句子分配编号。插件在分屏前按原文顺序记录各段之前的有效词数，跳过行内代码、链接地址和部分品牌。免费和 AI 使用[同一算法](../src/lib/learning-density.ts)，按 35、20 或 12 词的间隔，计算段尾和段首累计名额之差。中档 40 个有效原词无论分成一段还是四个短段，都有 2 个表达名额。选区独立计算。词组占一个名额。短段另有上限，缺少可靠对应时允许纯译。
2. 模型给出完整译文、原句编号 `sentence`、原文片段 `text` 与译词 `anchor`。[PR #8](https://github.com/Logic-syd/wordweave/pull/8) 在[受支持的 OpenAI 英译中请求](../extension/src/openai-draft-format.ts)里约束编号。仅在当前批次不超过 64 个编号且序列化长度不超过 1024 时枚举。其他请求仍执行本地校验。
3. [底稿处理](../src/lib/learning-draft.ts)检查原文词形、译文位置和句子归属。[PR #9](https://github.com/Logic-syd/wordweave/pull/9) 补充了[词对检查](../src/lib/term-alignment.ts)，覆盖部分中文句式、德语可分动词、英语冠词、否定和数字冲突。通过校验后再竞争名额。
4. [本地补词](../extension/src/draft-supplement.ts)在满足条件时利用已有词典和译文，不增加模型请求。免费路径由[本地选词](../extension/src/learning-retention.ts)处理。[词卡](../extension/src/word-card.ts)显示原句与词义，用户确认收藏后才写入[生词本](../extension/src/notebook-store.ts)。

## 词卡标题和释义的范围

候选的 `text` 是读者点到的原文，`anchor` 是还原译文时填回去的释义。生成词卡后，两者对应本次出现的 `form` 和 `meaning`。词卡标题、朗读、生词本列表和导入预览优先使用 `form`。旧条目缺少原文时才回退到 `lemma`，存储编号、去重规则和备份格式保持兼容。

- 用户点到 `went` 就显示和朗读 `went`。后台通过本地词典核对后，才可在这一次出现的词卡上补充原形 `go`。即使多个词形共用一个词条，也要分别核对。
- 模型给 `price increase` 配了「价格上涨」，却把词典形式写成 `price decrease`。保留用户点到的表达和本句释义，隐藏无法核实的说明、语法和例句。若模型将 `Ohne Freigabe` 简写成 `Freigabe`，草稿修正词组范围时也要丢弃旧说明和语法。

## 在分配嵌词名额之前检查词义

- 英译中、德译中和德译英共用 [checkPair](../src/lib/term-alignment.ts)。插件从英语短语、专业词、常用词和德语词表中查询完整表达。若同一个译句已有唯一的「飞行员」，就拒绝 `pilot` 对应「发动机」的候选。德语 `Trainer` 与「阵容」或 `lineup` 同理。没有词典记录或缺乏冲突证据时，仍允许通过其他校验的候选参加排序。
- 旧格式的混排回包先用释义还原译文，再按位置核对原句。免费翻译本地选词和旧格式回包遇到分句数量不一致时，保留该段译文，避免跨句猜测。短插语里的问号，例「许多（也许是大多数？）输出」，应与后文连读。
- `taste compounds` 只占原句的一部分。若释义却覆盖了整句译文，淘汰这个候选，保留译文，不为补一张卡重发请求。

## 离线复现

在仓库根目录执行。以下命令使用自写句子和模拟响应，不需要 Key。

```sh
node --import tsx --test extension/tests/forum-draft-quality.ts
npm run test:extension:unit -- tests/extension-draft-alignment.test.ts tests/extension-draft-supplement.test.ts tests/extension-ai-citations.test.ts tests/extension-card-scope.test.ts tests/extension-semantic-pairs.test.ts tests/extension-worker.test.ts
```

| 分组 | 检查点 |
| --- | --- |
| P1–P5 与 WW-FORUM-001 | 正确短语、过宽从句、两种候选顺序、格式错误和跨段编号。双候选通过同批第二段放宽请求的候选数限制，第一段仍只有一个展示名额 |
| M1a/b、M2a/b、M3a/b | 英译中、德译中、德译英各有一组正确映射与跨句错配 |
| S1、S2 | 同一句内的正确词对和错误名词替换 |
| extension-semantic-pairs | 三个翻译方向的候选顺序、同句错配、词典外表达、旧格式回包和免费翻译合句 |

两个入口都已纳入 [test:extension:check](../extension/scripts/check.mjs)。离线用例检查确定性行为。评估真实翻译质量时另按[评测指南](extension-translation-evaluation.md)记录模型、题号和含义变化。

## 仍需人工核对

- **事实与条件。** 两次伤病不等于两名球员受伤。每次发布前的操作要保留时间条件。结构正确的回包也可能丢失这些信息。
- **词卡范围。** `latency exceeds 200 ms` 的整段释义不能直接用作单词 `exceed` 的释义。核对混排标记、标题和收藏后的语境。
- **词性。** `taste compounds` 中的 `compounds` 是动词。归一化为 `taste compound` 容易误读成名词短语。保留原句并检查语境。

跟踪结果时附上[最小复现信息](extension-regression-workflow.md#从用户反馈到可验证的修复)。对外只提供自写样本或可公开引用的短句，不上传用户文章、Key 或原始模型响应。
