# 语境 1.0.0 · Chrome 商店提交包

状态：资料已准备，尚未提交 Chrome 商店审核或上架。

- 上传用：`wordweave-chrome-1.0.0.zip`。在 Chrome 开发者后台新建项目，上传这个 ZIP。
- 素材合集：`wordweave-chrome-store-kit-1.0.0.zip`。解压后打开 `START-HERE.html`，复制文案、隐私和权限说明，上传同目录图片。合集里也包含同一个安装包。
- 不要将素材合集本身作为插件上传。无需安装 Node.js 或重新构建。

源码标签：[extension-v1.0.0](https://github.com/Logic-syd/wordweave/tree/extension-v1.0.0)，源码提交 dc25e5a。

123 项单元测试和 60 项本地浏览器／后台检查通过，共 183 项。云环境检查使用明确的 Chrome API 替身；原生 Chrome 安装、权限弹窗、休眠和升级仍需在个人 Chrome 确认。安装包检查通过不代表商店审核通过。

隐私说明：https://raw.githubusercontent.com/Logic-syd/wordweave/extension-v1.0.0/extension/PRIVACY.md

2026-12-01：隐私表单网址改为公开文档直链，避开 GitHub 展示页的间歇 503。安装包未改变，已经上传的安装包无需重传；只需更新商店中的隐私网址，并完成发布方联系邮箱验证，保存草稿后再提交。
