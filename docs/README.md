# Wordweave 开发文档

[项目与本地启动](../README.md) · [浏览器插件](../extension/README.md) · [跟读工具](../reading/README.md) · [独立听说工作台](../workbench/README.md)

## 插件开发与发布

| 要做的事 | 从这里开始 |
| --- | --- |
| 第一次运行或排查设置 | [插件使用与开发](../extension/README.md) · [使用须知](../extension/USAGE.md) · [隐私说明](../extension/PRIVACY.md) |
| 修改语言、嵌词和词卡 | [德语与共享译向](extension-german.md) · [词对校验与回放](extension-term-alignment.md) · [本地词典](../extension/data/README.md) |
| 修改皮肤或收藏功能 | [外观及 Pro 备忘](extension-appearance.md) · [本机生词本与同步设计](extension-notebook.md) |
| 选择回归范围 | [主流程、专项和原站用例](extension-core-regression.md) · [运行顺序与 X 长文复盘](extension-regression-workflow.md) |
| 排查论坛漏译 | [Python 与 Hacker News](extension-prelaunch-bugs.md) · [站点样本清单](../extension/tests/fixtures/reading-pages.json) |
| 比较翻译结果 | [L1 固定回放和 L2 盲评](extension-translation-evaluation.md) · [版本放行条件](extension-translation-evaluation.md#版本放行条件) · [可选邮件通知](extension-n8n-gmail.md) |
| 准备商店更新 | [版本、构建和验收](extension-release.md) · [商店表单及权限](../extension/store/chrome/submission.md) |

## 网页和每日阅读

- **日常运维**　[每日阅读发布](daily-publishing.md) · [定时触发](daily-clock.md) · [缺更和失败处理](daily-bugs.md)
- **部署**　[Netlify](netlify.md) · [Vercel](vercel.md) · [Railway](railway.md)
- **历史复盘**　[第一版环境验证](validation.md) · [模型拒绝与故障定位](model-failure-checks.md)。这两份记录只描述当时的版本和测试环境。

## 文件放在哪里

| 内容 | 位置 |
| --- | --- |
| 共用模块、插件源码、可重复测试及自写样本 | `src/lib/`、`extension/src/`、`tests/`、`extension/tests/`。修复与对应断言一起维护 |
| 长期设计、复现方法和发布步骤 | `docs/`。通过索引查找，旧版细节可按提交查阅 |
| 故障进度、严重程度和复验结论 | [GitHub Issues](https://github.com/Logic-syd/wordweave/issues)。先按编号找原单，复现用[插件模板](../.github/ISSUE_TEMPLATE/extension-regression.yml) |
| 测试报告、截图、一次性诊断 | 本机 `test-results/`。CI 只归档两份离线摘要，保留 7 天 |
| 个人网页存档、真实模型评测、词库导出 | 留在本机，项目内临时数据用 `.local/`。禁止提交个人密钥、登录态和私人原文 |
| 构建和送审文件 | `extension/dist/`、`extension/release/`、`public/downloads/`。商店截图和校验来源是构建输入，保留在 `extension/store/chrome/images/` |
