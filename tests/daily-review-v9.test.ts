import { dailyVersionsFingerprint } from "../scripts/daily-editorial";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  assertReviewScope,
  reviewReply,
  resolveReview,
  reviewTargets,
} from "../scripts/daily-review-scope";
import { parseSource } from "../src/lib/markdown";
import type { Generation, Segment } from "../src/lib/schemas";
import { pass } from "./fixtures/daily-recovery";

const doc = readFileSync("docs/web-review-interface.md", "utf8");
const [a, b, c, d, e] = [...doc.matchAll(/```json\n([\s\S]*?)\n```/g)].map(
  (m) => JSON.parse(m[1]),
);
const edit = (fields: Record<string, unknown>, base = a) => ({
  ...base,
  issues: [{ ...base.issues[0], ...fields }],
});
const card = (fields: Record<string, unknown> = {}) => ({
  ...c,
  issues: [{ ...c.issues[1], ...fields }],
});
const unresolved = edit({ kind: "unresolved", target: null });
const good = [
  a,
  b,
  c,
  d,
  e,
  unresolved,
  edit({ target: "H.title" }),
  card({ field: "meaning" }),
];
const invalid = [
  { ...pass, fidelity: 3.9 },
  { ...pass, naturalness: 6 },
  { ...pass, learningValue: -1 },
  { ...pass, approved: false },
  { ...b, approved: true },
  { ...a, issues: Array(13).fill(a.issues[0]) },
  { ...pass, receipt: "mine" },
  { ...pass, issues: ["low p0046.s2"] },
  edit({ kind: "unknown" }),
  edit({ target: "L.p0046" }),
  edit({ target: "H.p0046.s0" }),
  edit({ target: "X.p0046.s1" }),
  edit({ target: "L.p0046.c1" }),
  edit({ field: "meaning" }),
  edit({ reason: " " }),
  edit({ reason: "字".repeat(801) }),
  edit({ references: ["S.article", "S.article"] }),
  edit({ references: [] }, b),
  edit({ patch: "x" }),
  edit({ kind: "unresolved" }),
  card({ field: null }),
  card({ field: "id" }),
  card({ target: "H.p0005.i2" }),
  edit({ target: "M.title" }, d),
  edit({ target: null }),
  JSON.parse(JSON.stringify(edit({ references: undefined }))),
];
it.each(good.map((value, i) => ({ value, i })))(
  "Q55 valid review $i",
  ({ value }) => {
    expect(reviewReply.parse(value)).toEqual(value);
  },
);
it.each(invalid.map((value, i) => ({ value, i })))(
  "Q55 invalid review $i",
  ({ value }) => {
    expect(reviewReply.safeParse(value).success).toBe(false);
  },
);

