import { expect, it } from "vitest";
import {
  prepareBaseBlocks,
  validateBaseText,
} from "../scripts/daily-base-markdown";
import {
  addExcludedEntitiesV2,
  createLearningSourceV2,
  inspectSourceEnglishV2,
  locateQuoteV2,
} from "../src/lib/daily-counting";
import { parseSource } from "../src/lib/markdown";

it("keeps all protected literals local in both prompt views, including external reference links", async () => {
  const markdown = [
    "# A title",
    "Use `secret()` or [the private file][guide] before **continuing**.",
    "[guide]: https://private.example/path",
    "```js\nprivateCode.run()\n```",
    "---",
    "<section>private HTML</section>",
    "[private](https://private.example/only)",
    "`privateConstant`.",
    "> Review the quote.",
    "- First\n- Second",
  ].join("\n\n");
  const source = await createLearningSourceV2(markdown);
  const blocks = prepareBaseBlocks(source);
  expect(blocks.map((b) => b.paragraphId)).toEqual(
    parseSource(markdown).map((b) => b.id),
  );
  expect(blocks.filter((b) => b.editable).map((b) => b.kind)).toEqual([
    "heading",
    "paragraph",
    "blockquote",
    "list",
  ]);
  expect(JSON.stringify(blocks)).not.toMatch(/secret|private|guide/);
  const p = blocks[1];
  const chinese =
    "先阅读 ⟦PROTECTED_V2_p0002_1⟧ 或使用 ⟦PROTECTED_V2_p0002_0⟧，再**继续**。";
  expect(validateBaseText(source, p.paragraphId, chinese)).toBe(
    "先阅读 [the private file][guide] 或使用 `secret()`，再**继续**。",
  );
  expect(() =>
    validateBaseText(source, p.paragraphId, chinese + " [新增][guide]"),
  ).toThrow("Markdown");
  expect(() => validateBaseText(source, "p0004", "新的内容")).toThrow(
    "noneditable",
  );
  expect(() =>
    locateQuoteV2(source, {
      paragraphId: p.paragraphId,
      sourceSentenceId: p.sentences[0].id,
      quote: "private file",
      occurrenceIndex: 0,
    }),
  ).toThrow("protection");
});

it("restores duplicate literals and source text resembling real markers in one pass", async () => {
  const text =
    "Use `save()` and `save()` with ⟦PROTECTED_V2_p0001_0⟧ and ⟦EXPR:fake⟧.";
  const source = await createLearningSourceV2(text);
  const [block] = prepareBaseBlocks(source);
  expect(block.masked).toBe(
    "Use ⟦PROTECTED_V2_p0001_0⟧ and ⟦PROTECTED_V2_p0001_1⟧ with ⟦PROTECTED_V2_p0001_2⟧ and ⟦PROTECTED_V2_p0001_3⟧.",
  );
  expect(block.sentences[0].masked).toBe(block.masked);
  const valid = block.masked.replace("Use", "请使用");
  expect(validateBaseText(source, block.paragraphId, valid)).toBe(
    text.replace("Use", "请使用"),
  );
  const marker = "⟦PROTECTED_V2_p0001_1⟧";
  for (const bad of [
    valid.replace(marker, ""),
    valid.replace(marker, "⟦PROTECTED_V2_p0002_1⟧"),
    valid + marker,
    valid + "⟦EXPR:fake⟧",
    valid + "⟦PROTECTED_",
  ])
    expect(() => validateBaseText(source, block.paragraphId, bad)).toThrow(
      "marker",
    );
});

it("rejects invented structure, code, images, HTML, new URLs and missing Chinese prose", async () => {
  const source = await createLearningSourceV2(
    "## A heading\n\nRead this.\n\n1. First\n2. Second\n\n> A quote",
  );
  expect(validateBaseText(source, "p0001", "## 标题")).toBe("## 标题");
  expect(validateBaseText(source, "p0003", "1. 第一\n2. 第二")).toBe(
    "1. 第一\n2. 第二",
  );
  expect(validateBaseText(source, "p0004", "> 引用")).toBe("> 引用");
  for (const [id, bad] of [
    ["p0001", "# 标题"],
    ["p0002", "Read this."],
    ["p0002", "新增 `save()`"],
    ["p0002", "新增 ![图像](https://example.com/p.png)"],
    ["p0002", "新增 <b>HTML</b>"],
    ["p0002", "打开 https://example.com/new"],
    ["p0002", "打开 **文件**"],
    ["p0002", "正文\n\n新段落"],
    ["p0003", "- 第一\n- 第二"],
    ["p0003", "1. 第一"],
    ["p0004", "引用"],
  ])
    expect(() => validateBaseText(source, id, bad)).toThrow();
});

it("uses visible quote positions even when a protected occurrence comes first", async () => {
  const original =
    "Read `schema` or [schema](https://example.com), then check the schema.";
  const source = await createLearningSourceV2(original);
  const [block] = prepareBaseBlocks(source);
  expect(
    locateQuoteV2(source, {
      paragraphId: block.paragraphId,
      sourceSentenceId: block.sentences[0].id,
      quote: "schema",
      occurrenceIndex: 0,
    }).start,
  ).toBe(original.lastIndexOf("schema"));
});

it("keeps a protected prefix in its own sentence and masks Markdown inside a literal marker", async () => {
  const source = await createLearningSourceV2(
    "Check the value. `secret` is a name in ⟦EXPR:`example`⟧.",
  );
  const [block] = prepareBaseBlocks(source);
  expect(block.sentences.map((s) => s.masked)).toEqual([
    "Check the value.",
    "⟦PROTECTED_V2_p0001_0⟧ is a name in ⟦PROTECTED_V2_p0001_1⟧.",
  ]);
  expect(
    validateBaseText(
      source,
      block.paragraphId,
      "先检查值。⟦PROTECTED_V2_p0001_0⟧ 是 ⟦PROTECTED_V2_p0001_1⟧ 中的名称。",
    ),
  ).toBe("先检查值。`secret` 是 ⟦EXPR:`example`⟧ 中的名称。");
});

it("recognizes heading brands and units without allowing heading learning words", async () => {
  const source = await createLearningSourceV2(
    "# React\n\n## Apple and React use 20 MB",
  );
  const [standalone, heading] = prepareBaseBlocks(source);
  expect(standalone.editable).toBe(false);
  expect(heading.editable).toBe(true);
  const position = {
    paragraphId: heading.paragraphId,
    sourceSentenceId: heading.sentences[0].id,
    quote: "Apple",
    occurrenceIndex: 0,
  };
  const tagged = addExcludedEntitiesV2(source, [
    { ...position, kind: "brand" },
  ]);
  expect(
    tagged.entities
      .filter((e) => e.paragraphId === heading.paragraphId)
      .map((e) => e.surface),
  ).toEqual(["React", "MB", "Apple"]);
  expect(() => locateQuoteV2(tagged, position)).toThrow("non-prose");
  expect(inspectSourceEnglishV2(tagged)).toMatchObject({
    eligibleWords: 0,
    entityWords: 0,
  });
});
