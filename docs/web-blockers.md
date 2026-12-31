# Web 每日阅读阻断清单

[当前交接](web-status.md) · [验收路线图](web-roadmap.md) · [回归规范](daily-testing.md) · [决策记录](web-decisions.md)

**范围**　2026-12-30 柏林。Web 每日阅读从周选到浏览器取稿，含重试、恢复、审批、健康检查与故障记录。仅盘点规则，没有调整阈值、生成、推送或部署。

**版本**　生产 main a484b48 按前夜 23:00、23:30 和当日 05:17 运行。本地 feat/web-daily-noon 的 4454bce 用 12:00 预制和 00:00、05:17 交付。草稿 PR #36 为 05e89e2，不能代表本地实现。

**统计**　155 组判断按最直接影响归类，合并同义分支和同类字段。主线适用 124 组，其中 51 组单篇、22 组作业、6 组交付。其他涉及周选、候选过滤、状态、扩围、提示与阅读。不要把行数当作同时执行的门槛、故障数或严重级别。

**版本标记**　共用取主线代码作锚点，必要时补本地行号。V7 用于主线和本地默认预制。本地 V9 指两个显式协议，局部仅指 review-v9-scoped-v1。review-v9 遇到 scope-only 只输出范围。本地工作流没有默认切到 V9。

**实际缺刊**　12 月 30 日两篇均耗尽两轮修订，首轮累计 27 次尝试，后两次运行新增均为零。最终评分分别为 4/3/4 和 4/4/3，另有 1 条和 2 条意见。确认低分与修订耗尽，逐条原文未知。即使只清空意见，这两份分数仍过不了。

**内容审核**　R03–R05 要求批准、三项各至少 4 分且零问题。指令要求只报实质错误，回包没有严重度字段，程序无法区分误入的问题和建议。V7 无档位可波及三档，无段号可扩大到正文。

**故障范围**　J18 通过错误消息子串决定是否停止后续生成。J09 恢复预检在逐篇处理前检查整本账。本地 P07 对缺审批可跳过，对损坏审批会抛错并阻止整批写入。三者需要分别验证隔离性。

**交付判断**　0/2 保留旧版。1/2 允许交付，仍报部分，追加中与最终缺篇分开。2/2 还要核对日期、清单、摘要、三档、终稿审批和页面。健康工作流只做部分检查。

**边界实测**　对 12 月 25 日公开版副本离线执行 58 项对照，主线 27、本地 31。实测的是函数和模拟输入，未执行完整工作流、真实 API 或生产写入。通过表示判断与代码一致，包含预期拒绝和已复现缺陷。

**优先评审建议**　先评审 J18、J09、P07 的故障隔离，再评审 R04–R07 的评分与范围以及 V05 的证据要求。区分有证据的实质错误、可确定修复的格式错误和纯建议。保留许可、事实、来源、终审绑定、预算与不可变性约束。建议尚未生效。