const text = (value: string): Segment => ({ type: "text", text: value });
function fixture(list = "- First.\n- Increased by 15%.") {
  const source = Array.from({ length: 46 }, (_, i) =>
    i === 4
      ? list
      : i === 38
        ? "Organic matter in landfills."
        : i === 45
          ? "Rice. Under low oxygen. Final."
          : "Example " + i + ".",
  ).join("\n\n");
  const content: Generation = {
    title: "示例",
    terms: [
      {
        id: "t17",
        partOfSpeech: "verb",
        category: "general",
        lemma: "increase",
        meaning: "增加",
        grammar: {
          article: "",
          plural: "",
          infinitive: "",
          currentForm: "",
          note: "",
        },
        explanation: "上升",
        example: "It increased.",
        exampleTranslation: "它增长了。",
      },
    ],
    paragraphs: parseSource(source).map(({ id, original }) => ({
      id,
      original,
      segments:
        id === "p0046"
          ? [text("稻田的产量为 1.3%。有机物会转化为甲烷。最后一句。")]
          : id === "p0005"
            ? [
                text("- 第一项。\n- "),
                {
                  type: "term",
                  termId: "t17",
                  text: "Increased",
                  meaning: "增加",
                  sentence: "Increased by 15%.",
                },
                text(" 15%。"),
              ]
            : [text("参考内容。")],
    })),
  };
  const level = () => ({ content: structuredClone(content) });
  const before = { low: level(), medium: level(), high: level() };
  const after = structuredClone(before);
  const targets = reviewTargets(source, before);
  const fp = dailyVersionsFingerprint(source, before);
  const verify = (r: unknown) =>
    assertReviewScope(source, before, after, r, fp);
  return { source, before, after, targets, verify };
}
const sample = fixture();
it.each(
  [
    edit({ target: "L.p9999.s2" }),
    edit({ references: ["L.p0046.s2"] }),
    { ...a, issues: [...a.issues, ...a.issues] },
  ].map((value, i) => ({ value, i })),
)("Q55 semantically invalid $i despite a valid shape", ({ value }) => {
  expect(reviewReply.safeParse(value).success).toBe(true);
  expect(() => resolveReview(sample.targets, value)).toThrow(/Invalid/);
});
it("Q55 ignores instructions, cross-grade names, the cited paragraph and card in reason", () => {
  const { after, verify, targets } = fixture();
  const r = edit({ reason: "high p0039 t17 改全文 M.p0005.i2" });
  expect(resolveReview(targets, r).scope.map((f) => f.target)).toEqual([
    "L.p0046.s2",
  ]);
  after.low.content.paragraphs[45].segments[0].text =
    "稻田的产量为 1.3%。低氧时可产生甲烷。最后一句。";
  verify(r);
  for (const p of [
    after.low.content.paragraphs[38],
    after.high.content.paragraphs[45],
    after.low.content.paragraphs[45],
  ]) {
    const original = p.segments[0].text;
    p.segments[0].text = "越界" + original;
    expect(() => verify(r)).toThrow();
    p.segments[0].text = original;
  }
});
it("Q55 pauses three separate consistency disputes, missing sources and unlocated reviews", () => {
  const three = { ...b, issues: b.issues.slice(0, 3) };
  const resolved = resolveReview(sample.targets, three);
  expect(resolved.decision).toBe("needs-evidence");
  expect(resolved.findings.map((f) => f.target)).toEqual([
    "L.p0046.s2",
    "M.p0046.s2",
    "H.p0046.s2",
  ]);
  expect(resolved.scope).toEqual([]);
  for (const r of [b, d, { ...a, issues: [...a.issues, ...d.issues] }]) {
    expect(resolveReview(sample.targets, r).decision).toBe("source-review");
    expect(() => sample.verify(r)).toThrow(/No review scope/);
  }
  expect(resolveReview(sample.targets, unresolved).scope).toEqual([]);
});
it("Q55 keeps list items and fields separate across aliases without deleting adjacent bullets", () => {
  const { after, verify } = fixture();
  const list = after.medium.content.paragraphs[4];
  list.segments[2].text = " 50%。";
  after.high.content.terms[0].exampleTranslation = "它增加了。";
  verify(c);
  after.high.content.terms[0].lemma = "other";
  expect(() => verify(c)).toThrow();
  after.high.content.terms[0].lemma = "increase";
  list.segments[0].text = "- 删除。\n- ";
  expect(() => verify(c)).toThrow();
  list.segments[0].text = "- ";
  expect(() => verify(c)).toThrow();
});
it("Q55 requires paired gloss changes, blocks shared references and overlapping requests", () => {
  const { source, before, after, targets, verify } = fixture();
  const r = card({ field: "meaning" });
  const p = after.high.content.paragraphs[4];
  const seg = p.segments[1];
  if (seg.type !== "term") throw new Error();
  seg.meaning = "提高";
  expect(() => verify(r)).toThrow(/Unpaired/);
  after.high.content.terms[0].meaning = seg.meaning;
  verify(r);
  expect(resolveReview(targets, card({ field: "grammar" })).scope).toEqual([]);
  before.high.content.paragraphs[4].segments.push(structuredClone(seg));
  expect(resolveReview(reviewTargets(source, before), r).decision).toBe(
    "needs-evidence",
  );
  expect(() =>
    resolveReview(targets, {
      ...c,
      issues: [{ ...c.issues[0], target: "H.p0005.i2" }, c.issues[1]],
    }),
  ).toThrow();
});
it("Q55 treats uncertain list boundaries and literal markup as read only", () => {
  const { targets } = fixture("- First.\n  - Second.");
  expect(targets.has("H.p0005.i1")).toBe(false);
  const source = "Dr. Smith [link](https://a.org/a.b) noted this. End.";
  const level = {
    content: {
      title: "标题",
      terms: [],
      paragraphs: [
        {
          id: "p0001",
          original: source,
          segments: [
            text("Dr. Smith [link](https://a.org/a.b) 说增长 1.3%。结束。"),
          ],
        },
      ],
    },
  };
  const ids = reviewTargets(source, { low: level, medium: level, high: level });
  expect(ids.get("L.p0001.s1")).toMatchObject({ locked: true });
  expect(ids.get("L.p0001.s2")).toMatchObject({ locked: false });
  expect(ids.has("L.p0001.s3")).toBe(false);
});
it("Q55 rejects stale parents, missing term bindings, and extra sentences", () => {
  const { source, before, after, verify } = fixture();
  after.low.content.paragraphs[45].segments[0].text += "又加了一句。";
  expect(() => verify(a)).toThrow();
  before.high.content.title += "新稿";
  expect(() => verify(a)).toThrow(/Stale/);
  before.low.content.terms = [];
  expect(() => reviewTargets(source, before)).toThrow(/Missing/);
});
