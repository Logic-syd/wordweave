import { describe, expect, it, vi } from "vitest";
import { normalizeDraftEnvelope as normalizeForExtension } from "../extension/src/ai-draft-recovery";
import { TranslationError } from "../extension/src/translation-network";
import { DraftEnvelopeError } from "../src/lib/draft-recovery";
import { parseEnglishReply } from "../src/lib/english-translation";
import { generateTranslated } from "../src/lib/generation-engine";
import {
  parseSource,
  plainSegments,
  restoreAndValidate,
} from "../src/lib/markdown";
import { settingsSchema } from "../src/lib/schemas";

const blocks = parseSource(
  "## Checklist\n\nReview the current deployment plan.\n\n### Next steps",
);
const rows = [
  { id: "p0001", chinese: "检查清单" },
  { id: "p0002", chinese: "检查当前部署计划。" },
  { id: "p0003", chinese: "# 接下来的步骤" },
];
const split = { paragraphs: [rows[0]], p0002: rows[1], p0003: rows[2] };

describe("English BYOK draft recovery", () => {
  it.each([undefined, "  ", "x".repeat(121)])(
    "restores source heading levels and a complete keyed suffix in one call (%s)",
    async (title) => {
      const englishCompletion = vi.fn(async () => ({ ...split, title }));
      const result = await generateTranslated(
        blocks,
        settingsSchema.parse({}),
        "tech",
        {},
        undefined,
        { englishCompletion },
      );
      expect(englishCompletion).toHaveBeenCalledOnce();
      expect(result.title).toBe("AI 学习版");
      expect(result.paragraphs.map((p) => plainSegments(p.segments))).toEqual([
        "## 检查清单",
        rows[1].chinese,
        "### 接下来的步骤",
      ]);
      expect(result.paragraphs.map((p) => p.original)).toEqual(
        blocks.map((block) => block.original),
      );
      expect(split.paragraphs).toEqual([rows[0]]);
    },
  );

  it.each([
    ["unordered prefix", { ...split, paragraphs: [rows[1]] }],
    [
      "unordered suffix",
      { paragraphs: [rows[0]], p0003: rows[2], p0002: rows[1] },
    ],
    ["missing row", { paragraphs: [rows[0]], p0002: rows[1] }],
    ["conflicting ID", { ...split, p0002: rows[2] }],
    ["duplicate", { ...split, p0001: rows[0] }],
    ["unknown", { ...split, p0004: { ...rows[2], id: "p0004" } }],
  ])("rejects %s and keeps the extension error retryable", (_, reply) => {
    expect(() => parseEnglishReply(reply, blocks, "medium")).toThrow(
      DraftEnvelopeError,
    );
    expect(() => normalizeForExtension(reply, blocks)).toThrow(
      expect.objectContaining({
        retryable: true,
        constructor: TranslationError,
      }),
    );
  });

  it.each([
    "## 检查部署计划",
    "[检查计划](https://extra.invalid)",
    "检查⟦PROTECTED_1_9⟧计划。",
  ])("retains Markdown validation on recovered body text (%s)", (chinese) => {
    const reply = { ...split, p0002: { ...rows[1], chinese } };
    const result = parseEnglishReply(reply, blocks, "medium");
    expect(() => restoreAndValidate(result, blocks)).toThrow();
  });

  it("does not turn a refused heading into a translation", () => {
    const reply = {
      ...split,
      p0003: { id: "p0003", chinese: "", translationStatus: "refused" },
    };
    const result = parseEnglishReply(reply, blocks, "medium");
    expect(result.paragraphs[2].translationStatus).toBe("refused");
    expect(plainSegments(result.paragraphs[2].segments)).toBe("");
  });

  it("leaves the legacy segments protocol intact", () => {
    const legacy = {
      title: "旧格式",
      terms: [],
      paragraphs: rows.map(({ id, chinese }) => ({
        id,
        segments: [{ type: "text", text: chinese }],
      })),
    };
    expect(parseEnglishReply(legacy, blocks, "medium")).toEqual(legacy);
    expect(() =>
      parseEnglishReply({ ...legacy, title: "" }, blocks, "medium"),
    ).toThrow();
  });
});
