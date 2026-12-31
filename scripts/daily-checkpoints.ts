import { DailyFault } from "./daily-fault";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  dailyIndexSchema,
  validateDailyEdition,
  type DailyArticle,
} from "../src/lib/daily-publication";
import { assembleTranslatedChunks } from "../src/lib/generation-engine";
import { chunkBlocks, isLiteral, parseSource } from "../src/lib/markdown";
import { generationSchema } from "../src/lib/schemas";
import { selectedDailyContent, type Versions } from "./daily-candidate";
import { receiptFor, sha256, type Journal } from "./daily-journal";
import {
  publicationSource,
  sections,
  sourceSchema,
  type QueuedSource,
} from "./daily-queue";
import { dailySourceSchema, validateDailySource } from "./daily-source";
import { dailyEditorialPolicyFingerprint } from "./daily-editorial";
import { topicsForDay } from "./daily-topics";
import { replaySharedDrafts, sharedMode } from "./daily-shared";
import { compactDailyIds } from "./daily-translation";

export type Slot = "1" | "2";
export type Source = Pick<
  DailyArticle,
  "sourceText" | "topic" | "sourceProcessing" | "references" | "attribution"
> & { title?: string };
export type Context = {
  date: string;
  slot: Slot;
  source: Source;
  journal: Journal;
};

export function readPublishedDay(output: string, date: string) {
  const path = join(output, "editions", date + ".json");
  const index = join(output, "index.json");
  const entries = existsSync(index)
    ? dailyIndexSchema
        .parse(JSON.parse(readFileSync(index, "utf8")))
        .editions.filter((e) => e.date === date)
    : [];
  if (!existsSync(path) && !entries.length) return;
  if (!existsSync(path) || entries.length !== 1)
    throw new Error(
      "Missing or ambiguous published edition/index. Stopping before any requests.",
    );
  const bytes = readFileSync(path, "utf8");
  if (sha256(bytes) !== entries[0].sha256)
    throw new Error("Published edition checksum mismatch.");
  const edition = validateDailyEdition(JSON.parse(bytes));
  if (edition.date !== date)
    throw new Error("Published edition date mismatch.");
  for (const article of edition.articles) {
    const expected = publicationSource(
      output,
      date,
      sections[Number(article.id.slice(-1)) - 1],
    );
    if (
      (expected || article.attribution) &&
      (!expected ||
        article.sourceProcessing.provider !== "open-license" ||
        article.sourceProcessing.sha256 !== expected.sha256 ||
        article.sourceText !== expected.markdown ||
        JSON.stringify(article.attribution) !==
          JSON.stringify(expected.attribution))
    )
      throw new Error("Published source or attribution mismatch.");
  }
  return { edition, hash: entries[0].sha256 };
}

export function licensedSource(queued: QueuedSource): Source {
  return {
    topic: queued.attribution.title,
    sourceText: queued.markdown,
    references: [queued.attribution.url],
    attribution: queued.attribution,
    sourceProcessing: { provider: "open-license", sha256: queued.sha256 },
  };
}

export function sourceForReplay(
  journal: Journal,
  output: string,
  date: string,
  slot: Slot,
): Source {
  const raw = journal.checkpoints[slot + ".source"];
  if (!raw) throw new Error("Missing source checkpoint.");
  const queued = publicationSource(output, date, sections[Number(slot) - 1]);
  if (queued) {
    const saved = sourceSchema.strict().parse(raw);
    if (JSON.stringify(saved) !== JSON.stringify(queued))
      throw new DailyFault(
        "source-integrity",
        "Daily source, date or attribution differs from the original checkpoint.",
      );
    return licensedSource(queued);
  }
  if (journal.version === 1 || journal.date !== date)
    throw new Error(
      "Cannot establish a date and source for an unbound original draft.",
    );
  const draft = dailySourceSchema.parse(raw);
  validateDailySource(draft.markdown);
  const [topic, reference] = topicsForDay(date)[Number(slot) - 1];
  return {
    title: draft.title,
    topic,
    sourceText:
      draft.markdown.trim() +
      `\n\nFurther reading: [Official documentation](${reference}).`,
    references: [reference],
    sourceProcessing: receiptFor([lastReceipt(journal, slot + ".source")]),
  };
}

export function sourceIdentity(source: Source) {
  return source.sourceProcessing.provider === "open-license"
    ? source.sourceProcessing.sha256
    : sha256(
        JSON.stringify([source.topic, source.sourceText, source.references]),
      );
}

export function approvalStage(date: string, slot: Slot, sourceText: string) {
  return `${slot}.approved-v1-${sha256(sourceText).slice(0, 20)}-${dailyEditorialPolicyFingerprint(date, Number(slot))}`;
}

export function lastReceipt(journal: Journal, stage: string) {
  // A checkpoint is committed after validation. Failed output attempts with
  // the same stage remain in the cost ledger, never used as the verdict.
  const call = journal.calls.findLast((c) => c.stage === stage);
  if (!call || call.incomplete)
    throw new Error(`Missing complete API receipt for ${stage}.`);
  return call;
}

