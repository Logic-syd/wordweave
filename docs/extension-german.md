# 插件德语翻译与共享译向

弹窗原文选择 **Deutsch** 后，译文可选简体中文或 English。切回 English 原文时目标恢复为简体中文。切换只保存偏好，点击翻译才处理网页。支持的组合集中在 [languages.ts](../extension/src/languages.ts) 中。产品操作与费用见[插件说明](../extension/README.md)。

## 修改译向时检查什么

| 环节 | 约束和入口 |
| --- | --- |
| 输入与缓存 | [弹窗](../extension/src/popup.ts)提供可选组合，[后台](../extension/src/background.ts)校验并保存。译向参与缓存与重试判断。切换后旧译文或迟到结果不能覆盖新页面 |
| 目标语言 | [免费翻译](../extension/src/free-translation.ts)向服务传递实际原文和目标语言。[德语底稿](../extension/src/german-draft.ts)按目标语言检查译文和词义，英文结果不能套用中文字符检查 |
| 保留词 | [本地德语词表](../extension/src/german-words.ts)按完整词形匹配，保留 ä、ö、ü 和 ß。保留复合词的完整边界，避免孤立的可分动词前缀。没有可靠对照时保留译文 |
| 词卡和语音 | [词卡](../extension/src/word-card.ts)使用原文中的词形和原句，释义随目标语言变化。德语表达用德语语音，具体可用声音由设备决定 |

[共享底稿](../src/lib/learning-draft.ts)负责候选的位置与数量，[词对规则](../src/lib/term-alignment.ts)处理语法冲突。新增一种语言时，先确认哪些规则三条路径都需要。只在语言策略中维护特有词形和语法差异。参见[嵌词及词卡回归](extension-term-alignment.md)。

## 回归示例

- 德译中和德译英都检查 `Datenschutzrichtlinie` 的复合词边界。`Der Zug fällt heute aus.` 不要凭空标出连续的 `ausfallen`。
- 德译英检查 `Gift` 的语境义为 `poison`，守门员扑出点球的句子不能产生 `a Elfmeter`。
- 在同一标签页切换译向，再试缓存、重试、恢复原文、词卡朗读和收藏。对照 [M07、M08 及 S06–S09](extension-core-regression.md)。

```sh
npm run test:extension:unit -- tests/extension-german.test.ts tests/extension-german-draft.test.ts tests/extension-german-repeat.test.ts tests/extension-free-german-coverage.test.ts
npm run test:extension:ui
npm run test:extension:sites
```

这些检查使用自写样本和模拟响应。登录态、原站布局和本机声音另行验证，真实模型费用与盲评步骤见[评测指南](extension-translation-evaluation.md)。
