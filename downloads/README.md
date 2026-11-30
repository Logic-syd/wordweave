# 语境 / Wordweave 0.4.2 自测修复版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.4.2-test/downloads/weavie-test-0.4.2.zip)

修复工具栏弹窗被挤成窄条、标题与语言逐字换行、翻译服务选项被挤掉的问题。翻译逻辑、API Key 处理和权限保持不变。

Fixes the toolbar popup collapsing into a narrow column, wrapped headings and language labels, and squeezed-out service choices. Translation, credentials and permissions are unchanged.

已经装过旧版：解压，将新文件夹里的文件覆盖到之前加载的插件目录，在 `chrome://extensions` 的语境卡片上点击 ↻，刷新英文网页。

To update an unpacked installation, replace the files in the previously loaded directory, reload Wordweave on `chrome://extensions`, then refresh the webpage.

首次安装：解压 ZIP，开启 `chrome://extensions` 的开发者模式，选择「加载未打包的扩展程序」，打开含 `manifest.json` 的文件夹。

For a first installation, extract the ZIP, enable Developer mode on `chrome://extensions`, and load the directory containing `manifest.json` as an unpacked extension.

![修复后的弹窗预览 / Popup preview](popup-preview.png)

16 项设置／弹窗浏览器检查、TypeScript、修改文件 lint 与开发构建通过。新增回归用例在修复前复现 180px 压缩，修复后验证初始测量、2 倍像素密度与 100%／150%／200% CSS 放大。Chrome API 使用明确的测试替身，原生工具栏弹窗仍需个人 Chrome 确认。未提交商店，未调用翻译或付费 API。

Passed 16 UI checks, extension TypeScript, changed-file lint and build. The regression reproduced a 180px collapse before the fix, and now covers initial sizing, 2x pixel density and CSS zoom. Chrome APIs are explicit test doubles; native toolbar popup behavior still needs personal Chrome confirmation. No store submission or translation/API calls.

- Source: `79ed3d79742f4c02b16a4dad4088946b76ef3e79`
- ZIP bytes: 577233
- SHA-256: `143e759f19cf810f754ad5cb3dfb36097f93245220f388107d6931115740a9dd`
