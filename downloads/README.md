# 语境 / Wordweave 0.4.6 自测更新版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.6-test/downloads/weavie-test-0.4.6.zip)

修复首次启用悬浮按钮后还需重新打开弹窗、再次点击的问题。现在开启开关并允许网页访问后，后台立即保存设置并在原标签页显示按钮，即使弹窗已经关闭也能完成。拒绝、取消和过期的请求不会启用按钮，开启按钮本身不会自动翻译正文。

Fixes the extra click after allowing floating-button access. The background saves the setting and shows the button on the original tab even if the permission prompt has closed the popup. Denied, cancelled and expired requests do not enable it. Enabling the button does not start translation.

保留 0.4.5 的中英混排密度与此前的弹窗、标点及原文保护修复。

Includes 0.4.5 English retention density and earlier popup, punctuation and original-text protection fixes.

更新旧版：解压，把新文件夹里的文件覆盖到之前加载的插件目录 → 在 `chrome://extensions` 点语境卡片的 ↻ → 刷新英文网页。

Update: replace files in the previously loaded extension directory, reload Wordweave at `chrome://extensions`, then refresh the webpage.

首次安装：解压 ZIP，在 `chrome://extensions` 开启开发者模式，点击“加载未打包的扩展程序”，选择含 `manifest.json` 的文件夹。

First installation: extract the ZIP, enable Developer mode at `chrome://extensions`, and load the directory containing `manifest.json`.

![关闭待授权弹窗后，模拟允许事件使原网页显示按钮 / Launcher shown after closing popup and emitting mocked permission grant](launcher-preview.png)

96 项单元检查、20 项本地集成检查、16 项弹窗和设置界面检查、TypeScript、lint 与构建通过。本次未调用外部翻译服务或付费 API。

Passed 96 unit, 20 local integration and 16 popup/settings checks, TypeScript, lint and build. No external translation provider or paid API was called.

浏览器测试运行完整构建的弹窗、后台和页面脚本：一次点击后关闭弹窗，再发送模拟授权事件，按钮无需第二次操作即可显示。Chrome API 和授权窗口仍是测试替身，未验证原生 MV3 安装、原生授权提示或已登录 X 会话。未提交商店。

Browser tests run the distributed popup, background and content bundles, closing the popup after one checkbox click before a mocked grant event. The button then appears without a second action. Chrome APIs are explicit test doubles; native MV3 installation, permission prompts and a signed-in X session were not verified. No store submission.

- Source: `67d44ebde2de74ba898b209f8c087f5051f433b3`
- ZIP bytes: 581855
- SHA-256: `940587e65941e5e2d1e94f7f2dd32eca3a867829fdf322e3d3a8d065eaa6eee2`
