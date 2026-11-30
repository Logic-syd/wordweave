# 语境 / Wordweave 0.4.5 自测更新版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.5-test/downloads/weavie-test-0.4.5.zip)

中文句式中均匀穿插英文：少／中／多分别约每 35／20／12 个原文词保留一个英文词或完整词组，不再每段最多 1／2／3 个。优先完整专业术语，不足时补充实用动词、名词和搭配，简单词与连接词仍用中文。

Retains English throughout Chinese sentences, aiming for one expression per 35/20/12 source words at low/medium/high instead of fixed per-paragraph limits. Domain terms come first, followed by useful verbs, nouns and collocations. Basic words and connectors stay Chinese.

用户提供的 113 词段落：中等档保留 6 个表达，少量 4 个，多量 10 个。只发起 1 次真实免费翻译，再复用同一结果验证三档，没有调用付费 AI。AI 模式也传入密度目标，缺词时本地补充，不为补词额外请求服务。

The supplied 113-word paragraph retains 6 expressions at medium, 4 at low and 10 at high. One real free translation request was reused for all three checks; no paid AI calls. AI requests include density targets, with local top-ups for sparse output without additional provider requests.

免费词典对齐仍有语境与覆盖限制，不会把无法对应的词强行塞进译文。保留之前的反斜杠、弹窗宽度、原文保护修复，旧翻译缓存自动隔离。

Local dictionary alignment has context and coverage limits; unaligned words are skipped. Includes previous punctuation, popup width and original-text protection fixes. Old translation caches are isolated.

已经安装旧版：解压，把新文件夹里的文件覆盖到之前加载的插件目录 → 在 `chrome://extensions` 点语境卡片的 ↻ → 刷新英文网页 → 选择“中 · 每20词”再翻译。

Update: replace files in the previously loaded extension directory, reload Wordweave at `chrome://extensions`, refresh the webpage, and choose medium retention before translating.

首次安装：解压 ZIP，在 `chrome://extensions` 开启开发者模式，点击“加载未打包的扩展程序”，选择含 `manifest.json` 的文件夹。

First installation: extract the ZIP, enable Developer mode at `chrome://extensions`, and load the directory containing `manifest.json`.

![本地浏览器检查，使用测试页面和重放译文 / Local browser fixture with replayed translation](density-preview.png)

89 项单元检查、19 项本地集成检查、16 项弹窗和设置界面检查、TypeScript、lint 与构建通过。Chrome API 使用测试替身，未验证原生 MV3 安装、权限对话框或已登录 X 会话。未提交商店。

Passed 89 unit, 19 local integration and 16 popup/settings checks, TypeScript, lint and build. Chrome APIs are explicit test doubles; native MV3 installation, permission dialogs and a signed-in X session were not verified. No store submission.

- Source: `4c11c51ae746140ed29f2f171b222730efed3a7c`
- ZIP bytes: 581294
- SHA-256: `bde3aeb416c03a5043f34cc87f4c5bffd0022b854c3ac70705e53653e9005ba6`
