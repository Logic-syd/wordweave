import { expect, it } from "vitest";
import { createLearningSourceV2 } from "../src/lib/daily-counting";
import { validatePublicLayoutV2 } from "../src/lib/daily-layout-v2";
import { ContentRefusalError } from "../src/lib/model-refusal";
import { makeMaterialV2 } from "./fixtures/daily-material-v2";

const text = (value: string) => ({ type: "text" as const, text: value });
const expression = (value: string, start = 0) => ({
  type: "expression" as const,
  text: value,
  sourceRange: { paragraphId: "p0001", start, end: start + value.length },
});
function paragraph(
  ...segments: (ReturnType<typeof text> | ReturnType<typeof expression>)[]
) {
  return {
    paragraphId: "p0001",
    text: segments.map((s) => s.text).join(""),
    segments,
  };
}

it("validates the final three levels with restored links, code, declared names, cards and expressions", async () => {
  const { source, versions } = await makeMaterialV2();
  for (const { paragraphs } of Object.values(versions))
    await validatePublicLayoutV2(source, paragraphs);
  const rows = versions.medium.paragraphs;
  await expect(validatePublicLayoutV2(source, rows.slice(1))).rejects.toThrow(
    "paragraphs",
  );
  await expect(
    validatePublicLayoutV2(source, [...rows].reverse()),
  ).rejects.toThrow("paragraphs");
  rows[0].text += "！";
  await expect(validatePublicLayoutV2(source, rows)).rejects.toThrow(
    "segments",
  );
});

it("allows reordered reference links and code, but rejects moving a learning label into either", async () => {
  const definition = "[guide]: https://example.com/doc";
  const source = await createLearningSourceV2(
    "Check schema with `schema` or [schema][guide].\n\n" + definition,
  );
  const checked = (p: ReturnType<typeof paragraph>, ref = definition) =>
    validatePublicLayoutV2(source, [
      p,
      { ...paragraph(text(ref)), paragraphId: "p0002" },
    ]);
  const schema = expression("schema", 6);
  const valid = paragraph(
    text("参考 [schema][guide] 或 `schema` 检查 "),
    schema,
    text("。"),
  );
  await checked(valid);
  await expect(checked(valid, definition + "/new")).rejects.toThrow(
    "noneditable",
  );
  for (const p of [
    paragraph(text("检查 ["), schema, text("][guide] 或 `schema`。")),
    paragraph(text("检查 [schema][guide] 或 `"), schema, text("`。")),
  ])
    await expect(checked(p)).rejects.toThrow("protected");
  for (const bad of [
    "检查 [schema][guide] 或 `other`。",
    "检查 [schema][guide]。",
    "检查 [schema][guide] 或 `schema`。⟦EXPR:fake⟧",
    "**检查** [schema][guide] 或 `schema`。",
  ])
    await expect(checked(paragraph(text(bad)))).rejects.toThrow();
});

it("rejects unaccounted English, split tokens, entirely excluded brands and a reused entity", async () => {
  const source = await createLearningSourceV2(
    "React state supports a query plan.",
  );
  const check = (...segments: Parameters<typeof paragraph>) =>
    validatePublicLayoutV2(source, [paragraph(...segments)]);
  const state = expression("React state");
  const plan = expression("query plan", 23);
  await check(state, text(" 支持 "), plan, text("。"));
  await expect(check(expression("React"), text(" 的状态。"))).rejects.toThrow(
    "excluded",
  );
  await expect(
    check(state, text("-"), plan, text(" 的示例。")),
  ).rejects.toThrow("boundary");
  for (const extra of ["React", "&#65;", "extra", "query plan"])
    await expect(check(state, text(" 支持查询计划。" + extra))).rejects.toThrow(
      "English",
    );
  await expect(
    check(text("抱歉，我无法翻译这段内容。")),
  ).rejects.toBeInstanceOf(ContentRefusalError);
});
