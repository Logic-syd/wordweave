import { inspectDailyBaseV2 } from "./daily-base";
import { runDailyV2Cli } from "./daily-v2-cli";

void runDailyV2Cli({
  phase: "base",
  async offline() {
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
  },
});
