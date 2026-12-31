import { termChecks, type TermEvidence } from "../scripts/daily-terminology";
import {
  groupReviewReply,
  resolveReview,
  reviewTargets,
  termReviewReply,
  reviewReply,
} from "../scripts/daily-review-scope";
import { expect, it } from "vitest";
import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import {
  scopedRevision,
  TooManyScopedEdits,
} from "../scripts/daily-scoped-revision";

import { receiptFor, type DailyCall } from "../scripts/daily-journal";
import type { Versions } from "../scripts/daily-candidate";
import { parseSource } from "../src/lib/markdown";
import { generationSchema } from "../src/lib/schemas";
import { date, pass } from "./fixtures/daily-recovery";

const sourceText = Array.from({ length: 46 }, (_, i) =>
  i < 6
    ? "Teams check screen size before releasing."
    : i === 6
      ? "- One report.\n- Two reports."
      : i === 45
        ? "Rice. Under low oxygen, decomposition can produce methane. Other crops."
        : "Synthetic example " + i + ".",
).join("\n\n");
const call: DailyCall = {
  id: "base",
  stage: "1.base",
  model: "offline",
  inputTokens: 1,
  outputTokens: 1,
  completedAt: "2026-12-25T10:00:00.000Z",
};
function version(count: number) {
  const content = generationSchema.parse({
    title: "测试稿",
    terms: Array.from({ length: 6 }, (_, i) => ({
      id: "t" + i,
      lemma: "screen size",
      partOfSpeech: "noun",
      meaning: "屏幕尺寸",
      grammar: { currentForm: "screen size" },
      category: "technical",
      example: "Teams check screen size before releasing.",
      exampleTranslation: "团队在发布前检查屏幕尺寸。",
      explanation: "此处指屏幕的大小。",
    })),
    paragraphs: parseSource(sourceText).map(({ id, original }, i) => ({
      id,
      original,
      segments:
        i < 6
          ? [
              { type: "text", text: "团队会检查" },
              {
                type: "term",
                termId: "t" + i,
                text: "screen size",
                meaning: "屏幕尺寸",
                sentence: original,
              },
              { type: "text", text: "是否合适。" },
            ]
          : [
              {
                type: "text",
                text:
                  i === 6
                    ? "- 一份。\n- 三份。"
                    : i === 45
                      ? "关于稻田。分解会产生甲烷。其他农作物。"
                      : i < 7 + count
                        ? "这是 synthetic example。"
                        : "这是合成内容。",
              },
            ],
    })),
  });
  return { content, processing: receiptFor([call]) };
}
const versions: Versions = {
  low: version(5),
  medium: version(12),
  high: version(24),
};
const source = {
  sourceText,
  topic: "Test",
  sourceProcessing: receiptFor([call]),
  references: [],
};
const parent = dailyVersionsFingerprint(sourceText, versions);
const review = { ...call, id: "review", stage: "1.review-v9-" + parent };
function finding(target: string, field: string | null = null) {
  return {
    kind: field ? "card" : "fidelity",
    target,
    field,
    references: ["L.p0039"],
    reason: "只核对原文。high p0039 不可修改。",
  };
}
const findings = [
  finding("L.p0046.s2"),
  finding("L.p0046.s1"),
  finding("M.p0007.i2"),
  finding("H.p0001.c1", "meaning"),
];
function batch(rows: unknown[] = findings) {
  const reply = reviewReply.parse({ ...pass, approved: false, issues: rows });
  return scopedRevision({ source, date, slot: "1" }, versions, reply, review);
}
const request = batch();
const receipt = { ...call, stage: request.stage, id: "patch" };
const edits = findings.map(({ target, field }, i) => ({
  target,
  field,
  values: [
    [
      "在低氧条件下，分解可能产生甲烷。",
      "水稻种植的情况如下。",
      "两份。",
      "屏幕大小",
    ][i],
  ],
}));
it("Q56 same parent, different lengths, three grades, one item and a paired card, replayed together", () => {
  const before = structuredClone(versions);
  const { record, after } = request.verify({ edits }, receipt);
  expect(versions).toEqual(before);
  expect(request.read(record, receipt)).toEqual(after);
  const expected = structuredClone(versions);
  expected.low.content.paragraphs[45].segments[0].text =
    "水稻种植的情况如下。在低氧条件下，分解可能产生甲烷。其他农作物。";
  expected.medium.content.paragraphs[6].segments[0].text = "- 一份。\n- 两份。";
  expected.high.content.terms[0].meaning = "屏幕大小";
  Object.assign(expected.high.content.paragraphs[0].segments[1], {
    meaning: "屏幕大小",
  });
  expect(after).toEqual(expected);
  expect(request.data.readOnly).toEqual({ "L.p0039": "这是合成内容。" });
  expect(request.data.tasks).toHaveLength(4);
});
it("Q56 locks the English card inside a sentence, including quote, form and original position", () => {
  const req = batch([finding("L.p0001.s1")]);
  const values = ["团队需要确认", "是否符合要求。"];
  const { after } = req.verify(
    { edits: [{ target: "L.p0001.s1", field: null, values }] },
    { ...receipt, stage: req.stage },
  );
  const old = versions.low.content.paragraphs[0];
  expect(after.low.content.paragraphs[0].segments).toEqual([
    { type: "text", text: values[0] },
    old.segments[1],
    { type: "text", text: values[1] },
  ]);
  expect(after.low.content.terms).toEqual(versions.low.content.terms);
});
it.each([
  ["missing", edits.slice(1)],
  ["extra", [...edits, edits[0]]],
  ["duplicate", [edits[0], ...edits.slice(0, 3)]],
  ["foreign", [{ ...edits[0], target: "L.p0039.s1" }, ...edits.slice(1)]],
  ["partial", [...edits.slice(0, 3), { ...edits[3], field: "explanation" }]],
  [
    "no change",
    [{ ...edits[0], values: ["分解会产生甲烷。"] }, ...edits.slice(1)],
  ],
  [
    "sentence count",
    [{ ...edits[0], values: ["多一句。再来一句。"] }, ...edits.slice(1)],
  ],
  [
    "item count",
    [
      ...edits.slice(0, 2),
      { ...edits[2], values: ["第二项。\n- 第三项。"] },
      edits[3],
    ],
  ],
  [
    "raw URL",
    [
      ...edits.slice(0, 3),
      { ...edits[3], values: ["网址 [外链](https://example.org)"] },
    ],
  ],
  [
    "density",
    [
      { ...edits[0], values: ["增加" + " word".repeat(90) + "。"] },
      ...edits.slice(1),
    ],
  ],
  ["injected field", [{ ...edits[0], segments: [] }, ...edits.slice(1)]],
  [
    "extra piece",
    [{ ...edits[0], values: ["第一句", "附加"] }, ...edits.slice(1)],
  ],
])("Q56 invalidates all edits on %s", (_label, attempt) => {
  expect(() => request.verify({ edits: attempt }, receipt)).toThrow();
  expect(dailyVersionsFingerprint(sourceText, versions)).toBe(parent);
});
it("Q56 rejects substituted patch, approval, receipt, stale candidate or source hold", () => {
  const { record } = request.verify({ edits }, receipt);
  expect(() =>
    request.read({ ...record, reviewId: "other" }, receipt),
  ).toThrow();
  expect(() => request.read(record, { ...receipt, id: "other" })).toThrow();
  expect(() =>
    request.read(record, { ...receipt, incomplete: true }),
  ).toThrow();
  const changed = structuredClone(record);
  changed.result.edits[1].values[0] = "新内容。";
  expect(() => request.read(changed, receipt)).toThrow();
  expect(() =>
    batch([{ ...findings[0], kind: "source_missing", target: "S.article" }]),
  ).toThrow();
  expect(() => batch([{ ...findings[0], kind: "consistency" }])).toThrow();
  const other = structuredClone(versions);
  other.high.content.title = "另一个稿件";
  expect(() =>
    scopedRevision(
      { source, date, slot: "1" },
      other,
      reviewReply.parse(pass),
      review,
    ),
  ).toThrow(/Stale/);
});

