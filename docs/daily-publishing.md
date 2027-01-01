# 免费每日阅读 / Free daily reading

本分支将预制与交付分开。柏林时间前一日 12:00 翻译及审校，15:00 复核准备情况，阅读日 00:00 发布，05:17 只补发已有批准稿。排程可能延迟。[切换和验收](daily-refactor.md)需要记录正式部署和公开读回。历史文章保留原始服务商和调用回执。

每天准备专业、通识各一篇英文原稿，正文各至少 1,000 词。新预制任务由 `gpt-6.1-sol` 按原文分块生成共用中文底稿、标题和学习表达，程序本地构造三档。每篇由 `gpt-6.1-terra` 独立审校三档全文，有问题才对指定段落或词卡修订并重审。读者免费阅读，无需 Key。个人文章生成仍使用读者自己的 Key。

## 周三选稿与周四预备稿 / Weekly selection

**核对完整批次**　运行 `node --import tsx scripts/weekly-audit.ts "$feed" --current`，或将 `--current` 换为批次所在周三的日期。校验 8 组正稿和 2 组候补的文件、去重、原文上下文和分块还原。完整批次写入前也执行此检查，缺货时沿用原有部分保存和异常退出。通过不代表通过全文审校。编辑发现有争议的事实或授权表述时，先查原站，保留作者、链接和许可。在取稿和译前用已核实的原文片段标记复核，不以单个关键词拒绝整类文章。

**检查实际排期**　对本地只读的内容分支快照执行 `node --import tsx scripts/weekly-audit.ts "$feed" --from YYYY-MM-DD`。从指定阅读日开始跨批次检查连续七天、每天两栏，候补不计入。退出码 0 表示 14 篇通过原文及分块检查，2 表示存在需核实、缺失或不合格的原稿，1 表示命令或快照异常。通过不等于已获审校批准。

新选稿截取时若放不下列表，同时退回引导段前，重新校验篇幅。已排期的原文保持不变。预制前若发现清单或读图所需内容缺失，停下该篇并继续另一篇。正文结论独立、仅附对数刻度说明时，保留说明并标注未附图，记录 P3，仍由终审判断是否确有缺失。不得把已有退稿改成通过。

**离线复用翻译块**　仅当编辑已核对同一原文的新节选、持有旧账本及其可信 SHA-256，且目标篇首次终审因原文退稿时，才在两份隔离的内容快照上执行。原工作目录与新目录均指单个阅读日。新目录须不存在，父目录须已创建，不能放在原证据或内容快照中。

```sh
node --import tsx scripts/daily-chunk-reuse.ts \
  --date "$day" --slot "$slot" --model gpt-6.1-sol \
  --work "$oldWork" --output "$oldFeed" --expect-sha256 "$journalSha256" \
  --next-work "$newWork" --next-output "$proposedFeed"
```

该命令不联网、不发布、不启动续跑。仅支持精简协议，要求署名、另一栏、发布状态和翻译模型相符。已重试的目标篇、未确认调用或摘要不符时停止。只复用段落与上下文一致的连续前缀，完整保留历史计数和费用。旧审校失效，续跑仍须遵守原预算，重新通过三档全文审校。此操作不能恢复原文不变的退稿，也不会修改线上预制结果。

