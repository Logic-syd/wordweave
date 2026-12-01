import { describe, expect, it } from "vitest";
import {
  dailySourceSchema,
  validateDailySource,
} from "../scripts/daily-source";

function prose(words: number) {
  const paragraphs = Array.from({ length: 10 }, (_, index) =>
    Array(Math.floor(words / 10) + (index < words % 10 ? 1 : 0))
      .fill("workflow")
      .join(" "),
  );
  return paragraphs.join(".\n\n") + ".";
}

describe("daily source publication length", () => {
  it.each([1000, 1023, 1099, 1700])(
    "accepts %i prose words, including the rejected 1,023-word regression",
    (words) => {
      const draft = dailySourceSchema.parse({
        title: "测试长文",
        markdown: prose(words),
      });
      expect(() => validateDailySource(draft.markdown)).not.toThrow();
    },
  );

  it("does not count headings or code toward the 1,000-word minimum", () => {
    const padded =
      "# " +
      Array(100).fill("heading").join(" ") +
      "\n\n" +
      prose(999) +
      "\n\n```text\n" +
      Array(100).fill("code").join(" ") +
      "\n```";
    expect(() => validateDailySource(padded)).toThrow(
      "999 English prose words",
    );
  });

  it("retains the upper length limit and source-content restrictions", () => {
    expect(() => validateDailySource(prose(1701))).toThrow(
      "1701 English prose words",
    );
    for (const suffix of [
      "\n\n中文段落。",
      "\n\nhttps://example.com",
      "\n\n![image](local.png)",
    ])
      expect(() => validateDailySource(prose(1023) + suffix)).toThrow(
        "English prose without external links or images",
      );
    expect(() =>
      validateDailySource(prose(1023).replaceAll("\n\n", " ")),
    ).toThrow("8–55 Markdown blocks");
  });
});
