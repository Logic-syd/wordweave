// Q02. Replay the *shape* of the 25 Dec general reading's 32 -> 80 jump.
// A shortfall of ten words bought eight rewrites, all parenthetical additions.
// Real, attributed excerpts are tested separately in daily-incidents.test.ts.
import { afterEach, beforeEach, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { syntheticFixture } from "./fixtures/daily-recovery";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import type { Generation } from "../src/lib/schemas";
import { learningEnglishWords } from "../src/lib/daily-publication";
import { type DailyModel } from "../scripts/daily-model";
import {
  planRetentionParagraphs,
  reviseDailyVersion,
  verifyRevisionScope,
} from "../scripts/daily-revision";

type Row = Generation["paragraphs"][number];
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "weavie-growth-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function setup(inlineBase = false) {
  const article = syntheticFixture(root).article("2");
  const sourceText = article.source.markdown;
  const draft = structuredClone(article.versions.medium.content);
  for (const p of draft.paragraphs)
    p.segments.at(-1)!.text =
      "这个例子说明，团队要核对实际宽度和高度，方便读者。";
  for (const p of draft.paragraphs.slice(-6))
    p.segments.at(-1)!.text = "团队要核对 width and height，方便读者。";
  if (inlineBase)
    for (const p of draft.paragraphs)
      p.segments.at(-1)!.text = "团队会核对 width，方便读者。";
  const start = learningEnglishWords(draft, sourceText);
  const original = structuredClone(draft);
  const parent = dailyVersionsFingerprint(sourceText, {
    ...article.versions,
    medium: { ...article.versions.medium, content: draft },
  });
  const calls: { ids: string[]; maximum: number; instructions: string }[] = [];
  const saved: Generation[] = [];
  const limits = {
    minimum: start + 10,
    maximum: 253,
    densityOnly: true,
    issues: ["density"],
  };
  const run = async (
    edit: (row: Row, i: number) => void,
    gap = 10,
    maximum = 253,
  ) => {
    const model = {
      checkpoint: async (
        _key: string,
        schema: { parse: (x: unknown) => Generation },
        fn: () => Promise<Generation>,
      ) => {
        const accepted = schema.parse(await fn());
        saved.push(accepted);
        return accepted;
      },
      request: async (
        _key: string,
        schema: { parse: (x: unknown) => unknown },
        instructions: string,
        payload: {
          editableParagraphIds: string[];
          retentionPlan: { maximum: number };
          current: { paragraphs: Row[] };
        },
      ) => {
        const rows = structuredClone(payload.current.paragraphs);
        calls.push({
          ids: payload.editableParagraphIds,
          maximum: payload.retentionPlan.maximum,
          instructions,
        });
        rows.forEach(edit);
        return schema.parse({ terms: [], paragraphs: rows });
      },
    };
    return reviseDailyVersion(
      model as unknown as DailyModel,
      "2",
      "medium",
      sourceText,
      draft,
      { ...limits, minimum: start + gap, maximum },
      AbortSignal.timeout(15000),
      undefined,
      parent,
    );
  };
  return {
    sourceText,
    draft,
    parent,
    original,
    start,
    run,
    calls,
    saved,
    limits,
  };
}