it("Q27 keeps the separator between two cards outside the editable pieces", () => {
  const before = structuredClone(versions);
  const content = before.high.content;
  const row = content.paragraphs[0];
  const term = {
    ...content.terms[0],
    id: "extra",
    lemma: "before releasing",
    meaning: "发布前",
    grammar: { ...content.terms[0].grammar, currentForm: "before releasing" },
  };
  content.terms.push(term);
  row.segments.splice(
    2,
    0,
    { type: "text", text: " " },
    {
      type: "term",
      text: term.grammar.currentForm,
      termId: term.id,
      meaning: term.meaning,
      sentence: term.example,
    },
  );
  const target = "H.p0001.s1";
  const req = scopedRevision(
    { source, date, slot: "1" },
    before,
    reviewReply.parse({ ...pass, approved: false, issues: [finding(target)] }),
    {
      ...review,
      stage: "1.review-v9-" + dailyVersionsFingerprint(sourceText, before),
    },
  );
  const values = ["团队还要检查", "是否合适。"];
  const apply = (values: string[]) =>
    req.verify(
      { edits: [{ target, field: null, values }] },
      { ...receipt, stage: req.stage },
    );
  expect(req.data.tasks[0].parts[2]).toEqual({ fixed: " " });
  expect(
    apply(values).after.high.content.paragraphs[0].segments.slice(1),
  ).toEqual(row.segments.slice(1));
  expect(() => apply([values[0], "改动空格", values[1]])).toThrow();
});

