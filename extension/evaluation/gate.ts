import { z } from "zod";
import manifest from "../manifest.json";
import { directions, suite } from "./run";
import { grade } from "./review";

// Each provider and language direction stands on its own. Ratios are checked
// before rounding, and only after every case has both scores.
export const limits = {
  minAccuracy: 2 / 3,
  minFluency: 2.5,
  minRecall: 0.6,
  maxZeroShown: 1,
} as const;
const required = ["openai", "deepseek"] as const;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const candidate = z.object({
  status: z.literal("passed"),
  version: z.literal(manifest.version),
  sha256: digest,
  engine: digest,
  l1: z.object({
    schema: z.literal(1),
    version: z.literal(manifest.version),
    suite: z.literal(suite),
    kind: z.literal("fixture"),
    retention: z.literal("medium"),
    passed: z.boolean(),
    groups: z.array(
      z.object({
        provider: z.enum(["google", "openai", "deepseek"]),
        direction: z.string(),
        total: z.number().int(),
        targets: z.number().int(),
        hits: z.number().int().nonnegative(),
        missed: z.array(z.string()),
        failed: z.array(z.string()),
        requestError: z.boolean(),
      }),
    ),
  }),
});

export type ReviewFiles = { key: unknown; scores: unknown };
export function releaseGate(
  receipt: unknown,
  build: { sha256?: string; engine: string },
  reviews: ReviewFiles[],
) {
  const blocked: string[] = [];
  const pending: string[] = [];
  const warnings: string[] = [];
  const coverage: string[] = [];
  const result = candidate.safeParse(receipt);
  if (z.object({ status: z.literal("failed") }).safeParse(receipt).success) {
    blocked.push("本轮离线回归或打包失败，查看 extension-check/summary.md。");
  } else if (!result.success || !build.sha256) {
    pending.push(
      "缺少当前版本的完整候选包记录或 ZIP，请运行 npm run extension:release。",
    );
  } else {
    const { sha256, engine, l1 } = result.data;
    if (sha256 !== build.sha256)
      blocked.push("候选 ZIP 与本轮已测试包的 SHA-256 不符。");
    if (engine !== build.engine)
      pending.push("翻译代码已变化，请重新生成候选包。");
    if (!l1.passed) blocked.push("L1 硬性检查失败。");
    const providers = [...required, "google"];
    if (l1.groups.length !== providers.length * directions.length)
      pending.push("L1 分组数量异常。");
    for (const provider of providers) {
      for (const { name, samples } of directions) {
        const label = `L1 · ${provider} · ${name}`;
        const g = l1.groups.find(
          (x) => x.provider === provider && x.direction === name,
        );
        const targets = samples.filter((c) => c.target).map((c) => c.id);
        if (!g || g.total !== samples.length || g.targets !== targets.length) {
          pending.push(label + " 题数不全。");
        } else if (
          g.requestError ||
          g.failed.length ||
          (provider !== "google" && g.missed.length)
        ) {
          blocked.push(label + " 存在硬性错误。");
        } else if (
          g.hits + g.missed.length !== targets.length ||
          new Set(g.missed).size !== g.missed.length ||
          g.missed.some((id) => !targets.includes(id))
        ) {
          pending.push(label + " 指定表达统计异常。");
        } else if (g.missed.length) {
          warnings.push(label + " 指定词未选中 " + g.missed.join("、"));
        }
      }
    }
  }

  const offlineVerified = result.success && !blocked.length && !pending.length;
  const l1Count = offlineVerified
    ? result.data.l1.groups.reduce((n, g) => n + g.total, 0)
    : null;
  const covered = new Set<string>();
  for (const { key, scores } of reviews) {
    let report: ReturnType<typeof grade>;
    try {
      // Recompute from the original ballot and key. Never trust a percentage
      // copied out of a report or a user's edited summary.json.
      report = grade(key, scores);
    } catch {
      pending.push(
        "L2 批次、题库或评分无效，请使用配套的 private.json 和导出评分。",
      );
      continue;
    }
    if (report.demo) {
      pending.push("演练数据不能用于放行。");
      continue;
    }
    const runs = report.versions.filter((v) => v.engine === build.engine);
    if (!runs.length) {
      pending.push("L2 缺少与当前翻译代码一致的实采记录。");
      continue;
    }
    if (report.missing.length)
      pending.push("L2 缺双侧评分 " + report.missing.join("、"));
    for (const v of runs) {
      const source = `L2 · ${v.provider} · ${v.runId.slice(0, 8)}`;
      if (v.invalidRows.length)
        blocked.push(
          source + " 漏译或采集检查失败 " + v.invalidRows.join("、"),
        );
      const complete =
        v.requests >= directions.length &&
        /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(v.version) &&
        (v.provider === "google" || !!v.model?.trim());
      if (!complete) {
        pending.push(source + " 缺少实采信息。");
      } else if (!report.missing.length) {
        covered.add(v.provider);
        coverage.push(
          `${source} · v${v.version} · ${report.paired}/${report.total}`,
        );
      }
      for (const d of v.byDirection) {
        const f = d.findings;
        const note = (ids: string[], label: string, fail = true) => {
          if (ids.length)
            (fail ? blocked : warnings).push(
              `${source} · ${d.name} · ${label} ${ids.join("、")}`,
            );
        };
        note(f.meaning, "严重或致命误译");
        note(f.structure, "结构错误");
        note(f.wrongCard, "词卡错误");
        note(f.unreadable, "流畅度 1 分");
        // A confirmed defect still counts if unrelated ballots are missing.
        // Only compute group thresholds with the full denominator.
        if (report.missing.length) continue;
        note(
          f.minor,
          `轻微偏差（准确 ${d.accurate}/${d.paired}，至少 ${Math.ceil(d.paired * limits.minAccuracy)} 题）`,
          (d.accuracy ?? 0) < limits.minAccuracy,
        );
        note(
          f.awkward,
          `表达生硬（流畅度 ${d.fluency?.toFixed(2)}，至少 ${limits.minFluency}）`,
          (d.fluency ?? 0) < limits.minFluency,
        );
        note(
          f.missed,
          `未命中指定词（命中 ${d.hits}/${d.targets}，至少 ${Math.ceil(d.targets * limits.minRecall)} 题）`,
          (d.recall ?? 0) < limits.minRecall,
        );
        note(
          f.absent,
          `指定题无词卡（${d.zeroShown} 题，最多 ${limits.maxZeroShown} 题）`,
          d.zeroShown > limits.maxZeroShown,
        );
      }
    }
  }
  for (const provider of required)
    if (!covered.has(provider))
      pending.push(
        `缺 ${provider === "openai" ? "OpenAI" : "DeepSeek"} 完整 L2 实采评分。`,
      );
  const status = blocked.length
    ? "blocked"
    : pending.length
      ? "pending"
      : "pass";
  return {
    status,
    version: manifest.version,
    suite,
    l1Count,
    ...build,
    blocked,
    pending,
    warnings,
    coverage,
  } as const;
}

export function gateReport(data: ReturnType<typeof releaseGate>) {
  const label = { pass: "可放行", pending: "待补证据", blocked: "不放行" };
  const section = (heading: string, lines: string[]) =>
    lines.length ? ["", "### " + heading, ...lines.map((s) => "- " + s)] : [];
  return [
    `## ${data.version} 翻译质量 · ${label[data.status]}`,
    "",
    "候选包 SHA-256　" + (data.sha256 ?? "未找到"),
    ...(data.l1Count === null
      ? []
      : [
          "",
          `本轮离线回归及 ZIP 校验通过，L1 固定回放 ${data.l1Count}/${data.l1Count}。`,
        ]),
    ...section("阻断项", data.blocked),
    ...section("待补证据", data.pending),
    ...section("可随版本保留的提醒", data.warnings),
    ...section("完整评分", data.coverage),
    "",
    "这里只判断插件回归和翻译质量。真机升级、权限与隐私披露仍按发布清单核对。",
    "",
  ].join("\n");
}
