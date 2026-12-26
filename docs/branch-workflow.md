# 分支管理与版本收尾

## 先找到正确的代码

| 要做的事 | 入口 | 处理方式 |
| --- | --- | --- |
| 修改网站、插件或文档 | `origin/main` | 从更新后的主线开始。已在开发的功能先核对对应分支，避免从旧发布目录重做。 |
| 核对商店版本 | [插件发布指南](extension-release.md)和 [2.0.0 标签](https://github.com/Logic-syd/wordweave/tree/extension-v2.0.0) | 依据送审提交和 ZIP 的 SHA-256。多个提交可能使用相同版本号。 |
| 查看每日阅读 | [每日发布](daily-publishing.md)和[测试流程](daily-testing.md) | 代码在主线，发布数据在独立的 `daily-content`。保持数据分支独立，避免把生成内容合入代码。 |
| 找历史下载 | `downloads/*` | 旧链接可能直接引用分支名。迁移前先核对外部引用及文件校验值。新包按发布指南生成。 |
| 找原型或长期计划 | [文档索引](README.md) | 规划进入 `docs/`。原型代码、可执行测试及相应版本说明一起保留在功能分支。 |

## 收尾清单

1. **盘点所有工作区。** 先确认远端、默认分支和抓取范围。单个目录的干净状态只覆盖该工作区。逐个检查暂存、未暂存和未跟踪文件，另查 stash、被忽略的私人文件及其他进程正在使用的目录。
2. **按内容分流。** 代码与回归用例一同提交。设计取舍、实施计划、验收方法放进 `docs/` 并更新索引。缺陷进度写在关联 Issue。原站存档、真实评测、凭据、构建包及本地恢复资料不进公开提交。
3. **核实远端。** 按提交号判断是否已推送。同名远端分支可能落后，本地分支的提交也可能已在另一个远端分支中。将未提交、未推送和未合入分别报告。
4. **核实合入。** 先核对 PR、CI 和目标分支。普通合并检查祖先关系。压缩合并或重放提交后对照 PR 的合并提交与实际补丁，检查合并后是否又有新提交。只在另一条功能分支可达的改动仍属开发中。
5. **保留恢复点。** 记录原分支名和完整提交号，重要工作在仓库外备份并试还原。Git bundle 只包含已记录的对象。另存未提交文件、未跟踪文件及需保留的本机资料。仅有文件数量或短提交号不足以证明已备份。
6. **清理并复查。** 只清理已核实且不再被使用的工作区和分支。保留开放 PR 的来源与目标、下载地址、部署引用、发布标签和独立数据分支。远端提交号发生变化时重新核对。最后刷新引用，再检查工作区、主线一致性和每个保留分支的用途。

## 常用核对命令

下列命令在仓库根目录执行。`git fetch` 更新远端跟踪引用，不修改已检出文件。先确认抓取范围能覆盖要核对的分支。

```sh
git config --get-all remote.origin.fetch
git ls-remote --heads origin
git fetch origin
git worktree list --porcelain
git stash list
git branch -vv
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
