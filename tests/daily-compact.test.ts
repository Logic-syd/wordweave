import { expect, it } from "vitest";
import { z } from "zod";
import { parseSource } from "../src/lib/markdown";
import { compactDraftRequest } from "../scripts/daily-draft-request";
import { englishInputs } from "../src/lib/english-translation";
import {
  assertSourceFileIndex,
  compactReply,
  compactRequest,
  compactMemory,
  isSourceFileIndex,
} from "../scripts/daily-compact";
import {
  planDailyDraft,
  prepareDraft,
  renderDailyLevel,
} from "../scripts/daily-plan";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { hasDistinctDailyRetention } from "../src/lib/daily-retention";

const fileIndex = "- bootstrap.min.js\n- engine.ts";
function fileDraft(source: string, chinese = source, refused = false) {
  return {
    title: "运行示例",
    paragraphs: [
      {
        id: "p0001",
        chinese,
        candidates: [],
        ...(refused ? { translationStatus: "refused" } : {}),
      },
    ],
  };
}
it("Q71 preserves a source-file list exactly and never counts a filename as a card", () => {
  const reply = fileDraft(fileIndex);
  const draft = prepareDraft(fileIndex, reply, undefined, "compact");
  expect(draft.pool).toHaveLength(0);
  const [p] = draft.base.paragraphs;
  expect(p.segments).toEqual([{ type: "text", text: fileIndex }]);
  expect(() => prepareDraft(fileIndex, reply)).toThrow(/Missing or refused/);
  const [block] = parseSource(fileIndex);
  expect(() => assertSourceFileIndex(block, p)).not.toThrow();
  expect(() =>
    assertSourceFileIndex(block, {
      ...p,
      segments: [{ type: "text", text: "- 更改后的文件" }],
    }),
  ).toThrow(/file list changed/);
});
it.each([
  "- engine.ts\n- bootstrap.min.js",
  "- bootstrap.min.js",
  "- bootstrap.min.js\n- 新的文件.ts",
  "- bootstrap.min.js\n- engine.ts\n- engine.ts",
])("Q71 rejects changed or reordered file names (%s)", (changed) => {
  expect(() =>
    prepareDraft(
      fileIndex,
      fileDraft(fileIndex, changed),
      undefined,
      "compact",
    ),
  ).toThrow();
});
it.each([
  "- Start the service\n- Run a test",
  "- setup.js\n- Read the manual",
  "- index.html and assets",
  "- server.example\n- data.com",
  "bootstrap.js",
  "- https://host.test/index.js",
  "- [index.js](https://host.test/index.js)",
])(
  "Q71 keeps translation checks for ordinary prose and mixed lists (%s)",
  (source) => {
    expect(isSourceFileIndex(parseSource(source)[0])).toBe(false);
    expect(() =>
      prepareDraft(source, fileDraft(source), undefined, "compact"),
    ).toThrow();
  },
);
it("Q71 refuses an explicit refusal even when file names match", () => {
  expect(() =>
    prepareDraft(
      fileIndex,
      fileDraft(fileIndex, fileIndex, true),
      undefined,
      "compact",
    ),
  ).toThrow();
});

