# 语境 0.3.2 自测包 / Wordweave 0.3.2 test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.3.2-test/downloads/weavie-test-0.3.2.zip)

解压 → Chrome 扩展页移除旧测试版 → 加载未打包的扩展程序 → 选择 `weavie-test-0.3.2` 文件夹 → 刷新文章网页。默认使用免费翻译，无需 API Key。

Unzip → remove the old test version in Chrome's extensions page → Load unpacked → select `weavie-test-0.3.2` → refresh the article. Free translation is the default; no API key is required.

本版修复 X 长文章正文漏译与误报完成；恢复原文后可显示已有译文。代码测试通过，真实免费接口单段翻译通过；云环境访问反馈中的实时 X 链接返回 403，未验证该链接的登录页面。详见 [验证记录](../docs/extension-release.md)。此包仅供自测，没有提交插件商店。

This build fixes X article-body extraction and completion reporting, and reuses translations after restoring the original. Automated checks and one real free-provider paragraph passed. The cloud environment received HTTP 403 for the reported live X link; its signed-in page is not verified. This is a personal test build, not a store release.

- Source: `a594443680327a17ccf6aafa596ba9293db0acee` on `extension/key-safety`
- SHA-256: `7ddb427a754a03b46d6df97bcd04a2d8ffd8029fb33ddf23bf022b17b96e4e09`
- Size: 227,165 bytes; 16 entries; CRC and contents checked against the compiled extension.