const inline = (p: Row) => {
  p.segments.at(-1)!.text =
    "这个例子说明，团队要核对 the actual width and height in different situations，方便读者。";
};
it("Q02 requests two replacement phrases for a ten-word gap, keeping fixed paragraphs out of scope", () => {
  const { sourceText, draft } = setup();
  const plan = planRetentionParagraphs(
    sourceText,
    draft,
    10,
    true,
    Infinity,
    undefined,
    ["p0007"],
  );
  expect(plan.map((p) => p.id)).toEqual(["p0008", "p0009"]);
  expect(
    plan.reduce(
      (n, p) =>
        n +
        ("minimumEnglishWords" in p
          ? p.minimumEnglishWords! - p.currentEnglishWords
          : 0),
      0,
    ),
  ).toBeGreaterThanOrEqual(10);
});
it.each([
  "（the actual width and height in different situations）",
  " (the actual width and height in different situations)",
  "（width and height）（in different situations）",
  " The actual width and height in different situations.",
])(
  "Q02 rejects padding with %s before it becomes a paid checkpoint",
  async (suffix) => {
    const { run, calls, saved, original, draft } = setup();
    await expect(
      run((p) => {
        p.segments.at(-1)!.text += suffix;
      }),
    ).rejects.toThrow(/English words.*replace/i);
    expect(saved).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(original).toEqual(draft);
  },
);
it("Q02 keeps only the smallest sufficient complete replacement and replays its exact scope", async () => {
  const {
    run,
    calls,
    start,
    sourceText,
    original,
    draft,
    parent,
    saved,
    limits,
  } = setup();
  const result = await run((p, i) => {
    if (i === 0) inline(p);
    else
      p.segments.at(-1)!.text =
        "团队要核对 the actual width and height in different situations before they choose a design。";
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].maximum).toBeLessThanOrEqual(start + 17);
  expect(calls[0].instructions).toContain("括号");
  expect(learningEnglishWords(result, sourceText) - start).toBe(13);
  expect(
    result.paragraphs
      .filter(
        (p, i) => JSON.stringify(p) !== JSON.stringify(original.paragraphs[i]),
      )
      .map((p) => p.id),
  ).toEqual(["p0008"]);
  expect(saved).toHaveLength(1);
  verifyRevisionScope(
    { sourceText, parent, issues: limits.issues, level: "medium", draft },
    limits,
    result,
    undefined,
  );
  expect(result.terms).toEqual(draft.terms);
  expect(draft).toEqual(original);
});
it("Q02 never counts an appended bilingual clause mixed with a small inline edit", async () => {
  const { run, saved } = setup();
  await expect(
    run((p) => {
      p.segments.at(-1)!.text =
        "团队会检查 width 和高度（check the actual width and height in different situations）。";
    }),
  ).rejects.toThrow(/English words/);
  expect(saved).toHaveLength(0);
});
it.each([
  "团队会核对实际宽度和高度（width and height）（in different situations）。",
  "团队会核对实际宽度和高度。The actual width and height in different situations.",
  "团队会核对实际宽度和高度。（the actual width and height in different situations）",
  "团队会核对 imaginary equipment and unrelated documents during winter。",
  "团队会核对 width and height、width and height。",
])(
  "Q02 rejects padding after minor Chinese rewording or unsupported English: %s",
  async (text) => {
    const { run, saved } = setup();
    await expect(
      run((p) => {
        p.segments.at(-1)!.text = text;
      }),
    ).rejects.toThrow(/English words/);
    expect(saved).toHaveLength(0);
  },
);
it("Q02 keeps natural inline expansion of an existing English phrase", async () => {
  const { run, start, sourceText } = setup(true);
  const result = await run((p) => {
    p.segments.at(-1)!.text =
      "团队会核对 the actual width and height in different situations，方便读者。";
  }, 6);
  expect(learningEnglishWords(result, sourceText) - start).toBe(7);
});
it("Q02 neither removes a new number nor silently accepts it to meet a growth target", async () => {
  const { run, saved } = setup();
  await expect(
    run((p) => {
      inline(p);
      p.segments.at(-1)!.text += "2020年。";
    }),
  ).rejects.toThrow(/English words/);
  expect(saved).toHaveLength(0);
});
it("Q02 refuses a single 13-word gain when the earlier gap was only one", async () => {
  const { run, saved } = setup();
  await expect(
    run((p) => {
      p.segments.at(-1)!.text =
        "团队要核对 the actual width and height in different situations before they choose a design。";
    }, 1),
  ).rejects.toThrow(/English words/);
  expect(saved).toHaveLength(0);
});
it("Q02 preserves valid text and skips a padded alternative without another request", async () => {
  const { run, start, sourceText, calls } = setup();
  const result = await run(
    (p, i) => {
      if (i === 0) inline(p);
      else
        p.segments.at(-1)!.text +=
          "（the actual width and height in different situations）";
    },
    7,
    start + 8,
  );
  expect(learningEnglishWords(result, sourceText)).toBe(start + 8);
  expect(calls[0].maximum).toBe(start + 8);
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain("（the actual");
});
