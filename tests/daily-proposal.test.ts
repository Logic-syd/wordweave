// Proof of offline repair only. These are synthetic inputs, never the missing real drafts.
import { mkdtempSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { syntheticFixture, eight, pass } from "./fixtures/daily-recovery";
import { proposeDailyRepair } from "../scripts/daily-proposal";
import { sha256 } from "../scripts/daily-journal";
let root: string;
let f: ReturnType<typeof syntheticFixture>;
let expected: string;
let before: string[];
const network = vi.fn();
function snapshot() {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((i) => i.isFile())
    .map(
      (i) =>
        i.name + ":" + sha256(readFileSync(join(i.parentPath, i.name), "utf8")),
    )
    .sort();
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "synthetic-proposal-"));
  f = syntheticFixture(root);
  vi.stubEnv("OPENAI_API_KEY", undefined);
  vi.stubGlobal("fetch", network);
  f.article("1").failedChain();
  f.article("2").failedChain();
  f.save(31);
  before = snapshot();
  expected = sha256(readFileSync(join(f.work, "journal.json"), "utf8"));
});
afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  expect(snapshot()).toEqual(before);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

it("uses the last rejected candidate for a private term-only proposal with no new approval, round or request", () => {
  const proposal = proposeDailyRepair({
    ...f,
    slot: "1",
    level: "medium",
    expected,
  });
  expect(proposal).toMatchObject({
    kind: "card-sense",
    status: "pending-review",
    review: null,
    requiresIndependentReview: true,
    authorizedRequests: 0,
    roundsUsed: 2,
    budget: { attempts: 31, inputCharacters: 562744, addedAttempts: 0 },
  });
  expect(proposal.parent).not.toBe(proposal.candidateFingerprint);
  expect(proposal.changedPaths).toContain(
    "medium.paragraphs.p0023.segments.0.meaning",
  );
  expect(proposal.changedPaths?.every((p) => p.startsWith("medium."))).toBe(
    true,
  );
  expect(proposal.parentReceiptIds.length).toBeGreaterThan(0);
  expect(proposal.replacement?.terms[0].meaning).toBe("视口尺寸");
  expect(proposal).not.toHaveProperty("approved");
});
it("shows the immediate pre-density text for all eight named paragraphs and requires an exact manual proposal", () => {
  const options = {
    ...f,
    slot: "2" as const,
    level: "high" as const,
    expected,
  };
  const plan = proposeDailyRepair(options);
  expect(plan.status).toBe("needs-edit");
  expect(plan.kind).toBe("prose");
  expect(plan.replacement).toBeUndefined();
  expect(plan.densityDiff?.map((p) => p.paragraphId)).toEqual(eight);
  for (const p of plan.densityDiff!) {
    expect(p.before).not.toEqual(p.after);
    expect(p.after.map((s) => s.text).join("")).toContain("Teams check");
  }
  if (!("before" in plan.binding)) throw Error();
  const before = plan.binding.before;
  const patch = {
    terms: [],
    paragraphs: before.map((p) => ({
      id: p.id,
      segments: [
        {
          type: "text",
          text: "为照顾不同读者，团队在设计前会核对 the actual width and height in different situations。",
        },
      ],
    })),
  };
  const edits = { binding: plan.binding, patch };
  const result = proposeDailyRepair(options, edits);
  expect(result.review).toBeNull();
  expect(result.status).toBe("pending-review");
  expect(result.changedPaths).toHaveLength(eight.length);
  expect(
    result.changedPaths?.every((p) => p.startsWith("high.paragraphs.")),
  ).toBe(true);
  expect(() =>
    proposeDailyRepair(options, {
      ...edits,
      binding: { ...edits.binding, parent: "0".repeat(20) },
    }),
  ).toThrow(/parent|stale/i);
  expect(() =>
    proposeDailyRepair(options, {
      ...edits,
      patch: { ...patch, paragraphs: patch.paragraphs.slice(1) },
    }),
  ).toThrow(/every|all named/);
  expect(() =>
    proposeDailyRepair(options, { ...edits, approval: pass }),
  ).toThrow();
  expect(() =>
    proposeDailyRepair(options, {
      binding: plan.binding,
      patch: { terms: [], paragraphs: before },
    }),
  ).toThrow(/unchanged|every/);
}, 60000);
it("blocks a stale journal digest or an unflagged level", () => {
  expect(() =>
    proposeDailyRepair({
      ...f,
      slot: "1",
      level: "medium",
      expected: "0".repeat(64),
    }),
  ).toThrow(/changed/);
  expect(() =>
    proposeDailyRepair({ ...f, slot: "1", level: "low", expected }),
  ).toThrow(/pending issue/);
});
