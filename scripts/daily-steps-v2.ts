import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { fingerprintV2 } from "../src/lib/daily-counting";
import { V2_POLICY } from "../src/lib/daily-v2";
import { ModelRequestError } from "../src/lib/model-errors";
import { ContentRefusalError } from "../src/lib/model-refusal";
import type { DailyModel } from "./daily-model";

export const hashV2 = (data: unknown) => fingerprintV2(JSON.stringify(data));
export type StepContext = {
  model: DailyModel;
  articleId: string;
  sourceHash: string;
  signal: AbortSignal;
};

export async function stepPrefix(
  ctx: StepContext,
  step: string,
  instruction: string,
  schema: z.ZodType,
) {
  const identity = await hashV2({
    version: 1,
    policy: V2_POLICY,
    source: ctx.sourceHash,
    model: ctx.model.model,
    instruction,
    schema: z.toJSONSchema(schema),
  });
  return `v2.${ctx.articleId}.${step}.${identity}.`;
}

// A valid provider receipt and a matching digest are both required. A cached
// row is also subject to the same scope and content checks as a fresh row.
const entrySchema = z.strictObject({
  stage: z.string(),
  digest: z.string().length(64),
  value: z.unknown(),
});

export async function readStep<T>(
  model: DailyModel,
  saved: Record<string, unknown>,
  key: string,
  schema: z.ZodType<T>,
  check: (value: T) => void,
) {
  const entry = entrySchema.safeParse(saved[key]);
  if (!entry.success) return;
  const { stage, digest, value } = entry.data;
  if (
    !stage.startsWith(key.slice(0, key.lastIndexOf(".") + 1)) ||
    !model.hasCompletion(stage) ||
    digest !== (await hashV2({ key, stage, value }))
  )
    return;
  const parsed = schema.safeParse(value);
  if (!parsed.success) return;
  try {
    check(parsed.data);
    return { stage, value: parsed.data };
  } catch {
    return;
  }
}
export async function saveStep(
  model: DailyModel,
  key: string,
  stage: string,
  value: unknown,
) {
  if (!model.hasCompletion(stage))
    throw Error("Missing V2 generation receipt.");
  model.saveCheckpoint(key, entrySchema, {
    stage,
    value,
    digest: await hashV2({ key, stage, value }),
  });
}

export class InvalidStep extends Error {}

// A single retry allowance covers bad JSON, invalid output and transient
// network failure together. Never stack retries for a single request.
export async function boundedStep<T>(
  ctx: StepContext,
  run: (attempt: number) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    ctx.signal.throwIfAborted();
    try {
      return await run(attempt);
    } catch (error) {
      ctx.signal.throwIfAborted();
      if (
        attempt ||
        !(
          error instanceof SyntaxError ||
          error instanceof z.ZodError ||
          error instanceof InvalidStep ||
          (error instanceof ModelRequestError && error.retryable)
        )
      )
        throw error;
      if (error instanceof ModelRequestError)
        await wait(error.retryDelayMs, undefined, { signal: ctx.signal });
    }
  }
}

type Job = { id: string; input: object; weight: number };
type Batch<T> = {
  step: string;
  instruction: string;
  schema: z.ZodType<T>;
  field: "paragraphId" | "occurrenceId";
  jobs: Job[];
  check: (value: T) => void;
};

/** One provider request per group, one reusable checkpoint per successful row. */
export async function checkedRows<T>(
  ctx: StepContext,
  batch: Batch<T>,
): Promise<T[]> {
  const { model, signal } = ctx;
  signal.throwIfAborted();
  const { step, instruction, schema, field, jobs, check } = batch;
  if (!jobs.length) return [];
  const wireSchema = z.strictObject({
    rows: z
      .array(z.unknown())
      .max(112)
      .meta({ items: z.toJSONSchema(schema) }),
  });
  const prefix = await stepPrefix(ctx, step, instruction, wireSchema);
  const saved = model.savedCheckpoints();
  const results = new Map<string, T>();
  const groups: { id: string; input: object; key: string }[][] = [];
  let weight = 0,
    characters = 0;
  for (const { id, input, weight: cost } of jobs) {
    const key = prefix + (await hashV2(input));
    const cached = await readStep(model, saved, key, schema, check);
    if (cached && Reflect.get(cached.value as object, field) === id) {
      results.set(id, cached.value);
      continue;
    }
    const size = JSON.stringify(input).length;
    if (!groups.length || weight + cost > 6500 || characters + size > 90000) {
      groups.push([]);
      weight = characters = 0;
    }
    weight += cost;
    characters += size;
    groups.at(-1)!.push({ id, input, key });
  }

  for (const group of groups) {
    let pending = group;
    let feedback: { id: string; reason: string }[] = [];
    await boundedStep(ctx, async (attempt) => {
      const data = {
        rows: pending.map((j) => j.input),
        ...(attempt
          ? {
              feedback: feedback.length
                ? feedback
                : "Return one valid JSON row per requested ID and no other rows.",
            }
          : {}),
      };
      const stage = prefix + (await hashV2(data));
      const { rows } = await model.request(
        stage,
        wireSchema,
        instruction,
        data,
        signal,
      );
      const byId = new Map<string, unknown[]>();
      for (const raw of rows) {
        const id =
          raw && typeof raw === "object" ? Reflect.get(raw, field) : null;
        // A foreign row never reaches validation, caching, or the next
        // prompt. Missing requested IDs below still receive targeted retries.
        if (typeof id !== "string" || !pending.some((j) => j.id === id))
          continue;
        byId.set(id, [...(byId.get(id) ?? []), raw]);
      }
      feedback = [];
      let refusal: ContentRefusalError | undefined;
      for (const { id, key } of pending) {
        const values = byId.get(id);
        const parsed = schema.safeParse(values?.[0]);
        if (values?.length !== 1 || !parsed.success) {
          feedback.push({
            id,
            reason: "Return this ID once with all required fields.",
          });
          continue;
        }
        try {
          check(parsed.data);
        } catch (e) {
          if (e instanceof ContentRefusalError) {
            refusal = e;
            continue;
          }
          feedback.push({
            id,
            reason:
              e instanceof Error && !(e instanceof z.ZodError)
                ? e.message.slice(0, 600)
                : "Invalid fields for this ID.",
          });
          continue;
        }
        await saveStep(model, key, stage, parsed.data);
        results.set(id, parsed.data);
      }
      if (refusal) throw refusal;
      pending = pending.filter((j) => !results.has(j.id));
      if (pending.length)
        throw new InvalidStep(
          "Invalid " +
            step +
            " rows: " +
            feedback.map((f) => f.id + " " + f.reason).join(" / "),
        );
    });
  }
  return jobs.map((j) => results.get(j.id)!);
}
