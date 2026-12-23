import { termSchema } from "../../src/lib/schemas";
import type { DraftInput } from "../../src/lib/learning-draft";

// Only request Structured Outputs on known compatible official models. JSON
// mode elsewhere still uses the shared draft parser and all local checks.
export function supportsEnglishDraftSchema(model: string) {
  return /^gpt-4\.1(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/.test(model);
}

function object(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    additionalProperties: false,
    required: Object.keys(properties),
  };
}
const text = { type: "string" };
const candidate = object({
  text,
  anchor: text,
  sentence: text,
  lemma: text,
  partOfSpeech: { ...text, enum: termSchema.shape.partOfSpeech.options },
  category: { ...text, enum: termSchema.shape.category.unwrap().options },
  explanation: text,
  exampleTranslation: text,
});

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
            id: { ...text, enum: inputs.map((input) => input.id) },
            translationStatus: { ...text, enum: ["translated", "refused"] },
            chinese: text,
            candidates: {
              type: "array",
              items: candidate,
              maxItems: Math.max(
                ...inputs.map((input) => input.learningDensity.target),
              ),
            },
          }),
        },
      }),
    },
  };
}
