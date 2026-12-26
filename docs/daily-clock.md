# 独立的每日触发时钟

目标是降低 GitHub 原生 `schedule` 延迟造成的缺更。沿用现有 Netlify 网站来触发 GitHub 的 `workflow_dispatch`，文章生成、审校、缓存、预算和发布继续由原作业处理。不增加模型入口、数据库或队列，也不把 OpenAI Key 放进 Netlify。

## 当前状态

独立触发依赖已部署的生产 Functions 和 `DAILY_CLOCK_GITHUB_TOKEN`。未配置时函数返回 `unconfigured`，不发请求。有效调度窗口内以 HTTP 503 标明缺少配置，窗口外返回 HTTP 200。正常派发的 HTTP 202 仅表示 GitHub 接受请求。还需核对同日自动运行的创建时间、启动时间和公开清单。

2026-12-08 验证：35 项时钟、日期和缺更检查测试，TypeScript、修改文件 lint、网站生产构建、独立函数 esbuild 打包和语法检查通过。使用已确认发布两篇的 12 月 8 日期次做真实 API 联调：[48032947319](https://github.com/Logic-syd/wordweave/actions/runs/48032947319)。这是开发环境对 GitHub 触发入口的验证，不是 Netlify 生产令牌已配置或晚间定时已经运行的证明。

## 触发安排

| 柏林时间 | 操作 | 目标日期 |
| --- | --- | --- |
| 23:00 | 触发生成 | 次日 |
| 23:20 | 触发公开成品检查 | 同一次日 |
| 23:30 | 触发一次续跑 | 同一次日 |
| 23:55 | 再检查公开成品 | 同一次日 |

Netlify cron 为 UTC：`0,20,30,55 21,22 * * *`。函数以 `Europe/Berlin` 筛选真正的 23 点，自动适配冬夏令时；另一个 UTC 小时直接跳过。允许不足五分钟的冷启动延迟，超出窗口跳过而不猜测错日期。每次都给 GitHub 传明确的 `date`，不依赖手动触发默认「今天」的行为。

收到 GitHub 204 只记为 `dispatched`，不能记为文章生成成功。23:20、23:55 检查读取实际公开文件。原有 GitHub 排程、次晨检查、全局串行锁和按篇发布保留；重复触发复用同日期成品、检查点与累计预算，不开启额外恢复额度。

这是对 GitHub 定时事件的独立触发路径。GitHub runner 仍可能排队，Netlify 也不提供本项目已验证的准点保证；不能把接入描述为 23:00 必定完成文章。

## 启用：只需配置生产令牌

1. 在 GitHub 创建或使用 fine-grained personal access token：Resource owner 为 `Logic-syd`，Only selected repositories 为 `wordweave`，Repository permissions 中 **Actions: Read and write**。本触发器不需要 Secrets、Contents 写入或账户管理权限。
2. 打开 Netlify 控制台，选择当前 `weavie` 项目 → **Environment variables**，新增 **`DAILY_CLOCK_GITHUB_TOKEN`**，值填写真实令牌。标记为敏感值，作用范围选 **Functions**，部署环境选 **Production**。若界面要求不同套餐才能细分范围，仍不得使用 `NEXT_PUBLIC_` 名称或写进仓库。
3. 重新部署生产版本，使 Functions 获取变量。在 **Functions** 中找到 `daily-reading-clock`，确认有 Scheduled 标记和下一次执行时间。
4. 可以点 **Run now** 检查部署和配置。窗口外返回 `outside_window` 是正常情况，不会生成文章；未配置时返回 `unconfigured`。真正触发后还应核对 GitHub run 与公开日期和实际篇数。

不要把令牌贴进聊天、源码或截图。受管云环境里的域名绑定占位值不能当作真实令牌复制到 Netlify。令牌过期、撤销或权限不足会返回固定的 HTTP 错误并在函数日志中失败，需在 Netlify 更新变量、重新部署。移除变量并部署即可停用；GitHub 原定时任务继续保留。

## 验证与排查

```bash
# 默认只计算时间和日期，不请求 GitHub，即使环境里已有令牌。
node scripts/daily-clock.mjs --at 2026-12-08T22:00:00Z

npx vitest run tests/daily-clock.test.ts tests/daily-schedule.test.ts tests/daily-health.test.ts
```

维护者若需做真实联调，可以明确加 `--dispatch`，并用已完成历史日期对应的柏林 23 点时刻，先确认该日期公开成品已完整发布。CLI 可复用开发环境现有的 GitHub 凭据；生产函数只读取自己的 `DAILY_CLOCK_GITHUB_TOKEN`。不要用未来日期测试真实生成，也不要将 dry run 或 API 204 当作生产时钟已经启用的证据。

日志只记录时段、日期、工作流及触发状态，不记录令牌、响应正文或底层网络错误。函数只调用固定仓库的两个固定工作流和 `main`，忽略外部请求中的日期、分支及预算参数。Netlify 的生产 Scheduled Function 不允许通过公开 URL 直接调用，预览分支也不会自动运行其排程。

参考官方文档（2026-12-08 核对）：

- [GitHub schedule：高负载时可能延迟或丢弃](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- [GitHub workflow dispatch：需要 Actions 写入权限](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
- [Netlify Scheduled Functions：UTC、仅正式部署排程、不可公开 URL 调用](https://docs.netlify.com/build/functions/scheduled-functions/)
