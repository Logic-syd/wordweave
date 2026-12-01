# 语境 / Wordweave 0.4.7 自测更新版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.7-test/downloads/weavie-test-0.4.7.zip)

修复填写自己的 AI Key 后，授权提示关闭插件弹窗，导致必须再填一遍的问题。点击保存时先交给后台的受信任会话存储；允许连接后，后台继续完成保存。重新打开即可看到「Key 已配置」，不回显完整 Key。保存不会翻译正文或查询模型。

Fixes losing a submitted AI key when the permission prompt closes the popup. The background stages the save in trusted session storage and completes it after host access is granted. Reopening shows the key as configured without returning the full key. Saving makes no translation or model-discovery request.

Key 仍只保留在本次浏览器会话，不上传到语境服务器。重启浏览器、更新或重新加载插件后需重新填写一次。未完成的授权请求在 5 分钟后失效，在后台再次处理时清理；完成或收到拒绝／取消结果后清除暂存。

Keys remain session-only and are not sent to Wordweave servers. Browser restart, extension update or reload requires entering the key once again. Incomplete saves expire after five minutes and are removed when next processed, completed or explicitly denied/cancelled.

保留 0.4.6 的悬浮按钮首次授权修复，以及此前的中英混排密度、弹窗宽度、标点及原文保护修复。

Includes the 0.4.6 floating-button permission fix and earlier English-density, popup-width, punctuation and original-text protection fixes.

更新旧版：解压，把新文件夹里的文件覆盖到之前加载的插件目录 → 在 `chrome://extensions` 点语境卡片的 ↻ → 刷新英文网页。

Update: replace files in the previously loaded extension directory, reload Wordweave at `chrome://extensions`, then refresh the webpage.

首次安装：解压 ZIP，在 `chrome://extensions` 开启开发者模式，点击“加载未打包的扩展程序”，选择含 `manifest.json` 的文件夹。

First installation: extract the ZIP, enable Developer mode at `chrome://extensions`, and load the directory containing `manifest.json`.

111 项单元检查、21 项本地集成检查、16 项弹窗和设置界面检查、TypeScript、lint 与构建通过。本次未调用外部翻译服务或付费 API。

Passed 111 unit, 21 local integration and 16 popup/settings checks, TypeScript, lint and build. No external translation provider or paid API was called.

测试运行构建后的弹窗、设置页和后台，模拟授权期间销毁弹窗，再由后台处理授权。Chrome API 和授权窗口仍是测试替身，未验证原生 MV3 安装、原生授权提示或已登录 X 会话。未提交商店。

Tests run the distributed popup, options and background bundles, destroying the popup before a mocked grant event. Chrome APIs are explicit test doubles; native MV3 installation, permission prompts and a signed-in X session were not verified. No store submission.

- Source: `8f1278457ba14663883c76302ce973c29aec3c19`
- ZIP bytes: 582540
- SHA-256: `986c6804c28fe3dc7344a6fd8e1c4631d8a25fe061976b46ffc870c79120dee7`
