# 每日阅读的离线检查与恢复

只在本机或私有工作区操作。源文、已发布的清单和成品取自同一份可信的 `daily-content` 快照。保留原始 `journal.json` 和对应的缓存键。检查、迁移和离线回归都不需要服务商密钥。

## 先核对原件

以下命令使用 Node 24 和已安装的项目依赖。示例中的原件目录、内容目录和新工作目录互相独立。

```bash
npm run --silent daily:inspect -- \
  --date 2026-12-26 \
  --work .local/evidence/2026-12-26 \
  --output .local/daily-feed
```

`--work` 指向存放 `journal.json` 的目录。默认使用 `.local/daily-publisher-openai/<日期>`。检查器只读，输出 JSON。退出码 0 表示能建立恢复计划，文章是否合格要看每篇的 `status` 和 `reviewOutcome`。缺少原件、账本损坏、来源或日期不一致、找不到父稿、阶段版本未知、回执断链都会以 `blocked` 和非零退出码停止。

- `budget` 直接读取累计尝试、输入字符和回执用量。未收到回执的尝试仍计入总数。`remainingAttempts` 只用于显示账面余量，`authorizedRequests` 固定为 0。
- `initialFingerprint`、`revisions` 和 `candidateFingerprint` 给出候选稿链。每一步列出父指纹、处理档位、修订类型、实际变化的字段路径、回执和对应的审校阶段。`receiptIds` 指向账本里的原始调用。
- `reviewFingerprint` 只对应当前三档。`lastReviewFingerprint` 可能指向改动前的旧稿。`reviews` 保留独立审校原结论。`unresolved` 只按审校中明确指出的档位、段落和实际匹配的词卡定位。空数组表示没有证据，不能据此自动改写。
- `status=stalled` 表示原样返回、循环、同一问题再次出现或两轮修订用尽。`targets` 给出需要检查的档位和变更后必须作废的审校。它不会执行补丁。新稿须待独立复审。
- `status=published` 只核对现存成品、来源、清单校验值与回执。它不提供重新发布路径，也不能证明原始人工修订过程。
- 只读命令的 `repairEvidence` 按目标稿列出脱敏对照。`card.status=preview` 只表示离线预览可构造，核对候选指纹、正文是否保留、词卡数量变化和需复审的段落。`blocked` 表示无法安全预览。`density` 逐段对比上一次英文保留量修订前后的词数和重复提示。对照不输出译文，也不能代替独立审校。

## 预览定向修订

确认目标篇尚未发布、状态为 `stalled`，且当前候选与失败审校的指纹一致。将刚才检查出的 `journalSha256` 放入变量 `JOURNAL_SHA256`。预览会显示未发布的正文和教学字段，只能在私有环境运行，切勿把输出贴进工单。

```bash
npm run --silent daily:propose -- \
  --date 2026-12-26 --slot 1 --level medium \
  --work .local/evidence/2026-12-26 --output .local/daily-feed \
  --expect-sha256 "$JOURNAL_SHA256"
```

- 第一篇的 `medium p0023` 要和 `p0025` 一起核对。若 `viewport size` 和 `viewport` 共用词卡，且引文、释义和审校定位明确，在本地拆成“视口尺寸”和“视口”两张卡。原词头沿用原 ID，另一个词头使用程序生成的 ID。保留正文和其他档位，两处都要重新送审。若词卡原本独立，只修正审校点名的词义。歧义、ID 冲突或同阶段已有未完成的付费改写都会阻断自动拆分。
- 第二篇使用 `--slot 2 --level high`。对照 `binding.before` 中的原文、当前稿以及 `densityDiff` 中最近一次密度修订前后的片段。逐段核对条件、数字、否定、因果与推测程度。让英文在句中承担对应的含义，避免重复陈述。`check-clause` 只提示复核，不能判断语义等价。没有原件时只保留问题定位，不能从摘要复原正文。
- `needs-edit` 等待具体补丁。用 `--edits 私有文件.json` 再次预览，文件只含 `binding` 和 `patch`。原样复制预览的 `binding`，其中包含账本摘要、父候选、源文、档位和修改前值。`patch` 只含 `paragraphs` 与 `terms`。正文补丁列出全部点名段落的 `id` 和完整 `segments`，未改词卡时使用 `terms=[]`。纯词卡补丁用 `paragraphs=[]`，为每个目标提供 `id`、`meaning`、`explanation`、`example` 和 `exampleTranslation`。错位、旧稿或无关编辑均阻断。
- `needs-density` 表示仍需调整英文保留量。`pending-review` 表示待独立复审。`review=null`，没有新的通过结论。预览只输出差异路径、候选指纹、来源与父回执等信息，不写入原件、工作账本或公开成品，不增加轮次或授权请求。预览结果不能直接发布。

