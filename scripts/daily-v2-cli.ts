import { existsSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { publicationDate } from "../src/lib/daily-publication";
import { generateDailyBaseV2 } from "./daily-base";
import type { generateDailyEmbeddingV2 } from "./daily-embed";
import { DailyModel } from "./daily-model";
import { dailySourceSchema, validateDailySource } from "./daily-source";
import { topicsForDay } from "./daily-topics";

type Command = { offline: () => Promise<void> } & (
  { phase: "base" } | { phase: "embed"; embed: typeof generateDailyEmbeddingV2 }
);

async function run(command: Command) {
  const args = process.argv.slice(2);
  if (!args.length) return command.offline();
  if (
    args.length !== 5 ||
    args[0] !== "--live" ||
    args[1] !== "--date" ||
    args[3] !== "--slot"
  )
    throw Error(
      `Usage: npm run daily:v2:${command.phase} -- --live --date YYYY-MM-DD --slot 1|2`,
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
    // One lock, deadline and cumulative journal cover both stages. A saved
    // JSON export is never accepted as a substitute for the original source.
    const signal = AbortSignal.timeout(24 * 60_000);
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
    const base = await generateDailyBaseV2(model, slot, source, signal);
    signal.throwIfAborted();
    const result =
      command.phase === "embed" && base.status === "base_ready"
        ? await command.embed(model, slot, base, signal)
        : base;
    signal.throwIfAborted();
    if (command.phase === "embed" && result.status !== "reviewed") {
      console.error(
        "[daily v2]",
        result.status,
        "检查点已保留，未生成审校通过的文件。",
        model.statistics(),
      );
      process.exitCode = 2;
      return;
    }
    const digest = z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(result.status === "reviewed" ? result.fingerprint : base.poolHash);
    const output = join(
      directory,
      `v2-${command.phase}-${slot}-${digest}.json`,
    );
    const temporary = output + "." + process.pid + ".tmp";
    writeFileSync(temporary, JSON.stringify(result, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(temporary, output);
    console.log("[daily v2]", result.status, output, model.statistics());
    if (result.status === "needs_candidates") process.exitCode = 2;
  } finally {
    unlinkSync(lock);
  }
}

export function runDailyV2Cli(command: Command) {
  return run(command).catch((error: unknown) => {
    // Never echo invalid model fields or provider response bodies.
    console.error(
      error instanceof z.ZodError || error instanceof SyntaxError
        ? "Invalid V2 input or model response."
        : error instanceof Error
          ? error.message
          : "V2 processing failed.",
    );
    process.exitCode = 1;
  });
}
