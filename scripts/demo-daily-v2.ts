import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { dailyArticleSchema } from "../src/lib/daily-publication";
import {
  createLearningSourceV2,
  englishTokensV2,
  inspectSourceEnglishV2,
  locateQuoteV2,
} from "../src/lib/daily-counting";
import {
  V2_LEVELS,
  V2_POLICY,
  type CandidateProposalV2,
} from "../src/lib/daily-v2";
import { buildCandidatePoolV2, planLearningLevels } from "./daily-plan";

/** Local demonstration only: reuse public V1 terms as fixture proposals.
 * This does not generate a Chinese base, certify language quality or publish. */
async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--output"))
    throw Error("Usage: npm run daily:v2:demo -- [--output path.json]");
  const seed = JSON.parse(
    await readFile(resolve("src/content/daily-seed.json"), "utf8"),
  );
  const article = dailyArticleSchema.parse(seed[0].articles[0]);
  const source = await createLearningSourceV2(article.sourceText);
  const proposals: CandidateProposalV2[] = [];
  const seen = new Set<string>();
  const skipped: { quote: string; reason: string }[] = [];
  for (const level of ["high", "medium", "low"] as const) {
    const content = article.versions[level].content;
    for (const paragraph of content.paragraphs) {
      const block = source.blocks.find((b) => b.id === paragraph.id);
      if (!block) continue;
      for (const segment of paragraph.segments) {
        if (segment.type !== "term") continue;
        const dedupKey = `${paragraph.id}\u001f${segment.sentence}\u001f${segment.text}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        const term = content.terms.find((t) => t.id === segment.termId);
        if (!term) continue;
        // A V1 term has no exact range. Only migrate unambiguous exact matches
        // for this demo; never manufacture a range for a legacy paraphrase.
        let sentences = block.sentences.filter((s) =>
          s.text.includes(segment.text),
        );
        const exactSentence = sentences.filter(
          (s) => s.text === segment.sentence,
        );
        if (exactSentence.length) sentences = exactSentence;
        const matches: CandidateProposalV2[] = [];
        for (const sentence of sentences) {
          for (
            let occurrenceIndex = 0;
            occurrenceIndex <= 100;
            occurrenceIndex++
          ) {
            const wordCount = englishTokensV2(segment.text).length;
            const pos = term.partOfSpeech;
            const partOfSpeech =
              (
                [
                  "noun",
                  "verb",
                  "phrase",
                  "adjective",
                  "adverb",
                  "other",
                ] as const
              ).find((p) => p === pos) ?? "other";
            const proposal: CandidateProposalV2 = {
              paragraphId: paragraph.id,
              sourceSentenceId: sentence.id,
              quote: segment.text,
              occurrenceIndex,
              lemma: term.lemma,
              partOfSpeech,
              meaningZh: term.meaning,
              // Fixture metadata, not a validated V2 Chinese base.
              chineseAnchor: segment.meaning,
              kind:
                wordCount >= 10
                  ? "clause"
                  : term.category === "technical"
                    ? "technical"
                    : wordCount > 1
                      ? "work_phrase"
                      : "general",
              syntax:
                wordCount >= 10
                  ? "clause"
                  : partOfSpeech === "verb"
                    ? "verb_phrase"
                    : "noun_phrase",
            };
            try {
              locateQuoteV2(source, proposal);
              matches.push(proposal);
            } catch {
              break;
            }
          }
        }
        if (matches.length === 1) proposals.push(matches[0]);
        else
          skipped.push({
            quote: segment.text,
            reason: matches.length
              ? "Ambiguous legacy source range."
              : "No exact unprotected legacy source range.",
          });
      }
    }
  }
  const pool = await buildCandidatePoolV2(source, proposals);
  const result = planLearningLevels(pool);
  const example = {
    mode: "offline-fixture-demo",
    modelCalls: 0,
    productionEnabled: false,
    input: {
      articleId: article.id,
      title: article.title,
      sourceFile: "src/content/daily-seed.json",
      candidateOrigin:
        "Existing public V1 term segments, rechecked against the original source; not a new V2 model run.",
    },
    policy: V2_POLICY,
    sourceAudit: inspectSourceEnglishV2(source),
    skippedLegacyTerms: skipped,
    rejectedProposals: pool.rejected,
    candidates: pool.candidates,
    result,
  };
  console.log(
    `V2 offline demo: ${article.id}; model calls: 0; production flow unchanged.`,
  );
  console.log(
    `Accepted ${pool.candidates.length} candidate occurrences; rejected ${pool.rejected.length}; skipped ${skipped.length} legacy terms.`,
  );
  if (result.status === "planned")
    console.table(
      V2_LEVELS.map((level) => {
        const plan = result.plan.levels[level];
        return {
          level,
          englishWords: plan.expectedLearningWords,
          expressions: plan.selectedOccurrenceIds.length,
          concepts: plan.uniqueConcepts,
          cards: plan.cardOccurrenceIds.length,
          reference: plan.belowReference
            ? "below (advisory)"
            : plan.aboveReference
              ? "above (advisory)"
              : "within",
        };
      }),
    );
  else console.log(result.reason);
  if (args[1]) {
    await writeFile(resolve(args[1]), `${JSON.stringify(example, null, 2)}\n`);
    console.log(`Saved ${args[1]}`);
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "V2 offline demo failed.",
  );
  process.exitCode = 1;
});
