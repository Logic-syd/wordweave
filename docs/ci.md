# Wordweave CI

[GitHub Actions](https://github.com/Logic-syd/wordweave/actions/workflows/extension-regression.yml) 的 `scope` 摘要列出网页、插件和每日阅读各自的检查级别。[工作流](../.github/workflows/extension-regression.yml) 保留原文件名，手动运行默认检查插件，也可选 `web`、`daily` 或 `all`。这套 CI 不负责部署、送审或生成每日文章。

[Netlify 单独判断是否构建网站](netlify.md#哪些改动会构建网站)。例如只改插件时，插件回归照跑，网站可以跳过。改动部署依赖时，即使 GitHub 复用了 `pre` 的测试结果，网站仍要构建。`npm run test:ci` 同时验证两套规则。

## 哪些改动会触发检查

| 场景 | 自动检查 |
| --- | --- |
| 只推送功能或修复分支 | 不单独启动。向 `pre` 或 `main` 提交或更新 PR 时启动，同一 PR 的旧运行会取消 |
| 普通 PR 进入 `pre` | 受影响模块执行 `quick`。共享翻译、公共依赖、CI 自身和无法归类的改动执行三组 `full` |
| 合入 `pre` | 对合入后的文件执行受影响模块的 `full` |
| `pre` 向 `main` 提交 PR，以及合入 `main` | 核对完整文件树和 GitHub 上的验证记录。匹配时标为 `reuse`，证据不足则对受影响模块补跑 `full` |
| 只改普通说明文档 | 检查分支数量和分流规则，三组业务检查标为 `skip`，不安装项目依赖 |
| 向 `daily-content` 推送发布数据 | 不触发本工作流 |

[分流脚本](../scripts/ci-scope.mjs) 对比 PR 合并候选与目标提交，或推送前后的两个提交，取全部文件涉及的模块。改名同时检查旧路径和新路径。网页样式只跑网页，插件换肤只跑插件，选稿脚本只跑每日阅读。涉及插件 API 时同时检查网页和插件。每日文章数据格式、定时函数与 Prisma 类型会影响网页和每日阅读。插件随包说明和 n8n 模板保留插件检查。

只复用本仓库 `pre` 对应提交的成功 push 记录。检查合并候选和该提交的 Git tree 是否相同，并逐个核实本次所需的 `模块 / full` 作业成功。缺少任一项、快测、取消、跳过、不同文件树或 GitHub API 读取失败均不能作为完整证据。先等 `pre` 检查结束再提发布 PR，可以减少重跑。若已复用插件检查，`main` 推送仍单独生成 L1 摘要，保留[可选通知](extension-n8n-gmail.md)。

## 本地复核

使用 Node 24，先运行 `npm ci`。修改分流规则后运行 `npm run test:ci`，新增路径时给[分流测试](../tests/ci-scope.test.mjs)补一对正反例。网页和每日检查先执行 `npm run db:generate` 生成本地类型，不需要数据库迁移。

| 模块 | 快测 | 完整检查 |
| --- | --- | --- |
| 网页 | `npm run test:web:unit` | 再执行 `npm run build:web` 和 `npm run test:web:e2e`，在本机 4179 端口启动独立生产构建，拦截未模拟的外部 HTTP 请求 |
| 插件 | `npm run test:extension:unit` 和 `npm run eval:l1` | `npm run test:extension:check` 已含快测、插件类型检查、页面与构建联调。可选原站存档只在本机验证 |
| 每日阅读 | `npm run test:daily:incidents` | `npm run test:daily:offline` 核对完整事故清单。改动每日测试或每周选稿时提前跑完整检查 |

网页和插件的浏览器用例需要 Chromium，安装方法见[回归流程](extension-regression-workflow.md#运行顺序)。每日检查还执行 `python3 -m unittest discover -s scripts/weekly`，使用 Python 3.12 与 lxml 6.1.1。CI 按模块做类型和 lint 检查，三组一起运行时由网页作业统一检查根项目，插件作业负责插件自身的 TypeScript 配置。

本地验证仍遵循[分支流程](branch-workflow.md)和[插件放行条件](extension-translation-evaluation.md#版本放行条件)。浏览器模拟、离线回放与真实模型评测分别记录。只在默认分支按配置发送插件通知，日常回归不使用模型密钥。