function terminologyFixture() {
  const sourceTitle = "Why a bank can close";
  const rule: TermEvidence = {
    english: "bank",
    rejected: "河岸",
    preferred: "银行",
    otherSenses: [
      {
        source: "S.p0042",
        quote: "They camped on the river bank.",
        reason: "此处确指河岸。",
      },
    ],
  };
  const draft = structuredClone(versions);
  for (const { content } of Object.values(draft)) {
    content.title = "河岸为什么会关门";
    for (const n of [41, 42, 43, 44]) {
      const row = content.paragraphs[n - 1];
      row.original =
        n === 42
          ? "They camped on the river bank."
          : "The bank accepts deposits in city " + n + ".";
      row.segments = [
        {
          type: "text",
          text:
            n === 42
              ? "他们在河岸露营。"
              : n === 41
                ? "河岸接受存款。"
                : "河岸接受存款，河岸会付息。",
        },
      ];
    }
    content.paragraphs[44].original = "The riverbank is dry.";
    content.paragraphs[44].segments = [{ type: "text", text: "河岸干燥。" }];
  }
  const text = draft.low.content.paragraphs.map((p) => p.original).join("\n\n");
  const targets = reviewTargets(text, draft);
  const issue = {
    ...finding("L.p0041.s1"),
    kind: "consistency",
    references: ["S.p0041"],
  };
  const reply = {
    ...pass,
    approved: false,
    issues: [issue],
    terminology: [rule],
  };
  const context = { versions: draft, sourceTitle };
  return { text, context, targets, issue, rule, reply };
}

