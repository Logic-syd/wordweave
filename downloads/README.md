# 语境 / Wordweave 0.4.1 自测版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.1-test/downloads/weavie-test-0.4.1.zip)

解压后，打开 chrome://extensions，开启开发者模式，点击「加载未打包的扩展程序」，选择含 manifest.json 的 weavie-test-0.4.1 文件夹。关闭旧版语境，刷新英文网页。免费翻译不用 Key。

Extract the ZIP, enable Developer mode on chrome://extensions, load the folder containing manifest.json, disable the old copy, and refresh the webpage. Free translation needs no API key.

这版保留紧凑弹窗、弹窗内 AI 设置和可选网页悬浮按钮。新增保存 AI 设置前的简短提示和可展开的「使用须知」，说明第三方费用、数据去向、实际功能和责任范围。点击「知晓并保存 AI 设置」即可，无需手打确认文字，免费翻译不增加确认步骤。完整说明随插件打包，弹窗和设置里都可打开。

Includes the compact popup, in-popup AI setup, and optional floating page button. Adds a brief notice before saving AI settings, with expandable details about third-party fees, data destinations, actual features, and responsibility. Acknowledge and save without typing a confirmation phrase; free translation needs no extra confirmation. The full notice is packaged offline and accessible from the popup and settings.

![使用须知预览 / Usage notice preview](usage-preview.png)

[完整中英双语说明 / Full bilingual notice](../extension/USAGE.md)

15 项既有设置／弹窗浏览器检查、TypeScript、修改文件 lint 与构建通过；说明页和展开提示在 390px 预览中没有横向溢出。Chrome API 使用明确的测试替身，原生扩展安装与授权弹窗仍需本机自测。未提交商店，未调用付费 API。

Passed 15 existing settings/popup checks, type checking, changed-file lint and build; both usage views fit a 390px preview. Chrome APIs were explicit test doubles; native installation and permission dialogs still require testing. No store submission or paid API requests.

- Source: `ec57091d68431cde3d9a6aff9912eb8e3caf2deb`
- ZIP bytes: 577030
- SHA-256: `f9324f86e324d5ac61208dd02df85eaba8b8476698915225ef8592782f5f06db`
