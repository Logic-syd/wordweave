# 语境 / Wordweave 0.3.3 测试版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.3.3-test/downloads/weavie-test-0.3.3.zip)

解压后，在 Chrome 的扩展程序页面打开开发者模式，点击「加载未打包的扩展程序」，选择含 manifest.json 的 weavie-test-0.3.3 文件夹。刷新待翻译网页后使用。免费翻译不需要 API Key。

Extract the ZIP, enable Developer mode on chrome://extensions, choose “Load unpacked”, and select the weavie-test-0.3.3 folder containing manifest.json. Refresh the page you want to translate. Free translation needs no API key.

新版增加本地词典与可点击生词，修复保护标记损坏时的翻译恢复。适合放入译文的表达保留在句内，其余显示在「本段生词」。词卡提供词典参考，并不判断用户是否认识该词。

This build adds local vocabulary and clickable word cards, plus recovery when a provider changes protection markers. Aligned expressions appear inline; others appear beneath the paragraph. Dictionary references do not determine whether the user already knows a word.

这是自测包，尚未提交 Chrome 应用商店。已通过单元测试及模拟 Chrome API 的浏览器测试，并实际调用免费翻译接口验证 3 段正文、7 处生词。实际登录后的 X 页面及原生扩展加载仍需用户自测。

This is a test package, not a Chrome Web Store submission. Unit tests and browser tests with mocked Chrome APIs passed. Three paragraphs were verified against the real free translation endpoint with seven vocabulary occurrences. The signed-in X page and native extension installation still need user testing.

- Source commit: `bc07f41b574a72e2e4fbaf7daa3d5626b3dfc5dc`
- ZIP bytes: `568854`
- SHA-256: `2b256c41da679a54b0a39bbda818fd95d25815790adc20a4449ef2410964a8c1`
- Included dictionary: ECDICT, MIT; see the bundled ECDICT-LICENSE.txt and extension/data/README.md in the source repository.