it("Q59 #38 finds all 15 residuals after correcting titles, without touching unrelated senses or larger words", () => {
  const { context, rule, targets, reply } = terminologyFixture();
  const result = resolveReview(targets, reply, context);
  expect(result.scope.map((f) => f.target)).toEqual(["L.p0041.s1"]);
  expect(
    termChecks(context, [rule])[0].remaining.filter((r) => r.field === "title"),
  ).toHaveLength(3);
  for (const { content } of Object.values(context.versions))
    content.title = "银行为什么会关门";
  const { remaining } = termChecks(context, [rule])[0];
  expect(remaining.map((r) => r.count)).toEqual([1, 2, 2, 1, 2, 2, 1, 2, 2]);
  expect(remaining.reduce((n, r) => n + r.count, 0)).toEqual(15);
  for (const { content } of Object.values(context.versions))
    for (const i of [40, 42, 43])
      content.paragraphs[i].segments[0].text = "银行接受存款。";
  expect(termChecks(context, [rule])[0].remaining).toEqual([]);
  expect(context.versions.high.content.paragraphs[41].segments[0].text).toBe(
    "他们在河岸露营。",
  );
});
it("Q59 #38 keeps the reference and the other levels read-only when consistency is grounded", () => {
  const { text, context, issue, reply } = terminologyFixture();
  const before = context.versions;
  before.low.content.paragraphs[42].segments[0].text = "银行接受存款。";
  issue.references = ["L.p0043.s1"];
  const plan = scopedRevision(
    {
      source: { ...source, sourceText: text, topic: context.sourceTitle },
      date,
      slot: "1",
    },
    before,
    termReviewReply.parse(reply),
    {
      ...review,
      stage: "1.review-v9-" + dailyVersionsFingerprint(text, before),
    },
    true,
  );
  expect(plan.data.readOnly).toEqual({ "L.p0043.s1": "银行接受存款。" });
  const edit = {
    target: issue.target,
    field: null,
    values: ["银行接受存款。"],
  };
  const proof = { ...receipt, stage: plan.stage };
  expect(() =>
    plan.verify({ edits: [{ ...edit, target: "L.p0043.s1" }] }, proof),
  ).toThrow();
  const next = plan.verify({ edits: [edit] }, proof).after;
  const expected = structuredClone(before);
  expected.low.content.paragraphs[40].segments[0].text = "银行接受存款。";
  expect(next).toEqual(expected);
});
it("Q59 #38 checks card fields separately and a card-only correction cannot clear a prose error", () => {
  const draft = structuredClone(versions);
  for (const { content } of Object.values(draft))
    content.paragraphs[0].segments[0].text = "团队会检查屏幕尺寸，确认";
  const rule = {
    english: "screen size",
    rejected: "屏幕尺寸",
    preferred: "屏幕大小",
    otherSenses: [],
  };
  const issue = {
    ...finding("H.p0001.c1", "exampleTranslation"),
    references: ["S.p0001"],
  };
  const reply = termReviewReply.parse({
    ...pass,
    approved: false,
    issues: [issue],
    terminology: [rule],
  });
  const plan = scopedRevision(
    { source, date, slot: "1" },
    draft,
    reply,
    {
      ...review,
      stage: "1.review-v9-" + dailyVersionsFingerprint(sourceText, draft),
    },
    true,
  );
  const { after } = plan.verify(
    {
      edits: [
        {
          target: issue.target,
          field: issue.field,
          values: ["团队在发布前检查屏幕大小。"],
        },
      ],
    },
    { ...receipt, stage: plan.stage },
  );
  const rows = termChecks({ versions: after, sourceTitle: source.topic }, [
    rule,
  ])[0].remaining;
  expect(rows.filter((r) => r.field === "text")).toHaveLength(3);
  expect(rows.filter((r) => r.field === "exampleTranslation")).toHaveLength(17);
  expect(rows.filter((r) => r.field === "meaning")).toHaveLength(18);
  expect(after.high.content.paragraphs).toEqual(draft.high.content.paragraphs);
});
it("Q59 #38 refuses to infer authorization from a reference, a reason or another term", () => {
  const { context, targets, issue, rule, reply } = terminologyFixture();
  expect(
    resolveReview(targets, { ...reply, terminology: [] }, context).decision,
  ).toBe("needs-evidence");
  expect(() => resolveReview(targets, reply)).toThrow();
  expect(() =>
    resolveReview(
      targets,
      { ...reply, terminology: [{ ...rule, english: "riverbank" }] },
      context,
    ),
  ).toThrow();
  expect(() =>
    resolveReview(
      targets,
      {
        ...reply,
        terminology: [
          {
            ...rule,
            otherSenses: [{ ...rule.otherSenses[0], source: "S.p0041" }],
          },
        ],
      },
      context,
    ),
  ).toThrow();
  expect(() =>
    resolveReview(
      targets,
      { ...reply, issues: [{ ...issue, references: ["S.p0001"] }] },
      context,
    ),
  ).toThrow();
  expect(() =>
    resolveReview(
      targets,
      { ...reply, issues: [{ ...issue, references: ["S.p0043"] }] },
      context,
    ),
  ).toThrow();
  expect(
    resolveReview(
      targets,
      {
        ...reply,
        issues: [issue, { ...finding("L.p0044.s1"), references: ["L.p0041"] }],
      },
      context,
    ).decision,
  ).toBe("needs-evidence");
});
it("Q59 #38 checks the English example independently of the source paragraph and card lemma", () => {
  const { context, rule } = terminologyFixture();
  const card = context.versions.medium.content.terms[0];
  card.example = "The bank advertises its app's recommended screen size.";
  card.exampleTranslation = "河岸宣传其应用推荐的屏幕尺寸。";
  expect(
    termChecks(context, [rule])[0].remaining.filter(
      (r) => r.field === "exampleTranslation",
    ),
  ).toEqual([{ target: "M.p0001.c1", field: "exampleTranslation", count: 1 }]);
});

