import { it, expect } from "vitest";
import {
  groupReviewReply,
  resolveReview,
  reviewTargets,
  termReviewReply,
} from "../scripts/daily-review-scope";
import { termChecks } from "../scripts/daily-terminology";
import { generationSchema } from "../src/lib/schemas";
import { parseSource } from "../src/lib/markdown";
import { pass } from "./fixtures/daily-recovery";

function sample(linked = true) {
  const text = [
    "How will it affect membership moving forward?",
    "Only active members are eligible.",
    linked
      ? "The hand sorted fruit costs more. Hand sorting takes time."
      : "The hand sorted fruit costs more.",
    "They tried hand sorting.",
    "They stopped sorting.",
  ].join("\n\n");
  function version(explicit: boolean) {
    const rows = [
      (explicit ? "今后" : "") + "会如何影响会员资格？",
      "所有会员都符合资格。",
      "用人工分配的水果价格更高。手工分拣需要时间。",
      "他们试过人工分配。",
      "他们停止了人工分配。",
    ];
    return {
      content: generationSchema.parse({
        title: "示例",
        terms: [],
        paragraphs: parseSource(text).map(({ original, id }, i) => ({
          id,
          original,
          segments: [{ type: "text", text: rows[i] }],
        })),
      }),
    };
  }
  const versions = {
    low: version(true),
    medium: version(true),
    high: version(false),
  };
  const targets = reviewTargets(text, versions);
  const context = { versions, sourceTitle: "Test", grouped: true };
  const resolve = (...issues: unknown[]) =>
    resolveReview(targets, { ...pass, approved: false, issues }, context);
  return { resolve, targets, context };
}
const location = (target: string, kind = "fidelity") => ({
  target,
  kind,
  field: null,
  references: ["S." + target.split(".")[1]],
});
const constraint = {
  basis: "meaning",
  term: null,
  reason: "遗漏适用范围，会把非活跃会员也纳入。",
  contrast: { original: "Only active members", rendered: "所有会员" },
  locations: ["L", "M", "H"].map((l) => location(l + ".p0002.s1")),
};
const rule = {
  english: "hand sorted",
  rejected: "人工分配",
  preferred: "手工分拣",
  otherSenses: [],
};
const term = {
  basis: "term",
  term: rule,
  reason: "分拣被误解成分配。",
  locations: [location("M.p0003.s1", "consistency")],
};
it.each(["fact", "meaning"])(
  "Q63 checks the actual restriction for %s across all levels and requires the cited words in this rendition",
  (basis) => {
    const { resolve } = sample();
    const valid = resolve({ ...constraint, basis });
    expect(valid.decision).toBe("scope-only");
    expect(valid.scope.map((t) => t.target)).toEqual(
      constraint.locations.map((t) => t.target),
    );
    for (const contrast of [
      undefined,
      { original: "All members", rendered: "所有会员" },
      { original: "moving forward", rendered: "今后" },
    ]) {
      const opinion = {
        ...constraint,
        basis,
        contrast,
        locations: [location("H.p0001.s1")],
      };
      expect(resolve(opinion)).toMatchObject({
        decision: "needs-evidence",
        scope: [],
      });
    }
  },
);
it("Q63 keeps evidence specific to each group, target and quotation", () => {
  const { resolve } = sample();
  expect(resolve(term, constraint).scope).toHaveLength(4);
  expect(
    resolve({
      ...term,
      locations: [...term.locations, location("M.p0003.s2", "consistency")],
    }),
  ).toMatchObject({ decision: "needs-evidence", scope: [] });
  expect(
    resolve({
      ...constraint,
      locations: [...constraint.locations, location("H.p0001.s1")],
    }).scope,
  ).toEqual([]);
  expect(() =>
    resolve(term, { ...term, locations: [location("M.p0003.s1")] }),
  ).toThrow();
  expect(() => resolve({ ...term, term: null })).toThrow();
  expect(() => resolve({ ...constraint, basis: "grammar" })).toThrow();
  expect(() =>
    resolve({ ...term, locations: [location("H.p0005.s1")] }),
  ).toThrow();
});
it("Q63 holds missing or unresolved evidence even when other groups have exact IDs", () => {
  const { resolve } = sample();
  expect(
    resolve(term, {
      basis: "unresolved",
      term: null,
      reason: "仍有遗漏",
      locations: [
        { kind: "unresolved", target: null, field: null, references: [] },
      ],
    }),
  ).toMatchObject({ decision: "needs-evidence", scope: [] });
  expect(
    resolve(term, {
      basis: "source",
      term: null,
      reason: "缺少上下文",
      locations: [
        {
          kind: "source_missing",
          target: "S.p0001",
          field: null,
          references: [],
        },
      ],
    }),
  ).toMatchObject({ decision: "source-review", scope: [] });
  const ref = { ...constraint.locations[0], references: ["M.p0003"] };
  expect(resolve(term, { ...constraint, locations: [ref] }).scope).toEqual([]);
});
it("Q63 never treats a low score or a rejection without locations as approval", () => {
  expect(groupReviewReply.parse(pass)).toEqual(pass);
  for (const invalid of [
    { ...pass, naturalness: 3.9 },
    { ...pass, issues: [term] },
    { ...pass, approved: false },
    { ...pass, approved: false, issues: [{ ...constraint, locations: [] }] },
  ])
    expect(groupReviewReply.safeParse(invalid).success).toBe(false);
});
it("Q63 bounds the total across groups and rejects legacy response shapes", () => {
  const group = (n: number) => ({
    ...constraint,
    locations: Array.from({ length: n }, (_, i) =>
      location("L.p0001.s" + (i + 1)),
    ),
  });
  const data = (...issues: unknown[]) => ({ ...pass, approved: false, issues });
  expect(groupReviewReply.safeParse(data(group(42), group(30))).success).toBe(
    true,
  );
  expect(groupReviewReply.safeParse(data(group(42), group(31))).success).toBe(
    false,
  );
  expect(
    groupReviewReply.safeParse(data(...Array(13).fill(group(1)))).success,
  ).toBe(false);
  expect(termReviewReply.safeParse(data(term)).success).toBe(false);
  expect(
    groupReviewReply.safeParse(
      data({ ...constraint.locations[0], reason: "漏译" }),
    ).success,
  ).toBe(false);
});
it.each([true, false])(
  "Q63 only follows a corroborated inflection during residual checks, never for authorization (linked=%s)",
  (linked) => {
    const { context, targets, resolve } = sample(linked);
    const { remaining } = termChecks(context, [rule], targets)[0];
    expect(remaining.map((r) => r.target)).toEqual(
      ["L", "M", "H"].flatMap((l) => [
        l + ".p0003.s1",
        ...(linked ? [l + ".p0004.s1"] : []),
      ]),
    );
    expect(
      termChecks(context, [rule])[0].remaining.map((r) => r.target),
    ).toEqual(["L.p0003", "M.p0003", "H.p0003"]);
    expect(() =>
      resolve({ ...term, locations: [location("L.p0004.s1", "consistency")] }),
    ).toThrow();
  },
);
