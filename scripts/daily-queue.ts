import { DailyFault } from "./daily-fault";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  attributionSchema,
  publicationDate,
} from "../src/lib/daily-publication";
import { assertNoGeneratedMarkup, parseSource } from "../src/lib/markdown";
import { dailySourceSchema, validateDailySource } from "./daily-source";

export const sections = ["tech", "general"] as const;
export type Section = (typeof sections)[number];

export const sourceSchema = z.object({
  attribution: attributionSchema,
  markdown: dailySourceSchema.shape.markdown,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type QueuedSource = z.infer<typeof sourceSchema>;
const planSchema = z.object({
  date: publicationDate,
  week: publicationDate.optional(),
  tech: sourceSchema.optional(),
  general: sourceSchema.optional(),
});
export type ReadingPlan = z.infer<typeof planSchema>;

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function validateSelection(source: QueuedSource, section: Section) {
  const { attribution, markdown, sha256 } = source;
  if (
    attribution.url.startsWith("https://ourworldindata.org/") !==
    (section === "general")
  )
    throw new DailyFault(
      "source-integrity",
      "Unexpected publisher for this reading slot.",
    );
  if (digest(JSON.stringify([attribution, markdown])) !== sha256)
    throw new DailyFault(
      "source-integrity",
      "Weekly reading source checksum mismatch.",
    );
  validateDailySource(markdown);
  assertNoGeneratedMarkup(markdown);
  if (
    parseSource(markdown).some(
      (b) =>
        !["heading", "paragraph", "list"].includes(b.kind) ||
        b.original.length > 3000,
    )
  )
    throw new Error("Ineligible weekly reading block.");
  return source;
}

export function queueStart(feed: string) {
  const directory = join(feed, "sources");
  if (!existsSync(directory)) return;
  const index = JSON.parse(readFileSync(join(directory, "index.json"), "utf8"));
  return publicationDate.parse(index.firstDate);
}

export function readPlan(
  feed: string,
  date: string,
  only?: Section,
): ReadingPlan {
  const path = join(feed, "sources", publicationDate.parse(date) + ".json");
  if (!existsSync(path)) return { date };
  const raw = JSON.parse(readFileSync(path, "utf8"));
  // A malformed second slot must not block a healthy first article.
  const plan = planSchema.parse(
    only ? { date: raw.date, [only]: raw[only] } : raw,
  );
  if (plan.date !== date) throw new Error("Weekly reading date mismatch.");
  return plan;
}

// Once the switch is active, an empty slot is a failure. Never generate an
// unplanned replacement, move tomorrow's article forward or reset a journal.
export function scheduledSource(feed: string, date: string, section: Section) {
  const start = queueStart(feed);
  if (!start || date < start) return;
  const source = readPlan(feed, date, section)[section];
  if (!source)
    throw new Error(`Weekly reading queue missing ${section} for ${date}.`);
  return validateSelection(source, section);
}

// The first date in the deployed licensed queue. Missing or truncated source
// metadata must never turn a planned edition back into a paid original.
export function publicationSource(
  feed: string,
  date: string,
  section: Section,
) {
  const source = scheduledSource(feed, date, section);
  if (!source && date >= "2026-12-25")
    throw new Error(
      `Weekly reading queue missing ${section} for ${date}. Original generation is disabled.`,
    );
  return source;
}