## 只在新目录迁移

先记录检查结果的 `journalSha256`，再将它作为 `JOURNAL_SHA256` 传给下列命令。目标目录必须尚不存在，且位于原件和公开内容目录之外。

```bash
npm run --silent daily:inspect -- \
  --date 2026-12-26 \
  --work .local/evidence/2026-12-26 \
  --output .local/daily-feed \
  --copy-to .local/recovery-2026-12-26 \
  --expect-sha256 "$JOURNAL_SHA256"
```

迁移保留 `attempts`、`inputCharacters`、`calls` 和所有 `checkpoints`，在副本中加入日期、原件摘要、各篇进度和完整性校验值。校验值用于发现意外损坏，不能认证来历不明的文件。旧版无日期账本必须能与指定日期的选稿逐篇匹配。`offlineOnly=true` 表示该记录仅供离线检查。迁移副本禁止新增模型请求，即使已有通过记录也不能发布或续写另一篇。后续付费定向修订需要另行授权和实现。不要把副本、原件、诊断结果或未审稿件放入公开分支。

## 正常任务与中断恢复

- 新任务保存日期绑定的 v2 账本。Actions 保留既有缓存键前缀以便找到旧记录。首次启动前会核对柏林日期、公开成品和 GitHub 上同一日期的发布记录。没有缓存且曾进入生成、命中了过期缓存、历史记录无法核实，都会停止。密钥检查、其他日期及确认跳过生成的任务不计入。
- 默认恢复必须有账本。`--start-new` 仅用于确认从未生成过的新日期，不能用来处理丢失的缓存。已完整发布的日期直接返回。单篇发布后只允许追加另一篇，仍缺篇时以失败退出。
- 恢复从固定源文和已验证分块重建基础译文，复用润色和已完成的修订。逐轮计算当时的密度约束，再按精确阶段键与回执顺序重建三档。无法唯一还原时停止。新修订键 `revision-v6` 绑定父候选，`local-v1` 还要求本机能从原稿逐字重建修订结果，沿用父回执并标明本地来源。旧修订 v2–v5 和审校 v4–v6 只能按历史链精确匹配。新修订后的三档必须取得 `review-v7` 独立审校，不能套用旧审批。
- `review-v7` 提供每档标题、完整去重词典、原句及逐处引用。只有审校字段都一致的段落才共用 `sameAs`。`recheck` 标明已改过的段落，含只修过解释或例句的词卡。后续纯密度修订须避开已修的语义位置。可安全缩减时只将完整名词卡换成已核对的已有中文释义，保留至少六张有效词卡。任何改动都须复审。
- 同一新修订或审校阶段留下两次未形成有效检查点的回执后，`failedStage` 指明失败阶段，状态为 `stalled`，原因是 `validation-limit`。进程重启后继续计算已有回执。没有回执的尝试仍计入总预算，不能作为审批证据。
- 单篇最多两轮修订。计费尝试在请求发送前写入同一账本。结构通过后仍需最终三档独立审校，三项分数均至少 4、`approved=true`、`issues=[]`，并通过 1.3 倍档位分离、每档至少六张有效词卡、逐段源文与保护内容检查。
- 若日志显示 `stalled`，不要靠重跑、重置缓存或放宽预算尝试解锁。先核对具体问题和稿件差异。
- 对审校明确指出的 TBT 解释缺项，原词义、定义、英文引句及紧接词卡的译注都符合已核对的情况时，可在本地补上 FCP 到 TTI 的范围与每项长任务超过 50 毫秒的计法。只改解释，仍须按新指纹独立复审。相同修订阶段已有调用记录时，恢复沿用原阶段及其重试限制。

## 离线回归

按 [永久事故清单及验收步骤](daily-testing.md) 复核实际执行结果。只回放登记的故障用 `npm run test:daily:incidents`，提交前用 `npm run test:daily:release`。原始账本回放和真实独立审校另行记录。

```bash
npm run test:daily:offline
npm run typecheck
```

离线入口隔离外部凭据并拒绝未模拟的网络连接。测试里的发布使用临时目录或临时文件系统 Git 仓库，合成记录不会进入真实发布链。
