import { dailyPolicy } from "./daily-policy.mjs";
import { publicationDateForRun } from "./daily-schedule.mjs";

// Treat run logs as untrusted. Only validated dates, fixed categories and GitHub numeric IDs
// are written to the public tracker. Never quote a job's output or title.
const titles = {
  "preparation-incomplete": "次日预制未就绪，请在凌晨发布前核对两篇审校及缓存",
  "weekly-selection": "周三选稿失败或未备齐 8 组新稿（16 篇）",
  "term-id": "翻译分块因词条 ID 格式不合规而重复生成",
  "publication-partial": "检查时仅发布一篇（1/2）",
  "publication-missing": "定时发布延迟，检查时当天文章仍缺失",
  "publication-blocked": "发布任务已触发，检查时仍无成品",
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
// Status is diagnostic only. Never copy a log-supplied URL, issue number,
// error message, free text or other instructions into the public tracker.
const observations = {
  active:
    "有发布任务仍在处理，第二篇可能追加中。待任务结束再判断是否最终缺篇。",
  failed: "发布任务已触发，最近一次运行失败。请核对对应的生成或交付工单。",
  untriggered: "检查时尚未发现目标日期的发布运行。",
  stale: "发布运行已创建，等待时间超过正常范围。",
  cancelled: "发布任务已触发，之后取消或跳过。",
  completed: "发布运行显示完成，公开成品尚未齐全。",
  unknown: "无法核实触发记录，请核对发布运行。",
};
function publisherStatus(logs) {
  const matches = [
    ...logs.matchAll(/(?:^|\s)\[daily-health\] publisher=([a-z]+)\r?$/gm),
  ];
  if (!matches.length) return;
  const status = matches[0][1];
  return matches.length === 1 && Object.hasOwn(observations, status)
    ? status
    : "unknown";
}
// A health check may run on behalf of an earlier publisher. Only a single,
// validated target line identifies the edition. Never use the issue date.
function issueDate(run, logs) {
  try {
    if (run.path.endsWith("daily-reading-health.yml")) {
      const matches = [
        ...logs.matchAll(
          /^(?:\d{4}-\d\d-\d\dT[\d:.]+Z +)?\[daily-health\] target=([^\r\n]*)\r?$/gm,
        ),
      ];
      if (matches.length !== 1 || !matches[0][1]) return;
      return publicationDateForRun({ requestedDate: matches[0][1] });
    }
    if (!run.created_at) return;
    if (run.path.endsWith("weekly-reading.yml"))
      return publicationDateForRun({ createdAt: run.created_at });
    if (!/^(Prepare|Publish) daily reading · /.test(run.display_title)) return;
    return publicationDateForRun({
      runTitle: run.display_title,
      createdAt: run.created_at,
    });
  } catch {
    // Keep an unassigned run visible. Never merge failures on a guessed date.
  }
}

function failureStep(job) {
  return (
    job?.steps?.find((s) => ["failure", "timed_out"].includes(s.conclusion))
      ?.name ?? ""
  );
}

// Fixed phase names are safe to share with the read-only timeline.
export function publisherFailurePhase(job) {
  const step = failureStep(job);
  if (!step) return "unknown";
  if (step === "Report the actual publication date and usage") return "report";
  if (/Check private configuration|Check OpenAI access/.test(step))
    return "credentials";
  if (
    /Publish any approved|Release prepared articles|Open the public content/.test(
      step,
    )
  )
    return "delivery";
  if (step.includes("Prepare and validate")) return "prepare";
  if (step.startsWith("Verify the previous daily ledger")) return "ledger";
  if (/npm ci|setup-node/.test(step)) return "dependencies";
  if (step.includes("checkout")) return "checkout";
  if (step.includes("cache")) return "cache";
  return "setup";
}

// The issue worker runs without TypeScript or dependencies. Accept only the
// exact records the publisher can emit, never quote a log-supplied field.
const decisions = new Map(
  Object.entries(dailyPolicy)
    .filter(([, rule]) => rule.level === "P0" || rule.level === "P1")
    .flatMap(([code, rule]) =>
      [undefined, "1", "2"].map((slot) => [
        JSON.stringify({ code, ...rule, slot }),
        { code, ...rule, slot },
      ]),
    ),
);
function incidentDecision(logs) {
  let selected;
  for (const match of logs.matchAll(
    /^(?:\d{4}-\d\d-\d\dT[\d:.]+Z +)?\[daily\] decision (\{[^\r\n]{1,160}\})\r?$/gm,
  )) {
    const decision = decisions.get(match[1]);
    if (
      decision &&
      (!selected ||
        decision.level < selected.level ||
        (selected.level === decision.level && decision.action === "stop"))
    )
      selected = decision;
  }
  return selected;
}

export function classify(run, job, logs) {
  if (
    run.path.endsWith("weekly-reading.yml") ||
    (!logs.includes("[daily] decision ") &&
      /Weekly reading (queue missing|source|date)/.test(logs))
  )
    return "weekly-selection";
  if ([run.conclusion, job?.conclusion].includes("timed_out")) return "timeout";
  if (run.path.endsWith("daily-reading-health.yml")) {
    if (
      failureStep(job) === "Verify prepared articles before midnight" ||
      job?.name === "readiness"
    )
      return "preparation-incomplete";
    if (logs.includes("Partial publication (1/2)"))
      return "publication-partial";
    if (logs.includes("has not been published")) {
      const status = publisherStatus(logs);
      if (status === "failed" || status === "cancelled")
        return "publication-blocked";
      if (status === "completed") return "delivery";
      if (status === "unknown" || status === "active") return "health";
      return "publication-missing";
    }
    if (
      /checksum|does not match the manifest|incomplete or has a different date|Invalid (?:duplicate )?daily index/i.test(
        logs,
      )
    )
      return "integrity";
    return "health";
  }
  const phase = publisherFailurePhase(job);
  if (
    phase === "delivery" &&
    failureStep(job) === "Release prepared articles after Berlin midnight" &&
    /^(?:\d{4}-\d\d-\d\dT[\d:.]+Z +)?\[daily\] available 1\/2 for \d{4}-\d\d-\d\d\r?$/m.test(
      logs,
    )
  )
    return "publication-partial";
  if (phase === "report") {
    // Actions echoes every branch of the inline report script. Only accept
    // one actual output line, never a quoted alternative or conflicting lines.
    const results = [
      ...logs.matchAll(
        /^(?:\d{4}-\d\d-\d\dT[\d:.]+Z +)?(部分发布 \(1\/2\)|发布完成 \(2\/2\)|本次未确认发布。)/gm,
      ),
    ];
    return results.length === 1 && results[0][1] === "部分发布 (1/2)"
      ? "publication-partial"
      : "delivery";
  }
  if (phase === "credentials" || phase === "delivery") return phase;
  if (phase !== "prepare") return "setup";
  const decision = incidentDecision(logs);
  if (decision) {
    const { code } = decision;
    if (["authentication", "credential", "configuration"].includes(code))
      return "credentials";
    if (code === "quota") return "budget";
    if (["needs-candidates", "retention"].includes(code)) return "retention";
    if (["source", "source-integrity"].includes(code))
      return "weekly-selection";
    if (
      [
        "unchanged",
        "cycle",
        "repeated-issue",
        "repair-limit",
        "source-copy",
        "ambiguous-card",
        "source-review",
        "needs-evidence",
        "terminology-residual",
        "approval",
      ].includes(code)
    )
      return "review";
    if (code === "validation-limit") return "schema";
    if (code !== "article") return "generation";
  }
  if (
    /词条 ID 重复|出现未声明的词条|"terms",[^\n]*\n[^\n]*\n[^\n]*"id"/.test(
      logs,
    )
  )
    return "term-id";
  if (/budget exhausted/i.test(logs)) return "budget";
  if (
    /English words must be within|retention must increase|needs-candidates/i.test(
      logs,
    )
  )
    return "retention";
  if (
    /editorial repair limit|stalled reason=(?:validation-limit|ambiguous-card|source-copy)/i.test(
      logs,
    )
  )
    return "review";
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
  const status = run.path.endsWith("daily-reading-health.yml")
    ? publisherStatus(logs)
    : undefined;
  const date = issueDate(run, logs);
  const cause = key === "setup" ? publisherFailurePhase(job) : key;
  const state =
    status ?? (key === "publication-partial" ? "failed" : run.conclusion);
  const prefix = date && `<!-- daily-incident:${date}:${cause}:`;
  const incident = prefix && `${prefix}${state} -->`;
  const advance = run.display_title?.startsWith("Prepare daily reading · ")
    ? "次日预制预警，尚未发布。请在柏林 00:00 前核对失败步骤和当日账本。\n\n"
    : "";
  const decision = incidentDecision(logs);
  const scope = {
    slot: "隔离单篇",
    generation: "停止新请求",
    journal: "冻结账本",
    delivery: "停止交付",
  };
  const severity = decision
    ? `本次处置 ${decision.level} · ${scope[decision.scope]} · ${decision.code}\n\n`
    : "";
  const record =
    advance +
    severity +
    (incident ? `${incident}\n${date} · ` : "") +
    `[失败记录 ${id} · 第 ${run.run_attempt} 次](${link})` +
    (status ? "\n\n" + observations[status] : "");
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
  const history = [found, ...comments].filter(trusted);
  if (history.some((i) => i.body?.includes(`(${link})`))) return;
  // GitHub returns comments oldest first. Compare only the latest observation
  // for this date and cause, so active → failed → active remains visible.
  if (found.state !== "closed" && incident) {
    const last = history
      .flatMap((i) => i.body?.split("\n") ?? [])
      .findLast((line) => line.startsWith(prefix));
    if (last === incident) return;
  }
  if (found.state === "closed")
    await issues.update({ ...target, state: "open", state_reason: "reopened" });
  await issues.createComment({
    ...target,
    body: record + "\n\n请核对是否复发，保留原有检查点和预算。",
  });
}
