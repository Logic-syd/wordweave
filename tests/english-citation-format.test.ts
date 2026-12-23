import { describe, expect, it, vi } from "vitest";
import {
  citationMatchesSource,
  resolveAICitations,
} from "../extension/src/ai-citations";
import {
  generateTranslated,
  validateSourceSentences,
} from "../src/lib/generation-engine";
import { parseSource } from "../src/lib/markdown";
import { settingsSchema, type Generation } from "../src/lib/schemas";
import {
  citationSources,
  matchSourceCitation,
} from "../src/lib/translation-source";

const source =
  "Check the **deployment workflow** before running `deploy()` in [staging](https://private.invalid/staging).";
const mixed = source.replaceAll("**", "");
const plain =
  "Check the deployment workflow before running deploy() in staging.";
const [block] = parseSource(source);
const chinese = "请先检查部署流程，再在⟦PROTECTED_0_1⟧运行⟦PROTECTED_0_0⟧。";

function generation(sentence: string): Generation {
  return {
    title: "部署",
    terms: [],
    paragraphs: [
      {
        id: block.id,
        original: source,
        segments: [
          {
            type: "term",
            termId: "t1",
            text: "deployment workflow",
            meaning: "部署流程",
            sentence,
          },
        ],
      },
    ],
  };
}

describe("source-owned Markdown citations", () => {
  it("uses one BYOK response for a sentence with emphasis, code and a link", async () => {
    const englishCompletion = vi.fn(async () => ({
      title: "部署",
      paragraphs: [
        {
          id: block.id,
          chinese,
          candidates: [
            {
              text: "deployment workflow",
              anchor: "部署流程",
              sentence: "wws_p0001_0",
              lemma: "deployment workflow",
              partOfSpeech: "phrase",
              category: "technical",
              explanation: "将应用发布到目标环境的过程。",
              exampleTranslation: chinese,
            },
          ],
        },
      ],
    }));
    const result = await generateTranslated(
      [block],
      settingsSchema.parse({}),
      "tech",
      {},
      undefined,
      {
        englishCompletion,
        validate(article) {
          validateSourceSentences(article);
          return article;
        },
      },
    );
    expect(englishCompletion).toHaveBeenCalledOnce();
    expect(JSON.stringify(englishCompletion.mock.calls)).not.toMatch(
      /deploy\(\)|private\.invalid/,
    );
    expect(result.paragraphs[0].original).toBe(source);
    expect(result.paragraphs[0].segments).toContainEqual(
      expect.objectContaining({
        type: "term",
        text: "deployment workflow",
        sentence: plain,
      }),
    );
    expect(result.terms[0].example).toBe(plain);
    expect(result.terms[0].exampleTranslation).toContain("`deploy()`");
    expect(JSON.stringify(result)).not.toContain("PROTECTED");
  });

  it("does not grant legacy validation the formatted citation fallback", () => {
    expect(() => validateSourceSentences(generation(mixed))).toThrow(
      /词卡原句/,
    );
    expect(() =>
      validateSourceSentences(generation(mixed), [block]),
    ).not.toThrow();
    expect(() =>
      validateSourceSentences(generation(source), [{ ...block, id: "p0002" }]),
    ).toThrow(/词卡原句/);
  });

  it.each([
    mixed.replace("private.invalid", "fake.invalid"),
    mixed.replace("deploy()", "skip()"),
    mixed.replace("Check the ", ""),
    mixed.replace("deployment workflow", "deployment process"),
  ])("rejects altered citations on both clients (%s)", (quote) => {
    expect(matchSourceCitation(block, quote)).toBeUndefined();
    expect(() => validateSourceSentences(generation(quote), [block])).toThrow(
      /词卡原句/,
    );
    const resolved = resolveAICitations(
      generation(quote),
      citationSources([block]),
    );
    const [segment] = resolved.paragraphs[0].segments;
    if (segment.type !== "term") throw new Error("Missing test term");
    expect(citationMatchesSource(block, segment.sentence, "en")).toBe(false);
  });

  it("requires a unique local source for the mixed formatting fallback", () => {
    const [ambiguous] = parseSource(source + " " + source);
    expect(matchSourceCitation(ambiguous, mixed)).toBeUndefined();
  });

  it("still repairs a legacy quote with only emphasis changes", () => {
    const [original] = parseSource(plain);
    const marked = plain.replace(
      "deployment workflow",
      "**deployment workflow**",
    );
    const resolved = resolveAICitations(
      generation(marked),
      citationSources([original]),
    );
    expect(resolved.paragraphs[0].segments[0]).toMatchObject({
      sentence: plain,
    });
  });
});
