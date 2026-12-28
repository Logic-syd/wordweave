# 语境插件发布指南

## 2.0.4 收藏高亮与重复次数，尚未送审

新增收藏词高亮和同一词义每页保留次数。默认高亮，每页最多两次。只影响本机显示，无需更换缓存或重新翻译。见[回归清单 R17、R18](extension-core-regression.md)。

2.0.3 默认在本机优先选择与收藏释义一致的表达。生词本内可关闭，不改变密度，不刷新已有译文。见[生词本设计](extension-notebook.md)和[回归清单 R16](extension-core-regression.md)。

2.0.2 统一了免费与 AI 的嵌词密度。局部失败可保留原文并继续阅读，支持定位和仅补译缺失段落。详见[回归清单 R07 和 R09](extension-core-regression.md)。

沿用 2.0.1 的改动，修复词卡标题与释义的对应关系，统一朗读与收藏使用的原文词形，并精简 AI 词卡返回字段。详见[精简前后的实测记录](extension-compact-draft.md)。记录中的 2.0.0 是调整版本号前的本地测试包。

2.0 系列修复按补丁号递增。可在同一待提交版本中合并多项修复。已提交的版本保留原包和标签，下一批修复使用下一个编号，例如 2.0.4 送审后使用 2.0.5。

## 2.0.0 已上架基线

送审包对应 [`extension-v2.0.0`](https://github.com/Logic-syd/wordweave/tree/extension-v2.0.0)。[PR #10](https://github.com/Logic-syd/wordweave/pull/10) 合并后的 `e36a4a3` 也标为 2.0.0，但缺少送审前最后的词卡、生词本兼容和换肤入口改动。

在该标签的干净检出目录中使用 Node.js 24 和锁定依赖，执行以下命令复核 `wordweave-chrome-2.0.0.zip`。校验值针对提交给商店的插件 ZIP。

```sh
npm ci
TZ=UTC npm run extension:build
echo '3d2cca7b4524b44b5a9c1321567c00f8ca252cb736f30fea8798096c467333a5  public/downloads/wordweave-extension.zip' | shasum -a 256 -c -
```

这一版支持英译中、德译中和德译英，提供四款免费主题、随读随译、自带 Key、本机生词本和 JSON 备份。网页配对未开放。商店审核状态以开发者后台为准。

## 构建前

- 从同一个提交取得插件、共享翻译库和测试。版本号改动时同步检查 [listing.json](../extension/store/chrome/listing.json)、[隐私说明](../extension/PRIVACY.md)、[使用须知](../extension/USAGE.md)、[插件内页面](../extension/static/)和[提交指南](../extension/store/chrome/submission.md)。
- 首次准备 Node.js 24、锁定依赖和 Chromium，按[回归流程](extension-regression-workflow.md#运行顺序)配置。共享翻译或 Markdown 有修改时，另做网站导入与每日阅读的相关验证，参见[项目说明](../README.md#验证)。
- 选用下列一条命令。准备送审时直接运行最后一条即可，它会执行离线回归、构建、刷新素材、打包和校验。

| 目的 | 在仓库根目录执行 | 输出 |
| --- | --- | --- |
| 开发调试 | `npm run extension:dev` | `extension/dist/`，加载已解压扩展 |
| 用现有素材打包 | `npm run extension:build` | `public/downloads/` 中的插件包和资料包。若截图来源与构建不符，会拒绝生成资料包 |
| 生成送审候选 | `npm run extension:release` | `extension/release/v<版本>/` 下的两个 ZIP、`SHA256SUMS.txt` 和 `checks.json` |
| 判定翻译质量 | `npm run extension:gate -- "private.json" "评分.json"` | 替换为本次盲评的实际路径，读取 `test-results/extension-check/gate.md` 和退出码 |

有三份本地网页存档时可在发布命令后追加 `-- --require-snapshots`。失败后请检查当次日志，旧 ZIP 可能仍在磁盘上。命令不会上传商店。

## 发布包的来源

- 安装包从 [build.mjs](../extension/scripts/build.mjs) 生成的 `extension/dist/` 打包。[release.mjs](../extension/scripts/release.mjs) 核对文件白名单、权限、脚本来源、版本、配对隔离和敏感信息。
- [商店资料包](../extension/scripts/store-kit.mjs) 包含同一份安装包、图片、公告和提交说明。`npm run extension:assets` 刷新图片及来源校验记录。[store-guide.mjs](../extension/scripts/store-guide.mjs) 在打包时从 `listing.json` 生成 `START-HERE.html`、`START-HERE.txt` 和 `listing.txt`，无需手改三份副本。
- 发布前在版本目录执行 `shasum -a 256 -c SHA256SUMS.txt` 或 `sha256sum -c SHA256SUMS.txt`。保留提交号和包哈希以便复查。商店资料包只供发布者使用。

## 提交前核对

先核对[版本放行条件](extension-translation-evaluation.md#版本放行条件)。只有对应 ZIP 的质量判定为「可放行」且下列手工检查完成后才提交。「待补证据」允许继续安装测试，「不放行」按报告排查。测试包生成成功只说明工程回归与打包检查完成。

送审前，先合并最后的改动，再从远端 `main` 的干净检出构建。核对本地与远端提交号、待上传 ZIP 和重建 ZIP 的 SHA-256。任一项不一致时先追查差异。把版本标签固定在验证过的提交，记录包哈希。后续修复从包含该标签的 `main` 切分支，保留原标签。

1. **真机更新。** 用单独的 Chrome 配置备份测试生词。开发者模式覆盖原目录再重新加载，保留扩展 ID。核对设置、生词、恢复原文、授权及重启，按[主流程、专项与站点用例](extension-core-regression.md)记录实测范围。
2. **待复核项。** 分别检查[论坛正文](extension-prelaunch-bugs.md)和[嵌词及词卡](extension-term-alignment.md)。无法登录或未运行的场景单独记录。真实模型费用需要另行授权。
3. **公开说明。** 将当前版本隐私说明和使用须知发布在公开 HTTPS 页面。未登录时验证两个页面和互相跳转的链接，在后台填写有效网址并核对数据披露。
4. **更新原商品。** 在[开发者后台](https://chrome.google.com/webstore/devconsole)选择 [现有商品](https://chromewebstore.google.com/detail/mmopomngnbeogjchjlbcegphejjpkfll)，只上传 `wordweave-chrome-2.0.4.zip`。按[商店提交指南](../extension/store/chrome/submission.md)复核版本、权限、文案和分发范围后提交。

## 发布后收尾

按[安装包保留规则](branch-workflow.md#安装包保留规则)整理 GitHub Releases，记录源码标签、包哈希、未测范围和关联的回归用例。按[分支收尾清单](branch-workflow.md#收尾清单)核对工作区、未推送提交、已合入分支和仍在使用的下载地址。新功能与修复继续使用独立分支。

## 历史记录

[整合前后的分支关系与旧版本复盘](https://github.com/Logic-syd/wordweave/blob/6234f19/docs/extension-release.md)保留在对应提交中。新的缺陷和复测结果写到关联 Issue，发布说明只维护当前可执行步骤。
