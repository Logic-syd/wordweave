import { maskSourceV2, type LearningSourceV2 } from "../src/lib/daily-counting";
import { editable } from "../src/lib/daily-layout-v2";

export {
  editable,
  protectedLiteralsV2,
  validateBaseText,
} from "../src/lib/daily-layout-v2";

/** Project only model-facing fields. Originals and protected literals stay local. */
export function prepareBaseBlocks(source: LearningSourceV2) {
  return source.blocks.map((block) => {
    const masked = maskSourceV2(block);
    return {
      paragraphId: block.id,
      kind: block.kind,
      masked,
      sentences: block.sentences.map(({ id, masked }) => ({ id, masked })),
      editable: editable(source, block),
    };
  });
}
