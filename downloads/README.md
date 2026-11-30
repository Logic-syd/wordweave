# 语境 / Wordweave 0.4.0 自测版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.0-test/downloads/weavie-test-0.4.0.zip)

解压后，打开 chrome://extensions，开启开发者模式，点击「加载未打包的扩展程序」，选择含 manifest.json 的 weavie-test-0.4.0 文件夹。关闭旧版语境，刷新英文网页。免费翻译不用 Key。

Extract the ZIP, enable Developer mode on chrome://extensions, load the folder containing manifest.json, disable the old copy, and refresh the webpage. Free translation needs no API key.

翻译服务、英文保留量与释义显示都在工具栏弹窗里。「AI 设置」在同一弹窗内打开；保存后不会回显 Key。开启「网页悬浮按钮」并允许 Chrome 的 HTTPS 网页访问请求后，小精灵会出现在网页右侧。点击翻译，再点恢复原文，切回译文不重复请求。

The toolbar popup includes the translation service, English retention, and gloss settings. Optional AI setup opens inside the same popup and never returns a saved key. Enable the floating button and allow HTTPS site access to show it on webpages. Click to translate, restore the original, or reuse the existing translation without additional requests.

本地界面预览 / Local UI preview:

![语境翻译面板 / Translation popup](popup-preview.png)

65 项插件单元测试、15 项设置／弹窗检查、14 项 DOM 检查、16 项后台／页面流程、TypeScript、lint 与构建通过。Chrome API 和服务使用明确的测试替身；原生 Chrome 安装与授权弹窗仍需本机自测。未提交商店，未调用付费 API。

Passed 65 extension unit tests, 15 settings/popup checks, 14 DOM checks, 16 background/content flow checks, type checking, lint and build. Chrome APIs and translation providers are explicit test doubles; native installation and permission dialogs still require testing. No store submission or paid API requests.

- Source: `04e0d47c728f5b3371f1902f0329c51a3bc18f87`
- ZIP bytes: 573877
- SHA-256: `e87c819c774ab07708335dbcf012cb17a1004d6b736d814949c88e32867276fe`
