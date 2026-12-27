# Wordweave 插件回归邮件提醒

配置通知并启用工作流后，默认分支的插件检查可由 GitHub Actions 向 n8n 发送插件作业结论和 L1 精简摘要。复用已通过的 pre 完整检查时，主线重新执行 L1。n8n 按题号对照固定基线，必要时让 Gmail 向一个固定地址发纯文本邮件。仅涉及插件离线回归。网页每日文章、L2 实采、付费模型和商店发布流程均不受影响。

## 准备文件

- [自动邮件模板](wordweave-gmail.n8n.json)用于 n8n。之前的 [手动演练模板](wordweave-l1.n8n.json)可以保留。
- [Wordweave CI](../.github/workflows/extension-regression.yml) 和本分支的插件评测代码需要一起进入 GitHub 默认分支。运行 `npm run test:extension:check` 应能执行插件回归并写出 `test-results/translation-eval/summary.json`。如果默认分支还没有这个命令，单独复制 YAML 会失败。新工作流合并到默认分支后才会出现手动运行入口。
- 下文按 n8n Cloud 和仓库 `Logic-syd/wordweave` 说明。如果使用自托管，请提供 GitHub 托管运行器能访问的 HTTPS 生产地址，并按 [Google OAuth 文档](https://docs.n8n.io/integrations/builtin/credentials/google/oauth-single-service/) 配置 Gmail API、OAuth 客户端和回调地址。模板使用 Webhook 2.3 和 Gmail 2.2，在 n8n 3.6.5 上验证了工作流逻辑。

## 一次性配置

1. 在 [n8n](https://app.n8n.cloud/) 新建工作流，在画布菜单选择 **Import JSON** 或 **Import from File**，导入 `wordweave-gmail.n8n.json`。也可在空白画布上直接粘贴整个 JSON。
2. 打开 **GitHub Actions** 节点。保留 POST 和 Header Auth，新建 Header Auth 凭据。在凭据中的 **Name** 填 `X-Wordweave-Token`，**Value** 填一串至少 32 个字符的随机密钥。在本机终端运行 `openssl rand -hex 32` 可生成 64 个字符。保存好这串值，稍后在 GitHub 用同一串。凭据的显示名可自选。
3. 打开 **Gmail 发给自己**，创建 Gmail OAuth2 凭据，点 **Sign in with Google** 授权发件账号。将 **To** 固定填写为自己的收件邮箱。保留模板里的主题、纯文本和正文表达式。无需把 Gmail 密码或 OAuth 令牌交给 GitHub。
4. 保存并点 **Publish**。在 Webhook 节点复制 **Production URL**。临时 Test URL 只在监听时有效，Actions 会拒绝标准的 `/webhook-test/` 地址。
5. 到 [GitHub 仓库的 Actions secrets](https://github.com/Logic-syd/wordweave/settings/secrets/actions)，点 **New repository secret** 两次。

| Repository secret | 填入内容 |
| --- | --- |
| `WORDWEAVE_N8N_URL` | 第 4 步复制的完整 HTTPS Production URL |
| `WORDWEAVE_N8N_TOKEN` | 第 2 步的随机密钥原值，无需加 Bearer 前缀 |

密钥仅填入两个平台的凭据界面。模板、仓库、工单、聊天及截图里都不要放密钥。

## 首次验收

在 [Actions → Wordweave CI](https://github.com/Logic-syd/wordweave/actions/workflows/extension-regression.yml) 点 **Run workflow**，选择默认分支，检查范围选 `extension`，勾选 **Send one test email…**，再运行。该选项会执行整套离线检查，结束后通过已配置的 Gmail 真实发一封带 `[测试]` 前缀的邮件。检查本身有问题时，同一封测试邮件告知具体问题。日常无需勾选。

在运行摘要里查 **Optional n8n notification**。正常情况下会显示 Gmail 已接受发送请求。确认收件箱中有 GitHub 运行链接。再手动运行一次且不勾选测试选项，检查通过、没有新漏选时应保持静默。

| 情形 | 行为 |
| --- | --- |
| 默认分支推送涉及插件，或手动选择默认分支的插件或全部检查 | 测试完成后检查通知条件 |
| PR、其他分支、取消的运行、缺少两个 secrets 之一 | 不向 n8n 发送数据 |
| 安装依赖失败、L1 硬性失败、缺少有效摘要、L1 后续测试失败 | 发包含运行链接的排查邮件 |
| 相对固定基线新增漏选 | 邮件列出接口格式、翻译方向和题号。漏选本身不改变回归结论 |
| 题库标识或有效分组的样本数不同 | 在 GitHub 运行摘要中提醒复核基线，常规运行不发误报 |
| 生产地址、密钥、网络、Gmail 授权异常 | GitHub 显示脱敏警告。检查结论保留。修复后手动重跑 |

## 维护边界

- 通知 job 不检出项目，不安装依赖。发送字段只包括仓库、运行编号、尝试次数、测试标志、结论和白名单内的 L1 计数及题号。Webhook 不接受动态收件地址。n8n 默认关闭此流程的执行详情保存，排查优先看 Actions 摘要。
- 对照为 1.4.16 的 18 题离线回放（G2 用 Torwart 检查冠词保护），三种响应格式、三种语言方向。相对同一基线持续存在的退步在新的运行中仍会提醒。需要更新基线时，先人工确认同题库的完整通过结果，再替换「检查结果与基线」Code 节点开头 `const baseline = ...` 的对象，并重新发布。只使用 `summary.json`。增加语言、接口或修改字段时同步检查两端白名单。
- n8n 在 Gmail 成功后用工作流静态数据记录最近 100 次已通知的仓库、运行编号和尝试次数。顺序重复投递会跳过。重跑产生新的尝试次数，允许再发。并发投递或在发送成功后、写入状态前中断，仍有可能重复。当前没有后台补发队列。
- GitHub Actions 若根本没有启动，或运行器整体中断，本流程也可能收不到请求。定时缺更检查需要独立的监控入口。
- 本地执行 `npm run test:extension:unit` 可复测分流。`tests/extension-notification.test.ts` 直接运行 JSON 中的判断和回执逻辑，不连接 GitHub 或 Gmail。