证据见 [首跑](https://github.com/Logic-syd/wordweave/actions/runs/52661666004)、[重试](https://github.com/Logic-syd/wordweave/actions/runs/52666682420)、[兜底](https://github.com/Logic-syd/wordweave/actions/runs/52744044753) 与[公开快照](https://github.com/Logic-syd/wordweave/tree/1387dde71ae5de71c983b82bb7665607cc87fe39)。本地行号固定到 `4454bce3d01d71b09e1fd2119a6a8d6ac647b28e`，可用 `git show 4454bce:脚本路径` 查看。主线按工作流源代码判定，未核实 Netlify 部署和私有配置。

## 停机原因速查

下表覆盖两版 daily-replay.ts 的 Stop 枚举。主线 7 种，本地共 13 种。其他异常可直接抛错，不会全部转成停机码。

| 原因 | 代码中定义 | 清单 |
|---|---|---|
| `unchanged` | 主线及本地 | F09 |
| `cycle` | 主线及本地 | F02 |
| `repeated-issue` | 主线及本地 | R15、V14 |
| `repair-limit` | 主线及本地 | F03 |
| `source-copy` | 主线及本地 | Q14 |
| `validation-limit` | 主线及本地 | F01 |
| `ambiguous-card` | 主线及本地 | R09 |
| `needs-candidates` | 本地新增 | T13 |
| `unconfirmed-request` | 本地新增 | V16 |
| `source-review` | 本地新增 | V04 |
| `needs-evidence` | 本地新增 | V05、V06 |
| `scope-only` | 本地新增 | V07 |
| `retention` | 本地新增 | V15 |

## 离线边界对照

| 次数 | 验证点 | 实际结果 |
|---|---|---|
| 主线及本地各 8 项 | 完整原版、仅 1 号、仅 2 号 | 均可通过成品检查。零篇、重复 ID、重复原文、追加时更改旧稿、缺一档均拒绝。 |
| 主线及本地各 6 项 | 批准、三项分数和意见 | 全 4 分且批准无问题通过。三项各自降到 3.99、取消批准、单独加入模拟措辞建议，分别拒绝。该建议为人为构造，不能推断线上退稿内容。 |
| 主线及本地各 5 项 | 卡片与比例边界 | 单档保留 6 卡通过，5 卡失败。比例函数 100/130/169 通过，100/129/169 失败，120/170/399 通过。 |
| 主线及本地各 2 项 | V7 定位 | 无档位的意见命中三档。无段号返回未指定范围，未实测模型改了多少正文。 |
| 仅本地 4 项 | V9 路由 | 有明确引用的标题一致性问题仍为 needs-evidence。缺源为 source-review，可定位的标题流畅度为 scope-only，未知目标拒绝。 |
| 主线及本地各 3 项 | 停止函数 stopGeneration | Invalid paragraph. 返回继续。Invalid key in paragraph. 和 monkey 均返回停止，证明子串误判可能。并未证明生产事故使用了这两条报错。 |
| 主线及本地各 3 项 | 健康检查 hasReviewedVersions 与完整 validateDailyArticle | 分别移空词典、将高档替为中档、篡改一个引句。轻量函数均通过，完整校验均拒绝。未模拟网络与文件摘要检查。 |

## 版本验收与恢复判定

以下为文档约定，单列于 155 组运行判断之外，不会每天执行四篇新稿测试。

| 环节 | 约定 | 来源 |
|---|---|---|
| 事故回归 | 缺必测案例、跳过或失败，不能通过事故回归。普通 npm test 不核对事故清单。每个事故应有失败反例与正常对照。 | daily-testing.md §日常命令 |
| 离线验收 | test:daily:release 依次运行离线测试、类型检查和 lint。离线通过不能代替真实终审。 | daily-testing.md §内容与发布分开验收 |
| 同输入稳定性 | 先固定原文、预期、重复次数、预算和判据。现有路线图没有给出已统一生效的重复次数，不自设次数。 | web-roadmap.md §整改步骤 |
| 全新稿验收 | 固定技术与通识各两篇，4/4 三档通过终审和独立语义复核，无人工换样。历史稿不能算新稿。 | web-roadmap.md §整改步骤 |
| 发布授权 | 真实付费测试要有授权和费用上限。合并与上线另需授权，不能以离线通过替代。 | daily-testing.md §内容与发布分开验收 |
| 单期恢复 | 按真实目标日读回两篇、三档、审批、SHA-256、实际运行和阅读页。单篇、旧版、历史补稿、数据未知均不足。 | web-roadmap.md §近期目标与验收 |
| 自动与持续恢复 | 自动触发、交付与独立读回才计自动恢复，人工补发只证明该期。连续 7 期均在柏林 07:00 前自动读回两篇才计稳定，缺一期中断。 | web-roadmap.md §近期目标与验收 |

## 运行条件索引

候选表示筛掉一页或一个词卡建议。单篇指正常逐篇路径，恢复时的异常另看 J09。扩围指修订范围增加。作业可能中断后续篇，交付阻止本次写出，状态只判断是否齐备或确认故障。提示包括可回退与主动跳过。历史原创、独立插件、已撤出的实验以及未接入每日任务的工具不计。

- [周选与供稿](#周选与供稿)　21 组
- [日程与锁稿](#日程与锁稿)　11 组
- [启动、预算与恢复](#启动、预算与恢复)　22 组
- [翻译与三档成稿](#翻译与三档成稿)　19 组
- [成品结构与正文](#成品结构与正文)　15 组
- [独立审校与 V7 修订](#独立审校与-v7-修订)　18 组
- [本地结构化审校与局部补丁](#本地结构化审校与局部补丁)　16 组
- [回放与停机](#回放与停机)　9 组
- [合刊与公开写入](#合刊与公开写入)　11 组
- [监测、故障记录与阅读页](#监测、故障记录与阅读页)　13 组

## 周选与供稿

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| W01 | 共用 | 周选 | 周三柏林 10:17 未触发、非 main、并发等待、作业超过 20 分钟 | 本轮无新增或中断 | 已有库存不回退，另核触发记录 | [主 .github/workflows/weekly-reading.yml:3-19](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L3-L19) |
| W02 | 共用 | 周选 | 检出、Node/Python、依赖、抽取或队列离线测试失败 | 不到选稿步骤 | 恢复环境或修复测试后才可继续 | [主 .github/workflows/weekly-reading.yml:20-41](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L20-L41) |
| W03 | 共用 | 周选 | 首次启用时网站能力文件不可达或 licensedReading ≠ 1 | 禁止切到授权稿 | 已有 sources/index.json 跳过此检查 | [主 .github/workflows/weekly-reading.yml:42-48](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L42-L48) |
| W04 | 共用 | 周选 | 缺选稿凭证，采集子进程非零，模型调用失败 | 本轮不能正常补库 | 抓取单页失败另计，保留原队列 | [主 .github/workflows/weekly-reading.yml:48-65](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L48-L65)<br>[主 scripts/weekly-reading.ts:125-132](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L125-L132) |
| W05 | 共用 | 候选 | 域名、路径、重定向、响应非 200、10 秒超时、超过 8 MiB、已用网址 | 跳过该页 | 每栏最多尝试 160 页、600 秒，耗尽后可能缺稿 | [主 scripts/weekly/collect.py:12-66](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/collect.py#L12-L66) |
| W06 | 共用 | 候选 | 技术页语言或规范网址、正文容器、唯一标题、署名、授权、节选边界不符，含外部版权或冲突许可 | 不入池 | 继续扫描 | [主 scripts/weekly/tech.py:63-74](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/tech.py#L63-L74)<br>[主 scripts/weekly/tech.py:198-228](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/tech.py#L198-L228) |
| W07 | 共用 | 候选 | 技术页含独立代码或嵌入媒体、图表合计超过 7、旧产品模式或无可抽正文 | 不入池 | 行内标识符、少量装饰图可保留 | [主 scripts/weekly/tech.py:229-243](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/tech.py#L229-L243) |
| W08 | 共用 | 候选 | 通识页不符合英文规范链接、唯一文章与标题、作者和许可元数据，含外部版权 | 不入池 | 继续扫描 | [主 scripts/weekly/owid.py:115-185](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/owid.py#L115-L185) |
| W09 | 共用 | 候选 | 通识正文为空、剔除段落超过 1/5 或依赖图表段落超过 1/4 | 不入池 | 先剔除引用和媒体依赖段落 | [主 scripts/weekly/owid.py:187-217](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/owid.py#L187-L217) |
| W10 | 共用 | 候选 | 无 CC BY 4.0 正向依据、网址回传不符、原始正文不在 4000–200000 字符范围 | 无法进入节选 | 换下一候选 | [主 scripts/weekly/collect.py:56-66](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly/collect.py#L56-L66)<br>[主 scripts/weekly-reading.ts:35-102](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L35-L102) |
| W11 | 共用 | 候选 | 截到章节或字数上限后不满足稿源约束、残缺让步分句或依赖未附图表的讲解 | 节选作废 | 按完整块截取，约 1050 词后优先章节边界 | [主 scripts/weekly-reading.ts:51-102](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L51-L102)<br>[主 scripts/weekly-reading.ts:218-245](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L218-L245) |
| W12 | 共用 | 候选 | 以冒号或省略号结尾、悬空脚注或图表指代命中预检 | 即使仅是疑点也跳过新候选 | 记录待复核，不追溯冻结稿 | [主 scripts/weekly-preflight.ts:25-47](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-preflight.ts#L25-L47)<br>[主 scripts/weekly-reading.ts:224-242](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L224-L242) |
| W13 | 共用 | 候选 | 网址、规范化标题、归一空白与大小写后的正文摘要任一重复 | 不重复入选 | 不检测同一稿内近似重复段落 | [主 scripts/weekly-preflight.ts:3-23](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-preflight.ts#L3-L23)<br>[主 scripts/weekly-reading.ts:237-244](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L237-L244) |
| W14 | 共用 | 周选 | 历史日程缺栏、重复、未来稿源无效，储备重复或本周储备无效 | 停止整轮选稿 | 需先核实历史与锁稿，不能覆盖 | [主 scripts/weekly-reading.ts:170-205](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L170-L205) |
| W15 | 共用 | 周选 | 两栏较小候选池不足首次所需对数、续排不足 1 对，或单补储备不足 2 对 | 跳过编辑调用 | 按首启失败或续排短缺处理 | [主 scripts/weekly-reading.ts:248-268](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L248-L268) |
| W16 | 共用 | 周选 | 编辑 JSON、每栏最多 10 项、编号格式与栏位、候选归属、唯一性、请求数量上限或理由 1–150 字不合规 | 拒绝无效选择 | 允许少选，按实际可配对数排期 | [主 scripts/weekly-editor.ts:11-23](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-editor.ts#L11-L23)<br>[主 scripts/weekly-editor.ts:52-95](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-editor.ts#L52-L95)<br>[主 scripts/weekly-reading.ts:263-271](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L263-L271) |
| W17 | 共用 | 周选 | 首次不足 8 对，或连续覆盖低于 8 减已过天数 | 首启失败 | 已排及已发布日期不可占用 | [主 scripts/weekly-reading.ts:207-215](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L207-L215)<br>[主 scripts/weekly-reading.ts:269-297](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L269-L297) |
| W18 | 共用 | 状态 | 续排未补齐 8 对或缺两对储备 | 周选退出 2，需另查当日库存 | 可先推有效增量，储备不自动补当日空位 | [主 scripts/weekly-reading.ts:301-345](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L301-L345)<br>[主 .github/workflows/weekly-reading.yml:54-65](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L54-L65) |
| W19 | 共用 | 周选 | 排期文件已存在、写入或 Git 提交推送失败 | 新增稿源可能未到远端 | 以远端锁稿为准，不覆盖旧稿 | [主 scripts/weekly-reading.ts:289-318](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L289-L318)<br>[主 .github/workflows/weekly-reading.yml:56-65](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L56-L65) |
| W20 | 共用 | 提示 | 可选的每周 Astra 文风采样或示例缓存步骤失败 | 不能撤销选稿或单独否决当日稿 | 无例文也能工作 | [主 .github/workflows/weekly-reading.yml:67-84](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/weekly-reading.yml#L67-L84)<br>[主 .github/workflows/daily-reading.yml:112-120](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L112-L120)<br>[主 scripts/astra-samples.ts:23-32](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/astra-samples.ts#L23-L32)<br>[主 scripts/astra-style.ts:153-178](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/astra-style.ts#L153-L178) |
| W21 | 共用 | 候选 | 排序回绑时稿件已变化、重复或错栏 | 该位置不能锁稿 | 同次周选优先用本栏候补补位，无法填平则只保留连续前缀 | [主 scripts/weekly-preflight.ts:49-82](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-preflight.ts#L49-L82)<br>[主 scripts/weekly-reading.ts:257-271](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/weekly-reading.ts#L257-L271) |

## 日程与锁稿

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| S01 | 主线 | 作业 | 前夜 23:00、23:30、当日 05:17 漏触发、排队、被取消，或 30 分钟超时 | 相应轮次没有完成 | 后续轮次复用同日成果和额度，不保证准时 | [主 .github/workflows/daily-reading.yml:10-22](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L10-L22)<br>[主 .github/workflows/daily-reading.yml:47-57](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L47-L57) |
| S02 | 本地 | 作业 | 非 main、预制或发布作业未触发、取消、超时 | 12:00 预制和 00:00、05:17 发布分开，分别限 30、10 分钟 | 发布阶段不能重新翻译或审校 | `本 .github/workflows/daily-reading.yml:12-21`<br>`本 .github/workflows/daily-reading.yml:50-74`<br>`本 .github/workflows/daily-reading.yml:172-196` |
| S03 | 共用 | 作业 | 显式日期非法或取时失败，排队跨日导致归属错误 | 作业退出或查错期 | 核对柏林日期和触发记录。主线夜班按执行时钟，23 点起指向次日。本地按创建时间和任务类型 | [主 scripts/daily-schedule.mjs:17-60](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-schedule.mjs#L17-L60)<br>`本 scripts/daily-schedule.mjs:17-80` |
| S04 | 本地 | 作业 | 手动预制未给日期、查不到运行创建时间，或预制与发布混用 | 拒绝启动对应路径 | 准备和发布分别执行 | `本 .github/workflows/daily-reading.yml:80-98`<br>`本 scripts/prepare-daily.ts:367-375` |
| S05 | 共用 | 作业 | 检出代码或内容分支、安装依赖、启动环境失败 | 不能正常读写或生成 | 先核实远端，不能据此判定漏触发 | [主 .github/workflows/daily-reading.yml:65-110](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L65-L110) |
| S06 | 共用 | 提示 | 选择 check_only | 仅检查模型访问，不生成、不发布 | 不计为一次出刊 | [主 .github/workflows/daily-reading.yml:28-32](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L28-L32)<br>[主 .github/workflows/daily-reading.yml:87-126](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L87-L126) |
| S07 | 共用 | 单篇 | 2026-12-25 起未启用正确队列、计划缺日期或缺对应栏、文件不可读或日期不符 | 对应槽位无可用稿，同一文件损坏可影响两篇 | 分栏读取，不借明日稿、不回退付费原创 | [主 scripts/daily-queue.ts:55-102](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-queue.ts#L55-L102) |
| S08 | 共用 | 单篇 | 标题 1–160、作者 1–500、许可或 HTTPS 地址格式不符，技术与通识来源错栏 | 拒绝该稿 | 技术限 web.dev 和 opensource.guide，通识限 OWID | [主 src/lib/daily-publication.ts:44-55](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L44-L55)<br>[主 scripts/daily-queue.ts:14-41](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-queue.ts#L14-L41) |
| S09 | 共用 | 单篇 | 署名与正文合算 SHA-256 不符、已冻结稿源变化 | 拒绝新稿或结束恢复检查 | 只能复用原来源，检查点冲突可能波及整轮 | [主 scripts/daily-queue.ts:33-43](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-queue.ts#L33-L43)<br>[主 scripts/daily-checkpoints.ts:38-108](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-checkpoints.ts#L38-L108)<br>[主 scripts/prepare-daily.ts:171-190](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L171-L190) |
| S10 | 共用 | 单篇 | 锁稿正文不在 4000–20000 字符、1000–1700 英文正文词、8–55 块内 | 拒绝该稿 | 与最终成品范围不同，1200–1500 是目标 | [主 scripts/daily-source.ts:4-24](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-source.ts#L4-L24)<br>[主 scripts/daily-queue.ts:15-19](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-queue.ts#L15-L19) |
| S11 | 共用 | 单篇 | 原文有汉字、外链、图片、HTML、禁用标记、非标题/段落/列表，或单块超过 3000 字符 | 拒绝该稿 | 新候选先过滤，日程已锁则无自动换稿 | [主 scripts/daily-source.ts:19-33](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-source.ts#L19-L33)<br>[主 scripts/daily-queue.ts:42-53](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-queue.ts#L42-L53) |

## 启动、预算与恢复

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| J01 | 共用 | 作业 | 无有效 run ID、attempt、缓存键与账本存在性或日期前缀不符 | 拒绝新开或恢复 | 须证明缓存归属 | [主 scripts/daily-start.ts:161-181](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-start.ts#L161-L181)<br>`本 scripts/daily-start.ts:171-191` |
| J02 | 共用 | 作业 | 已有部分成品、同次重跑、历史日期或申请恢复额度，却没有原账本 | 禁止新建预算 | 仅确认首次启动可建账，已完整成品可短路 | [主 scripts/daily-start.ts:174-182](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-start.ts#L174-L182)<br>[主 scripts/prepare-daily.ts:391-407](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L391-L407) |
| J03 | 共用 | 作业 | Actions 历史或作业查询错误、缺页、缺当前记录、前轮仍在进行 | 无法证明可以新开预算 | 等状态明确、读取完整记录 | [主 scripts/daily-start.ts:58-134](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-start.ts#L58-L134)<br>[主 scripts/daily-start.ts:183-225](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-start.ts#L183-L225) |
| J04 | 共用 | 作业 | 前轮进入过预制却缺最新缓存、恢复旧缓存或缓存找不到来源 | 拒绝续跑 | 只允许核实跳过的前轮例外 | [主 scripts/daily-start.ts:226-241](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-start.ts#L226-L241)<br>`本 scripts/daily-start.ts:235-252` |
| J05 | 共用 | 作业 | 已有或残留 publisher.lock，目录创建、原子写入、持久化或缓存保存失败 | 当前或下一轮无法安全继续 | 查明持锁进程，保留原始账本 | [主 scripts/prepare-daily.ts:408-418](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L408-L418)<br>[主 scripts/daily-model.ts:143-160](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L143-L160)<br>[主 .github/workflows/daily-reading.yml:127-148](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L127-L148) |
| J06 | 共用 | 作业 | 账本缺失、不可读、JSON 或版本不符、日期/目录错误、校验和不符 | 不接受恢复 | 查原件和摘要，不能重新计费开跑 | [主 scripts/daily-journal.ts:21-116](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-journal.ts#L21-L116)<br>[主 scripts/inspect-daily.ts:166-177](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/inspect-daily.ts#L166-L177) |
| J07 | 共用 | 作业 | 请求与回执数或字符计数矛盾、重复回执 ID、未知阶段/键、来源缺失 | 整本校验失败 | 含另一篇的历史异常也可能影响本篇 | [主 scripts/inspect-daily.ts:39-68](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/inspect-daily.ts#L39-L68)<br>`本 scripts/inspect-daily.ts:39-115` |
| J08 | 共用 | 作业 | v1 未绑定、离线迁移件用于继续生成或发布 | 拒绝生产写入 | 迁移副本仅供取证，停滞状态可检查 | [主 scripts/prepare-daily.ts:419-445](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L419-L445)<br>[主 scripts/daily-model.ts:191-199](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L191-L199)<br>[主 scripts/daily-model.ts:326-339](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L326-L339)<br>`本 scripts/daily-release.ts:73-96` |
| J09 | 共用 | 作业 | 恢复时任一槽位回放抛错，含缓存内容不再符合当前校验 | 进入逐篇循环前已退出 | 普通 stalled 状态与抛错不同，后者会连带另一篇 | [主 scripts/prepare-daily.ts:419-451](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L419-L451)<br>[主 scripts/inspect-daily.ts:167-201](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/inspect-daily.ts#L167-L201)<br>`本 scripts/inspect-daily.ts:245-285` |
| J10 | 本地 | 作业 | 已有账本切换审校或修订协议、结构化审校未显式预制、混用旧新检查点 | 拒绝启动或回放 | 新建预制默认 shared-draft-v1，未指定 V9 仍走 V7 | `本 scripts/prepare-daily.ts:367-375`<br>`本 scripts/prepare-daily.ts:403-461`<br>`本 scripts/inspect-daily.ts:70-104`<br>`本 .github/workflows/daily-reading.yml:145-158` |
| J11 | 共用 | 作业 | 生成密钥、模型为空，选择 Astra，或端点不符合官方 HTTPS 主机、端口、路径及凭据限制 | 拒绝构建客户端 | Astra 仅走每周文风路径 | [主 scripts/daily-model.ts:56-106](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L56-L106) |
| J12 | 共用 | 作业 | 模型列表访问超时 15 秒、响应过大/无效、鉴权失败或模型不可见 | 生成前检查失败，即使已有文章也可能使作业报错 | 主线与本地预制检查，本地无模型发布不依赖此步 | [主 scripts/daily-model.ts:250-299](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L250-L299)<br>[主 .github/workflows/daily-reading.yml:92-120](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L92-L120) |
| J13 | 共用 | 作业 | 同一阅读日累计尝试已达 50、消息累计将超过 120 万字符或单次超过 16 万字符 | 下一请求不发，两篇共享限制 | 发送前记账，失败尝试也占额度，字符不同于 token | [主 scripts/daily-journal.ts:6-7](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-journal.ts#L6-L7)<br>[主 scripts/daily-model.ts:337-363](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L337-L363) |
| J14 | 共用 | 作业 | 手动恢复参数超出允许选项或已达恢复窗口上限 | 不能扩大调用窗口 | 仅显式手动选 1–3 次、累计 130/140/150 万字符，总请求仍不超 50 | [主 .github/workflows/daily-reading.yml:32-45](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L32-L45)<br>[主 scripts/daily-model.ts:123-142](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L123-L142) |
| J15 | 共用 | 作业 | 存盘前账本摘要变化，输出或账本包含凭据 | 防并发写、防泄漏，停止继续请求 | 核实存储与凭据安全，不保存泄漏内容 | [主 scripts/daily-model.ts:143-160](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L143-L160)<br>[主 scripts/daily-model.ts:441-447](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L441-L447) |
| J16 | 共用 | 单篇 | HTTP、限流、网络、120 秒超时、中止、响应体大于 2 MiB、拒答 | 当前调用失败，可升级到作业 | 是否重试取决于阶段和错误类型 | [主 scripts/daily-model.ts:372-415](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L372-L415)<br>[主 src/lib/model-errors.ts:35-141](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/model-errors.ts#L35-L141) |
| J17 | 共用 | 单篇 | 缺有效 choices、用量、模型或回执，非 stop、内容非 JSON 或不合阶段结构 | 无有效产物，截断回执不能当审批 | 可校验重试的阶段有上限，非重试错误可停止后续篇 | [主 scripts/daily-model.ts:411-486](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-model.ts#L411-L486)<br>[主 scripts/prepare-daily.ts:82-98](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L82-L98) |
| J18 | 共用 | 作业 | 生成信号中止、不可重试 ModelRequestError，或消息匹配 budget、journal、checkpoint、credential、key、auth、余额、鉴权、timeout、aborted、拒绝 等子串 | 直接退出逐篇循环，可能不尝试下一篇 | 已就绪稿保留。普通篇内异常会继续下一篇，子串误命中已离线复现 | [主 scripts/prepare-daily.ts:72-82](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L72-L82)<br>[主 scripts/prepare-daily.ts:617-630](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L617-L630)<br>`本 scripts/prepare-daily.ts:714-732` |
| J19 | 共用 | 作业 | 程序内总时限 24 分钟或外层作业超时 | 剩余生成没有执行保证 | 内层中止可留已保存结果，外层强停未必完成缓存与补交 | [主 scripts/prepare-daily.ts:379-388](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L379-L388)<br>[主 .github/workflows/daily-reading.yml:52-57](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L52-L57) |
| J20 | 共用 | 提示 | 已存在目标篇数且完整校验通过 | 准备逻辑返回，不产生新请求 | 不重复发稿，不能抵消此前工作流预检错误 | [主 scripts/prepare-daily.ts:389-400](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L389-L400)<br>`本 scripts/daily-release.ts:69-81` |
| J21 | 共用 | 提示 | 离线迁移摘要变化、目标日期不符、写入原取证或公开目录、目标已存在 | 禁止这次迁移，不影响原稿 | 要求独立新目录，只供核验 | [主 scripts/inspect-daily.ts:242-275](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/inspect-daily.ts#L242-L275) |
| J22 | 共用 | 作业 | 启动参数个数、目标篇数（仅 1 或 2）或发布模式非法，必要环境输入和日期缺失 | 对应命令无法执行 | 单独区分操作错误与文章质量 | [主 scripts/daily-start.ts:245-263](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-start.ts#L245-L263)<br>[主 scripts/prepare-daily.ts:667-686](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L667-L686)<br>`本 scripts/daily-release.ts:109-122` |

## 翻译与三档成稿

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| T01 | 主线 | 单篇 | 中档按 3200 或合并尾段 3600 字符分块，分块配置、原文、块序或缓存链不一致 | 不能复用底稿 | 低高档复用中档，底稿缺失影响三档 | [主 scripts/prepare-daily.ts:215-265](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L215-L265)<br>[主 scripts/daily-checkpoints.ts:142-203](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-checkpoints.ts#L142-L203) |
| T02 | 主线 | 单篇 | 模型段数、顺序或 ID 错，列表与标题布局还原失败 | 分块或润色失败 | 先尝试布局还原，翻译共享额外重试预算 1 次 | [主 scripts/daily-layout.ts:61-149](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-layout.ts#L61-L149)<br>[主 scripts/prepare-daily.ts:238-263](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L238-L263)<br>[主 src/lib/generation-engine.ts:315-343](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/generation-engine.ts#L315-L343) |
| T03 | 主线 | 单篇 | 拒译、拒答恢复耗尽或仍有未译段 | 保留原文的降级结果不能进入每日稿 | 日常命令设置并发 1、拒答额外调用 0 | [主 src/lib/generation-engine.ts:330-423](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/generation-engine.ts#L330-L423)<br>[主 scripts/prepare-daily.ts:251-264](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L251-L264)<br>[主 scripts/prepare-daily.ts:328-334](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L328-L334)<br>[主 scripts/prepare-daily.ts:667-686](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L667-L686) |
| T04 | 主线 | 单篇 | 翻译目标词条未定义、词卡原句对不上、短段表达过多或实质正文缺中文 | 翻译结果不被接受 | 技术翻译路径校验，无关德语校验不计 | [主 src/lib/generation-engine.ts:494-514](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/generation-engine.ts#L494-L514)<br>[主 src/lib/generation-engine.ts:623-685](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/generation-engine.ts#L623-L685) |
| T05 | 主线 | 单篇 | 原句引用索引、片段引用、例句编号无效或不能唯一定位 | 不能还原词卡与原文 | 先在本段定位，不能借别段 | [主 scripts/daily-citations.ts:37-91](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-citations.ts#L37-L91) |
| T06 | 主线 | 单篇 | 可用词卡不足 6，或润色引用不足 6 个不同 ID、用了未授权 ID | 对应档润色失败 | 允许用子集，未使用的候选可裁掉 | [主 scripts/daily-polish.ts:121-136](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-polish.ts#L121-L136)<br>[主 scripts/daily-polish.ts:218-242](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-polish.ts#L218-L242) |
| T07 | 主线 | 单篇 | 词形、词条、引句不匹配，定向纠正多出目标、回填后仍不成立，或正文英文少于 20 词 | 该档不能完成 | 局部纠正后复核，润色最多两轮尝试 | [主 scripts/daily-polish.ts:162-164](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-polish.ts#L162-L164)<br>[主 scripts/daily-polish.ts:261-372](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-polish.ts#L261-L372) |
| T08 | 主线 | 提示 | 润色后只剩词卡、复制原文或落在建议词数带外 | 满足严格对应条件可取较早片段或底稿 | 换回后仍需整体校验和审校，不保证自动恢复 | [主 scripts/daily-draft-choice.ts:6-65](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-draft-choice.ts#L6-L65) |
| T09 | 主线 | 单篇 | 人工精确编辑找不到 before、已经含 after 或编辑后内容失效 | 停止组稿，防错改 | 只适用配置命中的日期、篇、档、段 | [主 scripts/daily-candidate.ts:29-58](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-candidate.ts#L29-L58) |
| T10 | 本地 | 单篇 | 共享分块按 2400 字符规划，标题、1–60 段、每段至多 100 个候选的外层结构错误，段落缺失、重排、拒译或中文底稿无效 | 无法建立共享底稿 | 按块验证，已确认的块可复用 | `本 scripts/daily-shared.ts:14-46`<br>`本 scripts/daily-shared.ts:56-114`<br>`本 scripts/daily-plan.ts:49-89` |
| T11 | 本地 | 候选 | 候选字段非法、源句未知/跨段/长于 1200 字符、锚点不唯一或新增英文词数不为正 | 可被装配器过滤，不必整篇拒绝 | 剩余候选不足另算 | `本 scripts/daily-plan.ts:56-111`<br>`本 src/lib/learning-draft.ts:219-349` |
| T12 | 本地 | 单篇 | 装配后例句与引句或原文不符、表达不在引句中、有效候选超过 256 | 拒绝分块或重建 | 须先生成可核实的候选集合 | `本 scripts/daily-plan.ts:84-113` |
| T13 | 本地 | 单篇 | 无法找到嵌套三档，起始档不足 6 个概念或净增不足 20 英文词，或相邻增长不足 30% | needs-candidates，未到整篇审校 | 固定候选不自动请求补词，卡数目标不等于上限 | `本 scripts/daily-plan.ts:181-236`<br>`本 scripts/daily-replay.ts:289-306` |
| T14 | 本地 | 单篇 | 渲染源摘要、锚点、覆盖范围错误，实测词数与计划不符 | 成稿不能进入审校，回放抛错可扩大范围 | Q27 相邻英文缺空格已在本地处理，仍保留计数校验 | `本 scripts/daily-plan.ts:253-321` |
| T15 | 本地 | 单篇 | 共享分块回执缺失、乱序、有断层、混用旧翻译和共享底稿 | 不可拼接缓存 | 恢复检查抛错时可影响整轮 | `本 scripts/daily-shared.ts:121-179` |
| T16 | 主线 | 单篇 | 翻译回包标题不在 1–120、单块词条超过 24、临时 ID 空白或超过 512，段数不在 1–180 或片段不在 1–500 | 翻译回包不合法 | 先将合法的临时 ID 压缩，重复或引用未声明词条仍拒绝 | [主 scripts/daily-translation.ts:11-40](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-translation.ts#L11-L40)<br>[主 scripts/daily-translation.ts:48-73](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-translation.ts#L48-L73) |
| T17 | 本地 | 候选 | 英文表达字符或停用词不合、锚点/例译缺中文、占用保护标记、替换后无正文、语法/否定/数字/范围/词义冲突 | 过滤对应表达 | 按实际语言和上下文检查，未通过的候选不入规划 | `本 src/lib/learning-draft.ts:286-346`<br>`本 src/lib/term-alignment.ts:128-254` |
| T18 | 本地 | 候选 | 原稿已保留英文，源或目标区间重叠、词元重复、该段没有候选预算 | 不再嵌入该候选 | 按排序与位置挑其他候选 | `本 src/lib/learning-draft.ts:393-458` |
| T19 | 本地 | 提示 | V7 语义修订后卡片丢标且不足六张 | 仅在原词面、释义、例句、词形与位置唯一且不涉退稿意见时可本地恢复 | 受保护段、歧义或改义不恢复，仍执行六卡检查 | `本 scripts/daily-revision.ts:330-399` |

## 成品结构与正文

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| Q01 | 共用 | 单篇 | ID 格式、标题 1–120、主题 1–160、原文 1000–22000 字符或 1–4 条 HTTPS 参考链接不合规 | 成品结构拒绝 | 没有可跳过的必填字段 | [主 src/lib/daily-publication.ts:22-85](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L22-L85) |
| Q02 | 共用 | 单篇 | 来源、三档或审校回执缺失，供应商、模型、完成时间、1–50 个请求 ID 或 token 计数不合法 | 不能证明产物来源 | 授权稿来源用摘要，三档与审校仍须模型回执 | [主 src/lib/daily-publication.ts:25-45](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L25-L45)<br>[主 src/lib/daily-publication.ts:64-84](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L64-L84) |
| Q03 | 共用 | 单篇 | 授权稿缺署名、非授权稿带署名、首条参考与署名 URL 不同 | 拒绝文章 | 交付还要与周选原件比对 | [主 src/lib/daily-publication.ts:210-222](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L210-L222) |
| Q04 | 共用 | 单篇 | 成品原文不在 1000–1800 正文英文词或 8–60 块内 | 拒绝文章 | 此范围不放宽上游授权稿要求 | [主 src/lib/daily-publication.ts:222-230](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L222-L230) |
| Q05 | 共用 | 单篇 | 缺少 low、medium、high 任一档，或任一档结构不合法 | 整篇不可发布，没有两档版 | 一档出错影响同一篇全部档位 | [主 src/lib/daily-publication.ts:72-83](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L72-L83)<br>[主 src/lib/daily-publication.ts:230-245](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L230-L245) |
| Q06 | 共用 | 单篇 | 档标题 1–120、词卡最多 100、段数或每段片段数 1–500、文本与词卡字段长度、类型、词性、类别、语法字段不合 schema | 结果解析失败 | 模型输出阶段可触发有限重试 | [主 src/lib/schemas.ts:44-91](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/schemas.ts#L44-L91) |
| Q07 | 共用 | 单篇 | 词卡 ID 重复，段落数、顺序、ID、原文不对应，出现 refused 或空白段 | 拒绝该档 | 回填后仍需逐段一致 | [主 src/lib/daily-publication.ts:135-156](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L135-L156) |
| Q08 | 共用 | 单篇 | 字面块变动，保护内容丢失、重复、移位或用作词卡，产生 HTML、代码、链接、图片或块类型变化 | 还原或成品检查失败 | 先还原保护标记，成品再次检查字面量及次数 | [主 src/lib/markdown.ts:257-335](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/markdown.ts#L257-L335)<br>[主 src/lib/daily-publication.ts:155-174](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L155-L174) |
| Q09 | 共用 | 单篇 | 非标题非字面段原文去空白后连续至少 15 个英文字母，普通文本中无汉字 | 判定缺中文翻译 | 卡片释义中的汉字不能代替正文 | [主 src/lib/daily-publication.ts:172-189](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L172-L189) |
| Q10 | 共用 | 单篇 | 词卡引用不存在、引句不在本段原文、词面不在引句 | 拒绝该档 | 成品检查不等同于逐一核对所有释义和语义 | [主 src/lib/daily-publication.ts:189-201](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L189-L201) |
| Q11 | 共用 | 单篇 | 实际使用不同词卡不足 6，或存在未使用的已交付词卡 | 整篇不能通过 | 按不同 ID 计数，重复出现不增加数量 | [主 src/lib/daily-publication.ts:199-206](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L199-L206) |
| Q12 | 共用 | 单篇 | 中档英文词数小于低档 × 1.3，或高档小于中档 × 1.3 | 即使审校批准也不能出刊 | 只数正文、列表、引用，片段间加空格，标题不计 | [主 src/lib/daily-publication.ts:108-133](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L108-L133)<br>[主 src/lib/daily-publication.ts:229-241](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L229-L241)<br>[主 src/lib/daily-retention.ts:29-37](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-retention.ts#L29-L37) |
| Q13 | 共用 | 提示 | 低中高分别超出 30–90、110–230、250–550 英文词目标，或偏离 12/26/48 张卡的配置 | 单独偏离不构成最终成品否决 | 引导规划、选稿与密度修订。局部修订另有硬范围 | [主 src/lib/daily-retention.ts:1-37](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-retention.ts#L1-L37)<br>[主 scripts/daily-draft-choice.ts:42-65](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-draft-choice.ts#L42-L65)<br>`本 scripts/daily-plan.ts:198-225` |
| Q14 | 共用 | 单篇 | 完整复现原段且不少于 30 英文词，或至少 3 词并满足独立尾句追加模式 | source-copy，审校前或放行前停止 | 生成回放层检查，公开 schema 不单独复算 | [主 scripts/daily-overlap.ts:49-98](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-overlap.ts#L49-L98)<br>[主 scripts/daily-replay.ts:290-298](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L290-L298)<br>[主 scripts/daily-replay.ts:318-324](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L318-L324) |
| Q15 | 共用 | 提示 | 括号英文或较长尾部英文命中其他重复提示 | 作为审校线索，不直接判 source-copy | 若审校写进问题列表才影响批准 | [主 scripts/daily-overlap.ts:73-98](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-overlap.ts#L73-L98)<br>[主 scripts/daily-review.ts:91-103](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-review.ts#L91-L103) |

## 独立审校与 V7 修订

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| R01 | 共用 | 单篇 | 组审校请求时缺段、缺对应词卡，不能提供完整证据 | 无法进入有效审校 | 先恢复对应终稿与词卡 | [主 scripts/daily-review.ts:32-84](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-review.ts#L32-L84) |
| R02 | 共用 | 单篇 | 审校回包缺布尔结论、三项非 0–5 分、问题超过 12 条或单条超过 800，不合协议 | 回包无效，不能作结论 | 计入该阶段尝试，结构化版另有限制 | [主 src/lib/daily-publication.ts:33-41](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L33-L41)<br>`本 scripts/daily-review-scope.ts:35-86` |
| R03 | 共用 | 单篇 | approved 为 false | 不予批准，即使三项均高 | V7 可进入修订，V9 退稿必须附问题 | [主 scripts/daily-candidate.ts:60-69](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-candidate.ts#L60-L69)<br>[主 src/lib/daily-publication.ts:236-245](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L236-L245) |
| R04 | 共用 | 单篇 | 忠实度 fidelity、自然度 naturalness、学习价值 learningValue 任意一项低于 4 | 一项即可否决，不能以均分抵消 | 三项都等于 4 可以过分数线 | [主 src/lib/daily-publication.ts:236-245](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L236-L245)<br>[主 scripts/daily-candidate.ts:60-67](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-candidate.ts#L60-L67) |
| R05 | 共用 | 单篇 | issues 非空，哪怕只有一条措辞意见 | 没有严重度分流，不能直接批准 | 提示词约束审校员，程序不区分建议与错误。V9 自相矛盾的批准直接算无效 | [主 src/lib/daily-publication.ts:236-245](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L236-L245)<br>`本 scripts/daily-review-scope.ts:73-86` |
| R06 | V7 | 扩围 | 意见没写 low、medium 或 high，或低分且无具体意见 | 前者作用三档，后者可能三档泛化修订 | 命名档位只缩小该条意见，密度问题独立计算 | [主 scripts/daily-revision.ts:201-211](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L201-L211)<br>[主 scripts/daily-candidate.ts:68-101](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-candidate.ts#L68-L101) |
| R07 | V7 | 扩围 | 意见中有一条未带 pNNNN 段号 | 允许范围可扩大到正文，未必实际改全文 | 明确编号时按原段定位 | [主 scripts/daily-revision.ts:213-240](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L213-L240) |
| R08 | V7 | 单篇 | 意见指定不存在的段号或非可编辑段 | 拒绝错误定位 | 没有可靠定位不越权修改 | [主 scripts/daily-revision.ts:217-238](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L217-L238) |
| R09 | V7 | 单篇 | 词义修订定位歧义、词卡不存在或不能确定适用位置 | ambiguous-card 或校验异常 | 只有能唯一验证的情况才做本地词义修订 | [主 scripts/daily-card-sense.ts:20-45](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-card-sense.ts#L20-L45)<br>[主 scripts/daily-card-sense.ts:72-121](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-card-sense.ts#L72-L121)<br>[主 scripts/daily-replay.ts:373-394](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L373-L394) |
| R10 | V7 | 单篇 | 词卡补丁来源、父稿或旧值变化，重复、漏项、无关词卡、教学字段不完整或出现位置过期 | 拒绝词卡补丁 | 回填正文与词典后再审 | [主 scripts/daily-card-sense.ts:203-254](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-card-sense.ts#L203-L254) |
| R11 | V7 | 单篇 | 补丁段落不存在、重复、过滤后为空、触及禁止块、新增或重复词卡 ID | 拒绝该次修订 | 限定范围先过滤，仍需至少一个合法目标 | [主 scripts/daily-revision.ts:255-312](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L255-L312) |
| R12 | V7 | 单篇 | 正文补丁父稿、来源、旧值或范围不符，改动受保护内容、无关段落或共享词卡 | 不能复用或合并 | 重新核对精确范围，不能跨段扩大权限 | [主 scripts/daily-revision.ts:389-398](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L389-L398)<br>[主 scripts/daily-revision.ts:436-477](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L436-L477)<br>[主 scripts/daily-revision.ts:485-575](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L485-L575) |
| R13 | V7 | 单篇 | 合并后不满足语义修订至少 20 英文词，或密度修订的动态上下界 | 拒绝本轮结果 | 先试局部缩减。密度按邻档 1.3 和编辑上限计算，非统一目标区间 | [主 src/lib/daily-retention.ts:39-65](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-retention.ts#L39-L65)<br>[主 scripts/daily-revision.ts:350-385](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L350-L385) |
| R14 | V7 | 单篇 | 密度扩写超过 8 行、违反词卡、数字或英文扩写限制且回退后仍不合格、覆盖语义保护段、整档计数仍失败 | 该修订不能通过 | 能局部删减时先本地修复，不能覆盖已修语义 | [主 scripts/daily-density.ts:42-119](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-density.ts#L42-L119)<br>[主 scripts/daily-replay.ts:462-481](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L462-L481) |
| R15 | V7 | 单篇 | 同一意见规范化后再次出现，或无定位低分反复出现 | repeated-issue，停止继续同路修订 | 去空白、标点、大小写等后比较，不等于复核真实性 | [主 scripts/daily-replay.ts:87-100](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L87-L100)<br>[主 scripts/daily-replay.ts:325-332](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L325-L332) |
| R16 | V7 | 单篇 | 同一候选存在多份审校或同一父稿有多个修订协议，改稿后沿用旧审校 | 拒绝冲突结果 | 仅兼容指定历史 v4→v5 复核组合，不能选高分 | [主 scripts/daily-resume.ts:13-41](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-resume.ts#L13-L41)<br>[主 scripts/daily-replay.ts:300-307](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L300-L307)<br>[主 scripts/daily-replay.ts:395-406](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L395-L406) |
| R17 | V7 | 单篇 | 密度修订找不到可编辑的未保护段落 | 停止当前修订，不能覆盖保护段 | 保留已修内容，不能靠放开全文范围继续 | [主 scripts/daily-revision.ts:647-681](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-revision.ts#L647-L681) |
| R18 | 共用 | 提示 | 否定、条件、数值、因果、术语义项、流畅性、词卡教学字段和稿源上下文等语义检查 | 由独立审校反映到三项评分、批准和问题列表，非每项各有一个程序开关 | 指令要求仅列实质错误，允许普通英文不配卡、各档选卡不同 | [主 scripts/daily-review.ts:9-26](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-review.ts#L9-L26)<br>`本 scripts/daily-review.ts:9-29` |

## 本地结构化审校与局部补丁

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| V01 | 本地 V9 | 单篇 | 三档或段落不齐、词卡重复、缺失、未绑定、目标重复 | 无法建立可靠目标表 | 未生成可编辑目标的片段不能作为修订点 | `本 scripts/daily-review-scope.ts:150-229` |
| V02 | 本地 V9 | 单篇 | 回包多余字段、类别/目标/字段格式不合、理由为空或超长、引用重复、一致性缺引用、通过但低分或带问题、拒绝无问题 | 协议校验失败 | 可有限重试，不自动改成通过 | `本 scripts/daily-review-scope.ts:14-86` |
| V03 | 本地 V9 | 单篇 | 目标或引用不存在、引用自身、同目标同字段重复、词卡和正文修改范围重叠 | 整批审校结果无效 | 不接受互相冲突的部分结果 | `本 scripts/daily-review-scope.ts:237-285` |
| V04 | 本地 V9 | 单篇 | source_missing 或 source_question 指向稿源 | source-review，整篇暂停，优先于其他可修问题 | 不自动补写来源或换稿 | `本 scripts/daily-review-scope.ts:56-68`<br>`本 scripts/daily-review-scope.ts:250-296` |
| V05 | 本地 V9 | 单篇 | unresolved 或 consistency，即便一致性问题已有明确目标和引用 | needs-evidence，整篇暂停 | 等待证据，不能进入局部执行器 | `本 scripts/daily-review-scope.ts:253-296` |
| V06 | 本地 V9 | 单篇 | 命中小标题块、引用块、含保护内容的句子、整句仅为卡片、共享卡片或不可改字段 | needs-evidence，混合批次一并暂停 | 文章标题可单独改。卡片仅开放 meaning、explanation、exampleTranslation | `本 scripts/daily-review-scope.ts:209-236`<br>`本 scripts/daily-review-scope.ts:257-296` |
| V07 | 本地 V9 | 单篇 | 仅启用 review-v9，问题均能定位 | scope-only，给出范围即暂停 | 只有 review-v9-scoped-v1 会尝试补丁 | `本 scripts/daily-replay.ts:367-386`<br>`本 scripts/daily-replay.ts:427-432` |
| V08 | 本地 V9 | 单篇 | 审校目标日期、候选摘要、上下文、回执或顺序不符 | 拒绝读取该结论 | 回放只接受同一父稿的独立审校 | `本 scripts/daily-review-v9.ts:100-139`<br>`本 scripts/daily-replay.ts:339-361` |
| V09 | 本地局部 | 单篇 | 父稿过期、没有授权范围、任务无可写片段 | 不生成局部修订 | 词卡、间隔和参考片段不作为可写正文 | `本 scripts/daily-scoped-revision.ts:52-145` |
| V10 | 本地局部 | 单篇 | 补丁非 1–12 项、任务数量/顺序/目标/字段或片段数不符、某项无实质变化、空白、NUL、换行或禁用标记 | 整批补丁作废 | 单片段 1–50000 字符，每项 1–500 个值，保持原片段边界 | `本 scripts/daily-scoped-revision.ts:20-33`<br>`本 scripts/daily-scoped-revision.ts:168-192` |
| V11 | 本地局部 | 单篇 | 词卡与正文释义、英文例句、词形不一致，出现抄源，保护部分或授权外内容变化 | 拒绝整个合并稿 | 按指定范围重建并比较，不能只校验刚改的值 | `本 scripts/daily-scoped-revision.ts:192-235`<br>`本 scripts/daily-review-scope.ts:301-394` |
| V12 | 本地局部 | 单篇 | 合并后任一档校验或 30% 间隔不合格 | 局部修订也会被整体验收否决 | 补丁成功后还需新一轮独立审校 | `本 scripts/daily-scoped-revision.ts:232-246` |
| V13 | 本地局部 | 单篇 | 修订回执缺失、父稿/回执/摘要不一致、顺序非法 | 拒绝使用已存补丁 | 不复用其他版本的通过记录 | `本 scripts/daily-scoped-revision.ts:245-278`<br>`本 scripts/daily-replay.ts:382-416` |
| V14 | 本地局部 | 单篇 | 同一 kind、target、field 再次出现 | repeated-issue，停止修订 | 理由变化也不会自动开启新一轮 | `本 scripts/daily-replay.ts:368-381` |
| V15 | 本地 V9 | 单篇 | 有效批准后实测三档间距仍不足 | retention，暂停该篇 | 不退回 V7 密度修订 | `本 scripts/daily-replay.ts:427-438` |
| V16 | 本地局部 | 单篇 | 重启发现未确认的请求预留，或只有一次请求回执却无有效检查点 | unconfirmed-request，禁止盲目再扣费 | 同轮正常校验重试与重启不同。预留错绑直接抛错 | `本 scripts/daily-replay.ts:181-207` |

## 回放与停机

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| F01 | 共用 | 单篇 | 同一待审或待修阶段已记录两次回执仍无可用检查点 | validation-limit，不能靠重跑清零 | 本地另覆盖共享底稿和局部修订。回执次数与整篇修订轮数不同 | [主 scripts/daily-replay.ts:165-174](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L165-L174)<br>[主 scripts/prepare-daily.ts:541-565](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L541-L565)<br>`本 scripts/daily-replay.ts:187-208` |
| F02 | 共用 | 单篇 | 历轮三档的有效内容组合重复或命中已见修订 | cycle，停止循环 | 保留当前指纹与原审批边界 | [主 scripts/daily-replay.ts:284-292](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L284-L292)<br>[主 scripts/daily-replay.ts:423-429](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L423-L429)<br>`本 scripts/daily-replay.ts:331-338` |
| F03 | 共用 | 单篇 | 两轮修订用完仍未达到放行条件 | repair-limit，已到终止状态的原稿不会因下一班定时任务自动重置 | V7 和可执行局部修订适用，纯 V9 只给范围 | [主 scripts/daily-replay.ts:319-333](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L319-L333)<br>[主 scripts/prepare-daily.ts:506-519](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L506-L519)<br>`本 scripts/daily-replay.ts:368-381` |
| F04 | 共用 | 单篇 | 回执缺失、不完整、早于父稿，检查点断层、后续请求无法解释、已保存审批不对应最终候选 | 不能回放为合格稿 | 抛错发生在恢复预检时可影响整轮 | [主 scripts/daily-checkpoints.ts:117-135](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-checkpoints.ts#L117-L135)<br>[主 scripts/daily-checkpoints.ts:224-275](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-checkpoints.ts#L224-L275)<br>[主 scripts/daily-replay.ts:136-192](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L136-L192)<br>[主 scripts/daily-replay.ts:425-449](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L425-L449) |
| F05 | 共用 | 单篇 | 命中精确编辑指纹，但档位未知或原片段不等于登记旧值 | 拒绝应用该修正 | 未命中指纹直接保留原稿，不套用旧补丁 | [主 scripts/daily-editorial.ts:41-73](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-editorial.ts#L41-L73) |
| F06 | 共用 | 单篇 | 阶段执行结束没有写入预期检查点、出现非法修订状态 | 中止该路径 | 含 checkpoint 字样时还会命中全局停止条件 | [主 scripts/prepare-daily.ts:610-628](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L610-L628)<br>[主 scripts/daily-replay.ts:504-510](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L504-L510) |
| F07 | 共用 | 作业 | 重复审批、审批日期或槽位错误、原文或模型回执不一致、改稿后旧批复、已公开稿不符 | 恢复检查拒绝继续 | 不能以旧稿通过记录替代当前稿 | [主 scripts/inspect-daily.ts:74-115](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/inspect-daily.ts#L74-L115)<br>[主 scripts/inspect-daily.ts:128-184](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/inspect-daily.ts#L128-L184)<br>`本 scripts/inspect-daily.ts:118-231` |
| F08 | 共用 | 提示 | 缺当前候选、对应审校或可修问题，仍申请定向修订计划 | 不生成该修订计划 | 只读计划不是发布凭据 | [主 scripts/daily-replay.ts:515-546](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L515-L546) |
| F09 | V7 | 单篇 | 某档修订前后归一化的标题、正文和词卡教学信息指纹相同 | unchanged，未产生有效变化 | 与多轮组合重复的 cycle 分开记录，单改 ID 不算进展 | [主 scripts/daily-candidate.ts:139-171](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-candidate.ts#L139-L171)<br>[主 scripts/daily-replay.ts:480-489](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-replay.ts#L480-L489)<br>`本 scripts/daily-replay.ts:628-640` |

## 合刊与公开写入

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| P01 | 共用 | 交付 | 索引或版本无效、缺一侧文件、同日条目不唯一、摘要或日期不符、已发布稿与来源不符 | 读已发版时即停止，可能早于任何请求 | 清单和当日文件均缺时才允许当作尚未发布 | [主 scripts/daily-checkpoints.ts:36-73](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-checkpoints.ts#L36-L73)<br>[主 src/lib/daily-publication.ts:90-103](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L90-L103) |
| P02 | 共用 | 交付 | 版号非 1、日期或发布时间非法、文章数不是 1 或 2、ID 日期或槽位不符、ID 重复、两篇原文相同 | 不可写这一版 | 单篇 1 或 2 号均合法。各自合格不保证合刊合格 | [主 src/lib/daily-publication.ts:84-94](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L84-L94)<br>[主 src/lib/daily-publication.ts:247-267](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L247-L267) |
| P03 | 共用 | 交付 | 追加时更改日期、首次发布时间、旧稿内容或顺序，减少篇数 | 拒绝覆盖旧版 | 只允许在原数组尾部补另一篇 | [主 src/lib/daily-publication.ts:268-289](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L268-L289)<br>[主 scripts/daily-delivery.ts:45-62](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-delivery.ts#L45-L62) |
| P04 | 共用 | 交付 | 写入期间已公开文件发生变化，清单旧摘要不符合授权追加的父版本 | 拒绝继续写入 | 重新核对基准版本，不强推 | [主 scripts/prepare-daily.ts:108-128](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L108-L128)<br>[主 scripts/prepare-daily.ts:452-475](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L452-L475)<br>`本 scripts/daily-staging.ts:30-45`<br>`本 scripts/daily-staging.ts:68-85` |
| P05 | 主线 | 提示 | 准备阶段已产出一篇，随后另一篇失败 | 有就绪稿可单独交付，工作流仍报错 | 逐篇 publish-ready，结束时满足条件再次尝试交付。此路径没有本地版的午夜禁发检查 | [主 .github/workflows/daily-reading.yml:121-155](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L121-L155)<br>[主 scripts/prepare-daily.ts:451-477](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L451-L477)<br>[主 scripts/daily-delivery.ts:63-86](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-delivery.ts#L63-L86) |
| P06 | 本地 | 交付 | 发布日期尚未到柏林午夜、仅发布模式无账本，非有效 v2 或来自离线迁移 | 拒绝发布，不能在发布阶段临时生成 | 已完整的当期允许直接返回 | `本 scripts/daily-start.ts:171-194`<br>`本 scripts/daily-release.ts:66-90`<br>`本 scripts/daily-delivery.ts:68-74` |
| P07 | 本地 | 交付 | 存在审批但数量、键、来源、终稿、独立审校协议或已公开版本不符 | 先遍历再写，异常可挡住另一篇已批稿 | 未发且没有审批的槽位可跳过，损坏的审批会抛错 | `本 scripts/daily-release.ts:29-97` |
| P08 | 共用 | 交付 | 暂存成品校验失败，与授权排稿正文、署名、来源摘要、清单 SHA-256 或 Git HEAD 旧版不符 | 不能提交 | 逐次写出前重新校验，包括失败恢复提交 | [主 scripts/daily-delivery.ts:14-62](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-delivery.ts#L14-L62) |
| P09 | 共用 | 交付 | 目录、临时文件、重命名、索引或 Git 检查、提交、远端推送失败 | 本地准备完成不代表公开 | 允许已有提交再次推送，结果仍需读回 | [主 scripts/daily-delivery.ts:66-119](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-delivery.ts#L66-L119)<br>`本 scripts/daily-staging.ts:19-45` |
| P10 | 共用 | 状态 | 目标日零篇获批且没有现成版 | 0/2，不能写空版，旧版保留 | 本次失败不证明未触发，需另核时间与运行记录 | [主 scripts/prepare-daily.ts:629-653](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L629-L653)<br>[主 .github/workflows/daily-reading.yml:147-155](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L147-L155) |
| P11 | 共用 | 状态 | 目标日只有一篇合格 | 1/2 部分交付，作业非零，不能称为整期成功 | 保留已发篇，后续只追加另一篇，区分仍在运行与最终缺篇 | [主 scripts/prepare-daily.ts:632-652](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/prepare-daily.ts#L632-L652)<br>[主 .github/workflows/daily-reading.yml:214-218](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading.yml#L214-L218)<br>`本 scripts/daily-release.ts:124-144` |

## 监测、故障记录与阅读页

| 编号 | 版本 | 范围 | 触发条件 | 实际结果 | 现有处理与边界 | 代码 |
|---|---|---|---|---|---|---|
| H01 | 共用 | 作业 | 辅助时钟未配置、演练模式、超过指定时刻 5 分钟窗口，网络失败或非 204 | 仅该辅助调度不发起实际任务 | 主线 23 点的 00/20/30/55 分，本地 12:00、00:00/20/55。原生调度独立，未验证线上启用 | [主 scripts/daily-clock.mjs:4-68](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-clock.mjs#L4-L68)<br>[主 netlify/functions/daily-reading-clock.mjs:3-33](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/netlify/functions/daily-reading-clock.mjs#L3-L33)<br>`本 scripts/daily-clock.mjs:4-89` |
| H02 | 本地 | 状态 | 15:00 次日就绪检查未恢复账本或未验证两份批准 | 预警失败，无直接公开操作 | 零点仍按实际有效审批发布，15 点不是审校时限 | `本 .github/workflows/daily-reading-health.yml:9-16`<br>`本 .github/workflows/daily-reading-health.yml:30-65`<br>`本 scripts/daily-release.ts:119-141` |
| H03 | 共用 | 状态 | 检查工作流本身漏触发、取消、环境或历史查询失败 | 读回证据不足，不是撤稿 | 主线计划 23:20、23:55、07:00，本地 00:20、00:55、07:00，另有上游结束检查 | [主 .github/workflows/daily-reading-health.yml:1-47](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-reading-health.yml#L1-L47)<br>`本 .github/workflows/daily-reading-health.yml:1-24` |
| H04 | 共用 | 状态 | 目标日期、分支或修订号非法，GitHub 请求失败、限流、返回编码或内容缺失 | 无法证明公开，不能据此称未触发 | 只读网络按错误类型有限重试 | [主 scripts/check-daily-publication.mjs:192-271](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L192-L271) |
| H05 | 共用 | 状态 | 公开清单格式错误、日期重复、缺目标条目、成品摘要不符 | 读回失败或本期待定 | 摘要冲突刷新清单一次，缺条目另查运行 | [主 scripts/check-daily-publication.mjs:273-313](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L273-L313) |
| H06 | 共用 | 状态 | 文件日期、版号、篇数、槽位或唯一性不符，两篇完全相同，或缺三档非空正文、审批、回执、分数和零问题证据 | 不报完整交付 | 轻量健康检查未重算六卡、全部引用、密度或私有指纹 | [主 scripts/check-daily-publication.mjs:11-59](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L11-L59)<br>[主 scripts/check-daily-publication.mjs:313-358](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L313-L358) |
| H07 | 共用 | 状态 | 0/2 或 1/2，缺少同日且 30 分钟内仍活跃的发布运行 | 缺刊或部分交付，另分未触发、失败、过期、取消、结束未齐或未知 | 0/2 在途可暂缓失败，1/2 即使在追加仍非零，不能据此认定最终失败 | [主 scripts/check-daily-publication.mjs:61-98](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L61-L98)<br>[主 scripts/check-daily-publication.mjs:123-190](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L123-L190)<br>[主 scripts/check-daily-publication.mjs:405-421](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/check-daily-publication.mjs#L405-L421) |
| H08 | 共用 | 状态 | 自动建单只监听 main 上指定作业的 failure、timed_out、startup_failure，或手动指定有效失败 ID | 完全漏触发、取消或跳过不会直接建单 | 依赖健康检查另行发现。Issues 写入失败也不影响已发稿 | [主 .github/workflows/daily-bugs.yml:2-38](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/.github/workflows/daily-bugs.yml#L2-L38)<br>[主 scripts/daily-bugs.mjs:157-184](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-bugs.mjs#L157-L184) |
| H09 | 共用 | 提示 | 同类工单已有相同事件记录 | 去重不重复评论 | 新证据可更新，复发可重开，不是内容开关 | [主 scripts/daily-bugs.mjs:213-269](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-bugs.mjs#L213-L269) |
| H10 | 共用 | 阅读 | 索引请求超过 7 秒、512000 字节，响应错误、空流、UTF-8 或清单结构非法 | 取不到最新清单 | 可沿用缓存，清单最多 4000 项 | [主 src/lib/daily-feed.ts:71-125](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-feed.ts#L71-L125)<br>[主 src/lib/daily-publication.ts:93-104](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L93-L104) |
| H11 | 共用 | 阅读 | 成品超过 3 MiB、下载失败、摘要或日期不符、成品完整校验或不可变性检查失败 | 该版不能正常载入 | 完整同日缓存可跳过网络。失败可退回同日缓存或已有旧版 | [主 src/lib/daily-feed.ts:128-180](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-feed.ts#L128-L180)<br>[主 src/lib/daily-publication.ts:103-107](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-publication.ts#L103-L107)<br>[主 src/lib/published-catalog.ts:21-34](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/published-catalog.ts#L21-L34) |
| H12 | 共用 | 阅读 | 请求未来期、无可用当期、直达 ID 非法、找不到对应日期或槽位 | 列表可呈现旧版，直达链接可能失败 | 页面有文章不足以证明目标期已上线 | [主 src/lib/daily-feed.ts:153-209](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/src/lib/daily-feed.ts#L153-L209) |
| H13 | 共用 | 状态 | 只读取证参数、历史格式或版本链不完整、接口无法访问 | 无法认定真实恢复，按实际返回 invalid 或 unknown | 损坏版与零篇分开，网络失败保留未知 | [主 scripts/daily-evidence.mjs:194-257](https://github.com/Logic-syd/wordweave/blob/a484b48d2baef51a26eb8299514a85bf56efc1e1/scripts/daily-evidence.mjs#L194-L257)<br>`本 scripts/daily-evidence.mjs:213-269` |
