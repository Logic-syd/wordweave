# 分支管理与版本收尾

## 日常开发

| 阶段 | 分支与 PR | 检查 |
| --- | --- | --- |
| 开始 | 从最新 `origin/main` 创建 `feat/<功能>` 或 `fix/<缺陷>` | 先查工作区、现有分支和开放 PR，同一任务继续使用原分支。 |
| 开发 | 一个独立功能或修复对应一个 PR，目标为 `pre` | 补相关单元测试，执行 `npm run typecheck`、`npm run lint` 和对应专项。修复要有能复现缺陷的用例。 |
| 集成 | `pre` 只接收本次准备一起交付的变更 | 在合入后的提交上验证。插件跑[离线回归与 L1](extension-regression-workflow.md)，网站和每日阅读按改动跑专项。记录提交号、结果和人工验收范围。 |
| 发布 | 对照 `git diff origin/main...origin/pre`，由 `pre` 向 `main` 提 PR | 复核整个批次和[版本放行条件](extension-translation-evaluation.md#版本放行条件)。提交变化后重新验证受影响部分。未授权不调付费 API。 |
| 收尾 | 保留 `main`、`pre`、`daily-content` | 主线和已测内容一致后按下方清单清理临时分支。商店送审与打 Tag 按[发布指南](extension-release.md)执行。 |

日常代码只通过 PR 进入 `pre` 和 `main`。发布 PR 保留合并历史，不压缩长期分支。若 `pre` 仍在已验收的提交上、是新主线的祖先且文件树相同，可将它快进到 `main`。若已有下一批改动，保留现场，通过同步 PR 合入主线变化再测，不强推覆盖。

**紧急修复**可在 `pre` 含有暂不能发布的改动时，从线上对应的主线提交或商店标签建 `fix/*`，独立验证并说明例外原因。只让修复通过 PR 进入 `main`，随后同步到 `pre` 再回归。修复尚未合入的功能时直接更新原功能 PR。

## 试验与分支预警

试验前先提醒用户本次要验证的行为和分支安排。能在已有任务中独立验证就复用，单独原型使用本地 `feat/try-<主题>`。同一原型的多轮尝试共用一条分支。结束时说明结果并建议采纳、继续试验或归档。未采纳的原型不进入集成批次，未获授权不丢弃未合入的工作。

```sh
npm run branches:check
npm run branches:check -- --plan fix/card-title
npm run branches:check -- --trial --plan feat/try-reader
```

[检查脚本](../scripts/check-branches.mjs)只读取分支。它按名称合并本地和 `origin` 的真实分支，包含三个长期分支。远端跟踪缓存、Tag、PR 临时引用和工作区不单独计数。10 个时正常，计划新增第 11 个或已有超过 10 个时预警。若远端不可用，明确提示无法核对。

开工、建分支和收尾时在对话中报告预警，列出可复用或已合入的候选项。现有 [GitHub Actions 回归](../.github/workflows/extension-regression.yml)运行时只统计远端分支，在检查注释和摘要中提示。预警不阻塞测试，不发邮件，不自动删分支。[CI](ci.md) 在 PR 和集成、主线推送时检查分支数。仅推送功能分支不会启动工作流，建分支前也要运行检查命令。

## 先找到正确的代码

| 要做的事 | 入口 | 处理方式 |
| --- | --- | --- |
| 修改网站、插件或文档 | `origin/main` | 从更新后的主线开始。已在开发的功能先核对对应分支，避免从旧发布目录重做。 |
| 核对商店版本 | [插件发布指南](extension-release.md)和 [2.0.0 标签](https://github.com/Logic-syd/wordweave/tree/extension-v2.0.0) | 依据送审提交和 ZIP 的 SHA-256。多个提交可能使用相同版本号。 |
| 查看每日阅读 | [每日发布](daily-publishing.md)和[测试流程](daily-testing.md) | 代码在主线，发布数据在独立的 `daily-content`。保持数据分支独立，避免把生成内容合入代码。 |
| 找历史下载 | [GitHub Releases](https://github.com/Logic-syd/wordweave/releases) | 选择版本，使用说明顶部的 ZIP 链接。GitHub 自动生成的 Source code 只含源码。 |
| 找原型或长期计划 | [文档索引](README.md) | 规划进入 `docs/`。试验期间代码和测试留在同一分支，停止开发后按需归档。 |

## 安装包保留规则

| 版本 | 用途 | 源码 Tag |
| --- | --- | --- |
| [1.0.0](https://github.com/Logic-syd/wordweave/releases/tag/extension-v1.0.0) | 长期保留的历史版本 | `extension-v1.0.0` |
| [2.0.0](https://github.com/Logic-syd/wordweave/releases/tag/extension-v2.0.0) | 长期保留的商店送审基线 | `extension-v2.0.0` |
| [2.0.4 测试版](https://github.com/Logic-syd/wordweave/releases/tag/extension-v2.0.4-rc.1) | 供测试，尚未送审 | `extension-v2.0.4-rc.1` |

- 除两份长期保留包外，按清单中的数字版本号分段比较，保留最近一至两个可从对应提交重建的版本。同一版本号只计一次，优先保留已送审的原包。不按上传日期或文件名排序。2.0.3 只有本地包，缺少可核验的独立源码提交，因此未列入。
- 核对源码提交、ZIP 内的 `manifest.json` 和原包 SHA-256。预发布用 `extension-v<版本>-rc.<序号>`，在 GitHub 标为 Pre-release。送审时按[发布指南](extension-release.md)单独固定正式源码标签。禁止移动已有标签或把试用包标成商店正式版。
- 优先将安装包作为 Release 附件。当前三份安装包分别位于 `downloads/<源码 Tag>` 标签下的独立提交，每个提交仅含一个 ZIP 和校验文件。Release 顶部使用固定提交的直链。安装包、商店素材和私人测试数据不进主线。
- 轮换前检查新包可匿名下载，解压并对照版本和 SHA-256，更新此表及相关引用。确认没有仍在使用的下载或部署链接后再下线过期包。安装包的保留上限不适用于源码标签。

## 代码归档

有独立历史、已停止开发的分支用带说明的 `archive/<主题>-<日期或版本>` 标签保存。已完整合入且没有独立归档价值的临时分支按下方清单收尾。以下归档标签都指向原分支的最后一次提交。

| 原分支 | 归档 Tag | 内容 |
| --- | --- | --- |
| `feat/daily-embedding-v2-core` | [archive/daily-embedding-v2-20261227](https://github.com/Logic-syd/wordweave/tree/archive/daily-embedding-v2-20261227) | `e7ea78f7c7c3deaaec11eb99c45d67274fb0faf0`，见[旧 V2 资产去向](daily-refactor.md#阶段-0-的取舍) |
| `fix/daily-18-shared-viewport` | [archive/daily-18-shared-viewport-20261227](https://github.com/Logic-syd/wordweave/tree/archive/daily-18-shared-viewport-20261227) | `e8fc3ff471b987bb67130a821b291745f345174b`，#20 已关闭，保留 Q12、Q13 历史样本供查证 |
| `archive/invite-only` | `archive/invite-only-20261017` | 邀请制网站 |
| `backup/extension-1.4.16` | `archive/extension-1.4.16` | 插件 1.4.16 整合前快照 |
| `eval/openai-materials` | `archive/openai-materials-20261106` | 网页学习材料评测 |
| `reading` | `reading` | 保留旧版听说读说明中的链接。首次发布标签仍为 `v1.0.0-listening-speaking-reading` |

查阅旧代码时可运行 `git fetch origin --tags`，再用 `git show refs/tags/reading:reading/README.md` 直接查看文件。带说明的标签有独立的对象 ID。用 `git ls-remote --tags origin` 返回的 `^{}` 行与原分支完整提交号比对。

## 收尾清单

1. **盘点所有工作区。** 先确认远端、默认分支和抓取范围。单个目录的干净状态只覆盖该工作区。逐个检查暂存、未暂存和未跟踪文件，另查 stash、被忽略的私人文件及其他进程正在使用的目录。
2. **按内容分流。** 代码与回归用例一同提交。设计取舍、实施计划、验收方法放进 `docs/` 并更新索引。缺陷进度写在关联 Issue。原站存档、真实评测、凭据、构建包及本地恢复资料不进公开提交。
3. **核实远端。** 按提交号判断是否已推送。同名远端分支可能落后，本地分支的提交也可能已在另一个远端分支中。将未提交、未推送和未合入分别报告。
4. **核实合入。** 先核对 PR、CI 和目标分支。普通合并检查祖先关系。压缩合并或重放提交后对照 PR 的合并提交与实际补丁，检查合并后是否又有新提交。区分已进 `pre`、已进 `main` 和已上架。检查其他 PR 是否还依赖该分支。
5. **保留恢复点。** 记录原分支名和完整提交号，重要工作在仓库外备份并试还原。Git bundle 只包含已记录的对象。另存未提交文件、未跟踪文件及需保留的本机资料。仅有文件数量或短提交号不足以证明已备份。
6. **清理并复查。** 先推送并核实归档标签，再清理已核实且不再被使用的工作区和分支。保留开放 PR 的来源与目标、仍需使用的下载地址、部署引用、发布标签和独立数据分支。远端提交号发生变化时重新核对。最后刷新引用，再检查工作区、主线一致性和每个保留分支的用途。

## 常用核对命令

下列命令在仓库根目录执行。`git fetch` 更新远端跟踪引用，不修改已检出文件。先确认抓取范围能覆盖要核对的分支。

```sh
git config --get-all remote.origin.fetch
npm run branches:check
git ls-remote --heads origin
git fetch origin
git worktree list --porcelain
git stash list
git branch -vv
git branch -r --merged origin/pre
git branch -r --merged origin/main
git branch -r --no-merged origin/main
git log --oneline --branches --not --remotes=origin
gh pr list --state open --json number,headRefName,baseRefName
```

对每个现存工作区运行以下命令，把占位符换成实际路径。先用 `--dry-run` 检查已丢失目录的登记，挂载暂时不可用时保留登记。

```sh
git -C "<工作区路径>" status --short --branch --untracked-files=all
git -C "<工作区路径>" status --short --ignored=matching
git worktree prune --dry-run
git rev-list --left-right --count main...origin/main
```

最后一条返回的两列分别是本地主线和远端主线独有的提交数。两列均为零表示两侧提交一致，未提交文件仍需单独检查。
