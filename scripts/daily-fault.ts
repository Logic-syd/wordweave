import { AppError } from "../src/lib/app-error";
import { ModelRequestError } from "../src/lib/model-errors";
import { ContentRefusalError } from "../src/lib/model-refusal";
import type { Slot } from "./daily-checkpoints";

import { dailyPolicy } from "./daily-policy.mjs";
export { dailyPolicy };
type Code = keyof typeof dailyPolicy;
type BlockingCode = {
  [K in Code]: (typeof dailyPolicy)[K]["action"] extends
    "record" | "repair-revalidate"
    ? never
    : K;
}[Code];

// 409 keeps the shared chunk engine from retrying a terminal daily fault.
export class DailyFault extends AppError {
  constructor(
    public readonly code: BlockingCode,
    message: string,
  ) {
    super(message, 409);
  }
}

export function classifyDailyFailure(
  error: unknown,
  signal?: AbortSignal,
): BlockingCode {
  if (error instanceof DailyFault && dailyPolicy[error.code].action === "stop")
    return error.code;
  if (signal?.aborted) return "cancelled";
  if (error instanceof DailyFault) return error.code;
  if (error instanceof ContentRefusalError) return "refusal";
  if (error instanceof ModelRequestError) {
    if (error.kind === "rate_limit" || error.kind === "unavailable")
      return error.retryable ? "transient" : "cooldown";
    return error.kind;
  }
  return "article";
}

export function canRetryStage(error: unknown, signal: AbortSignal) {
  return (
    dailyPolicy[classifyDailyFailure(error, signal)].action !== "stop" &&
    !(error instanceof DailyFault || error instanceof ContentRefusalError) &&
    (!(error instanceof ModelRequestError) || error.retryable)
  );
}

export function reportDailyFault(code: Code, slot?: Slot) {
  const decision = { code, ...dailyPolicy[code], slot };
  console.log("[daily] decision " + JSON.stringify(decision));
  return decision;
}

export function guardDaily<T>(code: BlockingCode, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (
      error instanceof DailyFault &&
      (dailyPolicy[error.code].action === "stop" ||
        dailyPolicy[code].action !== "stop")
    )
      throw error;
    throw new DailyFault(code, error instanceof Error ? error.message : code);
  }
}

export function dailyOutcome(count: number) {
  return count === 2 ? "complete" : count === 1 ? "partial" : "empty";
}
