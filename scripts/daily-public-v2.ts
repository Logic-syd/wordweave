import type { DailyArticle } from "../src/lib/daily-publication";
import {
  dailyArticleV2Schema,
  publicContentHashV2,
  validateDailyArticleV2,
} from "../src/lib/daily-publication-v2";
import { fingerprintV2 } from "../src/lib/daily-counting";
import { V2_POLICY } from "../src/lib/daily-v2";
import type { generateDailyEmbeddingV2 } from "./daily-embed";
import type { Level } from "./daily-mix-v2";
import { hashV2 } from "./daily-steps-v2";

type Reviewed = Extract<
  Awaited<ReturnType<typeof generateDailyEmbeddingV2>>,
  { status: "reviewed" }
>;
type Metadata = Omit<DailyArticle, "versions" | "review"> & {
  processing: Record<Level, DailyArticle["sourceProcessing"]>;
};
const projection = dailyArticleV2Schema.extend({
  review: dailyArticleV2Schema.shape.review.omit({ contentHash: true }),
});

/** Pure projection only. Does not select a date, run a model or write a feed. */
export async function toPublicArticleV2(input: Reviewed, metadata: Metadata) {
  if (input.status !== "reviewed")
    throw Error("Only reviewed V2 articles can be published.");
  const {
    policy,
    source,
    base,
    baseHash,
    poolHash,
    plan,
    versions,
    fingerprint,
  } = input;
  if (
    JSON.stringify(policy) !== JSON.stringify(V2_POLICY) ||
    source.sourceHash !== (await fingerprintV2(metadata.sourceText)) ||
    baseHash !== plan.baseHash ||
    fingerprint !==
      (await hashV2({
        policy,
        source,
        base,
        baseHash,
        poolHash,
        plan,
        versions,
      }))
  )
    throw Error("The V2 artifact changed after review.");
  const { processing, ...identity } = metadata;
  const attach = (level: Level) => ({
    ...versions[level],
    cardCount: versions[level].cards.length,
    processing: processing[level],
  });
  const article = projection.parse({
    ...identity,
    policyVersion: policy.version,
    counterVersion: policy.counterVersion,
    entities: source.entities,
    plan,
    versions: {
      low: attach("low"),
      medium: attach("medium"),
      high: attach("high"),
    },
    review: {
      result: input.review,
      processing: input.reviewProcessing,
      fingerprint,
    },
  });
  return validateDailyArticleV2({
    ...article,
    review: {
      ...article.review,
      contentHash: await publicContentHashV2(article),
    },
  });
}