it("Q59 #38 distinguishes a longer correct name from a longer erroneous name", () => {
  const { context, rule } = terminologyFixture();
  context.versions.low.content.title = "商业银行与银行";
  const counts = (rejected: string, preferred: string) =>
    termChecks(context, [{ ...rule, rejected, preferred }])[0].remaining.find(
      (r) => r.target === "L.title",
    )?.count;
  expect(counts("商业银行", "银行")).toBe(1);
  expect(counts("银行", "商业银行")).toBe(1);
});

function groupedTerms(overlap = false) {
  const { context, rule, text } = terminologyFixture();
  const draft = context.versions;
  const expected = structuredClone(draft);
  for (const candidate of [draft, expected])
    for (const { content } of Object.values(candidate)) {
      content.title = "银行为什么会关门";
      for (const n of [43, 44])
        content.paragraphs[n - 1].segments[0].text =
          "河岸接受存款。河岸会付息。";
      if (candidate === expected)
        for (const n of [41, 43, 44]) {
          const s = content.paragraphs[n - 1].segments[0];
          s.text = s.text.replaceAll("河岸", "银行");
        }
    }
  const locations = ["L", "M", "H"].flatMap((level) =>
    ["p0041.s1", "p0043.s1", "p0043.s2", "p0044.s1", "p0044.s2"].map(
      (path) => ({
        kind: "consistency" as const,
        target: level + "." + path,
        field: null,
        references: ["S." + path.split(".")[0]],
      }),
    ),
  );
  const group = {
    basis: "term" as const,
    reason: "核对同一金融义项。",
    term: rule,
    locations,
  };
  const grammar = {
    basis: "grammar" as const,
    term: null,
    reason: "应明确主语和动作的关系。",
    locations: locations
      .filter((l) => l.target.endsWith("p0044.s2"))
      .map((l) => ({
        ...l,
        kind: "embedding" as const,
        references: ["S.p0041"],
      })),
  };
  const proposal = {
    ...pass,
    approved: false,
    issues: overlap ? [group, grammar] : [group],
  };
  const plan = scopedRevision(
    {
      source: { ...source, sourceText: text, topic: context.sourceTitle },
      date,
      slot: "1",
    },
    draft,
    proposal,
    {
      ...review,
      stage: "1.review-v9-" + dailyVersionsFingerprint(text, draft),
    },
    true,
    true,
  );
  const edits = locations.slice(0, 5).map(({ target, field }) => ({
    target,
    field,
    values: [target.endsWith(".s2") ? "银行会付息。" : "银行接受存款。"],
  }));
  return {
    plan,
    context,
    expected,
    rule,
    edits,
    proof: { ...receipt, stage: plan.stage },
  };
}

it("Q62 #38 folds 15 explicit targets into five edits and replays one atomic patch", () => {
  const { plan, context, expected, rule, edits, proof } = groupedTerms();
  const baseline = structuredClone(context.versions);
  expect(plan.data.tasks).toHaveLength(5);
  for (const { target, also } of plan.data.tasks)
    expect(also).toEqual(["M" + target.slice(1), "H" + target.slice(1)]);
  expect(plan.data.tasks.every((t) => "issue" in t && t.issue === 0)).toBe(
    true,
  );
  expect(Object.keys(plan.data.readOnly)).toEqual([
    "S.p0041",
    "S.p0043",
    "S.p0044",
  ]);
  expect(JSON.stringify(plan.data).split("核对同一金融义项。")).toHaveLength(2);
  const { record, after } = plan.verify({ edits }, proof);
  expect(after).toEqual(expected);
  expect(
    termChecks({ ...context, versions: after }, [rule])[0].remaining,
  ).toEqual([]);
  expect(plan.read(plan.recordSchema.parse(record), proof)).toEqual(expected);
  expect(context.versions).toEqual(baseline);
  const stale = structuredClone(record);
  stale.result.edits[4].values[0] = "银行只收取利息。";
  expect(() => plan.read(stale, proof)).toThrow();
});

