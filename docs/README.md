# Wordweave 开发文档

[项目与本地启动](../README.md) · [浏览器插件](../extension/README.md) · [跟读工具](../reading/README.md) · [独立听说工作台](../workbench/README.md)

[CI 分流与本地复核](ci.md) · [分支管理与版本收尾](branch-workflow.md) · [试验与分支预警](branch-workflow.md#试验与分支预警) · [集成测试分支](https://github.com/Logic-syd/wordweave/tree/pre) · [最新主线](https://github.com/Logic-syd/wordweave/tree/main) · [进行中的 PR](https://github.com/Logic-syd/wordweave/pulls)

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
| 查找历史安装包和归档代码 | [安装包保留规则](branch-workflow.md#安装包保留规则) · [版本下载](https://github.com/Logic-syd/wordweave/releases) · [归档标签](branch-workflow.md#代码归档) |

## 规划与原型

| 工作 | 范围和状态 |
| --- | --- |
| [Learning Agent 开发计划](learning-agent-plan.md) | 待评审。按 15 分钟复习场景拆分工具调用、持久化、人工确认、评测和 MCP。 |
| [生词本互通](extension-notebook.md#c1-本机双向新增原型未开放) | 网页端与插件端分别有原型。2.0.0 仅提供本机生词本和 JSON 备份。 |
| [会员功能备忘](membership-roadmap.md) | 跨设备同步、Pro 皮肤和站方额度仍在规划中。 |

## 网页和每日阅读

- **Web 交接**　[当前状态与真实验收](web-status.md) · [路线图](web-roadmap.md) · [架构决策](web-decisions.md) · [分时发布与回退](daily-refactor.md)
- **翻译与审校**　[审校接口](web-review-interface.md) · [修订范围](web-scoped-revision.md) · [阻断清单](web-blockers.md) · [故障分级](web-severity.md) · [稳定性记录](web-stability-20261231.md) · [精简版质量和成本对照](web-compact-acceptance.md)

- **日常运维**　[每日阅读发布](daily-publishing.md) · [定时触发](daily-clock.md) · [缺更和失败处理](daily-bugs.md) · [测试与发布验收](daily-testing.md) · [中断恢复](daily-recovery.md)
- **部署**　[Netlify](netlify.md) · [Vercel](vercel.md) · [Railway](railway.md)
- **历史复盘**　[第一版环境验证](validation.md) · [模型拒绝与故障定位](model-failure-checks.md)。这两份记录只描述当时的版本和测试环境。

## 历史方案与实现快照

以下链接固定到相应提交，便于分支整合后查阅。执行命令前，先核对当前分支的 `package.json` 和发布状态。

- [2.0.4 插件候选版](https://github.com/Logic-syd/wordweave/blob/d7199bca05107252dde7d607101867993cfaa512/docs/extension-release.md)包含词卡修复、精简 AI 回包、生词优先、高亮及重复次数控制。商店版以[发布标签](extension-release.md)为准。
- [每日阅读 V2 方案](https://github.com/Logic-syd/wordweave/blob/e7ea78f7c7c3deaaec11eb99c45d67274fb0faf0/docs/daily-embedding-v2-plan.md)记录中文底稿、候选表达和预算规划。线上操作按本分支的每日发布说明执行。
- [网页学习材料模型对照](https://github.com/Logic-syd/wordweave/blob/7f0f89c7a0b0c08aa1bd9666d3452df8959ca66e/docs/model-eval.md)留作历史实验记录。插件评测使用上方 L1 和 L2 流程。

## 文件放在哪里

| 内容 | 位置 |
| --- | --- |
| 共用模块、插件源码、可重复测试及自写样本 | `src/lib/`、`extension/src/`、`tests/`、`extension/tests/`。修复与对应断言一起维护 |
| 长期设计、复现方法和发布步骤 | `docs/`。通过索引查找，旧版细节可按提交查阅 |
| 故障进度、严重程度和复验结论 | [GitHub Issues](https://github.com/Logic-syd/wordweave/issues)。先按编号找原单，复现用[插件模板](../.github/ISSUE_TEMPLATE/extension-regression.yml) |
| 测试报告、截图、一次性诊断 | 本机 `test-results/`。CI 只归档两份离线摘要，保留 7 天 |
| 个人网页存档、真实模型评测、词库导出 | 留在本机，项目内临时数据用 `.local/`。禁止提交个人密钥、登录态和私人原文 |
| 构建和送审文件 | `extension/dist/`、`extension/release/`、`public/downloads/`。商店截图和校验来源是构建输入，保留在 `extension/store/chrome/images/` |
