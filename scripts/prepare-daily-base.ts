import { existsSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { publicationDate } from "../src/lib/daily-publication";
import { generateDailyBaseV2, inspectDailyBaseV2 } from "./daily-base";
import { DailyModel } from "./daily-model";
import { dailySourceSchema, validateDailySource } from "./daily-source";
import { topicsForDay } from "./daily-topics";

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    const { exampleSourceV2, exampleBaseResponseV2 } =
      await import("../tests/fixtures/daily-base-v2");
    const result = await inspectDailyBaseV2(
      exampleSourceV2,
      exampleBaseResponseV2,
    );
    console.log("阶段 B 离线演示 · 手写样例 · 模型调用 0 次\n");
    console.log(result.chineseMarkdown);
    console.table(
      result.pool.candidates.map((c) => ({
        原文: c.surface,
        中文: c.chineseAnchor,
        原句: c.sourceSentenceId,
        词数: c.learningWordCost,
      })),
    );
    console.log(
      result.status,
      "候选",
      result.pool.candidates.length,
      "排除",
      result.rejected.length,
    );
    return;
  }
  if (
    args.length !== 5 ||
    args[0] !== "--live" ||
    args[1] !== "--date" ||
    args[3] !== "--slot"
  )
    throw Error(
      "Usage: npm run daily:v2:base -- --live --date YYYY-MM-DD --slot 1|2",
    );
  const day = publicationDate.parse(args[2]);
  const slot = z.enum(["1", "2"]).parse(args[4]);
  const directory = resolve(".local/daily-publisher", day);
  if (!existsSync(join(directory, "journal.json")))
    throw Error(
      "Missing daily journal. Restore the existing day and its source first.",
    );
  const lock = join(directory, "publisher.lock");
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    const model = new DailyModel(directory);
    const draft = dailySourceSchema.parse(
      model.savedCheckpoints()[slot + ".source"],
    );
    validateDailySource(draft.markdown);
    const [, reference] = topicsForDay(day)[Number(slot) - 1];
    const source =
      draft.markdown.trim() +
      "\n\nFurther reading: [Official documentation](" +
      reference +
      ").";
    const result = await generateDailyBaseV2(
      model,
      slot,
      source,
      AbortSignal.timeout(24 * 60_000),
    );
    const output = join(
      directory,
      "v2-base-" + slot + "-" + result.poolHash + ".json",
    );
    writeFileSync(output + ".tmp", JSON.stringify(result, null, 2) + "\n", {
      mode: 0o600,
    });
    renameSync(output + ".tmp", output);
    console.log("[daily v2]", result.status, output, model.statistics());
    if (result.status === "needs_candidates") process.exitCode = 2;
  } finally {
    unlinkSync(lock);
  }
}

main().catch((error: unknown) => {
  // Avoid logging provider bodies or invalid model fields.
  console.error(
    error instanceof z.ZodError || error instanceof SyntaxError
      ? "Invalid V2 input or model response."
      : error instanceof Error
        ? error.message
        : "V2 base failed.",
  );
  process.exitCode = 1;
});