it("Q62 admits a card field and the surrounding text only when each has explicit authorization", () => {
  const sourceId = "S.p0001";
  const target = "L.p0001.s1";
  const card = "L.p0001.c1";
  const details = {
    ...pass,
    approved: false,
    issues: [
      {
        basis: "grammar" as const,
        reason: "修复嵌入方式。",
        term: null,
        locations: [
          {
            target,
            field: null,
            references: [sourceId],
            kind: "embedding" as const,
          },
        ],
      },
      {
        basis: "term" as const,
        reason: "修正释义。",
        term: {
          english: "screen size",
          rejected: "屏幕尺寸",
          preferred: "屏幕大小",
          otherSenses: [],
        },
        locations: [
          {
            target: card,
            field: "meaning" as const,
            references: [sourceId],
            kind: "card" as const,
          },
        ],
      },
    ],
  };
  const plan = scopedRevision(
    { source, date, slot: "1" },
    versions,
    details,
    review,
    true,
    true,
  );
  expect(plan.data.tasks).toMatchObject([
    { issue: 0, source: sourceId },
    { issue: 1, source: sourceId },
  ]);
  const { after } = plan.verify(
    {
      edits: [
        { target, field: null, values: ["团队要核实", "是否合适。"] },
        { target: card, field: "meaning", values: ["屏幕大小"] },
      ],
    },
    { ...receipt, stage: plan.stage },
  );
  const expected = structuredClone(versions);
  expected.low.content.paragraphs[0].segments[0].text = "团队要核实";
  Object.assign(expected.low.content.paragraphs[0].segments[1], {
    meaning: "屏幕大小",
  });
  expected.low.content.terms[0].meaning = "屏幕大小";
  expect(after).toEqual(expected);
});

it.each([
  "missing",
  "extra",
  "reordered",
  "foreign",
  "unchanged",
  "forged also",
  "alias target",
])(
  "Q62 rejects a %s final member of a 15-target group without a partial mutation",
  (failure) => {
    const { plan, context, edits, proof } = groupedTerms();
    const before = structuredClone(context.versions);
    if (failure === "missing") edits.pop();
    if (failure === "extra") edits.push(edits[0]);
    if (failure === "reordered") [edits[3], edits[4]] = [edits[4], edits[3]];
    if (failure === "foreign") edits[4].target = "H.p0042.s1";
    if (failure === "forged also")
      Object.assign(edits[4], { also: ["H.p0042.s1"] });
    if (failure === "alias target") edits[4].target = "M.p0044.s2";
    if (failure === "unchanged") edits[4].values[0] = "河岸会付息。";
    expect(() => plan.verify({ edits }, proof)).toThrow();
    expect(context.versions).toEqual(before);
  },
);

it("Q62 keeps both legacy request digests and limits while bounding the grouped schema at 24", () => {
  const v2 = scopedRevision(
    { source, date, slot: "1" },
    versions,
    termReviewReply.parse({
      ...pass,
      approved: false,
      issues: findings,
      terminology: [],
    }),
    review,
    true,
  );
  expect(request.stage).toBe("1.revision-scoped-v1-8696827cbc79ac49748a");
  expect(v2.stage).toBe("1.revision-scoped-v1-ee832e93d944044e0ea2");
  const { plan, edits, proof } = groupedTerms();
  const { record } = plan.verify({ edits }, proof);
  const long = { edits: [...edits, ...edits, ...edits] };
  for (const old of [request, v2]) {
    expect(old.schema.safeParse(long).success).toBe(false);
    expect(
      old.recordSchema.safeParse({ ...record, result: long }).success,
    ).toBe(false);
  }
  const rows = Array.from({ length: 24 }, (_, i) => ({
    ...edits[0],
    target: "L.p0001.s" + (i + 1),
  }));
  expect(plan.schema.safeParse({ edits: rows }).success).toBe(true);
  expect(plan.schema.safeParse({ edits: [...rows, edits[0]] }).success).toBe(
    false,
  );
});

function grammarPlan(
  groups: {
    target: string;
    kind?: string;
    references?: string[];
    field?: string;
  }[][],
  draft = versions,
) {
  const issues = groups.map((group) => ({
    basis: "grammar",
    reason: "检查例句。",
    term: null,
    locations: group.map(
      ({ target, kind = "embedding", references = [], field = null }) => ({
        target,
        kind,
        references,
        field,
      }),
    ),
  }));
  return scopedRevision(
    { source, date, slot: "1" },
    draft,
    groupReviewReply.parse({ ...pass, approved: false, issues }),
    {
      ...review,
      stage: "1.review-v9-" + dailyVersionsFingerprint(sourceText, draft),
    },
    true,
    true,
  );
}

