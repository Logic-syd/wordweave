import { V2_LEVELS } from "../src/lib/daily-v2";
import { generateDailyEmbeddingV2 } from "./daily-embed";
import { runDailyV2Cli } from "./daily-v2-cli";

void runDailyV2Cli({
  phase: "embed",
  async offline() {
    const { exampleEmbeddingV2 } = await import("./demo-daily-embed");
    const { versions } = await exampleEmbeddingV2();
    const labels = { low: "少", medium: "中", high: "多" };
    console.log(
      "阶段 C 离线演示 · 手写样例 · 模型调用 0 次 · 未经真实模型审校",
    );
    for (const level of V2_LEVELS) {
      const version = versions[level];
      console.log(
        `\n英文保留量「${labels[level]}」 · ${version.learningWords} 个学习英文词 · ${version.cards.length} 张词卡\n`,
      );
      console.log(version.paragraphs.map((p) => p.text).join("\n\n"));
    }
  },
  embed: generateDailyEmbeddingV2,
});
