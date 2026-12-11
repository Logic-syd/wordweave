import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  isContentRefusal,
  ContentRefusalError,
} from "../src/lib/model-refusal";
import {
  ModelRequestError,
  providerRequestError,
} from "../src/lib/model-errors";
import { readModelResponse } from "../src/lib/generation-limits";

type Call = {
  stage: string;
  id: string;
  model: string;
  completedAt: string;
  inputTokens: number;
  outputTokens: number;
};
type Journal = {
  version: 1;
  attempts: number;
  inputCharacters: number;
  calls: Call[];
  checkpoints: Record<string, unknown>;
};
export class DailyModel {
  private key: string;
  readonly model: string;
  private path: string;
  private journal: Journal;
  private endpoint: string;
  private requestLimit: number;
  private inputLimit: number;
  constructor(
    directory: string,
    options: {
      recoveryAllowance?: boolean;
      recoveryRequests?: number;
      recoveryInputLimit?: number;
    } = {},
  ) {
    this.key =
      process.env.DAILY_DEEPSEEK_API_KEY || process.env.LLM_API_KEY || "";
    this.model =
      process.env.DAILY_DEEPSEEK_MODEL || process.env.LLM_MODEL || "";
    const base = new URL(
      process.env.DAILY_DEEPSEEK_BASE_URL ||
        process.env.LLM_BASE_URL ||
        "https://api.deepseek.com/v1",
    );
    if (!this.key.trim() || !this.model.trim())
      throw new Error(
        "Configure DAILY_DEEPSEEK_API_KEY and DAILY_DEEPSEEK_MODEL (or the existing LLM_* variables).",
      );
    if (
      base.protocol !== "https:" ||
      base.hostname !== "api.deepseek.com" ||
      base.port ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      !["/", "/v1", "/v1/"].includes(base.pathname)
    )
      throw new Error(
        "The daily publisher sends its key only to the official DeepSeek API.",
      );
    this.endpoint = base.href.replace(/\/$/, "") + "/chat/completions";
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.path = join(directory, "journal.json");
    this.journal = existsSync(this.path)
      ? JSON.parse(readFileSync(this.path, "utf8"))
      : {
          version: 1,
          attempts: 0,
          inputCharacters: 0,
          calls: [],
          checkpoints: {},
        };
    if (
      this.journal.version !== 1 ||
      !Number.isSafeInteger(this.journal.attempts) ||
      this.journal.attempts < 0 ||
      !Number.isSafeInteger(this.journal.inputCharacters) ||
      this.journal.inputCharacters < 0 ||
      !this.journal.checkpoints ||
      typeof this.journal.checkpoints !== "object" ||
      Array.isArray(this.journal.checkpoints) ||
      !Array.isArray(this.journal.calls)
    )
      throw new Error("Invalid daily publisher journal.");
    // Explicit, manual recovery only: preserve the recorded totals and the
    // absolute 50-request cap. Ordinary scheduled runs retain the original limit.
    this.requestLimit = options.recoveryAllowance
      ? Math.min(
          50,
          this.journal.attempts +
            z
              .number()
              .int()
              .min(1)
              .max(3)
              .parse(options.recoveryRequests ?? 3),
        )
      : 50;
    this.inputLimit = options.recoveryAllowance
      ? z
          .union([z.literal(1300000), z.literal(1400000), z.literal(1500000)])
          .parse(options.recoveryInputLimit ?? 1300000)
      : 1200000;
  }
  private save() {
    const raw = JSON.stringify(this.journal, null, 2);
    if (raw.includes(this.key))
      throw new Error(
        "Credential found in a model result; publication stopped.",
      );
    writeFileSync(this.path + ".tmp", raw, { mode: 0o600 });
    renameSync(this.path + ".tmp", this.path);
  }
  async checkpoint<T>(
    name: string,
    schema: z.ZodType<T>,
    action: () => Promise<T>,
  ): Promise<T> {
    if (name in this.journal.checkpoints)
      return schema.parse(this.journal.checkpoints[name]);
    return this.saveCheckpoint(name, schema, await action());
  }
  /** One request may yield multiple independently validated paragraphs. */
  saveCheckpoint<T>(name: string, schema: z.ZodType<T>, input: T): T {
    const value = schema.parse(input);
    const previous = this.journal.checkpoints;
    this.journal.checkpoints = { ...previous, [name]: value };
    try {
      this.save();
    } catch (error) {
      this.journal.checkpoints = previous;
      throw error;
    }
    return value;
  }
  savedCheckpoints(): Record<string, unknown> {
    return structuredClone(this.journal.checkpoints);
  }
  hasCompletion(stage: string) {
    return this.journal.calls.some((call) => call.stage === stage);
  }
  receipt(prefix: string) {
    const calls = this.journal.calls.filter((call) =>
      call.stage.startsWith(prefix),
    );
    if (!calls.length)
      throw new Error(
        "A daily version cannot be published without a real API receipt.",
      );
    return {
      provider: "deepseek" as const,
      model: [...new Set(calls.map((c) => c.model))].join(", "),
      completedAt: calls.at(-1)!.completedAt,
      completionIds: calls.map((c) => c.id),
      inputTokens: calls.reduce((n, c) => n + c.inputTokens, 0),
      outputTokens: calls.reduce((n, c) => n + c.outputTokens, 0),
    };
  }
  statistics() {
    return {
      requests: this.journal.attempts,
      inputTokens: this.journal.calls.reduce((n, c) => n + c.inputTokens, 0),
      outputTokens: this.journal.calls.reduce((n, c) => n + c.outputTokens, 0),
    };
  }
  /** Check the actual credential, even when a published edition skips generation. */
  async checkAccess(signal?: AbortSignal) {
    let response: Response;
    try {
      response = await fetch(
        this.endpoint.replace(/\/chat\/completions$/, "/models"),
        {
          method: "GET",
          redirect: "error",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${this.key}`,
          },
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
            : AbortSignal.timeout(15000),
        },
      );
    } catch {
      throw new ModelRequestError(
        "无法检查 DeepSeek 访问权限；尚未发起文章生成请求。",
        "network",
        false,
      );
    }
    const body = await readModelResponse(response, 256 * 1024);
    if (!response.ok) {
      const error = providerRequestError(response, body);
      if (error.kind === "authentication")
        throw new ModelRequestError(
          "DeepSeek 拒绝了每日阅读的凭据。请更新 GitHub Actions 的 DAILY_DEEPSEEK_API_KEY Secret；Actions 不会继承云环境中的密钥。尚未发起文章生成请求。",
          "authentication",
          false,
        );
      throw error;
    }
    const models = z
      .object({ data: z.array(z.object({ id: z.string() })) })
      .safeParse(body);
    if (
      !models.success ||
      !models.data.data.some((entry) => entry.id === this.model)
    )
      throw new ModelRequestError(
        "DeepSeek 模型列表中没有配置的模型。请核对 DAILY_DEEPSEEK_MODEL；尚未发起文章生成请求。",
        "configuration",
        false,
      );
  }
  async request<T>(
    stage: string,
    schema: z.ZodType<T>,
    instruction: string,
    data: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const messages = [
      {
        role: "system",
        content:
          instruction +
          "\nOnly return JSON matching this schema: " +
          JSON.stringify(z.toJSONSchema(schema)),
      },
      { role: "user", content: JSON.stringify(data) },
    ];
    const chars = JSON.stringify(messages).length;
    if (
      this.journal.attempts >= this.requestLimit ||
      this.journal.inputCharacters + chars > this.inputLimit ||
      chars > 160000
    )
      throw new ModelRequestError(
        "Daily model budget exhausted. The last published edition stays available.",
        "quota",
        false,
      );
    this.journal.attempts++;
    this.journal.inputCharacters += chars;
    this.save();
    console.log(
      `[daily] ${stage}: request ${this.journal.attempts}/${this.requestLimit}`,
    );
    let response: Response;
    try {
      response = await fetch(this.endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.key}`,
        },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(120000)])
          : AbortSignal.timeout(120000),
        body: JSON.stringify({
          model: this.model,
          messages,
          response_format: { type: "json_object" },
          temperature: 0.35,
          max_tokens: 12000,
          thinking: { type: "disabled" },
        }),
      });
    } catch (error) {
      if (
        signal?.aborted ||
        (error instanceof Error &&
          ["TimeoutError", "AbortError"].includes(error.name))
      )
        throw new ModelRequestError(
          "Daily model request timed out or was cancelled.",
          "timeout",
          false,
        );
      throw new ModelRequestError(
        "Daily model network connection failed.",
        "network",
        true,
      );
    }
    const body = await readModelResponse(response, 2 * 1024 * 1024);
    if (isContentRefusal(body)) throw new ContentRefusalError();
    if (!response.ok) throw providerRequestError(response, body);
    const result = z
      .object({
        id: z.string().min(1),
        model: z.string(),
        choices: z
          .array(
            z.object({
              finish_reason: z.string(),
              message: z.object({ content: z.string() }),
            }),
          )
          .min(1),
        usage: z.object({
          prompt_tokens: z.number().int().nonnegative(),
          completion_tokens: z.number().int().nonnegative(),
        }),
      })
      .parse(body);
    if (result.choices[0].finish_reason !== "stop")
      throw new ModelRequestError(
        "The daily model output was incomplete.",
        "output_length",
        false,
      );
    if (result.choices[0].message.content.includes(this.key))
      throw new Error(
        "Credential found in model output; stopped without saving it.",
      );
    this.journal.calls.push({
      stage,
      id: result.id,
      model: result.model,
      completedAt: new Date().toISOString(),
      inputTokens: result.usage.prompt_tokens,
      outputTokens: result.usage.completion_tokens,
    });
    this.save();
    try {
      return schema.parse(JSON.parse(result.choices[0].message.content));
    } catch (error) {
      if (error instanceof SyntaxError) {
        // Local, ignored diagnostic only. Never publish malformed model output.
        writeFileSync(
          join(dirname(this.path), "last-invalid-output.txt"),
          result.choices[0].message.content,
          { mode: 0o600 },
        );
        console.log(
          `[daily] invalid JSON: ${result.choices[0].message.content.length} characters, ${result.usage.completion_tokens} output tokens`,
        );
      }
      throw error;
    }
  }
}
