// Offline comparison only. Do not feed a reduced response to record().
// A different schema needs its own request binding before any live use.
import { z } from "zod";
import { groupReviewReply } from "./daily-review-scope";
import { groupedReviewInstruction } from "./daily-review";

const mark = z.enum(["ok", "issue", "unknown"]);
const row = z.tuple([z.string(), mark, mark]);
const checked = groupReviewReply.safeExtend({ coverage: z.array(row) });

export function checklistInstruction() {
  const schema = z.toJSONSchema(groupReviewReply);
  const cell = { type: "string", enum: mark.options };
  const shape = {
    type: "array",
    items: {
      type: "array",
      prefixItems: [{ type: "string" }, cell, cell],
      minItems: 3,
      maxItems: 3,
    },
  };
  return (
    groupedReviewInstruction +
    "\n逐项写出 dictionary 中每个词条的核对结果，放入 coverage，按词典顺序每条恰好一次，每行 [词条编号, 独立释义用法, 例句译文语法与施受关系]。两项分别用 ok、issue、unknown。按现有实质错误标准判定，issue 必须同时在 issues 中逐位置列出对应字段，unknown 须在 issues 中按无法定位处理。全文仍须独立审校，勿漏查正文的相同问题。" +
    "\nOnly return JSON matching this schema: " +
    JSON.stringify({
      ...schema,
      properties: { ...schema.properties, coverage: shape },
      required: [...(schema.required ?? []), "coverage"],
    })
  );
}

// One dictionary record may represent several levels. Each occurrence
// still needs its own explicit field finding. This never grants permission.
export function checkCoverage(
  dictionary: ReadonlyMap<string, readonly string[]>,
  reply: unknown,
) {
  const { coverage, issues } = checked.parse(reply);
  if (dictionary.size !== coverage.length)
    throw Error("Incomplete dictionary coverage.");
  const found = new Set(
    issues.flatMap((g) =>
      g.locations.flatMap((l) =>
        l.kind === "card" &&
        (l.field === "meaning" || l.field === "exampleTranslation")
          ? [l.target + ":" + l.field]
          : [],
      ),
    ),
  );
  const seen = new Set<string>();
  const pending: string[] = [];
  let i = 0;
  for (const [id, locations] of dictionary) {
    const [key, meaning, example] = coverage[i++];
    if (key !== id || !locations.length)
      throw Error("Mismatched dictionary row.");
    for (const target of locations) {
      if (seen.has(target)) throw Error("Ambiguous card target.");
      seen.add(target);
      for (const [field, status] of [
        ["meaning", meaning],
        ["exampleTranslation", example],
      ] as const) {
        const position = target + ":" + field;
        const listed = found.delete(position);
        if (status === "unknown" || listed !== (status === "issue"))
          pending.push(position);
      }
    }
  }
  if (found.size) throw Error("Unexpected card target.");
  return pending;
}
