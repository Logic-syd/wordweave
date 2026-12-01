# 语境插件 0.4.8 自测包

[下载 ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.8-test/downloads/weavie-test-0.4.8.zip)

修复 DeepSeek 因标题大小写、agent/agents 等原文词形、词卡引用格式不一致而中断翻译的问题；恢复有原文依据的可点击英文词卡。

1. 解压，将文件覆盖到之前加载的插件文件夹。
2. 打开 `chrome://extensions`，在语境卡片上点「重新加载」。
3. 重新填写自己的 API Key（Key 只保留于浏览器会话，重载插件会清除），刷新 X 网页后点「翻译本页」。

首次安装：开启扩展页的开发者模式，点「加载已解压的扩展程序」，选择含 `manifest.json` 的解压文件夹。

- 源码提交：`69dbbc7`，分支 `extension/key-safety`。
- ZIP：603,177 字节，17 个文件；逐文件与已验证的开发构建一致。
- SHA-256：`3fdc5d690957bc5d3ed4f4dc5675a566c177b65f9b5d13fdb439b31c7d6ba4b0`。
- 包内没有 API Key。仅供个人自测，尚未提交 Chrome Web Store。
- 已检查截图中的标题与三个正文段落的真实 DeepSeek 响应；整篇文章和原生 Chrome 环境仍需安装后复测。详细范围见[验证记录](../docs/extension-release.md)。

## English

Test-only extension 0.4.8 fixes source-citation failures and restores inline word cards. Extract and replace the existing unpacked extension files, reload Wordweave on `chrome://extensions`, re-enter the session-only API key, then refresh the webpage. First-time users should choose **Load unpacked** and select the folder containing `manifest.json`. No API credentials are included. This package has not been submitted to the Chrome Web Store.
