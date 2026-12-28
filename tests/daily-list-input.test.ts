import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { Context } from "../scripts/daily-checkpoints";
import type { DailyModel } from "../scripts/daily-model";
import { prepareDraft } from "../scripts/daily-plan";
import { prepareSharedChunk, sharedChunks } from "../scripts/daily-shared";

type Input = {
  id: string;
  kind: string;
  text: string;
  protectedTokens?: string[];
  sentences: { id: string; text: string }[];
};
type Row = {
  id: string;
  chinese: string;
  translationStatus?: string;
  candidates: unknown[];
};

const source = [
  "1. Check the report.",
  "2. Use CrUX Vis.",
  "3. Use CrUX Vis.",
  "4. Check `load()`.",
  "5. Inspect the query plan.",
].join("\n");
const translations = [
  "核对报告。",
  "使用 CrUX Vis。",
  "使用 CrUX Vis。",
  "查看 ⟦PROTECTED_0_0⟧。",
  "查看查询计划。",
];
const card = {
  text: "query plan",
  anchor: "查询计划",
  sentence: "wws_p0001_4",
  lemma: "query plan",
  partOfSpeech: "noun",
  category: "technical",
  explanation: "查询执行计划",
  exampleTranslation: translations[4],
};

function fixture(
  change: (rows: Row[]) => void,
  sourceText = source,
  translated = translations,
  saved?: unknown,
) {
  const context = {
    date: "2026-12-31",
    slot: "1",
    source: { sourceText, topic: "List" },
  } as Context;
  const [{ stage }] = sharedChunks(context);
  const request = vi.fn(
    (_stage, schema: z.ZodType, _prompt, input: { paragraphs: Input[] }) => {
      const rows = input.paragraphs.map(({ id }, index) => ({
        id,
        chinese: translated[index],
        candidates: [] as unknown[],
      }));
      change(rows);
      return schema.parse({ title: "测试", paragraphs: rows });
    },
  );
  const model = {
    request,
    checkpoint: async (
      _name: string,
      schema: z.ZodType,
      action: () => Promise<unknown>,
    ) => schema.parse(saved ?? (await action())),
  } as unknown as DailyModel;
  return {
    request,
    prepare: () =>
      prepareSharedChunk(model, context, stage, new AbortController().signal),
  };
}

describe("Q32 shared translation locks list structure", () => {
  it("translates five items in one call even with duplicate labels and restores markers, order, and citations locally", async () => {
    const { prepare, request } = fixture((rows) => {
      rows[4].candidates.push(card);
      rows[1].candidates.push(card); // A citation from another item.
      rows.reverse();
    });
    const result = await prepare();
    expect(request).toHaveBeenCalledTimes(1);
    const inputs = request.mock.calls[0][3].paragraphs;
    expect(inputs.map((p) => p.id)).toEqual(
      translations.map((_, i) => "p0001.item" + (i + 1)),
    );
    expect(inputs.map((p) => p.text)).toEqual([
      "Check the report.",
      "Use CrUX Vis.",
      "Use CrUX Vis.",
      "Check ⟦PROTECTED_0_0⟧.",
      "Inspect the query plan.",
    ]);
    expect(inputs.map((p) => p.sentences.map((s) => s.id))).toEqual(
      translations.map((_, i) => ["wws_p0001_" + i]),
    );
    expect(
      inputs.filter((p) => p.protectedTokens?.length).map((p) => p.id),
    ).toEqual(["p0001.item4"]);
    expect(result.paragraphs).toEqual([
      {
        id: "p0001",
        chinese: translations.map((t, i) => i + 1 + ". " + t).join("\n"),
        candidates: [card],
      },
    ]);
    expect(prepareDraft(source, result).pool[0].term.example).toBe(
      "Inspect the query plan.",
    );
  });

  it.each<[string, (rows: Row[]) => void]>([
    [
      "omission",
      (rows) => {
        rows.splice(1, 1);
      },
    ],
    [
      "duplicate",
      (rows) => {
        rows[1].id = rows[0].id;
      },
    ],
    [
      "unknown item",
      (rows) => {
        rows[0].id = "p0001.item6";
      },
    ],
    [
      "extra row",
      (rows) => {
        rows.push(rows[1]);
      },
    ],
    [
      "extra Markdown item",
      (rows) => {
        rows[0].chinese += "\n2. 新增内容。";
      },
    ],
    [
      "empty content",
      (rows) => {
        rows[1].chinese = "  ";
      },
    ],
    [
      "refusal",
      (rows) => {
        rows[1].translationStatus = "refused";
      },
    ],
    [
      "invented task checkbox",
      (rows) => {
        rows[1].chinese = "[x] 已完成。";
      },
    ],
    [
      "refusal hidden between ordinary items",
      (rows) => {
        rows[1].chinese = "我无法翻译这段内容。";
      },
    ],
    [
      "misplaced code",
      (rows) => {
        rows[3].chinese = "查看内容。";
        rows[0].chinese += "⟦PROTECTED_0_0⟧";
      },
    ],
  ])("rejects %s before the grouped checkpoint is saved", async (_, change) => {
    const { prepare, request } = fixture(change);
    await expect(prepare()).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps nested task markers, blank lines, continuation passages and the surrounding paragraphs", async () => {
    const { prepare, request } = fixture(
      () => {},
      "Before.\n\n- [x] First. Again.\n  - Second.\n\n  Third.\n- Last.\n\nAfter.",
      ["之前。", "第一项。再试。", "第二项。", "第三段。", "最后。", "之后。"],
    );
    const result = await prepare();
    expect(result.paragraphs.map((p) => p.chinese)).toEqual([
      "之前。",
      "- [x] 第一项。再试。\n  - 第二项。\n\n  第三段。\n- 最后。",
      "之后。",
    ]);
    expect(
      request.mock.calls[0][3].paragraphs[1].sentences.map((s) => s.id),
    ).toEqual(["wws_p0002_0", "wws_p0002_1"]);
  });

  it("resumes the existing whole-list checkpoint without a request or a format migration", async () => {
    const saved = {
      title: "旧版",
      paragraphs: [
        {
          id: "p0001",
          chinese: translations.map((t, i) => i + 1 + ". " + t).join("\n"),
          candidates: [card],
        },
      ],
    };
    const { prepare, request } = fixture(() => {}, source, translations, saved);
    expect(await prepare()).toEqual(saved);
    expect(request).not.toHaveBeenCalled();
  });
});