it("Q62 merges only named levels, preserves the first target, and leaves a matching unlisted level unchanged", () => {
  const target = "H.p0007.i2";
  const plan = grammarPlan([[{ target }, { target: "L.p0007.i2" }]]);
  expect(plan.data.tasks).toMatchObject([{ target, also: ["L.p0007.i2"] }]);
  expect(plan.levels).toEqual(["low", "high"]);
  const { after } = plan.verify(
    { edits: [{ target, field: null, values: ["两份。"] }] },
    { ...receipt, stage: plan.stage },
  );
  const expected = structuredClone(versions);
  for (const level of [expected.high, expected.low])
    level.content.paragraphs[6].segments[0].text = "- 一份。\n- 两份。";
  expect(after).toEqual(expected);
});

it("Q62 keeps differing wording, fixed glosses, groups, kinds and references separate", () => {
  const draft = structuredClone(versions);
  Object.assign(draft.high.content.paragraphs[0].segments[1], {
    meaning: "屏幕大小",
  });
  draft.high.content.terms[0].meaning = "屏幕大小";
  const plan = grammarPlan(
    [
      [
        { target: "L.p0015.s1" },
        { target: "M.p0015.s1" },
        { target: "L.p0001.s1" },
        { target: "H.p0001.s1" },
        { target: "L.p0002.s1" },
        { target: "H.p0002.s1", kind: "fluency" },
        { target: "L.p0003.s1" },
        { target: "H.p0003.s1", references: ["S.p0003"] },
        { target: "L.p0004.s1" },
      ],
      [{ target: "H.p0004.s1" }],
    ],
    draft,
  );
  expect(plan.data.tasks).toHaveLength(10);
  expect(plan.data.tasks.every((t) => !t.also)).toBe(true);
});

it("Q62 folds identical card fields but not different teaching data or term IDs", () => {
  const draft = structuredClone(versions);
  const high = draft.high.content;
  high.terms[0].explanation = "另一份解释。";
  high.terms[1].id = "different";
  Object.assign(high.paragraphs[1].segments[1], { termId: "different" });
  const plan = grammarPlan(
    [
      ["L", "M", "H"].flatMap((l) =>
        ["p0001", "p0002"].map((p) => ({
          target: l + "." + p + ".c1",
          kind: "card",
          field: "meaning",
        })),
      ),
    ],
    draft,
  );
  expect(plan.data.tasks).toMatchObject([
    { target: "L.p0001.c1", also: ["M.p0001.c1"] },
    { target: "L.p0002.c1", also: ["M.p0002.c1"] },
    { target: "H.p0001.c1" },
    { target: "H.p0002.c1" },
  ]);
});

it("Q62 bounds independent work at 24 edits after folding up to 72 explicit positions", () => {
  const paths = [
    ...Array.from({ length: 6 }, (_, i) => "p000" + (i + 1) + ".s1"),
    ...Array.from({ length: 14 }, (_, i) => "p00" + (i + 32) + ".s1"),
    "p0046.s1",
    "p0046.s2",
    "p0046.s3",
    "p0007.i1",
  ];
  const rows = ["L", "H", "M"].flatMap((l) =>
    paths.map((p) => ({ target: l + "." + p })),
  );
  const plan = grammarPlan([rows]);
  expect(plan.data.tasks).toHaveLength(24);
  expect(plan.data.tasks.every((t) => t.also?.length === 2)).toBe(true);
  expect(() =>
    grammarPlan([[...rows.slice(0, 24), { target: "L.p0007.i2" }]]),
  ).toThrow(TooManyScopedEdits);
});

it("Q66 preserves both objections on one sentence and never applies two writes at the same offset", () => {
  const { plan, proof, edits, expected } = groupedTerms(true);
  expect(plan.data.tasks).toHaveLength(5);
  expect(plan.data.tasks[4]).toMatchObject({
    target: "L.p0044.s2",
    also: ["M.p0044.s2", "H.p0044.s2"],
    issue: [0, 1],
    references: ["S.p0044", "S.p0041"],
  });
  expect("issues" in plan.data && plan.data.issues).toHaveLength(2);
  const reply = { edits: structuredClone(edits) };
  reply.edits[4].values = ["银行向储户付息。"];
  for (const { content } of Object.values(expected))
    content.paragraphs[43].segments[0].text = "银行接受存款。银行向储户付息。";
  const { record, after } = plan.verify(reply, proof);
  expect(after).toEqual(expected);
  expect(plan.read(record, proof)).toEqual(after);
  expect(() => plan.verify({ edits: [...edits, edits[4]] }, proof)).toThrow();
});
