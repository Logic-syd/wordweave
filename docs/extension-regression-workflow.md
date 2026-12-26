# Wordweave 插件回归测试流程

开发时从出错环节开始，提交前运行 `npm run test:extension:check`。按实际使用顺序验收时，先跑[主流程回归用例](extension-core-regression.md)中的 M01–M12，再根据改动选择专项和原站。各次测试报告留在 `test-results/` 或 CI 任务摘要中。

## 默认自测规范

收到插件自测请求，先读当前分支的[版本放行条件](extension-translation-evaluation.md#版本放行条件)和[主流程用例](extension-core-regression.md)，核对插件版本与本轮改动。用户指定了测试范围时，以该范围为准。

1. **日常自测**默认执行下方离线检查，覆盖单元测试、L1 和 Chromium 回归。按改动补测对应的专项和历史问题页。分别记录离线样本、原站和真机结果，标出跳过项和首个失败环节。
2. **检查已有证据**。核对候选包版本、SHA-256、对应代码和 L2 实采评分的题库、翻译模块指纹、模型、保留量。只查已有结论时读取 `test-results/extension-check/gate.md` 和 `gate.json`。无参数重跑放行命令会覆盖上次结论。未获明确授权不调用付费 API，不用演练分数补齐缺项。
3. **发布前验收**直接运行包含离线检查的 `npm run extension:release`，避免重复执行。按[执行放行检查](extension-translation-evaluation.md#执行放行检查)传入可复用的原始评分文件对，核对本轮 ZIP。正式评分缺失时保留「待补证据」，已知硬性失败优先判「不放行」。
4. **汇报**时先说本轮测了什么、通过多少、哪些未测或阻塞，再给出版本结论和依据。失败时附用例编号或失败阶段、报告路径及下一步。缺当前候选或有效评分时，即使离线全过，也不能报「可放行」。

## 运行顺序

在仓库根目录使用 Node.js 24。首次安装依赖和浏览器需要联网，已有环境可直接运行最后一条命令。Linux 新机器可将浏览器安装命令替换为 `npx playwright install --with-deps chromium`。

```sh
npm ci
npx playwright install chromium
export CHROMIUM_PATH="$(node -p "require('@playwright/test').chromium.executablePath()")"
npm run test:extension:check
```

[检查脚本](../extension/scripts/check.mjs) 优先使用 `CHROMIUM_PATH`，其次为 `/usr/bin/chromium` 和 Playwright 安装的 Chromium。检查使用固定样本和模拟响应，不需要数据库、个人 Key 或登录 X。

1. 运行插件类型检查、L1 固定题回放、单元测试、L2 盲评页自测、论坛词卡与短语对齐回放及实测工具的离线测试。
2. 在 Chromium 中检查页面、设置和弹窗，再构建 `extension/dist/`，加载产物中的脚本联调。模拟 Chrome 接口不能验证原生安装、权限提示、后台挂起或升级。
3. 查看 `test-results/extension-check/summary.md`、本轮退出码和失败阶段日志。失败会停止后续步骤，跳过、阻塞或未执行的项目另记。浏览器联调的检查范围见 `test-results/extension/summary.json`。
4. 需要发布包时运行 `npm run extension:release`。它重跑上述检查，生成素材、打包本轮构建并校验。以本次成功运行产生的 `extension/release/v<版本>/checks.json` 和 SHA-256 为准，避免误用遗留 ZIP。商店提审和真机验收见[发布说明](extension-release.md)。
5. 提审前用 `npm run extension:gate` 传入盲号分配表和评分文件，按[版本放行条件](extension-translation-evaluation.md#版本放行条件)核对结论。只有这个命令的退出码 0 表示翻译质量放行。CI 中的盲评页自测只检查工具功能。

[GitHub Actions](../.github/workflows/extension-regression.yml) 按文件路径触发同一套离线检查，也可手动触发。仅改文档的 PR 可能没有该检查，推送到 `daily-content` 不触发。离线任务尝试将回归摘要和 L1 精简摘要作为构件保留 7 天。归档失败不改变测试结果，排查时先看运行页面。截图、原站存档和实测数据留在本机。选配的默认分支通知与检查结果分开查看。

## 专项检查

下表的标记与[主流程用例](extension-core-regression.md)末列一致。每项只覆盖对应的自动断言，手工清单中的「真机」「原站」需分别记录。

| 标记 | 命令 | 核对内容 |
| --- | --- | --- |
| 单元 | `npm run test:extension:unit` | 译文、密度、语法、引用、链接保护、补译和重复请求。开发时可用 `npm run test:extension:watch` |
| AI 回放 | `npm run test:extension:unit -- tests/extension-translation-quality.test.ts tests/extension-ai-citations.test.ts tests/extension-middle-chunks.test.ts tests/extension-density.test.ts` | R07、R09、R14、R15 的相关断言。固定响应覆盖三种语言方向、原句引用和异常分批 |
| 页面 | `npm run test:extension:pages` | X 长文、新闻控件、链接、DOM、站点及论坛样本 |
| DOM | `npm run test:extension:dom` | 选区、长文、重试、德语、恢复原文与安全边界 |
| 站点 | `npm run test:extension:sites` | 本地重建的英德网页结构。检查取舍、顺序及交互 |
| 论坛 | `npm run test:extension:forums -- --strict` | Python 论坛和 Hacker News 等固定样本。严格模式按正确预期验收，不豁免历史错误 |
| 论坛词卡 | `node --import tsx --test extension/tests/forum-draft-quality.ts` | 检查原句编号、短语替换范围和候选顺序。整句占用一个短语、重复谓语都应失败 |
| UI | `npm run test:extension:ui` | 弹窗、主题、授权拒绝、服务选择与会话 Key |
| 包 | `npm run extension:dev && npm run test:extension` | 重建开发产物，再检查脚本间的翻译、词卡、缓存、JSON、权限及失败恢复 |
| 存档 | `npm run test:extension:check -- --require-snapshots` | 要求三份本地存档齐全。打包时可用 `npm run extension:release -- --require-snapshots` |

### 样本和存档

[网页清单](../extension/tests/fixtures/reading-pages.json) 提供复现网址、样本来源和校验值。自写的 73 块 X 长文和 84 段讨论页可在干净仓库运行。三份可选存档放在 `.local/reading-pages/`，不提交 Git。默认缺失会跳过对应的额外用例，已有文件哈希不匹配会失败。检查脚本不会下载存档。

| 资料 | 额外覆盖 |
| --- | --- |
| `addyosmani-2117512471930167377.json` | 公开文字结合格式数据重建 Addy 文章，共 73 块、21 个链接，不含登录态 DOM |
| `general--x.com-article-2026-02-13.html` | 独立 X 文章，102 块中含 89 段正文，用于对照布局变体 |
| `github-betterdisplay-5632.html` | 清理后的 BetterDisplay 讨论页，84 块、12,938 字符。截图重建的紧凑样本为 12,955 字符 |

检查其他 X 快照时可单独设置 `WORDWEAVE_X_SNAPSHOT` 后运行 `npm run test:extension:article`。统一检查入口会忽略此覆盖，保证原有样本仍运行。

## 从用户反馈到可验证的修复

1. **留样。** 记录版本、浏览器、入口、语言和触发步骤。保留必要的标签、角色、可见性和父子关系，用自写内容重建最小页面。去掉账号、密钥、Cookie、私人正文和敏感网址参数。
2. **复现。** 对同一篇文章每次只改一个因素，先观察修复前如何失败。在[站点样例](../extension/tests/fixtures/reading-sites.mjs)中预先给应译块标注 `data-read`，保留至少一个应排除的节点。不要用待测提取器的输出生成预期值。
3. **定位。** 依次比较预期正文、实际请求、已验证结果和最终 DOM 的 ID、内容及顺序。正文总数一致时也要检查重复、错位或被评论替代的段落。
4. **回归。** 改一条过滤规则，至少写一对测试，分别验证目标控件已排除、原本可读的正文仍完整。复测原站对应样例，再覆盖其他共用该规则的页面。
5. **留证。** 将脱敏样本和断言随修复保留。[插件问题单](../.github/ISSUE_TEMPLATE/extension-regression.yml)记录预期、实际、影响、首次失败、修复提交、复测命令和未验证范围。正文与词卡分别验收，见[论坛复现](extension-prelaunch-bugs.md)及[嵌词问题](extension-term-alignment.md)。

### 快速定位失败

| 现象 | 优先检查 |
| --- | --- |
| 正文可见，尚未发起任务 | 核对阅读器归属、可见性、过滤前后数量、已有译文和选区。稳定的误过滤无法靠等待消除 |
| 已发出请求，正文缺段 | 先判断是否仍在阅读窗口之外。若应已翻译，检查分批 ID、回包顺序、拒绝状态和保护标记 |
| 回包完整，页面缺译文 | 排查原节点替换、译文插入位置和可见性。标题也有 ID，例如 `b36` 是第 37 块，未必是第 37 段正文 |
| 词卡能点开，释义不对 | 核对原文表达、词元标题、释义范围和完整原句。还原底稿后再读混排，检查是否重复了谓语 |
| 重试或重看再次计费 | 核对失败段 ID、缓存命中、服务商与模型是否切换。区分翻译失败和仅本地写入失败 |

### 面试复盘示例 · 为什么 X 长文整篇消失

修复 CNBC 新闻中的股票按钮时，1.0.1 的提交 `c877e2e` 把 `[role=button]` 加入公共排除列表。X 某些布局用可点击容器包住只读文章，`closest()` 向上查找时把整篇正文都排除了。离线复现中没有发起翻译请求，问题发生在提取阶段。

历史对照实验只改变同一篇独立 X 存档的布局。1.0.0 在普通和可点击外层下都读出 102 块，1.0.1 在可点击外层下读出 0 块，单独撤掉该限制恢复到 102 块。1.2.2 又出现普通分组被当作操作栏、阅读器与正文同级时漏读的回归。这个实验确认了代码问题，仍需登录态复测才能确定[用户所见 Addy 页面](https://x.com/addyosmani/status/2117512471930167377?s=46)当时的具体布局。

[提取器](../extension/src/extract.ts) 用 `belongsToReader()` 判断文章归属，用 `outsideArticle()` 区分正文外层和实际控件。评审时可问一句，新增排除条件会跳过控件本身，还是它包住的全部内容？[浏览器用例](../extension/tests/x-article.mjs) 比较加上可点击外层前后的六个块，另对照独立存档的固定正文，防止提取器和检查器共享错误判断。历史故障注入曾只隐藏 `b36`，面板依然显示 64/64，逐块可见性断言能发现漏译。

## 关键断言

数字仅适用于各自的固定样本。站点更新后，按实际可见的首、中、末段和应排除项判读。

| 场景 | 验收重点 | 复现文件 |
| --- | --- | --- |
| X 长文 | 73 块含 9 个标题、64 段正文、21 个链接。仅破坏 `b38` 的闭标，只补该段一次。总请求数允许随阅读窗口分割变化 | [打包长文联调](../extension/tests/x-openai-article.mjs) |
| X 动态更新 | 仅改样式或删译文节点时恢复已有译文。改正文或链接目标则只更新该段。虚拟行卸载后暂停，不拿回复充当正文 | [行内更新](../extension/tests/x-inline-updates.mjs)、[虚拟列表](../extension/tests/x-virtual-row.mjs) |
| 长文 | 停留不跑全文、回看不重发、还原即暂停。紧凑讨论页的 80 + 4 分批中第二批失败只补 4 段。切换服务后旧任务不自动发往新地址 | [阅读位置](../extension/tests/reading-position.mjs)、[长网页](../extension/tests/long-web.mjs) |
| 页面控件 | CNBC 股票按钮周围的正文不断开，原点击事件仍有效。Google Sheets 仅验菜单与编辑框不外发，画布单元格暂不支持 | [控件](../extension/tests/inline-widgets.mjs)、[页面 DOM](../extension/tests/dom.mjs) |
| 公开网页 | BBC 图片两侧、Wikipedia 脚注、MDN 行内代码、拜仁新闻卡片、BILD 重载、ZDFheute 推荐区、ZDF 展开的 Details、Instagram 作者配文逐一核对 | [站点回放](../extension/tests/reading-sites.mjs) |
| 异常分批 | 首尾已通过时保留结果。中间批缺行或错序至多自动重试一次，明确拒绝时不重发。仍有错误不得宣告整篇完成 | [中间批次](../tests/extension-middle-chunks.test.ts) |
| 链接与代码 | 三个方向均测缺失、反转、交叉及伪造链接。按原 ID 合并受损段并再验整批，保留原文链接可点，代码和目标地址不外发 | [AI 补译](../tests/extension-draft-links.test.ts)、[免费翻译](../tests/extension-linked-prose.test.ts) |
| 原句与词卡 | 句号后紧跟链接、括号、重复词组或变格时，用对应段落的完整原句。只有可靠匹配才本地补词，不能额外请求模型 | [引用](../tests/extension-ai-citations.test.ts)、[对齐](../tests/extension-draft-alignment.test.ts)、[补词](../tests/extension-draft-supplement.test.ts) |
| 请求与存储 | 普通段落不重复传正文，保留格式需要的遮罩。纯代码零请求，仅缓存写入失败时重试不调用模型。部分失败及同会话后台重启后已显示的词卡仍可收藏 | [请求开销](../tests/extension-draft-cost.test.ts)、[后台](../tests/extension-worker.test.ts)、[联调](../extension/tests/smoke.mjs) |

改公共逻辑时同时核对网页导入与插件，特别是[分句](../src/lib/translation-source.ts)、[请求组装](../src/lib/draft-request.ts)、[底稿](../src/lib/learning-draft.ts)和[局部恢复](../src/lib/draft-recovery.ts)。新语言在[方向清单](../extension/src/languages.ts)登记，补齐词形和语法样本，复用[各服务商](../extension/src/providers.ts)的链接、重试和安全检查。比较成本时固定输入、密度、服务商和模型，记录批数、重试段数和请求长度。实际费用以服务商用量和账单为准。

## 原站、真机和真实服务

- 在 Chrome 核实安装、站点授权、关闭弹窗、重启和同 ID 升级。原站按 [S01–S09](extension-core-regression.md#历史问题页) 检查。登录、地区、遮罩或付费限制导致正文不可见时，注明阻塞。需要登录时由账号持有者自行登录。
- `npm run test:extension:forums:live` 联网匿名访问两篇论坛原文，仅核对已加载正文，不调用翻译服务。退出码 0 表示抽查通过，1 表示发现问题，2 表示至少一页无法核实。
- [真实翻译检查](../extension/tests/live-translation.mjs) 每次只选一家，用三段自写英译中样本检查顺序、代码、链接和词卡。命令会外发样本，AI 可能计费，CI 和发布流程均不自动运行。脚本只从进程环境取凭据，不读取插件存储或项目的 `.env`。切勿将密钥、原始请求或服务返回写入仓库和报告。

| 任选一个命令 | 所需进程环境变量 | 含重试的请求上限 |
| --- | --- | ---: |
| `npm run test:extension:live -- google` | 无 | 6 |
| `npm run test:extension:live -- openai` | `OPENAI_API_KEY`、`OPENAI_MODEL` | 2 |
| `npm run test:extension:live -- deepseek` | `DEEPSEEK_API_KEY`、`DEEPSEEK_MODEL` | 2 |

`parallel` 统计保留原链接并另行显示译文的段落。底稿统计 `draft` 区分模型候选、实际选用和本地补词。词卡统计 `cards=null` 代表未验证，`zero-cards` 仅判此固定技术样例失败。人工复核先看否定、条件、数值和时间，再把嵌词换回释义对照底稿，最后读一遍混排和收藏后的标题。保留量只是选词目标。更多评测见 [L1 固定回放和 L2 双版本盲评](extension-translation-evaluation.md)。
