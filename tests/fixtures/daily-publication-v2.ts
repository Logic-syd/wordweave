import { toPublicArticleV2 } from "../../scripts/daily-public-v2";
import { hashV2 } from "../../scripts/daily-steps-v2";
import { V2_POLICY } from "../../src/lib/daily-v2";
import type { DailyEditionV2 } from "../../src/lib/daily-publication-v2";
import { makeMaterialV2 } from "./daily-material-v2";

// Deliberately synthetic; never record these as live API usage.
export async function reviewedFixtureV2(date: string, slot: 1 | 2 = 1) {
  const { sourceText, source, base, baseHash, poolHash, plan, versions } =
    await makeMaterialV2(slot);
  const artifact = {
    policy: V2_POLICY,
    source,
    base,
    baseHash,
    poolHash,
    plan,
    versions,
  };
  const receipt = (stage: string) => ({
    provider: "deepseek" as const,
    model: "fixture-model",
    completedAt: date + "T03:00:00.000Z",
    completionIds: ["fixture-" + stage + "-" + slot],
    inputTokens: 0,
    outputTokens: 0,
  });
  return {
    input: {
      status: "reviewed" as const,
      ...artifact,
      fingerprint: await hashV2(artifact),
      review: { approved: true, score: 5, issues: [] },
      reviewProcessing: receipt("review"),
      revisions: 0,
      excludedOccurrenceIds: [],
    },
    metadata: {
      id: "sample-daily-" + date + "-" + slot,
      title: source.blocks[0].original.slice(2),
      topic: "Database performance",
      sourceText,
      references: ["https://www.postgresql.org/docs/"],
      sourceProcessing: receipt("source"),
      processing: {
        low: receipt("low"),
        medium: receipt("medium"),
        high: receipt("high"),
      },
    },
  };
}

const cache = new Map<string, ReturnType<typeof toPublicArticleV2>>();
export async function makeEditionV2(
  date: string,
  count: 1 | 2 = 1,
): Promise<DailyEditionV2> {
  const articles: DailyEditionV2["articles"] = [];
  for (const slot of [1, 2] as const) {
    if (slot > count) break;
    const key = date + "-" + slot;
    if (!cache.has(key)) {
      const { input, metadata } = await reviewedFixtureV2(date, slot);
      cache.set(key, toPublicArticleV2(input, metadata));
    }
    articles.push(structuredClone(await cache.get(key)!));
  }
  return {
    schemaVersion: 2,
    date,
    publishedAt: date + "T04:00:00.000Z",
    articles,
  };
}