// The 11 observed range errors from the four frozen V3 first reviews. Only
// the candidate data is reused; short synthetic carriers isolate placement.
const unsafe = [
  ["all shapes and sizes", "多种多样", "phrase"],
  ["less work to do", "要做的工作更少", "phrase"],
  [
    "tends to be more complex",
    "往往比静态渲染中采用的渐进增强方法更复杂",
    "verb",
  ],
  ["long-standing debate", "长期以来一直存在争论", "noun"],
  ["without the help of", "在没有疫苗帮助的情况下", "phrase"],
  ["afford the luxury of", "能享有无视甚至回避疫苗接种的奢侈", "phrase"],
  ["user perception", "用户对通行密钥安全优势的认知", "noun"],
  ["going through the process", "完成创建自己的通行密钥这一过程", "verb"],
  ["From the perspective of", "从人类健康还是气候变化的角度看", "phrase"],
  ["have an impact on", "对核能产生影响", "verb"],
  ["is measured in", "以太瓦时计量", "verb"],
];
function example(text: string, anchor: string, pos: string) {
  const source = "The report mentions " + text + " in passing.";
  const chinese = "报告顺带谈到" + anchor + "。";
  const candidate = { text, anchor, sentence: "wws_p0001_0", pos };
  const reply = {
    title: "报告",
    paragraphs: [{ id: "p0001", chinese, candidates: [candidate] }],
  };
  return { source, reply, chinese };
}
it.each(unsafe)(
  "Q69 leaves the Chinese intact when %s would swallow context",
  (form, gloss, pos) => {
    const { source, reply, chinese } = example(form, gloss, pos);
    const draft = prepareDraft(source, reply, undefined, "compact");
    expect(draft.pool).toHaveLength(0);
    expect(draft.base.paragraphs[0].segments).toEqual([
      { type: "text", text: chinese },
    ]);
  },
);
it("Q69 uses the shared compact prompt, supplement and local example without trusting model metadata", () => {
  const { source, reply, chinese } = example("query plan", "查询计划", "noun");
  const actual = compactRequest(parseSource(source));
  const shared = compactDraftRequest(
    englishInputs(parseSource(source), "high"),
  );
  expect(actual.instruction.startsWith(shared.system)).toBe(true);
  expect(actual.blocks[0]).toMatchObject(shared.blocks[0]);
  expect(JSON.stringify(z.toJSONSchema(compactReply))).not.toMatch(
    /lemma|category|exampleTranslation|explanation|termId/,
  );
  const row = reply.paragraphs[0];
  Object.assign(row.candidates[0], {
    lemma: "fabrication",
    id: "wrong",
    exampleTranslation: "错误",
    explanation: "错误",
  });
  const safe = compactReply.parse(reply);
  expect(Object.keys(safe.paragraphs[0].candidates[0]!)).toEqual([
    "sentence",
    "text",
    "anchor",
    "pos",
  ]);
  const { pool } = prepareDraft(source, safe, undefined, "compact");
  expect(pool).toHaveLength(1);
  expect(pool[0].term).toMatchObject({
    lemma: "query plan",
    meaning: "查询计划",
    example: source,
    exampleTranslation: chinese,
  });
  row.candidates[0].sentence = "wws_p9999_0";
  expect(prepareDraft(source, reply, undefined, "compact").pool).toHaveLength(
    0,
  );
});
it("Q69 omits a suspect pair, retaining the complete translation and the other grounded card", () => {
  const source =
    "The test verifies the access control policy. This is measured in hours.";
  const chinese = "测试核查访问控制策略。这一过程以小时计量。";
  const row = {
    id: "p0001",
    chinese,
    candidates: [
      {
        text: "access control policy",
        anchor: "访问控制策略",
        sentence: "wws_p0001_0",
        pos: "noun",
      },
      {
        text: "is measured in",
        anchor: "以小时计量",
        sentence: "wws_p0001_1",
        pos: "phrase",
      },
    ],
  };
  const draft = prepareDraft(
    source,
    { title: "测试", paragraphs: [row] },
    undefined,
    "compact",
  );
  expect(draft.pool.map((c) => c.term.meaning)).toEqual(["访问控制策略"]);
  expect(draft.pool[0].term.exampleTranslation).toBe("测试核查访问控制策略。");
  expect(draft.base.paragraphs[0].segments[0].text).toBe(chinese);
});
it("Q69 binds every replacement to its own card and restores all untouched prose in all three levels", () => {
  const prefixes = [
    "resource",
    "safety",
    "research",
    "content",
    "training",
    "quality",
    "product",
    "network",
    "storage",
    "security",
  ];
  const heads = [
    "checklist",
    "guidance",
    "policy",
    "requirements",
    "report",
    "process",
  ];
  const terms = prefixes.flatMap((f, i) =>
    heads.map((t, j) => ({
      text: f + " " + t,
      anchor:
        [
          "资源",
          "安全",
          "研究",
          "内容",
          "培训",
          "质量",
          "产品",
          "网络",
          "存储",
          "保密",
        ][i] + ["清单", "指南", "政策", "要求", "报告", "流程"][j],
    })),
  );
  const source = terms
    .map(({ text }) => "The team documented the " + text + " for reference.")
    .join("\n\n");
  const paragraphs = terms.map(({ text, anchor }, i) => {
    const id = "p" + String(i + 1).padStart(4, "0");
    return {
      id,
      chinese: "团队记录了" + anchor + "以供参考。",
      candidates: [{ sentence: "wws_" + id + "_0", text, anchor, pos: "noun" }],
    };
  });
  const plan = planDailyDraft(
    source,
    { title: "参考材料", paragraphs },
    "compact",
  );
  if (plan.status !== "planned") throw Error("No nested plan");
  expect(plan.candidates).toHaveLength(48);
  const counts = publicationLevels.map((level) => {
    const content = renderDailyLevel(source, plan, level);
    const p = plan.levels[level];
    expect(p.ids).toEqual(p.cardIds);
    expect(content.terms).toHaveLength(p.ids.length);
    for (const [i, row] of content.paragraphs.entries())
      expect(
        row.segments
          .map((s) => (s.type === "term" ? s.meaning : s.text))
          .join(""),
      ).toBe(paragraphs[i].chinese);
    return validateDailyLearningVersion(content, source);
  });
  expect(hasDistinctDailyRetention(counts)).toBe(true);
  plan.levels.high.cardIds.pop();
  expect(() => renderDailyLevel(source, plan, "high")).toThrow("Missing card");
});

it("Q70 keeps only relevant, unambiguous whole forms from prior chunks", () => {
  const { source, reply } = example("query plan", "查询计划", "noun");
  const {
    pool: [card],
  } = prepareDraft(source, reply, undefined, "compact");
  const here = parseSource("Run the Query Plan against the database.");
  expect(compactMemory(here, [card, card])).toEqual([
    ["query plan", "查询计划"],
  ]);
  expect(compactMemory(parseSource("Read the query planner."), [card])).toEqual(
    [],
  );
  const ambiguous = { term: { ...card.term, meaning: "查询方案" } };
  expect(compactMemory(here, [card, ambiguous, card])).toEqual([]);
  expect(compactMemory(here, [])).toEqual([]);
});
