# 语境 / Wordweave 0.4.4 自测修复版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.4-test/downloads/weavie-test-0.4.4.zip)

修复句号变成中文后留下的反斜杠。网页提取仍保留安全的 Markdown 表示，但送去翻译前会去掉正文中多余的标点转义。保留原文、加粗格式、代码、链接和真实反斜杠。旧翻译缓存自动隔离。

Fixes stray backslashes before Chinese punctuation by removing redundant prose escapes before translation. Original text, formatting, code, links and literal backslashes remain intact. Old translation caches are isolated.

包含之前的专业术语选词和弹窗宽度修复。免费版先译全文，再使用本地词表将可靠匹配的专业术语嵌回中文；词表覆盖有限，未匹配的词保持中文。AI 版按上下文选词。

Includes professional-term selection and the popup width fix. Free mode translates full prose and retains only reliably aligned professional terms from its local glossary. AI chooses terms from context.

已经装过旧版：解压，将新文件夹里的文件覆盖到之前加载的插件目录，在 `chrome://extensions` 的语境卡片上点击 ↻，刷新英文网页。

Update: replace files in the previously loaded extension directory, reload Wordweave at `chrome://extensions`, then refresh the webpage.

首次安装：解压 ZIP，在 `chrome://extensions` 开启开发者模式，点击“加载未打包的扩展程序”，选择含 `manifest.json` 的文件夹。

First installation: extract the ZIP, enable Developer mode at `chrome://extensions`, and load the directory containing `manifest.json`.

![本地显示检查，翻译响应使用测试数据 / Local rendering check with fixture translations](punctuation-preview.png)

81 项单元检查、18 项本地集成检查、TypeScript、lint 与构建通过。新增回归用例修复前出现反斜杠，修复后通过。另用真实免费服务验证了截图中的两句英文，未调用付费 API。

Passed 81 unit checks, 18 local integration checks, TypeScript, lint and build. The regression reproduced the slash before the fix. A separate real free-provider request verified the screenshot sentences without paid calls.

Chrome API 使用测试替身，未验证原生 MV3 安装、权限对话框或已登录 X 会话。未提交商店。

Chrome APIs are explicit test doubles; native MV3 installation, permission dialogs and a signed-in X session were not verified. No store submission.

- Source: `1179bb05feaa2be1b37c8e15c64fd8309e7c6fbb`
- ZIP bytes: 578381
- SHA-256: `39dfef4339e4bd163c5bce807170bf54d4db5199d9b9ddb49b38856412f5724a`
