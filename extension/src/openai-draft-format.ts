import { termSchema } from "../../src/lib/schemas";
import type { DraftInput } from "../../src/lib/learning-draft";

// Only request Structured Outputs on known compatible official models. JSON
// mode elsewhere still uses the shared draft parser and all local checks.
export function supportsEnglishDraftSchema(model: string) {
  return /^gpt-4\.1(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/.test(model);
}

function object<T extends Record<string, object>>(properties: T) {
  return {
    type: "object",
    properties,
    additionalProperties: false,
    required: Object.keys(properties),
  };
}
const text = { type: "string" };

function candidateFormat(inputs: DraftInput[]) {
  // Use only IDs sent in this request, including on partial retries. A partial
  // list would prevent citing later sentences. Bound schema cost instead.
  const ids = inputs.flatMap((block) => block.sentences.map((s) => s.id));
  const enumerate =
    ids.length > 0 && ids.length <= 64 && JSON.stringify(ids).length <= 1024;
  // Structured Outputs follows property order. Ground the phrase in a source
  // sentence first. The local selector still checks ownership and alignment.
  return object({
    sentence: {
      ...text,
      description: "Copy a sentences[].id from this paragraph.",
      ...(enumerate ? { enum: ids } : {}),
    },
    text: {
      ...text,
      description: "English word or phrase copied verbatim from that sentence.",
      pattern: "^[A-Za-z][A-Za-z0-9'’‐‑+ -]*$",
    },
    anchor: {
      ...text,
      description:
        "Equivalent Chinese phrase copied from this paragraph's chinese.",
    },
    lemma: { ...text, description: "English dictionary form." },
    partOfSpeech: { ...text, enum: termSchema.shape.partOfSpeech.options },
    category: { ...text, enum: termSchema.shape.category.unwrap().options },
    explanation: text,
    exampleTranslation: text,
  });
}

export function englishDraftFormat(inputs: DraftInput[]) {
  return {
    type: "json_schema",
    json_schema: {
      name: "wordweave_english_draft",
      strict: true,
      schema: object({
        title: text,
        paragraphs: {
          type: "array",
          minItems: inputs.length,
          maxItems: inputs.length,
          items: object({
            id: inputs.length
              ? { ...text, enum: inputs.map((input) => input.id) }
              : text,
            translationStatus: { ...text, enum: ["translated", "refused"] },
            chinese: text,
            candidates: {
              type: "array",
              items: candidateFormat(inputs),
              maxItems: Math.max(
                0,
                ...inputs.map((input) => input.learningDensity.target),
              ),
            },
          }),
        },
      }),
    },
  };
}
