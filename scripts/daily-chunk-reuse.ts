// Explicit, local preparation only. Never edit a deployed queue or a live
// ledger. A rejected review is not an approval, even for an unchanged prefix.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { publicationDate } from "../src/lib/daily-publication";
import {
  licensedSource,
  readPublishedDay,
  type Slot,
} from "./daily-checkpoints";
import { compactReply } from "./daily-compact";
import { readJournal, serializeJournal } from "./daily-journal";
import { prepareDraft } from "./daily-plan";
import { publicationSource, sections } from "./daily-queue";
import { usesCompactReview, sharedChunks, sharedMode } from "./daily-shared";
import { figureNoteContext } from "./daily-source-context";
import { inspectSlot, readVerifiedPlan, verifyJournal } from "./inspect-daily";

type Options = {
  date: string;
  slot: Slot;
  model: string;
  expectedDigest: string;
  work: string;
  output: string;
  nextWork: string;
  nextOutput: string;
};

function destination({ work, output, nextWork, nextOutput, date }: Options) {
  const root = resolve(nextWork);
  const target = join(realpathSync(dirname(root)), basename(root));
  if (
    existsSync(target) ||
    (publicationDate.safeParse(basename(root)).success &&
      basename(root) !== date)
  )
    throw new Error("Expected a fresh private destination for this date.");
  for (const dir of [work, output, nextOutput]) {
    const path = relative(realpathSync(dir), target);
    if (path !== ".." && !path.startsWith(".." + sep))
      throw new Error(
        "Keep the new private ledger outside evidence and feeds.",
      );
  }
  return target;
}

