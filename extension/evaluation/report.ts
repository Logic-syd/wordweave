import { cases } from "./cases";
import { directions, type Run } from "./run";
import type { grade } from "./review";

const issueNames: Record<string, string> = {
  "missing-version": "未生成版本",
  "missing-row": "漏段",
  "batch-error": "批次失败",
  empty: "译文为空",
  "source-order": "原文或顺序变化",
  marker: "残留标记",
  "card-reference": "词卡错位",
  "card-count": "词卡数不符",
  "card-example": "原句、译句或词形错误",
  "draft-changed": "底稿、链接或代码变化",
  target: "指定表达不符",
  padding: "无目标时强行嵌词",
};

export function offlineReport(runs: Run[]) {
  const summary = [
    "## L1 · 翻译回归",
    "",
    "固定译文经过插件实际翻译流程。每个接口格式分别回放同一套题，未调用真实服务。指定命中统计与题库词形和词义完全一致的词卡。免费翻译从本地选词，指定命中只作观察。",
    "",
    "| 模拟格式 | 方向 | 硬性检查通过 | 指定命中 | 纯译对照 | 候选 → 采用 | 本地补入 | 模拟请求 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  const errors: string[] = [];
  const observations: string[] = [];
  // Whitelist only aggregate counts and public fixture IDs. A report can
  // contain translated text, explanations, or unexpected provider content.
  const groups = [];
  for (const run of runs) {
    for (const [i, { name, samples }] of directions.entries()) {
      const { requests, draft } = run.groups[i];
      const failed: string[] = [],
        missed: string[] = [];
      const passed = samples.filter((c) => {
        const row = run.rows.find((r) => r.id === c.id)!;
        if (!row.issues.length) return true;
        failed.push(c.id);
        errors.push(
          [
            run.provider,
            c.id,
            c.topic,
            row.issues.map((code) => issueNames[code] ?? code).join("、"),
          ].join(" · "),
        );
        return false;
      });
      const targets = samples.filter((c) => c.target).length;
      let hits = 0;
      for (const { id, target } of passed) {
        if (!target) continue;
        const { cards } = run.rows.find((r) => r.id === id)!;
        if (
          cards.some((c) => c.form === target[0] && c.meaning === target[1])
        ) {
          hits++;
        } else {
          missed.push(id);
          const displayed = cards.length
            ? "实际展示 " + cards.map((c) => c.form).join("、")
            : "无词卡";
          observations.push(
            [run.provider, name, id, "目标 " + target[0], displayed].join(
              " · ",
            ),
          );
        }
      }
      const pure = passed.filter((c) => !c.target).length;
      const requestError =
        run.provider === "google"
          ? requests !== samples.length
          : requests !== 1 || !draft;
      if (requestError)
        errors.push(
          run.provider + " · " + name + " · 异常请求次数或缺少底稿统计",
        );
      groups.push({
        provider: run.provider,
        direction: name,
        total: samples.length,
        targets,
        hits,
        missed,
        failed,
        requestError,
      });
      summary.push(
        `| ${run.provider} | ${name} | ${passed.length}/${samples.length} | ${hits}/${targets} | ${pure}/${samples.length - targets} | ${draft ? draft.candidates + " → " + draft.selected : "—"} | ${draft?.supplemented ?? "—"} | ${requests} |`,
      );
    }
  }
  if (observations.length)
    summary.push(
      "",
      "### 选词待核对",
      "",
      "以下题目的译文完整，指定表达未按题库原样展示。其他合理表达留给人工判断。",
      "",
      ...observations.map((s) => "- " + s),
    );
  if (errors.length)
    summary.push("", "### 需要排查", "", ...errors.map((e) => "- " + e));
  summary.push(
    "",
    `共 ${cases.length} 道不同题目。接口只模拟了回包格式，不能据此比较服务商。语义和自然度进入 L2 盲评。`,
    "",
  );
  return {
    passed: errors.length === 0,
    metrics: {
      schema: 1,
      kind: runs[0].kind,
      suite: runs[0].suite,
      version: runs[0].version,
      retention: runs[0].retention,
      passed: errors.length === 0,
      groups,
    },
    observations,
    errors,
    summary: summary.join("\n"),
  };
}

export function scoredReport(data: ReturnType<typeof grade>) {
  const pct = (n: number | null) =>
    n === null ? "—" : (n * 100).toFixed(1) + "%";
  const lines = [
    "## L2 · " + (data.demo ? "演练评分（模拟数据）" : "双版本翻译盲评"),
    "",
    `已完整配对 ${data.paired}/${data.total} 题，收到 ${data.submitted} 条评分。仅同题两份均已填写才参与比较。`,
    ...(data.missing.length
      ? ["", "尚未配对　" + data.missing.join("、")]
      : []),
    "",
    "| 版本 | 方向 | 配对 | 无译文 | 致命 | 严重 | 轻微 | 准确率 | 流畅度 | 结构失败 | 词卡精确率 | 指定命中率 | 有目标零展示 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  const details: string[] = [];
  data.versions.forEach((v, i) => {
    const label = "V" + (i + 1);
    for (const d of v.byDirection) {
      lines.push(
        `| ${label} | ${d.name} | ${d.paired} | ${d.failed} | ${d.critical} | ${d.major} | ${d.minor} | ${pct(d.accuracy)} | ${d.fluency?.toFixed(2) ?? "—"} | ${d.structuralFailures} | ${pct(d.precision)} (${d.correct}/${d.cards}) | ${pct(d.recall)} (${d.hits}/${d.targets}) | ${d.zeroShown} |`,
      );
      if (d.investigate.length)
        details.push(
          label + " · " + d.name + " 需回查　" + d.investigate.join("、"),
        );
    }
    details.push(
      data.demo
        ? label + " · " + (i ? "人工改写样本" : "固定对照样本")
        : `${label} · ${v.provider} · ${v.model ?? "免费翻译"} · 插件 ${v.version} · 批次 ${v.runId} · 整轮请求 ${v.requests} 次 · ${v.durationMs} ms · 输入 / 输出 Token ${v.inputTokens ?? "—"} / ${v.outputTokens ?? "—"}`,
    );
  });
  return [
    ...lines,
    "",
    ...details.map((d) => "- " + d),
    "",
    "未返回译文按致命和结构失败计入，流畅度只对有译文的样本取平均。破折号表示分母为零或缺少用量。版本按创建盲评时的输入顺序列出，各方向内平衡随机分配甲乙位置。",
    "",
  ].join("\n");
}
