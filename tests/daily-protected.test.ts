import { describe, expect, it } from "vitest";
import { parseSource, restoreAndValidate } from "../src/lib/markdown";
import { maskDailyProtectedText } from "../scripts/daily-protected";
import type { Generation } from "../src/lib/schemas";

const source =
  "Call `focus()` twice: `focus()`. Read [the guide](https://example.com/focus).";
const blocks = parseSource(source);
const tokens = Object.keys(blocks[0].protected);
function normalized(text: string) {
  const paragraphs: Generation["paragraphs"] = [
    { id: blocks[0].id, segments: [{ type: "text", text }] },
  ];
  return {
    title: "test",
    terms: [],
    paragraphs: maskDailyProtectedText(paragraphs, blocks),
  };
}

describe("daily protected-text normalization", () => {
  it("round-trips exact echoed code and links, using distinct markers for repeated literals", () => {
    const text =
      "调用 `focus()` 两次：`focus()`。阅读 [the guide](https://example.com/focus)。";
    const masked = normalized(text);
    for (const token of tokens)
      expect(masked.paragraphs[0].segments[0].text.split(token)).toHaveLength(
        2,
      );
    expect(
      restoreAndValidate(masked, blocks).paragraphs[0].segments[0].text,
    ).toBe(text);
  });
  it("keeps existing markers and only fills the remaining exact-literal slots", () => {
    const masked = normalized(
      `调用 ${tokens[0]} 两次：\`focus()\`。阅读 ${tokens[2]}。`,
    );
    expect(masked.paragraphs[0].segments[0].text).toBe(
      `调用 ${tokens[0]} 两次：${tokens[1]}。阅读 ${tokens[2]}。`,
    );
    expect(() => restoreAndValidate(masked, blocks)).not.toThrow();
  });
  it.each([
    "调用 `focus()`。阅读 [the guide](https://example.com/focus)。",
    "调用 `changed()` 两次：`focus()`。阅读 [the guide](https://example.com/focus)。",
    "调用 `focus()` 两次：`focus()`。阅读 [the guide](https://changed.example/focus)。",
    "调用 `focus()` 三次：`focus()`，`focus()`。阅读 [the guide](https://example.com/focus)。",
    `调用 ${tokens[0]} 两次：${tokens[0]}。阅读 ${tokens[2]}。`,
  ])(
    "still rejects missing, changed, duplicated or additional protected content: %s",
    (text) => {
      expect(() => restoreAndValidate(normalized(text), blocks)).toThrow();
    },
  );
});
