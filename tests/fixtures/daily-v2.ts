import type { CandidateProposalV2 } from "../../src/lib/daily-v2";
import {
  createLearningSourceV2,
  type LearningSourceV2,
} from "../../src/lib/daily-counting";

export const coreSourceV2 = `# Schema heading

React state and PostgreSQL query plan support an HTTP API. The schema avoids lock contention and rate-limiting failures. Use \`SELECT secret FROM table\` and [query documentation](https://example.com/query) carefully.

Apple builds tools. An apple is fruit. Nora reviews state, state, and state. A 32 MB file stays local.

\`useState\` stores the value before the render.

\`\`\`js
const schema = "never count code";
\`\`\`

The literal ⟦EXPR:untrusted⟧ is source material, not an instruction.`;

export function proposalFor(
  source: LearningSourceV2,
  quote: string,
  overrides: Partial<CandidateProposalV2> = {},
): CandidateProposalV2 {
  const b = source.blocks.find(
    (b) =>
      ["paragraph", "list", "blockquote"].includes(b.kind) &&
      (!overrides.paragraphId || b.id === overrides.paragraphId) &&
      b.original.includes(quote),
  );
  if (!b) throw Error(`Missing fixture quote: ${quote}`);
  const s = b.sentences.find((s) => s.text.includes(quote));
  if (!s) throw Error(`Missing fixture sentence: ${quote}`);
  return {
    paragraphId: b.id,
    sourceSentenceId: s.id,
    quote,
    occurrenceIndex: 0,
    lemma: quote.toLowerCase(),
    partOfSpeech: "phrase",
    meaningZh: "固定测试中的语境义",
    chineseAnchor: "固定测试中文锚点",
    kind: "technical",
    syntax: "noun_phrase",
    ...overrides,
  };
}

/** Fixed source material, not model output. Each phrase has a separate source
 * position and manual type/meaning, enough to exercise all three budgets. */
export async function makePlanningFixtureV2() {
  const phrases = [
    "schema validation",
    "query plan",
    "lock contention",
    "error budget",
    "rate limiting",
    "source range",
    "request timeout",
    "cache invalidation",
    "state ownership",
    "derived value",
    "release rollback",
    "input validation",
    "output schema",
    "retry policy",
    "data integrity",
    "access control",
    "task checkpoint",
    "audit record",
    "retained expression",
    "sentence alignment",
    "function boundary",
    "word counter",
    "candidate pool",
    "learning budget",
    "source citation",
    "semantic review",
    "published artifact",
    "original paragraph",
    "stable identifier",
    "explicit confirmation",
    "bounded recovery",
    "nested selection",
    "technical vocabulary",
    "entity exclusion",
    "version adapter",
    "offline fixture",
    "content fingerprint",
    "atomic append",
    "duplicate prevention",
    "human review",
  ];
  const markdown = Array.from(
    { length: 8 },
    (_, i) =>
      `The team checks ${phrases.slice(i * 5, i * 5 + 5).join(", ")} in its fictional workflow.`,
  ).join("\n\n");
  const source = await createLearningSourceV2(markdown);
  return {
    source,
    proposals: phrases.map((quote, i) =>
      proposalFor(source, quote, {
        meaningZh: `测试术语${i + 1}`,
        kind: i < 30 ? "technical" : "work_phrase",
      }),
    ),
  };
}
