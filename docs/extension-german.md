# 插件德语翻译：1.1.0 开发候选

日期：2026-12-04（Europe/Berlin）。分支 `feat/extension-german`，基于 `3b5a589` 的 1.0.3 修复候选，包含此前的链接正文、行内控件和地址预设修复。商店当前发布版本未查询；本候选尚未提交商店。

## 使用

解压自测包，在 `chrome://extensions` 更新原加载目录或加载解压目录，重新加载扩展并刷新文章页。在工具栏弹窗选择：

- 原文：德语。
- 译文：简体中文或英语。
- 保留密度：少／中／多，继续使用原有约 35／20／12 原文词的密度设置。

再点击「翻译本页」或「翻译选中段落」。使用默认免费 Google 或本人已经配置的 AI Key。切换语言只是保存设置，不自动翻译或请求新的权限；切回英语原文时目标恢复为中文，避免英语→英语的无效组合。

## 实现

- `extension/src/languages.ts`：只允许英语→中文、德语→中文、德语→英语；旧安装默认保持英语→中文。
- `protocol.ts/background.ts/popup.ts`：保存译向、验证请求与当前设置一致；将译向纳入缓存和重试签名。AI 设置不带译向时保留本人之前的选择。
- `content.ts`：译向变化恢复旧 DOM、清理当前页面的结果引用；重试/显示译文不误用旧译向。后台停止旧 AI 任务，迟到结果不能覆盖新页面。
- `free-translation.ts`：传递真实 `sl/tl`；保留保护标记、请求限额及部分失败处理。英文目标不能继续用“必须含中文”作为成功条件；未译回包仍拒绝。
- `german-words.ts/learning-retention.ts`：使用完整 Unicode 词形，保留 ä/ö/ü/ß；本地德语词表精确匹配目标语言中的对照，不使用英语词干规则。避免复合词碎片、基础词、助动词和连接词，优先专业表达。只在可靠对齐时插入，不为查词额外请求网络。
- `translation.ts/ai-citations.ts`：独立德语提示，德语原句编号和实际词形校验；词义、解释和例句翻译使用目标语言；依然拒绝跨段/编造引用、代码或链接篡改。过量词卡在本地按位置裁剪，使用模型已给出的目标语言词义还原多余词，最多为目标数加一；精确相邻的重复中文释义可本地消除，不猜近义词。
- `word-card.ts/render.ts`：DEUTSCH 词卡，按词条语言选德语语音；Latin 字符边界包含变音字母，英语译文中的德语按钮不会和相邻词粘连。

无新依赖、网站权限、账号、后端或数据库；Key 继续仅保存在插件会话中，直接发送给本人选择的服务商。网站业务、Learning Agent 和定时发布未改动。

## 验证

自动检查命令：

```bash
npm run typecheck
npx eslint extension/src tests/extension-german.test.ts tests/extension-worker.test.ts tests/extension-ui.browser.mjs extension/tests/dom.mjs extension/tests/x-article.mjs
npx vitest run tests/extension-german.test.ts tests/extension-worker.test.ts tests/extension-translation.test.ts tests/extension-ai-citations.test.ts tests/extension-density.test.ts tests/extension-learning.test.ts tests/extension.test.ts
node extension/tests/dom.mjs
node extension/tests/x-article.mjs
node tests/extension-ui.browser.mjs
npm run extension:dev
node extension/tests/smoke.mjs --content-harness
```

实际结果：TypeScript、限定范围 ESLint 通过；7 个测试文件共 136 项通过；DOM 浏览器 16 项、X 长文 9 项、弹窗/设置 UI 18 项、构建后 content/worker harness 21 项通过。

浏览器验证使用真实构建模块和受控 Chrome API / HTTP 替身；覆盖德语双译向、换语言恢复、德语语音选择、缓存隔离、错误参数、旧译向拒绝、旧 AI 取消、代码/链接保护和原有英语/X 流程。`tests/extension-german.test.ts` 还检查 Unicode 整词、错误目标语言、译文子串误匹配、密度上限、原句引用和重复释义处理。

真实供应商检查使用本人配置的 DeepSeek 模型及合成德语段落，不包含私人文章或学习历史。Google 德语→中文、德语→英语各一次，均通过；DeepSeek 两方向也均完成并通过原句与结构验证。发现英译文保留词过多后增加了本地分布/上限，再实测两方向，分别保留 3 个德语表达；英译向发生一次校验重试，仍受原有单次重试预算约束。最近一次这两方向的供应商返回 usage 分别为 1,784 tokens 和两次请求合计 4,109 tokens；不是长期质量/成本统计。

实际示例：

> Datenschutz und Zuverlässigkeit sind wichtige Voraussetzungen für eine sichere Datenverarbeitung. Unser Team überprüft die Anforderungen und verbessert die Zusammenarbeit. Die Anwendung schützt vertrauliche Informationen und macht Entscheidungen nachvollziehbar.

英译向实测结果包含：

> Datenschutz and reliability are important prerequisites for secure data processing. Our team checks, reviews the Anforderungen and improves the collaboration. The application protects confidential information and makes decisions nachvollziehbar.

免费模式两方向也保留了原文的 `Datenverarbeitung` 和 `Anwendung`，无词汇专属请求。密度修正与相邻中文释义去重均有确定性回归测试，不能把这个单段实测视为整站语言质量保证。

命令行实测启用了云环境自带代理支持；首次未启用时无法连接。这是测试进程的网络设置，插件未增加代理或后端转发。构建包内不含测试凭据、代理配置或实测脚本。

## 限制和发布边界

- 原文语言需要明确选择，不实现整页自动识别或逐段混合语种路由。
- 免费德语词表覆盖有限；没有可靠对照时正常翻译，不编词义来硬凑密度。AI 仍可能有不自然译法或词性/语法错误，原句和结构检查不等于语义完全正确。
- 不自动重组德语可分动词，不猜复合词词干，不把 lemma 替换成原句中不存在的实际形式。
- 不新增德语→中文/英语以外的方向，不改网站的德语生成流程。
- 脚本浏览器检查不证明原生 MV3 安装、系统权限弹窗、真实后台休眠、设备德语声音或全部德语网站都已验收。X 检查是 DOM fixture 回归，不冒称登录用户页面实测。
- 此次只准备自测安装包。Chrome 商店提交、截图/商店资料更新及公开发布属于后续动作。