export function chunkStage(
  stage: string,
  chunk: ReturnType<typeof parseSource>,
) {
  return `${stage}.validated-v1-${sha256(JSON.stringify(chunk)).slice(0, 16)}`;
}

function verifyChunks(context: Context) {
  const {
    slot,
    source,
    journal: { checkpoints: saved, calls },
  } = context;
  const stage = slot + ".medium";
  const declared = saved[stage + ".chunk-size"];
  const keys = new Set(
    Object.keys(saved).filter((k) => k.startsWith(stage + ".validated-")),
  );
  if (declared === undefined && !keys.size && !Object.hasOwn(saved, stage))
    return;
  const blocks = parseSource(source.sourceText);
  // Before chunk-size was persisted the default was 3200. Require every
  // saved key, including the final chunk, to match that layout exactly.
  const legacy =
    declared === undefined &&
    !!saved[stage] &&
    (context.journal.version === 1 ||
      context.journal.migratedFrom !== undefined);
  const size = legacy
    ? 3200
    : z.union([z.literal(3200), z.literal(3600)]).parse(declared);
  const chunks = chunkBlocks(blocks, size);
  let gap = false;
  const parts = chunks.flatMap((chunk) => {
    const key = chunkStage(stage, chunk);
    if (!keys.delete(key)) {
      gap = true;
      return [];
    }
    if (gap) throw new Error("Non-contiguous saved translation chunks.");
    const part = compactDailyIds(generationSchema.parse(saved[key]));
    const editable = chunk.filter((b) => !isLiteral(b));
    if (
      editable.length !== part.paragraphs.length ||
      editable.some((b, i) => {
        const p = part.paragraphs[i];
        return (
          p.original !== b.original ||
          p.id !== b.id ||
          p.translationStatus === "refused"
        );
      })
    )
      throw new Error("Validated chunk no longer matches its source.");
    return [part];
  });
  const translations = calls.filter((c) => c.stage === stage && !c.incomplete);
  if (keys.size || parts.length > translations.length)
    throw new Error("Unmatched translation checkpoint or missing receipt.");
  if (!Object.hasOwn(saved, stage)) return;
  if (
    parts.length !== chunks.length ||
    JSON.stringify(
      generationSchema.parse(assembleTranslatedChunks(blocks, chunks, parts)),
    ) !== JSON.stringify(generationSchema.parse(saved[stage]))
  )
    throw new Error("Base translation does not match the saved chunks.");
}

// Reconstruct the exact pre-review triple, not a combination of drafts with
// high scores. A missing stage is resumable only at the end of a valid prefix.
export function replayDrafts(context: Context) {
  if (Object.hasOwn(context.journal.checkpoints, sharedMode))
    return replaySharedDrafts(context);
  verifyChunks(context);
  const {
    slot,
    date,
    source: { sourceText },
    journal,
  } = context;
  const saved = journal.checkpoints;
  const versions = {} as Versions;
  const stages = {} as Record<keyof Versions, string>;
  let missing: string | undefined;
  let lastCall = journal.calls.findLastIndex(
    (c) => c.stage === slot + ".medium",
  );
  for (const level of ["medium", "low", "high"] as const) {
    const base = slot + "." + level;
    const polish = base + ".polish-v1";
    if (!Object.hasOwn(saved, base)) missing ??= base;
    if (missing && (Object.hasOwn(saved, base) || Object.hasOwn(saved, polish)))
      throw new Error("Broken draft checkpoint chain.");
    if (missing) continue;
    const input = generationSchema.parse(saved[base]);
    if (
      level !== "medium" &&
      JSON.stringify(input) !== JSON.stringify(versions.medium.content)
    )
      throw new Error(
        "Retention draft was not derived from the verified medium version.",
      );
    if (!Object.hasOwn(saved, polish)) {
      missing = polish;
      continue;
    }
    const selected = selectedDailyContent(
      date,
      Number(slot),
      sourceText,
      level,
      generationSchema.parse(saved[polish]),
      generationSchema.parse(saved[slot + ".medium"]),
    );
    const call = lastReceipt(journal, base + ".polish");
    if (journal.calls.indexOf(call) <= lastCall)
      throw new Error("Invalid polish receipt order.");
    lastCall = journal.calls.indexOf(call);
    stages[level] = selected.usedBase ? slot + ".medium" : polish;
    const processing = selected.usedBase
      ? receiptFor(
          journal.calls.filter(
            (c) => c.stage === slot + ".medium" && !c.incomplete,
          ),
        )
      : receiptFor([call]);
    versions[level] = { content: selected.content, processing };
  }
  if (
    missing &&
    [...Object.keys(saved), ...journal.calls.map((c) => c.stage)].some(
      (k) =>
        k.startsWith(slot + ".") &&
        /\.(review-|approved-|revision-|local-)/.test(k),
    )
  )
    throw new Error(
      "Incomplete draft chain before an existing review or revision.",
    );
  return { versions, stages, lastCall, missing };
}