送交选稿模型前，先检查截取后的完整候选。遇到 [#28](https://github.com/Logic-syd/wordweave/issues/28) 中的残句结构，或同一节先让读者逐步查看数据、随后引用已删除图表的趋势线，就跳过该候选并继续收集。这两条规则只识别已知风险，语义、事实及图文依赖仍需整篇审校。已排期来源和历史账本继续按原始校验值读取。

从 2026-12-25 起，每日发布只接受排期中的授权原文。即使整个 `sources` 目录丢失或起始日期异常，也不能退回付费原创。每篇先独立核对日期、来源、许可、摘要和 1,000 至 1,700 英文正文词。任一篇不合格时，另一篇仍可单独发布。两篇齐全才显示发布完成。

`Select weekly reading` 仅在 main 运行。每周三柏林时间 10:17，工作流选 **8 组共 16 篇新稿**，另留技术和通识各 2 篇作无日期候补。首次选稿从周四排到下周四。下周三即使没跑，周四仍有一整组。此后每周新增 8 组，通常消耗 7 组，余稿排在新稿前面。已选过的网址、标题和正文不再重复采用。选稿与每日翻译、润色和审校分开计费。

- 专业稿来自 [web.dev](https://developers.google.com/site-policies) 和 [Open Source Guides](https://opensource.guide/notices/#licenses)。通识稿来自 [Our World in Data](https://ourworldindata.org/faqs)。核对英文页面、作者和 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 声明。跳过代码示例、图表、第三方素材和无法确认署名的页面。只选完整文本块，验收 1,000–1,700 个英文正文词，署名和节选改编说明随阅读页展示。自动筛选不能完全排除上下文缺失或权利例外，遇到疑问应暂停使用对应来源并核查。
- 两类各收集最多 20 篇。程序先校验来源、许可、长度和重复，再用一次 OpenAI `gpt-5.4-mini` 请求评选。模型看到的是标题、小标题、开头、中段和结尾样本，以及近期已排标题。候选片段只能用来判断可读性、实用表达、时效和主题组合，不能代替全文审校。模型只返回候选编号和理由，程序核对类别、编号和数量，再从本地取用原文。禁止模型提供新网址或改写来源。
- 8 组排期用日期锁定。另 2 组候补单独留给编辑核对，不自动替换当日稿件。选齐 8 组但候补不足时，保留已排稿件，周任务报告不足，重跑只补候补。抓取或模型请求失败不清空已有稿件。已选齐的批次重跑不访问模型。
- 选稿复用已有的 `OPENAI_API_KEY`，私有记录在 `.local/weekly-editor/周三日期/journal.json`。周选用量取该次运行的 `[weekly] cumulative usage`，同一记录的累计值只取最后一次。每日任务仍有独立的请求与输入上限。周选记录不写入内容分支，若在新机器重跑未落盘的批次，可能再次计费。
- 第一次写入前核对线上 `/reading-capabilities.json` 支持许可署名且选齐 8 组。旧版网页不能识别新来源。切换前及历史日期沿用原有原创流程。合并后先发布新版阅读器，再等周三定时运行，或在 main 上手动运行一次 **Select weekly reading**。
- 每天只读对应日期的稿件快照。重跑和跨午夜补跑沿用原文、署名、预算和已审版本。切换后若指定稿件缺失或校验失败，该篇停止，不挪用后一天的文章，也不调用模型临时写稿。每日只发布一篇时仍按 1/2 报错。
- 每个批次按最近的柏林周三识别。同批补跑只补未选齐的组，库存不计入本批新增数。已启用后，即使库存够用，新增不足 8 组也保存本次配齐的组并报告失败，交给原有工单流程跟进。工作流完全漏触发时不会产生失败事件。预留的是英文原稿，发布仍依赖每日作业、模型访问和独立审校。
- 本地验证使用 Python 3.12、lxml 和 Node 24。在安装依赖后运行 `python3 -m unittest discover -s scripts/weekly` 和 `node_modules/.bin/vitest run tests/daily-queue.test.ts`。前述测试不需密钥。运行 `node --import tsx scripts/weekly-reading.ts .local/selection-preview` 会联网抓取并调用付费模型，选稿保存至本地独立目录，不推送、不生成学习版。

The Wednesday job checks licenses locally and ranks excerpts with one OpenAI request. It schedules eight new technology/general-interest pairs in Berlin calendar order and keeps two undated spare pairs. Each date has immutable source text, credits and a checksum. The last pair in the first batch protects the next Thursday if the following selection is missed. Reruns fill only the remaining pairs of the same batch. The daily job still translates, edits and reviews each article separately. A short batch or a partially published edition fails its workflow.

两种模型使用同一份日期记录，共享请求和输入预算。Sol 和 Terra 的推理强度均为 `low`。换模型后已经通过的文章及原文、已验证的生成阶段和同一内容的合格审校继续复用，历史回执保留实际模型。全新日期从头采用新组合。报告以每个模型最后一次累计用量为准，失败且无回执的调用费用未知。缓存读取、写入已含在输入中，推理已含在输出中。按实际模型分别计价，不累加多次检查的累计值。

### 只读取稿预览

用本地 `daily-content` 快照做历史去重，默认技术和通识各取 5 篇。在已安装 Node 24 依赖、Python 和 lxml 的工作区运行。输出文件应放在内容分支以外。

```sh
npm run --silent weekly:preview -- .local/daily-feed 5 > .local/reading-preview.json
```

- 参数是包含 `sources/index.json` 的目录及每栏数量（1 至 20）。只联网访问允许的出版方，无需密钥。不会调用选稿或翻译模型、写排期、占用候补。候选按发现顺序返回，未经过付费审校。退出码 0 表示两栏都取够，2 表示不足且保留实际结果，1 表示读取失败或参数有误。
- `candidates` 中的 `markdown` 是按排稿规则得到的实际节选。`attribution` 含作者、原标题、网址、许可和可核实的日期。未提供首次发布日期时，不能拿更新日代替。`licenseSource` 指向原文或 Open Source Guides 的 Notices，`licenseNotice` 保留核对过的许可段落（至多 500 字符）。许可链接与改动说明见结果顶层。再次使用时保留署名、来源、许可和改编说明。
- `pageSha256` 针对抓取时整页字节，动态页面可能变化。`sha256` 针对 UTF-8 的 `JSON.stringify([attribution, markdown])`，包含已核实的日期。预览和正式周选都在排名前检查完整节选，调用每日翻译的分块函数和两种输入构造函数，逐块核对编号、顺序及文本。`chunks` 是每种格式的底稿分块数。此时没有向模型发出请求。
- 网页链接、图例或引文可能有独立权利声明。预览只覆盖选取的英文正文。分发前核对来源及语义，普通提示不能直接当作翻译失败。每周正式目标仍为 8 对正稿和 2 对候补。

### 用已核对的预览选稿

周三定时任务继续在同一次运行中采集、预检、排名并锁稿。无需另跑预览。排名只决定选哪些稿和顺序，排期写入预检时的正文及署名。每日任务和恢复流程按日期读取，核对校验值与已有检查点，禁止重新抓取或静默换稿。

若要从之前单独核对过的候选中排名，生成预览时保存标准错误流里的整份文件 SHA-256。默认 5 对只适合试阅。整周通常取每栏 20 篇供筛选。保留原始文件的编码、换行和格式。只接收可信采集器导出的预览，文件校验只能查出变动，不能证明版权归属。

```sh
npm run --silent weekly:preview -- .local/daily-feed 20 > .local/reading-preview.json
```

下一个命令会调用付费选稿模型并写入指定的排期目录，仅在获准正式选稿时使用。`PREVIEW_SHA256` 是取稿时独立保存的摘要。不要从待核对文件重新生成期望值。

```sh
node --import tsx scripts/weekly-reading.ts .local/daily-feed --preview .local/reading-preview.json "$PREVIEW_SHA256"
```

指定预览后只使用文件内的候选。先校验文件、逐篇核对授权信息、正文、日期和翻译输入，排除已经使用的稿件。若余量不足以补齐本周正稿及候补，在排名和写入前退出。选稿模型仍可淘汰候选，实际入选量不足时继续按周任务原有规则报告缺口。不得把预览的 `complete` 当成周任务或每日发布成功。

翻译、润色、修订、审校和复审共享 `sourceDates`。仅传入原站可核实的发布日期和更新日。按原文时间理解“去年”等表述，以文中明确的参照时间为先，不用更新日或阅读版日期推算发布日期。没有日期时省略该字段。是否能发布仍须核验实际三档的译文、词卡和最终审校结果。

## 周三语感抽查 / Weekly style review

柏林时间周三，主分支的定时选稿成功后，`gpt-6.3-astra` 可以抽查最近 7 个自然日内已发布的最多 4 篇文章。程序核对清单、校验值和版本，从三档中选最多 24 段短文。手动选稿、每日发布和补跑均不会调用 Astra。抽查失败不会撤销选稿或改动已发布内容。

- 这项抽查的独立预算为每自然月 5 美元，按每月最多 5 个周三、每个周三最多 1 次请求、每次最多 1 美元控制。请求前先在 `daily-content` 的 `editorial/astra-usage/YYYY-MM-DD.json` 写入日期和随机标识并核对远端提交。记录写入失败就跳过，超时也不重试。标记只表示预留，实际用量见工作流的 `[astra]` 日志。
- 按 [Astra 标准价格](https://developers.openai.com/api/docs/models/gpt-6.3-astra) 保守估算。以请求 UTF-8 字节数加 2,048 作为输入词元上界，按每百万 20 美元预留，输出含推理最多 6,000 个词元，按每百万 40 美元预留。价格变动需复核 `scripts/astra-style.ts`。此限制只适用于该抽查，不涵盖选稿、Luna、Terra 或账户其他用量。
- 程序核对原句、英文片段、数字和否定表达，最多缓存 4 组改写对照。Sol 每次润色只参考同档最多 2 组，首次选择随当天进度保存。缓存满 14 天、失效或缺失时，继续原流程。文本规则无法保证语义一致，Terra 仍独立审校每篇三档。

The scheduled Wednesday job can make one optional Astra request after selection. The application reserves at most USD 1 per Wednesday and USD 5 per Berlin calendar month at the documented rates. Only validated excerpts are cached for Sol. A missing cache or failed review leaves publishing unchanged.

## 启用自动发布 / Enable scheduled publishing

为降低 GitHub 原生排程延迟，可启用网站现有 Netlify 上的独立触发时钟，保留原作业的预算、恢复和按篇发布规则。该时钟默认未配置，不会自行发起生成；需要单独配置生产 Functions 的 GitHub Actions 令牌并部署。启用步骤、状态和限制见 [独立每日时钟](daily-clock.md)。

在 GitHub 仓库 `Logic-syd/wordweave` 的 Settings → Secrets and variables → Actions 设置一次：

| 位置 / Location     | 名称 / Name              | 内容 / Value                                                                                |
| ------------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| Repository secret   | `OPENAI_API_KEY` | 你自己的真实 OpenAI API Key / Your real OpenAI API key                                  |

**候选版的模型选择**　工作流固定使用 Sol 翻译、Terra 全文审校。新账本以 `--start-new --review-protocol review-v9-compact-v2` 启动，续跑不传这两个参数，由账本决定原协议。工作流不会读取旧的模型变量来覆盖验收组合。周选仍使用 GPT-5.4 mini。切换前盘点未完账本，禁止更换协议或通过重新建账绕过预算。

密钥只放在服务端密钥存储。云开发环境中的域名绑定占位值不能复制到 Actions。

The proposed workflow pins Sol and Terra for daily preparation. Only new dates start with the compact contract. Resume an existing journal under its recorded protocol and keep its budget.

在 Actions → **Prepare daily reading** → **Run workflow** 中选择阶段。默认 `release` 只交付已有批准稿，日期留空时处理柏林当天。手动 `prepare` 必须填写阅读日期，按原账本续接，可能产生费用。核对是否已获授权和剩余预算。

**Check OpenAI access** 只验证访问权限。**Prepare daily reading** 完成后核对两份批准稿和缓存。**Publish daily reading** 完成后再核对公开清单和成品。

更新 Key 后可先勾选 **Only check OpenAI credentials and model** 运行，只验证鉴权和模型可用性，不生成或发布文章。

原生排程使用 `Europe/Berlin`，自动适应冬夏令时。前一天 12:00 准备次日版。目标日按运行创建时间和计划时段计算，工作机排队跨午夜也保持原期次。00:00 及 05:17 按阅读日交付并检查公开结果。

同一时间只有一个生成或发布任务运行。已发布日期复用成品，未完成阶段复用对应日期的缓存检查点和预算。发布不接触模型密钥，缓存丢失时停止。GitHub 可能延迟或跳过定时任务，参见 [GitHub schedule 文档](https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions#onschedule)。

历史记录　晚间排程提交 `3d0821d` 已进入 `main`，34 项日期、缺更检查、修订与成品测试以及 TypeScript、lint 通过，覆盖冬夏令时、月底／年末、午夜延迟及手动历史日期。已从 GitHub 读取两份正式 workflow，确认柏林时区排程且状态均为 active；新代码的只读复核 [47312394531](https://github.com/Logic-syd/wordweave/actions/runs/47312394531) 成功。本次只核对 12 月 4 日的已发布成品，没有发起 DeepSeek 生成；这不代表尚未发生的首轮 23:00 定时运行已验证。

只有预制和凭据检查任务会使用官方模型列表接口。该检查不提交正文或发起生成。鉴权失败时核实仓库密钥配置和模型可用性，云端开发环境的验证结果不能替代 GitHub Actions 验证。

2026-12-03 排查确认：12 月 2 日有自动任务，但在基础译文的词卡原句校验处失败；截至 12 月 3 日柏林下午，尚无当天自动触发记录。成功的手动补跑不代表定时流程已稳定。定时配置已拆为七个独立条目；GitHub 自身仍可能延迟或丢失调度，不能把这个改动当作已验证的准时保证。

12 月 3 日修复后，手动补跑 [47110973378](https://github.com/Logic-syd/wordweave/actions/runs/47110973378) 已成功发布两篇（1,290／1,194 英文词），三档与独立审校均通过，公开文件 SHA-256 为 `98a031fa14c41b71568ac4733bb2a697b470ef86ed4bb43f8ac26d1a49188a2e`。生成阶段约 3 分钟，累计 26 次模型请求尝试、235,897 记录 tokens、685,260 输入字符，未增加恢复额度。51 项每日内容与检查器测试、TypeScript 和修改文件 lint 通过。缺更检查在发布前实际检测到缺失并失败，发布后的 `workflow_run` 复核 [47111714171](https://github.com/Logic-syd/wordweave/actions/runs/47111714171) 成功；这不代表后续 cron 准时性或邮件送达已得到验证。

### 2026-12-06 恢复与发布隔离

12 月 5、6 日均有自动首跑和补跑，并非没有触发。12 月 5 日第二篇的否定句混用中英文，造成双重否定；12 月 6 日第二篇含「应 revisited」和悬空的「overlaps with」，同时 high 档需要调整英文密度。旧逻辑把局部修订扩大到整档，又把整期两篇捆绑发布，导致已合格的第一篇也不可读。GitHub 实际启动还比所设晚间时间延迟数小时；代码修复不能承诺平台准点调度。

提交 `5fe7c1d` 缩小修订范围后的两次续跑仍失败，未将它们计为恢复成功。随后 `c599f27` 恢复与审校指纹精确匹配的已合格版本，并应用绑定日期、篇次、原稿和精确文字的人工修订，再重新调用模型审校；没有删除检查点、清零预算或提高额度。

最终补发 [12 月 5 日任务](https://github.com/Logic-syd/wordweave/actions/runs/47651344036) 与 [12 月 6 日任务](https://github.com/Logic-syd/wordweave/actions/runs/47651342318) 均成功，每日两篇。已独立下载公开文件、核对清单 SHA-256 并重新执行成品校验：12 月 5 日为 `28d18d89c070df190c9ffc245e7e9c862d13e58351b19e6c3a78926f021ae6f3`，12 月 6 日为 `3223692d9239f48b53a3e476ee9ff07e54511ca7bc3b87eada69553b22ebc2a0`。两次发布后的自动复核 [47651481736](https://github.com/Logic-syd/wordweave/actions/runs/47651481736)、[47651617095](https://github.com/Logic-syd/wordweave/actions/runs/47651617095) 均成功。这是手动恢复的证据，不代表后续定时运行已成功。

历史记录　发布隔离现改为按篇交付，通过单篇即提交推送、后续只追加，不再等待两篇全部完成。保留所有单篇质量检查；剩余篇目失败仍报错，不伪装整期成功。对应验证包括 78 项每日内容测试、本地生产构建的 5 项浏览器端到端测试、TypeScript、修改文件 lint 和网站生产构建。临时本地 Git 远端实际验证了第一篇独立推送、第二篇追加、拒绝改写，以及推送失败后即使无暂存差异也再次推送；浏览器验证了同日期补篇后的缓存刷新和旧收藏离线读取。未新建队列、数据库或服务。

发布隔离提交 `699447a` 已推送 `main`。新代码的 [Actions 复跑 47652617574](https://github.com/Logic-syd/wordweave/actions/runs/47652617574) 成功，日志明确记录 `2026-12-06 already published (2 articles); no model requests`、`Everything up-to-date`，最终推送检查没有改写成品。匿名访问线上 `/read` 返回 HTTP 200，下载的实际网页脚本包含新增的只允许追加校验，可确认前端修复已部署。远程 Chromium 检查受当前环境证书信任限制，未将它计为通过；上述 5 项浏览器测试针对本地生产构建和明确的远程清单夹具，不等同于真实线上浏览器全流程验证。

### 缺更检查与邮件提醒 / Missing-edition checks and email

当前检查以 `daily-content` 的唯一日期记录、成品 SHA-256、两篇不同来源及各自三档和审校回执为准。若读取期间刚好追加第二篇，只重新读取一次清单核对文件摘要。`1/2` 一律显示部分发布，健康检查以非零状态退出。即使另一篇正在处理，也不提前报告完成。状态分类见[每日故障处理](daily-bugs.md)。对失败稿的检查和修订预览见[离线恢复](daily-recovery.md)。

2026-12-08 排查：当天两次自动生成仍使用 `670389d`。第一篇在润色阶段四次出现笼统的词卡 ID 错误；旧代码给模型展示完整草稿，却只允许均匀抽样后的部分词卡 ID。第二篇的原始混排含 instead of 与「而是」重复、谓语衔接和人名一致性问题；两轮旧修订没有修好，补跑又复用相同的失败修订检查点。两篇均未发布。累计 27 次请求尝试、194,926 记录 tokens、531,586 输入字符，凭据检查均成功；缺更检查报错符合公开清单当时最新为 12 月 7 日的事实。另有调度延迟：23:00 首跑实际到次日柏林 08:19 才启动。

本次修复将润色候选和允许 ID 使用同一完整、已校验词表，并在输出 schema 中枚举允许 ID，拒绝真正编造的 ID；专业候选优先展示，词卡数量上限作为编辑目标。英文保留量规则集中在 `src/lib/daily-retention.ts`，发布、恢复和密度修订共享 30% 档差。语义修订先保证句子完整，不额外强加 50% 档差；合并后仍重新测量三档并通过最终发布检查。人工精确修订允许先修语义再补密度，不产生批准、不绕过最终审校。检查点导出增加基础混排稿，便于区分词卡不足、未知 ID 与草稿/候选不一致。82 项每日内容测试、TypeScript 和修改文件 lint 通过；是否恢复上线以实际公开成品和后续复核为准。

提交 `cc0166b` 的续跑 [48028682554](https://github.com/Logic-syd/wordweave/actions/runs/48028682554) 已解决第一篇的 ID 校验，第二篇《为文件上传设计有用的错误提示》最终审校通过并独立发布；作业仍失败，未将它计为整期成功。第一篇的三档实际为 246／251／246 个英文词，旧密度修订只会增加英文，把中档推至 545，又要求高档至少 709，最终失败。累计来到 41 次请求、327,223 记录 tokens、918,423 输入字符，预算未重置。

后续调整优先复用同一原文的早期基稿：只清理未使用的词卡定义，完整重新验证段落、原句、保护内容和实际词卡；只有基稿落在对应档位目标内才可替代失准的润色稿，不复用旧批准。第一篇低档因此可使用 74 词的有效基稿。密度修订支持减少英文，优先降低过密的前档，不再无上限抬高后档；英文过量时仅选择不含保护内容的正文段落，按计划译回中文。编辑目标保留 10% 浮动，最终发布仍使用共同的 30% 档差和独立审校。86 项每日内容测试通过，含早期稿缺段拒绝、词卡清理、减量计划及代码／链接保持测试。

提交 `7163d6c` 的正式续跑 [48030682415](https://github.com/Logic-syd/wordweave/actions/runs/48030682415) 成功，只新增 3 次模型请求（一次重审、一次 high 密度调整、一次最终重审），累计 44/50 次请求、349,884 记录 tokens、990,604/1,200,000 输入字符，未增加恢复额度。公开期次现有两篇：已先发布的文件上传文章保留原样（1,249 英文正文词，三档 68／114／170）；React 状态文章追加发布（1,225 词，三档 74／246／454）。最终审校分别为 5/4/4 和 5/4/5，问题列表均为空。

已从公开下载地址取回完整成品，SHA-256 为 `2b2842a3435a44d1331b6ec6339fee28cf3b4fd8f75c60f3755d9a9fa5efd35c`，与 GitHub 清单相符，并在本机重新通过完整成品校验。逐字段比较确认先发布文章及首次发布时间保持不变。发布后复核 [48030897422](https://github.com/Logic-syd/wordweave/actions/runs/48030897422) 成功。此次恢复为手动触发，不代表后续定时任务已经验证稳定；GitHub 晚间任务的实际启动延迟仍存在。

12 月 4 日的缺更邮件对应真实缺更：检查任务 [47297294297](https://github.com/Logic-syd/wordweave/actions/runs/47297294297) 于柏林 09:24 检查时，公开清单最新仍为 12 月 3 日。当天自动生成任务 [47300173261](https://github.com/Logic-syd/wordweave/actions/runs/47300173261) 在 09:44 才启动，凭据检查通过，但在 09:47 因 high 档密度修订丢失代码／链接标记而失败。用户截图确认这次 GitHub 邮件确实送达；不能因此承诺后续调度或送达准时。

无模型调用的检查点导出 [47308888792](https://github.com/Logic-syd/wordweave/actions/runs/47308888792) 保留了第一篇 1,036 个英文正文词及三档译文；独立审校已通过，low／medium／high 的实测英文数量为 70／114／114，需提高 high 的保留量。失败时累计 10 次生成请求尝试、92,880 记录 tokens、249,800 输入字符，预算未耗尽。旧修订请求包含全部正文及保护标记，即使只需增加普通英文也可能损坏不相关段落。

修订算法 v3 对已通过审校的纯密度调整，只发送计划内且不含保护内容的普通正文；本地只应用这些段落，其他已验证段落原样保留。纯密度调整不修改现有词卡定义。真实质量问题仍走完整审校修订，并保留代码、链接、引用和密度校验。修订后必须对新内容重新审校，不能复用旧稿的批准。沿用已有源稿、译文、检查点与累计用量，不增加 50 次请求／1,200,000 输入字符上限。48 项相关测试、TypeScript 和修改文件 lint 通过；本段记录代码修复，正式恢复情况以实际公开成品和后续检查为准。

12 月 4 日的另一轮定时补跑 [47309180889](https://github.com/Logic-syd/wordweave/actions/runs/47309180889) 在柏林 10:43 使用旧代码启动，仍失败，但保存了第二篇及更多检查点，累计请求来到 27 次。修复提交 `fe1bec5` 后，手动续跑 [47309790365](https://github.com/Logic-syd/wordweave/actions/runs/47309790365) 恢复该缓存，仅新增 11 次生成请求尝试，并在柏林 10:49 成功发布两篇（1,036／1,108 英文词）。low／medium／high 的实测保留量分别为 70／114／400 与 53／109／270；两篇对最终文本的独立审校均通过，三项评分均为 4，阻止发布的问题为空。

已从公开下载地址取回 12 月 4 日清单与文章文件，SHA-256 为 `d19d955895c47b5b6931faa06ca18544b040540428a24a43f468d8bb36a0379a`，与清单一致，并重新通过完整成品校验。发布后自动复核 [47310176927](https://github.com/Logic-syd/wordweave/actions/runs/47310176927) 成功。本日累计 38 次生成请求尝试、389,647 记录 tokens、1,135,912 输入字符，均包含失败及中间自动补跑，未提高预算；这不是服务商最终账单。本次恢复为手动触发，不代表已经验证了次日 cron 的准时性。

`Check daily reading publication` 在前一日 15:00 只读复核次日版缓存，无批准稿或仅一篇时预警。发布成功后以及当日 00:20、00:55、07:00 复核公开结果。检查均不发起模型请求。

预制、发布或复核失败后通过 [GitHub Issues](https://github.com/Logic-syd/wordweave/issues) 记录。邮件送达取决于 GitHub → Settings → Notifications → Actions 和工单订阅。不会额外发送聊天提醒或单独的日报。

12 月 3 日柏林 14:02 的手动告警检查发生在文章生成结束前，产生了过早的缺更提醒；该检查随后重跑已成功，原失败尝试保留在记录中。检查器现在会查询生成任务：同一日期仍在排队／运行且未超过 30 分钟时，明确显示「等待生成」，不当作缺更失败，也不宣称内容已经发布；超时、失败、其他日期或仅检查 Key 的任务不能压住真正告警。生成后自动复核使用触发它的任务日期，避免历史补发或跨午夜产生错日期提醒。这些判断通过 5 项检查器测试及 TypeScript、lint；本次修复不发起模型请求。

该检查与发布任务是不同 workflow，但仍使用 GitHub 定时调度；如果 GitHub 两者都未触发，它也无法准时告警。需要独立的准时承诺时应接入外部监控服务，不能把同平台的检查描述为完全独立的监控。

触及输入量上限后，默认停止。站主明确同意额外用量时，才在一次手动运行中勾选 **Explicit one-run recovery allowance**：该次最多再调用 3 次，当日输入上限默认从 1,200,000 增至 1,300,000 字符，50 次请求总上限不变；检查点和累计计数保留。定时任务不自动获得此额度。此开关不是价格上限，费用仍以 OpenAI 账单为准。

After the input budget is exhausted, stop by default. Only with the owner's explicit approval, select **Explicit one-run recovery allowance** for a manual run: at most three additional calls, a fixed daily input cap of 1,300,000 characters, and the unchanged 50-call daily cap. Existing checkpoints and counters remain intact. Scheduled runs do not inherit this allowance; it is not a monetary spending cap.

续接同一次获准的恢复时，`recovery_requests` 可进一步限制为剩余的 1 或 2 次；累计字符上限不会自行增加；站主再次明确授权继续后，才可另选 1,400,000 或 1,500,000 的有限累计上限，不能清零已有用量。**Inspect saved daily reading** 只从已有缓存导出生成稿和审校结果，供人工核对，保留一天，不调用模型、不修改预算。

When resuming the same approved recovery, `recovery_requests` can reduce the run to its one or two remaining calls; the cumulative character cap does not increase automatically. Only renewed owner authorization permits selecting a bounded cumulative limit of 1,400,000 or 1,500,000; previous usage remains counted. **Inspect saved daily reading** exports existing generated drafts and reviews for inspection, with one-day retention, no model calls and no budget changes.

The default manual phase, `release`, delivers approved articles for the selected Berlin date. A blank date selects today. Specify the reading date and confirm the remaining budget before starting `prepare` manually.

**Check OpenAI access** only verifies credentials and models. Check **Prepare daily reading** for saved approvals and **Publish daily reading** for delivery. Verify the public index and the edition checksum separately.

After updating the key, select **Only check OpenAI credentials and model** to verify access without generating or publishing content.

Berlin time governs the schedule. Prepare tomorrow’s edition at 12:00 and check its approvals at 15:00. Release at 00:00 with a delivery fallback at 05:17. Verify the public files at 00:20, 00:55 and 07:00. GitHub may delay scheduled events.

Only preparation and the credential check use OpenAI access. The release step checks the stored articles against their source, final review and receipts. Both articles must pass before the edition counts as complete.

代码在 `main`，公开内容在独立 `daily-content` 分支（首次内容分支需先存在）：

```text
sources/index.json                选稿启用日期和许可 / Activation date and license
sources/reserves/YYYY-MM-DD.json  周三批次的两组候补 / Undated backup pairs
sources/YYYY-MM-DD.json           选稿周、两篇原稿、署名及校验值 / Weekly batch, source pair, credits and checksums
index.json                       日期与 SHA-256 清单 / Date and SHA-256 manifest
editions/YYYY-MM-DD.json          已通过检查的文章，最多两篇 / One or two approved articles
```

网站直接下载已发布 JSON，并缓存到浏览器。不因每天更新文章而触发 `main` 的 Netlify 构建；网络失败或当天未成功发布时保留最近一期，显示真实日期。已有收藏永久指向对应期次，已收藏词卡另有本地快照。旧的内置范文仍保留。

The site fetches public JSON and caches it locally. Daily content updates do not rebuild the Netlify site connected to `main`. Missing or failed editions fall back to the latest successful issue with an honest date. Saved links retain their edition IDs, and saved word cards have local snapshots. Legacy bundled samples remain available.

## 本机运行 / Local run

故障排查先按[离线检查与恢复](daily-recovery.md)核对原件并验证副本。这一步无需密钥，也不运行生成命令。只有确认获准执行正常生成时才使用以下命令。默认要求存在同日期的活动账本。全新日期首次启动需显式提供 `--start-new`，不得用于恢复丢失的缓存。

`npm ci` 后，设置服务端环境变量 `OPENAI_API_KEY`，在本地重现候选组合需显式指定两个模型。只允许官方 `api.openai.com` 地址。受管云环境中 Node 直连需使用已有代理。

```bash
export DAILY_OPENAI_MODEL=gpt-6.1-sol DAILY_OPENAI_REVIEW_MODEL=gpt-6.1-terra
# 下行用于续跑，已核实的首次建账才追加 --start-new --review-protocol review-v9-compact-v1
NODE_USE_ENV_PROXY=1 npm run daily:generate -- --date "$PUBLICATION_DATE" --prepare-only
PUBLICATION_DATE="$PUBLICATION_DATE" node --import tsx scripts/daily-release.ts --verify
```

`--prepare-only` 只读 `.local/daily-feed/` 中的原稿和公开记录。预算、成功分块和审校检查点保存在 `.local/daily-publisher-openai/<日期>/journal.json`。禁止提交或删除账本。进程被强制终止时可能留锁，确认进程已停止后才移除对应 `publisher.lock`。

For [offline inspection](daily-recovery.md), no provider key is needed. The preparation command resumes the dated ledger. Reserve `--start-new` for a verified first start. Keep the journal and its budget intact. The second command checks approvals without writing public files.

定时发布使用 `scripts/daily-release.ts --publish`。最早在柏林阅读日零点，按冻结原稿重建三档，核对最终审校对象、回执和批准稿。没有批准稿不写公开文件。一篇通过时保留该篇并以 1/2 报错。只允许追加另一篇，原首篇和首发时间不变。

旧账本保留原有恢复路径。新建预制账本固定使用共用底稿。不得用本机旧入口 `--publish-ready` 替代定时发布或绕开日期限制。

Only `--publish` in the release job writes approved articles to `daily-content`. A partial edition remains visible and the job fails with 1/2. Later delivery can append the other article while preserving the original article and publication time.

## 发布约束 / Publication checks

- 原稿目标为 1,200–1,500 英文正文词，实际验收范围为 1,000–1,700 词；最终成品同样至少 1,000 词。达到千词要求的稿件不会仅因不足 1,100 词而被丢弃。代码不计入篇幅，不交给翻译模型改写；行内代码、链接和段落对应均验证。
- 新预制任务按同一底稿和可溯源候选在本地规划三档，实际英文保留量递增。词卡必须出现在正文，原句对应原段；引用词形匹配原句。评分和结构不能代替人工核实所有事实。首期另有一处否定句校对，记录在 `src/content/daily-editorial-edits.json`，应用修正后重新审校。
- 共用底稿翻译和针对性修订均接收本地分配的原句编号；词卡引用编号后由程序还原原句，减少模型复制原句的格式错误。旧式逐字引用继续兼容，仅允许空白、弯引号与 Markdown 显示格式等无语义变化的对应修正。未知编号、跨段引用、编造或改写的原句仍拒绝，代码和链接继续保护，引用校验与独立审校均保留。有效检查点和已计入的用量继续复用。
- 每篇独立审校通过后保存批准稿。共享凭据、预算或总超时错误仍停止生成。发布阶段不生成、不修订。已发布文章不可改写，日期只允许追加另一篇合格文章。
- 审校未通过或三档英文保留量未拉开时，每篇最多进行两轮针对性修订，复用原稿和已有翻译，只修改相关档位的段落与词卡。修订仍须通过原文引用、代码／链接保护和保留量检查；审校检查点绑定具体正文，修改后的正文必须重新审校。所有修订和重审请求计入同一日期的原有预算，不清空计数。增加英文时分散替换对应中文表达；修订器拒绝把整段英文原文附在中文后凑比例。修订算法更新后隔离旧修订缓存，原稿、基础译文与累计用量继续保留。两轮后仍不合格则停止发布。
- 普通正文可保留未设词卡的英文短语或分句；三档不要求相同词卡。旧审校若包含“无释义／没有词卡”这类否决，会用明确后的规则重新调用模型审校，不能在本地直接改成通过；原有合格审校继续复用。
- 审校输入使用已还原的真实原文、三档全文及行内／词卡释义，不用占位符原文与真实译文比较。完全相同的段落通过 `sameAs` 复用，减少重复输入；不截断段落。人工修订记录在 `src/content/daily-editorial-revisions.json`，绑定日期、篇次、原稿指纹和精确文字；修订后仍校验三档结构与英文密度，并重新取得针对修订稿的模型审校结果。
- 新任务仅复用校验通过的翻译分块，单个无效候选单独淘汰。无法构造三档时停止并预警。旧账本沿用原有润色和校验流程。
- 每日期 journal 上限 **50 次模型请求、1,200,000 输入字符**，每次输入最多 160,000 字符、输出最多 12,000 tokens / 2 MiB。整次作业 24 分钟、单请求 120 秒，普通失败有限重试，遇到鉴权、余额、拒绝或不可重试错误停止。这些是保护上限，不是每日预估用量或精确账单；供应商可能对失败调用收费。
- Actions 缓存只保存该日期的 journal，重跑复用成功阶段。已生成日期的缓存丢失、过期或与日期不符时停止恢复。检查点不能代替供应商账户的消费限制。定期查看 OpenAI 余额与实际用量。

Drafts target 1,200–1,500 English prose words, with an accepted range of 1,000–1,700. A valid thousand-word draft is not discarded merely for falling below 1,100. Each article requires at least 1,000 words, exact protected content and paragraph alignment, real word-card occurrences, increasing English retention, and a passing separate editorial review. Approved articles publish independently; existing articles are immutable and a partial edition may only append its other approved article. Shared credential, budget or deadline failures stop further generation. Review is model-based and does not establish perfect linguistic or factual accuracy.

Each article allows at most two targeted repair rounds for editorial issues or insufficient separation between retention levels. Repairs reuse the source and translations, changing only the relevant paragraphs and cards. Source quotations, protected content and retention remain validated. Reviews are checkpointed against the exact text, so changed content must be reviewed again. Repairs and reviews count against the same persisted daily budget; counters are never reset. Additional English replaces matching Chinese expressions across paragraphs. Repairs that append a full English source paragraph to pad retention are rejected. A revised repair algorithm uses a new repair checkpoint namespace while preserving sources, base translations and cumulative usage. An article that still fails is not published. Polishing checkpoints only validated complete versions, so structurally invalid drafts cannot repeatedly block recovery runs.

The persisted daily journal caps requests at **50**, total input characters at **1,200,000**, per-request input at 160,000 characters, and output at 12,000 tokens / 2 MiB. Jobs have a 24-minute deadline and 120-second request timeout, with bounded retries and terminal handling for authentication, balance, refusal and non-retryable errors. These caps are not usage forecasts or a precise monetary budget; failed requests may be billed. Actions caches preserve completed stages and counters. Missing, stale or mismatched recovery data must stop the run. Monitor actual provider usage and account limits.

听力、口语和德语仍使用原有内置轮换；这套每日编辑流程当前覆盖英语阅读。没有新建账户系统、公开站主付费 API 或编辑管理页面。PostgreSQL、Prisma 和原服务端 API 继续保留。

Listening, speaking and German still use their bundled rotations. This pipeline currently covers English reading. It adds no accounts, public owner-funded AI endpoint or editorial dashboard. Existing PostgreSQL/Prisma and server API code remain intact.
