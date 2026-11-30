# 语境 / Wordweave 0.4.3 自测修复版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.3-test/downloads/weavie-test-0.4.3.zip)

中文句式中优先保留完整专业术语。截图那段只保留 `agentic workflows`，`self`、`relax` 等日常词显示中文，不拆开 `self-correct`。少／中／多调整数量上限，不用简单词凑数。免费模式使用本地专业词表，无法可靠匹配的词保持中文。AI 模式采用相同的选词要求。

Retains complete professional terms within Chinese sentences. In the screenshot paragraph only `agentic workflows` remains English; everyday words and compound fragments stay Chinese. Retention levels set an upper limit, never a minimum quota. Free-mode glossary coverage is limited. AI follows the same editorial policy.

包含 0.4.2 弹窗宽度修复。旧版翻译缓存自动隔离。

Includes the 0.4.2 popup width fix and isolates old translation caches.

已经装过旧版：解压，将新文件夹里的文件覆盖到之前加载的插件目录，在 `chrome://extensions` 的语境卡片上点击 ↻，刷新英文网页。

Update: replace files in the previously loaded extension directory, reload Wordweave at `chrome://extensions`, and refresh the webpage.

首次安装：解压 ZIP，在 `chrome://extensions` 开启开发者模式，点击“加载未打包的扩展程序”，选择含 `manifest.json` 的文件夹。

First installation: extract the ZIP, enable Developer mode at `chrome://extensions`, and load the folder containing `manifest.json`.

![截图段落的本地浏览器显示 / Local browser rendering of the screenshot paragraph](translation-preview.png)

77 项单元检查、16 项界面检查、17 项本地集成检查与 TypeScript、lint、构建通过。真实免费服务已验证截图段落。未调用付费 API。Chrome API 使用测试替身；未验证原生 MV3 安装、权限对话框或已登录 X 会话，未提交商店。

Passed 77 unit checks, 16 UI checks, 17 local integration checks, TypeScript, lint and build. A real free-provider request verified the screenshot paragraph. No paid API calls. Chrome APIs are explicit test doubles; native MV3 installation, native permission dialogs and signed-in X were not verified. No store submission.

- Source: `c7fae74e9a935ba8fc1af45225436e5982ad6774`
- ZIP bytes: 578245
- SHA-256: `ba5269a87da42931d326c8ac9fe3aee292f3881ad741007f5c82297623b46a01`
