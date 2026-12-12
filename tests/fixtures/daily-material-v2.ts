import { inspectDailyBaseV2 } from "../../scripts/daily-base";
import {
  compileVersionsV2,
  planMixV2,
  renderLevelV2,
  selectedCardsV2,
  selectForLevelV2,
  type Level,
} from "../../scripts/daily-mix-v2";
import { exampleBaseResponseV2, exampleSourceV2 } from "./daily-base-v2";
import { exampleCardV2 } from "./daily-embed-v2";

/** Repeat the handwritten example at publication length. The repeated concepts
 * have distinct source ranges, while only one occurrence can get a card. */
async function buildMaterial(slot: 1 | 2) {
  const company = slot === 1 ? "Northwind" : "Contoso";
  const body = exampleSourceV2.split("\n\n").slice(1);
  const blocks = [`# How ${company} investigated a slow order history page`];
  const paragraphs = [
    {
      paragraphId: "p0001",
      chinese: `# ${company} 如何排查历史订单页加载缓慢的问题`,
    },
  ];
  const candidates: typeof exampleBaseResponseV2.candidates = [];
  const originalSentences = new Map<string, string>();
  for (let copy = 0; copy < 7; copy++) {
    for (const [i, text] of body.entries()) {
      const original = exampleBaseResponseV2.paragraphs[i + 1];
      blocks.push(text);
      const paragraphId = `p${String(blocks.length).padStart(4, "0")}`;
      const reindex = (value: string) =>
        value.replaceAll(original.paragraphId, paragraphId);
      paragraphs.push({ paragraphId, chinese: reindex(original.chinese) });
      for (const c of exampleBaseResponseV2.candidates) {
        if (c.paragraphId !== original.paragraphId) continue;
        const sourceSentenceId = reindex(c.sourceSentenceId);
        originalSentences.set(sourceSentenceId, c.sourceSentenceId);
        candidates.push({ ...c, paragraphId, sourceSentenceId });
      }
    }
  }
  const sourceText = blocks.join("\n\n");
  const material = await inspectDailyBaseV2(sourceText, {
    paragraphs,
    candidates,
    entities: [
      {
        paragraphId: "p0001",
        sourceSentenceId: "v2_sentence_p0001_0",
        quote: company,
        occurrenceIndex: 0,
        kind: "company",
      },
    ],
  });
  const assessment = await planMixV2(material);
  if (assessment.status !== "planned") throw Error(assessment.reason);
  const { base, plan, baseHash, poolHash } = assessment;
  const { pool } = material;
  const render = (level: Level) => {
    const selection = selectForLevelV2(pool, plan, level);
    // Each handwritten anchor appears exactly once in its paragraph.
    const patches = material.paragraphs.flatMap(({ paragraphId, chinese }) => {
      const selected = selection.byParagraph.get(paragraphId);
      if (!selected) return [];
      let text = chinese;
      for (const c of selected)
        text = text.replace(c.chineseAnchor, `⟦EXPR:${c.id}⟧`);
      return [{ paragraphId, text }];
    });
    return renderLevelV2(material, selection, patches);
  };
  const cards = selectedCardsV2(pool, plan).map(({ candidate }) =>
    exampleCardV2({
      ...candidate,
      sourceSentenceId: originalSentences.get(candidate.sourceSentenceId)!,
    }),
  );
  const versions = compileVersionsV2(
    pool,
    plan,
    { low: render("low"), medium: render("medium"), high: render("high") },
    cards,
  );
  return {
    sourceText,
    base,
    plan,
    versions,
    source: pool.source,
    baseHash,
    poolHash,
  };
}

const cache = new Map<1 | 2, ReturnType<typeof buildMaterial>>();

export async function makeMaterialV2(slot: 1 | 2 = 1) {
  if (!cache.has(slot)) cache.set(slot, buildMaterial(slot));
  return structuredClone(await cache.get(slot)!);
}
