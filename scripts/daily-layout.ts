import { restoreHeadingLevels } from "../src/lib/draft-recovery";
import { isParagraphRefusal } from "../src/lib/model-refusal";
import type { SourceBlock } from "../src/lib/markdown";
import type { Generation, Segment } from "../src/lib/schemas";

type Paragraph = Generation["paragraphs"][number];

// The weekly extractor emits only flat, one-line bullets. Keep the Markdown
// outside the model: one row per item, with order and cardinality checked on
// return. Leave nested lists, protected markup and legacy drafts untouched.
function draftItems(segments: Segment[]) {
  const items: Segment[][] = [[]];
  for (const segment of segments) {
    if (segment.type === "term") {
      if (/[\r\n]/.test(segment.text)) return;
      items.at(-1)!.push(segment);
      continue;
    }
    for (const [index, text] of segment.text.split(/\r?\n/).entries()) {
      if (index) items.push([]);
      if (text) items.at(-1)!.push({ type: "text", text });
    }
  }
  for (const item of items) {
    const first = item[0];
    if (first?.type !== "text" || !first.text.startsWith("- ")) return;
    first.text = first.text.slice(2);
    if (!first.text) item.shift();
    if (!item.length) return;
  }
  return items;
}

export function dailyLayout(blocks: SourceBlock[], draft?: Paragraph[]) {
  const rows: SourceBlock[] = [];
  const previous: Paragraph[] = [];
  const lists = new Map<string, SourceBlock[]>();
  for (const block of blocks) {
    const current = draft?.find((p) => p.id === block.id);
    const lines = block.masked.split("\n");
    const items =
      current && block.kind === "list"
        ? draftItems(current.segments)
        : undefined;
    if (
      block.kind !== "list" ||
      Object.keys(block.protected).length ||
      !lines.every((line) => /^- \S/.test(line)) ||
      (draft && items?.length !== lines.length)
    ) {
      rows.push(block);
      if (current) previous.push(current);
      continue;
    }
    const parts = lines.map((line, i) => {
      const id = block.id + "_item" + (i + 1);
      const text = line.slice(2);
      if (items) previous.push({ id, segments: items[i] });
      return {
        id,
        kind: "paragraph",
        original: text,
        masked: text,
        protected: {},
      };
    });
    lists.set(block.id, parts);
    rows.push(...parts);
  }
  function restore(value: Generation) {
    const result = { ...value, paragraphs: [] as Paragraph[] };
    let index = 0;
    for (const block of blocks) {
      const parts = lists.get(block.id);
      if (!parts) {
        const p = value.paragraphs[index++];
        if (!p || p.id !== block.id)
          throw new Error("段落数量、顺序或对应 ID 不一致");
        // Some drafts echo the exact English heading above its translation.
        // Drop only that duplicate line. Other multiline output still fails.
        const first = p.segments[0];
        if (
          block.kind === "heading" &&
          !Object.keys(block.protected).length &&
          p.segments.length === 1 &&
          first?.type === "text" &&
          !isParagraphRefusal(p, block.original)
        ) {
          const lines = first.text.split(/\r?\n/);
          if (
            lines.length === 2 &&
            lines[0] === block.original &&
            /^\p{Script=Han}/u.test(lines[1])
          ) {
            result.paragraphs.push({
              ...p,
              segments: [{ type: "text", text: lines[1] }],
            });
            continue;
          }
        }
        // A short standalone sentence may come back only as a vocabulary
        // card. Only the exact same example supplies its complete translation.
        const card = p.segments[0];
        const example =
          !draft &&
          block.kind === "paragraph" &&
          p.segments.length === 1 &&
          !isParagraphRefusal(p, block.original) &&
          card?.type === "term" &&
          !Object.keys(block.protected).length &&
          card.sentence === block.original &&
          block.original.includes(card.text)
            ? value.terms.find(
                (t) => t.id === card.termId && t.example === block.original,
              )
            : undefined;
        result.paragraphs.push(
          example && /\p{Script=Han}/u.test(example.exampleTranslation)
            ? {
                ...p,
                segments: [{ type: "text", text: example.exampleTranslation }],
              }
            : { ...p, segments: p.segments.map((s) => ({ ...s })) },
        );
        continue;
      }
      const segments: Segment[] = [];
      for (const [i, part] of parts.entries()) {
        const p = value.paragraphs[index++];
        if (
          !p ||
          p.id !== part.id ||
          isParagraphRefusal(p, part.original) ||
          !p.segments.some((s) => s.text.trim()) ||
          p.segments.some((s) => /[\r\n]/.test(s.text)) ||
          /^[-*+]\s/.test(p.segments[0].text)
        )
          throw new Error(
            "模型列表项缺失、错序或有多余换行，请按输入编号逐项翻译。",
          );
        segments.push({ type: "text", text: i ? "\n- " : "- " }, ...p.segments);
      }
      result.paragraphs.push({ id: block.id, segments });
    }
    if (index !== value.paragraphs.length)
      throw new Error("段落数量、顺序或对应 ID 不一致");
    restoreHeadingLevels(result, blocks);
    return result;
  }
  return {
    rows,
    previous,
    restore,
    instruction: lists.size
      ? "\n编号含 _item 的每一行都是独立的列表项，和普通段落一样各自返回一个同编号段落，不输出换行或列表符号。专有名词也给出中文说明。程序将拼回列表。"
      : "",
  };
}
