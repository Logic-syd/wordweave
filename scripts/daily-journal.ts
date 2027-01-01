import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { publicationDate } from "../src/lib/daily-publication";

export const sharedMode = "shared-draft-v1";
// Persist the route together with the shared draft before any source is read.
export const scopedMode = "review-v9-scoped-v1";
export const termMode = "review-v9-scoped-v2";
export const groupMode = "review-v9-scoped-v3";
// Changing the draft wire format or expression selection changes the rendered
// article. Pin it before spending anything, including for no-approval resumes.
export const compactMode = "review-v9-compact-v1";
// V2 changes local selection, never the meaning of an existing checkpoint.
export const guardedCompactMode = "review-v9-compact-v2";
export function usesCompactReview(
  mode: unknown,
): mode is typeof compactMode | typeof guardedCompactMode {
  return mode === compactMode || mode === guardedCompactMode;
}
export function usesGroupReview(mode: unknown) {
  return mode === groupMode || usesCompactReview(mode);
}
export function usesScopedReview(
  mode: unknown,
): mode is
  | typeof scopedMode
  | typeof termMode
  | typeof groupMode
  | typeof compactMode
  | typeof guardedCompactMode {
  return mode === scopedMode || mode === termMode || usesGroupReview(mode);
}
export function usesStructuredReview(mode: unknown) {
  return mode === "review-v9" || usesScopedReview(mode);
}

export const dailyLimits = { requests: 50, input: 1_200_000, single: 160_000 };
const counter = z.number().int().nonnegative();
const identifier = z.string().min(1).max(200);
const callSchema = z.strictObject({
  stage: identifier,
  id: identifier,
  model: identifier,
  completedAt: z.iso.datetime(),
  inputTokens: counter,
  cachedInputTokens: counter.optional(),
  cacheWriteTokens: counter.optional(),
  reasoningTokens: counter.optional(),
  incomplete: z.boolean().optional(),
  outputTokens: counter,
});
const ledger = {
  attempts: counter.max(dailyLimits.requests),
  inputCharacters: counter.max(1_500_000), // Historical, explicitly authorized limits only.
  calls: z.array(callSchema).max(dailyLimits.requests),
  checkpoints: z.record(
    z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
    z.unknown(),
  ),
};
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const journalSchema = z.discriminatedUnion("version", [
  z.strictObject({ version: z.literal(1), ...ledger }),
  z.strictObject({
    version: z.literal(2),
    ...ledger,
    date: publicationDate,
    migratedFrom: sha.optional(),
    unconfirmed: z.partialRecord(z.enum(["1", "2"]), identifier).optional(),
    progress: z.partialRecord(z.enum(["1", "2"]), z.unknown()),
    checksum: sha,
  }),
]);

export type DailyCall = z.infer<typeof callSchema>;
export type Journal = z.infer<typeof journalSchema>;
export type WorkingJournal = Extract<Journal, { version: 2 }>;

export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function asWorkingJournal(
  journal: Journal,
  date: string,
  migratedFrom?: string,
): WorkingJournal {
  if (journal.version === 2) {
    if (journal.date !== date) throw new Error("Daily journal date mismatch.");
    return journal;
  }
  return {
    ...journal,
    version: 2,
    date: publicationDate.parse(date),
    migratedFrom,
    progress: {},
    checksum: "",
  };
}

// A corruption check, not an authenticity claim. Never use a seal to skip
// replay, source verification or validation of the independent review.
function checksum(journal: WorkingJournal) {
  return sha256(JSON.stringify({ ...journal, checksum: undefined }));
}

export function serializeJournal(journal: Journal) {
  if (journal.version === 2) journal.checksum = checksum(journal);
  return JSON.stringify(journal, null, 2);
}

export function parseJournal(raw: string): Journal {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("Unreadable daily journal JSON. Recovery stopped.");
  }
  const parsed = journalSchema.safeParse(value);
  if (!parsed.success || parsed.data.calls.length > parsed.data.attempts)
    throw new Error("Invalid daily publisher journal or unsupported version.");
  // Preserve the saved property order for legacy content hashes and all raw
  // receipts. Validation must not normalize or strip fields from the ledger.
  const journal = value as Journal;
  if (journal.version === 2 && checksum(journal) !== journal.checksum)
    throw new Error("Daily journal checksum mismatch.");
  return journal;
}

export function readJournal(path: string) {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new Error(
      "Missing or unreadable daily journal. Recovery cannot start a new budget.",
    );
  }
  return { journal: parseJournal(raw), digest: sha256(raw) };
}

export function receiptFor(calls: DailyCall[]) {
  if (!calls.length)
    throw new Error(
      "A daily version cannot be published without a real API receipt.",
    );
  return {
    provider: "openai" as const,
    model: [...new Set(calls.map((c) => c.model))].join(", "),
    completedAt: calls.at(-1)!.completedAt,
    completionIds: calls.map((c) => c.id),
    inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0),
    outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
  };
}
