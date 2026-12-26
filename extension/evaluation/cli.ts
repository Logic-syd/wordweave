import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import manifest from "../manifest.json";
import { cases } from "./cases";
import { engineDigest } from "./engine";
import { gateReport, releaseGate, type ReviewFiles } from "./gate";
import { liveProvider, requestLimits } from "./provider";
import { offlineReport, scoredReport } from "./report";
import { blindData, demoRun, grade, prepareReview } from "./review";
import { reviewPage } from "./review-page";
import { collect, replayTransport, runSchema, type Run } from "./run";

const local = ".local/translation-eval";
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const save = (path: string, data: unknown) =>
  writeFile(
    path,
    typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n",
    { mode: 0o600 },
  );
const fixture = (provider: Run["provider"]) =>
  collect(provider, replayTransport(provider), "fixture");

async function l1() {
  const output = "test-results/translation-eval";
  await mkdir(output, { recursive: true });
  const runs = await Promise.all([
    fixture("openai"),
    fixture("deepseek"),
    fixture("google"),
  ]);
  const { summary, passed, errors, observations, metrics } =
    offlineReport(runs);
  await save(output + "/summary.json", metrics);
  await save(output + "/report.md", summary);
  await save(output + "/report.json", {
    passed,
    errors,
    observations,
    runs,
    engine: engineDigest(),
  });
  console.log(summary);
  if (!passed) process.exitCode = 1;
}

async function pair(a: Run, b: Run) {
  const plan = prepareReview(a, b);
  const { batch, items, demo } = blindData(plan);
  const dir = local + "/" + (demo ? "demo-" : "review-") + batch;
  await mkdir(dir, { recursive: true });
  await save(dir + "/private.json", plan);
  await save(dir + "/review.html", reviewPage(batch, items, demo));
  console.log(
    (demo ? "演练 · 无真实请求\n" : "") +
      "请打开 " +
      dir +
      "/review.html\n只分享 review.html。评分后保留本机的 private.json 用来还原版本。",
  );
}

async function capture(args: string[]) {
  const provider = z.enum(["openai", "deepseek", "google"]).parse(args[0]);
  const confirmed = args.length === 2 && args[1] === "--live";
  if (!confirmed && args.length !== 1) throw new Error();
  console.log(
    `${provider} · ${cases.length} 道固定题 · 3 个方向 · 含重试最多 ${requestLimits[provider]} 次请求。`,
  );
  if (!confirmed) {
    console.log(
      "仅预览，未发请求。追加 --live 才会访问服务，使用 AI 可能产生费用。",
    );
    return;
  }
  const transport = liveProvider(provider, process.env);
  if (
    transport.ai &&
    (!/^[\w.:-]{1,120}$/.test(transport.ai.model!) ||
      transport.ai.model!.includes(transport.ai.apiKey))
  )
    throw new Error();
  await mkdir(local, { recursive: true });
  const engine = engineDigest();
  const run = await collect(provider, transport, "live");
  run.engine = engine;
  const file = local + "/" + provider + "-" + run.runId + ".json";
  const affected = run.rows.filter((r) => r.issues.length);
  await save(file, run);
  console.log(
    `采集已保存 ${file}\n请求 ${run.requests} 次 · 耗时 ${run.durationMs} ms · 输入 / 输出 Token ${run.inputTokens ?? "—"} / ${run.outputTokens ?? "—"}`,
  );
  if (affected.length) {
    console.error(
      "需检查的样例",
      affected.map((r) => r.id + " " + r.issues.join(",")).join(" / "),
    );
    process.exitCode = 1;
  }
}

// This command is strictly offline. A release receipt is created only by the
// full check runner, never by building a ZIP or running L1 alone.
async function gate(args: string[]) {
  const dir = "test-results/extension-check";
  await mkdir(dir, { recursive: true });
  const receipt = await read(dir + "/candidate.json").catch(() => null);
  const version = manifest.version;
  const archive = await readFile(
    `extension/release/v${version}/wordweave-chrome-${version}.zip`,
  ).catch(() => null);
  const sha256 = archive
    ? createHash("sha256").update(archive).digest("hex")
    : undefined;
  const inputs: ReviewFiles[] = [];
  for (let i = 0; i < args.length; i += 2) {
    inputs.push({
      key: await read(args[i]).catch(() => null),
      scores: await read(args[i + 1]).catch(() => null),
    });
  }
  const decision = releaseGate(
    receipt,
    { sha256, engine: engineDigest() },
    inputs,
  );
  const summary = gateReport(decision);
  await save(dir + "/gate.json", decision);
  await save(dir + "/gate.md", summary);
  console.log(summary);
  process.exitCode = { pass: 0, blocked: 1, pending: 2 }[decision.status];
}

async function main([action, ...args]: string[]) {
  if (action === "gate") return gate(args);
  if (action === "l1" && !args.length) return l1();
  if (action === "demo" && !args.length) {
    const a = await fixture("openai"),
      b = await fixture("deepseek");
    if (!offlineReport([a, b]).passed) throw new Error();
    return pair(demoRun(a), demoRun(b, true));
  }
  if (action === "capture") return capture(args);
  if (action === "compare" && args.length === 2) {
    const a = runSchema.parse(await read(args[0])),
      b = runSchema.parse(await read(args[1]));
    if (a.kind !== "live" || b.kind !== "live") throw new Error();
    return pair(a, b);
  }
  if (action === "score" && args.length === 2) {
    const data = grade(await read(args[0]), await read(args[1]));
    const out = local + "/result-" + data.batch;
    await mkdir(out, { recursive: true });
    const md = scoredReport(data);
    await save(out + "/summary.md", md);
    await save(out + "/summary.json", data);
    console.log(md + "\n评分结果已保存到 " + out);
    return;
  }
  throw new Error();
}

main(process.argv.length === 2 ? ["demo"] : process.argv.slice(2)).catch(
  (err) => {
    // Do not echo arbitrary paths, command arguments, provider errors or model data.
    const reason = err instanceof Error ? err.message : "";
    console.error(
      reason === "disabled-in-ci"
        ? "CI 禁止实测。"
        : /^set-(OPENAI|DEEPSEEK)_API_KEY-and-(OPENAI|DEEPSEEK)_MODEL$/.test(
              reason,
            )
          ? reason
          : "请检查参数、文件、题库版本、批次和评分范围。详见 docs/extension-translation-evaluation.md。",
    );
    process.exitCode = 1;
  },
);
