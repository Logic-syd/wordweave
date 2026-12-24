// Treat run logs as untrusted. Only fixed categories and GitHub numeric IDs
// are written to the public tracker. Never quote a job's output or title.
const titles = {
  "weekly-selection": "周三选稿失败或未备齐 8 组新稿（16 篇）",
  "term-id": "翻译分块因词条 ID 格式不合规而重复生成",
  "publication-partial": "检查时仅发布一篇（1/2）",
  "publication-missing": "定时发布延迟，检查时当天文章仍缺失",
  integrity: "公开文章与清单校验失败",
  health: "无法完成公开文章检查",
  credentials: "每日阅读模型配置或访问检查失败",
  budget: "生成达到当日预算上限",
  retention: "英文保留量修订未通过",
  review: "审校修订未通过",
  schema: "生成结果字段校验失败",
  citation: "词卡原句或引用不匹配",
  delivery: "审核通过的文章发布失败",
  timeout: "每日阅读任务超时",
  setup: "每日阅读运行环境准备失败",
  generation: "每日阅读生成失败",
};
export function classify(run, job, logs) {
  if (
    run.path.endsWith("weekly-reading.yml") ||
    /Weekly reading (queue missing|source|date)/.test(logs)
  )
    return "weekly-selection";
  if ([run.conclusion, job?.conclusion].includes("timed_out")) return "timeout";
  if (run.path.endsWith("daily-reading-health.yml")) {
    if (logs.includes("Partial publication (1/2)"))
      return "publication-partial";
    if (logs.includes("has not been published")) return "publication-missing";
    if (
      /checksum|does not match the manifest|incomplete or has a different date/i.test(
        logs,
      )
    )
      return "integrity";
    return "health";
  }
  const step = job?.steps?.find((s) => s.conclusion === "failure")?.name ?? "";
  if (/Check private configuration|Check OpenAI access/.test(step))
    return "credentials";
  if (/Publish any approved|Open the public content/.test(step))
    return "delivery";
  if (!step.includes("Prepare and validate")) return "setup";
  if (
    /词条 ID 重复|出现未声明的词条|"terms",[^\n]*\n[^\n]*\n[^\n]*"id"/.test(
      logs,
    )
  )
    return "term-id";
  if (/budget exhausted/i.test(logs)) return "budget";
  if (/English words must be within|retention must increase/i.test(logs))
    return "retention";
  if (/editorial repair limit/i.test(logs)) return "review";
  if (/word-card (sentence|quotation)|词卡原句与/.test(logs)) return "citation";
  if (/JSON Schema 校验|invalid_format|invalid_type/.test(logs))
    return "schema";
  return "generation";
}
export async function reportFailure(client, repo, id, attempt) {
  if (!/^\d+$/.test(id)) throw new Error("Invalid run ID");
  const { actions, issues } = client.rest;
  const params = { ...repo, run_id: Number(id) };
  const run = (
    attempt
      ? await actions.getWorkflowRunAttempt({
          ...params,
          attempt_number: Number(attempt),
        })
      : await actions.getWorkflowRun(params)
  ).data;
  if (
    ![
      ".github/workflows/weekly-reading.yml",
      ".github/workflows/daily-reading.yml",
      ".github/workflows/daily-reading-health.yml",
    ].includes(run.path) ||
    run.head_branch !== "main" ||
    !["failure", "timed_out", "startup_failure"].includes(run.conclusion) ||
    !["workflow_run", "schedule", "workflow_dispatch"].includes(run.event)
  )
    throw new Error("Expected a failed daily reading run on main");
  const jobs = (
    await actions.listJobsForWorkflowRunAttempt({
      ...params,
      attempt_number: run.run_attempt,
    })
  ).data.jobs;
  const job = jobs.find((j) => ["failure", "timed_out"].includes(j.conclusion));
  let logs = "";
  if (job) {
    try {
      const result = await actions.downloadJobLogsForWorkflowRun({
        ...repo,
        job_id: job.id,
      });
      logs = Buffer.from(result.data).toString("utf8").slice(-150000);
    } catch {
      console.warn("Logs unavailable, grouping by failed step.");
    }
  }
  const key = classify(run, job, logs);
  const marker = `<!-- daily-bug:${key} -->`;
  const link = `https://github.com/${repo.owner}/${repo.repo}/actions/runs/${id}/attempts/${run.run_attempt}`;
  const record = `[失败记录 ${id} · 第 ${run.run_attempt} 次](${link})`;
  const all = await client.paginate(issues.listForRepo, {
    ...repo,
    labels: "bug",
    state: "all",
    per_page: 100,
  });
  const trusted = (i) =>
    [repo.owner.toLowerCase(), "github-actions[bot]"].includes(
      i.user?.login?.toLowerCase(),
    );
  const found = all.find(
    (i) => !i.pull_request && trusted(i) && i.body?.startsWith(marker),
  );
  if (!found) {
    const body = [
      marker,
      record,
      "",
      "- [ ] 复现并定位原因",
      "- [ ] 添加失败回归用例并提交修复",
      "- [ ] 验证实际运行、两篇文章和清单校验值后关闭",
      "",
      "按 [每日阅读故障处理流程](https://github.com/Logic-syd/wordweave/blob/main/docs/daily-bugs.md) 跟进。",
    ].join("\n");
    const created = await issues.create({
      ...repo,
      title: "[每日阅读] " + titles[key],
      body,
      labels: ["bug"],
    });
    console.log("Created issue", created.data.number);
    return;
  }
  const target = { ...repo, issue_number: found.number };
  const comments = await client.paginate(issues.listComments, {
    ...target,
    per_page: 100,
  });
  console.log("Matched issue", found.number);
  if ([found, ...comments].some((i) => trusted(i) && i.body?.includes(link)))
    return;
  if (found.state === "closed")
    await issues.update({ ...target, state: "open", state_reason: "reopened" });
  await issues.createComment({
    ...target,
    body: record + "\n\n请核对是否复发，保留原有检查点和预算。",
  });
}