// Check all previous decisions against the original, sealed feed before
// deriving a private copy. Any change to the author, URL, title or source
// dates changes the compact prompt. Retries also have a different prompt.
export function reuseDailyChunks(options: Options) {
  const { date, slot, model, expectedDigest, output, work, nextOutput } =
    options;
  const target = destination(options);
  const { journal, report } = readVerifiedPlan(options);
  const article = report.articles.find((a) => a.slot === slot);
  const lock = join(work, "publisher.lock");
  if (
    report.journalSha256 !== expectedDigest ||
    existsSync(lock) ||
    journal.version !== 2 ||
    journal.migratedFrom ||
    !usesCompactReview(journal.checkpoints[sharedMode]) ||
    journal.attempts !== journal.calls.length ||
    Object.keys(journal.unconfirmed ?? {}).length ||
    !article ||
    !("stalledReason" in article) ||
    article.stalledReason !== "source-review" ||
    article.round !== 0 ||
    !article.reviewStage ||
    journal.calls.some((c) => c.stage.startsWith("retired-v1-" + slot + "-"))
  )
    throw new Error(
      "Expected the pinned, idle compact journal with a first source rejection.",
    );

  const section = sections[Number(slot) - 1];
  const old = publicationSource(output, date, section);
  const next = publicationSource(nextOutput, date, section);
  const other = sections[slot === "1" ? 1 : 0];
  if (
    !old ||
    !next ||
    !isDeepStrictEqual(old.attribution, next.attribution) ||
    old.markdown.trim().replace(/\s+/g, " ") ===
      next.markdown.trim().replace(/\s+/g, " ") ||
    !isDeepStrictEqual(
      publicationSource(output, date, other),
      publicationSource(nextOutput, date, other),
    ) ||
    readPublishedDay(output, date)?.hash !==
      readPublishedDay(nextOutput, date)?.hash
  )
    throw new Error(
      "Only the rejected source text may change in a separate feed.",
    );

  const before = sharedChunks({ source: licensedSource(old), slot, journal });
  const after = sharedChunks({ source: licensedSource(next), slot, journal });
  const prefix = slot + ".";
  const calls = journal.calls.filter((c) => c.stage.startsWith(prefix));
  const order = [...before.map((c) => c.stage), article.reviewStage];
  if (
    !model ||
    calls.length !== order.length ||
    calls.some(
      (c, i) =>
        c.stage !== order[i] ||
        c.incomplete ||
        (i < before.length && c.model !== model),
    )
  )
    throw new Error(
      "Cannot reuse retries, incomplete requests or another model.",
    );

  // All previous Chinese and term memory are identical by induction. The
  // NEXT masked paragraph is also in the request, even across a boundary.
  // Never reuse a chunk that might predate the optional figure-note prompt.
  const keys = new Map<string, string>();
  for (const [i, entry] of before.entries()) {
    if (
      !after[i] ||
      !isDeepStrictEqual(entry.blocks, after[i].blocks) ||
      before[i + 1]?.blocks[0]?.masked !== after[i + 1]?.blocks[0]?.masked ||
      figureNoteContext(entry.blocks).instruction
    )
      break;
    const reply = compactReply.parse(journal.checkpoints[entry.stage]);
    prepareDraft(next.markdown, reply, after[i].blocks, "compact");
    keys.set(entry.stage, after[i].stage);
  }
  if (!keys.size || keys.size === after.length)
    throw new Error("Expected an unchanged prefix followed by changed text.");

  const copy = structuredClone(journal);
  delete copy.progress[slot];
  for (const name of Object.keys(copy.checkpoints))
    if (name.startsWith(prefix)) delete copy.checkpoints[name];
  copy.checkpoints[slot + ".source"] = next;
  for (const [previous, current] of keys)
    copy.checkpoints[current] = journal.checkpoints[previous];
  // Retire only old stage labels. The original receipts, their order, all
  // counters and the sibling's complete history remain in the cost ledger.
  for (const call of copy.calls) {
    if (call.stage.startsWith(prefix))
      call.stage =
        keys.get(call.stage) ??
        `retired-v1-${slot}-${old.sha256}-${call.stage.slice(prefix.length)}`;
  }
  verifyJournal(copy, date);
  const state = inspectSlot(
    copy,
    { date, work: target, output: nextOutput },
    slot,
  );
  if (
    state.status !== "incomplete" ||
    !("nextStage" in state) ||
    state.nextStage !== after[keys.size].stage
  )
    throw new Error("The new draft must resume at the first changed chunk.");
  if (
    existsSync(lock) ||
    readJournal(join(work, "journal.json")).digest !== expectedDigest
  )
    throw new Error("The original journal changed during inspection.");
  const bytes = serializeJournal(copy);
  mkdirSync(target, { mode: 0o700 });
  writeFileSync(join(target, "journal.json"), bytes, {
    flag: "wx",
    mode: 0o600,
  });
  return {
    date,
    slot,
    expectedDigest,
    oldSource: old.sha256,
    newSource: next.sha256,
    reused: keys.size,
    remaining: after.length - keys.size,
    attempts: copy.attempts,
    inputCharacters: copy.inputCharacters,
    requiresIndependentReview: true,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values: v } = parseArgs({
      options: {
        date: { type: "string" },
        slot: { type: "string" },
        model: { type: "string" },
        work: { type: "string" },
        output: { type: "string" },
        "next-work": { type: "string" },
        "next-output": { type: "string" },
        "expect-sha256": { type: "string" },
      },
    });
    if (
      !v.work ||
      !v.output ||
      !v["next-work"] ||
      !v["next-output"] ||
      !v.model ||
      !v["expect-sha256"] ||
      (v.slot !== "1" && v.slot !== "2")
    )
      throw new Error();
    console.log(
      JSON.stringify(
        reuseDailyChunks({
          date: publicationDate.parse(v.date),
          slot: v.slot,
          model: v.model,
          work: v.work,
          output: v.output,
          nextWork: v["next-work"],
          nextOutput: v["next-output"],
          expectedDigest: v["expect-sha256"],
        }),
      ),
    );
  } catch {
    console.error(
      "Blocked chunk reuse. Verify the pinned failed journal, the two feeds and a new private destination.",
    );
    process.exitCode = 1;
  }
}
