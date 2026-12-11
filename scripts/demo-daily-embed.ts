import {
  exampleSourceV2,
  exampleBaseResponseV2,
} from "../tests/fixtures/daily-base-v2";
import {
  exampleCardV2,
  examplePatchesV2,
} from "../tests/fixtures/daily-embed-v2";
import { inspectDailyBaseV2 } from "./daily-base";
import {
  compileVersionsV2,
  planMixV2,
  renderLevelV2,
  selectedCardsV2,
  selectForLevelV2,
  type Level,
} from "./daily-mix-v2";

// Never fabricate an editorial verdict or a provider receipt for a fixture.
export async function exampleEmbeddingV2() {
  const base = await inspectDailyBaseV2(exampleSourceV2, exampleBaseResponseV2);
  const assessment = await planMixV2(base);
  if (assessment.status !== "planned") throw Error(assessment.reason);
  const { plan } = assessment;
  const render = (level: Level) =>
    renderLevelV2(
      base,
      selectForLevelV2(base.pool, plan, level),
      examplePatchesV2(base.pool, level),
    );
  const cards = selectedCardsV2(base.pool, plan).map(({ candidate }) =>
    exampleCardV2(candidate),
  );
  const versions = compileVersionsV2(
    base.pool,
    plan,
    { low: render("low"), medium: render("medium"), high: render("high") },
    cards,
  );
  return { status: "offline" as const, plan, versions };
}
