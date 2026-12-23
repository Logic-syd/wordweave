import { z } from "zod";

// The transport owns its HTTP, refusal, truncation and retry policies. These
// are the wire formats shared by the browser, extension and server.
export const chatReply = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({ content: z.string().nullish() }),
      }),
    )
    .min(1),
});
export const claudeReply = z.object({
  stop_reason: z.string(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

// Strip only a single enclosing JSON fence. No searching for a plausible
// object inside arbitrary prose, guessing missing delimiters or fixing keys.
export function parseModelJson(content: string): unknown {
  const text = content.trim();
  const fenced = /^```(?:json)?([\s\S]*?)```$/i.exec(text);
  return JSON.parse(fenced?.[1] ?? text);
}
