<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 开工前检查分支

- 先读[分支流程](docs/branch-workflow.md#日常开发)，核对当前分支、工作区和开放 PR。开工和收尾运行 `npm run branches:check`，新建前加 `-- --plan <拟用分支名>`。优先接着同一任务做，避免每个小改动、测试、安装包另开分支。
- 本地和 `origin` 同名去重，含 `main`、`pre`、`daily-content`，不含 Tag。**超过 10 个或准备新增第 11 个时，先在对话里预警**，说明数量、可复用分支和已合入可清理项。查询失败要说明远端数量未知。预警不阻断开发，不据此自动删除分支。
- 用户说「试试看」「先做个原型」等，**动手前主动提醒**这次会验证什么、复用哪个分支、是否需要新分支。先运行 `npm run branches:check -- --trial`。默认本地试验，独立原型用 `feat/try-<主题>`。结束时给出结论和去留建议，用户采纳前不进 `pre` 或 `main`。
- 新功能从最新 `origin/main` 建 `feat/*`，修复建 `fix/*`。通过 PR 先进 `pre` 做集成与验收，通过后由 `pre` 向 `main` 提 PR。两个长期分支都不直接开发。仅纳入本次准备交付的变更，`daily-content` 只存发布数据。

## 语境插件自测

在插件任务中，用户说「自测」「跑一遍回归」或「发布前检查」时，先读当前分支的[版本放行条件](docs/extension-translation-evaluation.md#版本放行条件)、[回归流程](docs/extension-regression-workflow.md)和[主流程用例](docs/extension-core-regression.md)。按仓库中的最新标准执行，无需用户重复提供阈值。

- 默认运行 `npm run test:extension:check`，按改动补充专项和历史问题页。用户限定范围时按指定范围执行，说明未覆盖项。
- 要求打包或发布前验收时，另读[发布说明](docs/extension-release.md)，用包含上述回归的 `npm run extension:release`。核对当前候选 ZIP 与可复用的 L2 实采评分，按回归流程核对当前分支是否提供 `npm run extension:gate`。没有对应脚本时明确报告证据缺口。
- 未获明确授权不调用付费 API。模拟回放、盲评页自测和未执行项均不能代替真实评测。密钥、原站存档、盲号分配表和个人评分留在本机。
- 分开报告本轮测试结果和版本结论。注明实际覆盖、失败用例、未测或阻塞项，按证据给出「可放行」「待补证据」或「不放行」。仅打包成功不能判定可放行。

## 分支与文档收尾

整理分支、合入或发布时先读[分支管理与版本收尾](docs/branch-workflow.md)。检查所有工作区、远端和开放 PR，区分未提交、未推送和未合入。保留有独立用途的分支、部署和下载引用。长期计划与操作流程放进 `docs/` 并更新[索引](docs/README.md)，区分已发布、原型和计划。

归档代码用带说明的 Tag，核实远端标签指向原提交后再清理分支。插件安装包通过 [GitHub Releases](https://github.com/Logic-syd/wordweave/releases) 提供，长期保留 1.0.0、2.0.0，另按版本号保留最近一至两个可核验版本。遵循[安装包保留规则](docs/branch-workflow.md#安装包保留规则)，不再创建下载或备份分支。
