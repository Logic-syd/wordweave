import {
  usesGroupReview,
  termMode,
  compactMode,
  guardedCompactMode,
  usesCompactReview,
} from "./daily-journal";
import {
  termChecks,
  termInstruction,
  type TermEvidence,
} from "./daily-terminology";
import { correctionRemaining, type Correction } from "./daily-correction-guard";
import { z } from "zod";
import {
  publicationLevels,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import { dailyVersionsFingerprint } from "./daily-editorial";
import { sourceIdentity, type Context } from "./daily-checkpoints";
import { sourceDateContext, figureNoteContext } from "./daily-source-context";
import { sha256, type DailyCall } from "./daily-journal";
import type { Versions } from "./daily-candidate";
import {
  dailyReviewInput,
  groupedReviewInstruction,
  structuredReviewInstruction,
} from "./daily-review";
import {
  reviewTargets,
  resolveReview,
  reviewReply,
  termReviewReply,
  groupReviewReply,
} from "./daily-review-scope";

export const reviewProtocol = "review-v9";
export const reviewRecord = z.strictObject({
  protocol: z.literal(reviewProtocol),
  date: z.string(),
  slot: z.enum(["1", "2"]),
  source: z.string(),
  fingerprint: z.string(),
  targets: z.string(),
  request: z.string(),
  receipt: z.string(),
  receiptDigest: z.string(),
  result: z.union([termReviewReply, groupReviewReply]),
});

export function reviewRequest(
  { source, date, slot }: Omit<Context, "journal">,
  versions: Versions,
  recheck: Parameters<typeof dailyReviewInput>[2],
  revisionMode?: string,
  evidence: TermEvidence[] = [],
  corrections: Correction[] = [],
  previousIssues: z.infer<typeof groupReviewReply>["issues"] = [],
) {
  const { sourceText } = source;
  for (const level of publicationLevels)
    validateDailyLearningVersion(versions[level].content, sourceText);
  const targets = reviewTargets(sourceText, versions);
  const input = dailyReviewInput(sourceText, versions, recheck);
  const labels = new Map<string, string[]>(),
    spans = new Map<string, { id: string; start: number; end: number }[]>();
  for (const [id, t] of targets) {
    if (!("paragraphId" in t)) continue;
    const key = t.level + "." + t.paragraphId;
    const ids = labels.get(key) ?? [];
    ids.push(id);
    labels.set(key, ids);
    if (t.type === "card") continue;
    const list = spans.get(key) ?? [];
    list.push({ id, start: t.start, end: t.end });
    spans.set(key, list);
  }
  // Carry the actual text exactly once. Alias rows still get independent IDs.
  const paragraphs = input.paragraphs.map((p) => {
    const rendered = p as Record<string, unknown>;
    return {
      ...p,
      ...Object.fromEntries(
        publicationLevels.map((level) => {
          const row = rendered[level] as
            { sameAs: string } | { text: string; cards: unknown[] };
          const key = level + "." + p.id;
          const ids = labels.get(key) ?? [];
          if ("sameAs" in row) return [level, { ...row, targets: ids }];
          const parts: [string | null, string][] = [];
          let offset = 0;
          for (const { id, start, end } of spans.get(key) ?? []) {
            if (offset < start)
              parts.push([null, row.text.slice(offset, start)]);
            parts.push([id, row.text.slice(start, end)]);
            offset = end;
          }
          if (offset < row.text.length)
            parts.push([null, row.text.slice(offset)]);
          return [
            level,
            {
              ...row,
              text: parts,
              targets: ids.filter((id) => targets.get(id)?.type === "card"),
            },
          ];
        }),
      ),
    };
  });
  const grouped = usesGroupReview(revisionMode);
  const context =
    revisionMode === termMode || grouped
      ? {
          versions,
          grouped,
          embeddedEvidence: revisionMode === guardedCompactMode,
          sourceTitle: source.attribution?.title ?? source.topic,
        }
      : undefined;
  const checks = context
    ? termChecks(context, evidence, grouped ? targets : undefined)
    : [];
  const residuals = context
    ? correctionRemaining(versions, corrections, grouped ? targets : undefined)
    : [];
  const dates = sourceDateContext(source.attribution);
  const rubric = grouped
    ? groupedReviewInstruction
    : context
      ? structuredReviewInstruction + "\n" + termInstruction
      : structuredReviewInstruction;
  const notes = figureNoteContext(
    usesCompactReview(revisionMode)
      ? paragraphs.map((p) => ({ id: p.id, original: p.source }))
      : [],
  );
  const baseInstruction = rubric + dates.instruction;
  const instruction =
    baseInstruction +
    (notes.instruction
      ? "\nscaleNotes 仅标记原文中独立的读图括注。逐条判断正文能否独立理解。若文字已给出结论且译文准确交代原图刻度和缺图情况，仅缺装饰性配图不构成 source_missing。若结论、数值或比较对象必须看图才能确定，仍报 source_missing。译文遗漏或曲解正文、附注、数字或限定时仍按对应档位报错。"
      : "");
  const baseData = {
    ...dates.data,
    ...(context ? { termChecks: checks } : {}),
    ...(grouped ? { previousIssues, correctionChecks: residuals } : {}),
    ...input,
    paragraphs,
    protocol: reviewProtocol,
    sourceTitle: context?.sourceTitle ?? source.attribution?.title,
    targets: [...targets]
      .filter(([, t]) => !("paragraphId" in t))
      .map(([id]) => id),
  };
  const data = { ...baseData, ...notes.data };
  const schema: z.ZodType<z.infer<typeof reviewRecord>["result"]> = grouped
    ? groupReviewReply
    : context
      ? termReviewReply
      : reviewReply;
  function requestDigest(prompt: string, input: typeof baseData) {
    return sha256(
      JSON.stringify([
        ...(revisionMode ? [revisionMode] : []),
        prompt,
        ...(grouped ? [z.toJSONSchema(schema)] : []),
        input,
        publicationLevels.map((l) => versions[l].processing),
      ]),
    );
  }
  const binding = {
    protocol: reviewProtocol,
    date,
    slot,
    source: sourceIdentity(source),
    fingerprint: dailyVersionsFingerprint(sourceText, versions),
    targets: sha256(JSON.stringify([...targets])),
    request: requestDigest(instruction, data),
  };
  const stage = slot + "." + reviewProtocol + "-" + binding.fingerprint;
  function bind(
    result: z.infer<typeof reviewRecord>["result"],
    call: DailyCall,
  ) {
    if (call.stage !== stage || call.incomplete)
      throw new Error("Missing independent review receipt.");
    return {
      ...binding,
      receipt: call.id,
      receiptDigest: sha256(JSON.stringify([call, result])),
      result,
    };
  }
  function read(value: unknown, call: DailyCall) {
    const parsed = reviewRecord.safeParse(value);
    if (!parsed.success)
      throw new Error("Invalid structured review checkpoint.");
    const saved = parsed.data;
    const expected = bind(saved.result, call);
    // Historical v9 reviews predate the display hint. Require their exact
    // old request and receipt, and keep the original verdict unchanged.
    if (
      revisionMode === compactMode &&
      notes.instruction &&
      saved.request !== expected.request
    )
      expected.request = requestDigest(baseInstruction, baseData);
    if (JSON.stringify(reviewRecord.parse(expected)) !== JSON.stringify(saved))
      throw new Error("Stale structured review binding or receipt.");
    return resolveReview(targets, saved.result, context);
  }
  function record(reply: unknown, call: DailyCall) {
    return bind(resolveReview(targets, reply, context).result, call);
  }
  return {
    stage,
    data,
    record,
    read,
    instruction,
    schema,
    remaining: [...checks.flatMap((c) => c.remaining), ...residuals],
  };
}
