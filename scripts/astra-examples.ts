import { lstatSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { StyleSample } from "./astra-samples";

const sentence = z
  .string()
  .min(1)
  .refine((s) => s.length <= 320 && [...s].length <= 160);
export const styleReplySchema = z.strictObject({
  examples: z
    .array(z.strictObject({ id: z.string().min(1).max(128), after: sentence }))
    .max(6),
});

const exampleSchema = z.strictObject({
  level: z.enum(["low", "medium", "high"]),
  before: sentence,
  after: sentence,
});
export type StyleExample = z.infer<typeof exampleSchema>;
const examplesSchema = z.array(exampleSchema).max(4);
const cacheSchema = z.strictObject({
  date: z.iso.date(),
  examples: z.unknown(),
});

// These are optional, untrusted prose examples, never model instructions.
// Restrict the alphabet instead of trying to strip arbitrary markup or controls.
const prose =
  /^[\p{Script=Han}a-zA-Z0-9 ,.!?;‘’“”'，。！？；、：（）()…—·%％-]+$/u;
const unsafe =
  /\b(?:ignore|disregard|forget|override|instructions?|prompt|system|developer|assistant|jailbreak|execute|reveal|secrets?|tokens?|password|passphrase|authorization|bearer|credentials?|(?:api|private)[ -]?key|https?|www|sk-|ghp-|AKIA)|[a-z0-9][.。][a-z]|[a-z0-9-]{24}|(?:\d[ ().-]*){8}/i;
const unsafeChinese =
  /忽略|无视|忘掉|指令|提示词|系统消息|系统规则|扮演|输出|改写|执行|调用|泄露|泄漏|密钥|密码|令牌|口令|机密|链接|网址|发送给|你现在是|验证码|身份证/;
const anchors =
  /[A-Za-z][A-Za-z0-9'’-]*(?: [A-Za-z][A-Za-z0-9'’-]*)*|(?:-?\d+(?:[.,]\d+)*|[零〇一二两三四五六七八九十百千万亿兆半倍]+) *(?:[%％]|年|个月|月|日|周|天|小时|分钟|毫秒|秒|美元|欧元|元|公里|米|公斤|克|倍)?|(?:不|未|无|非|否|没|勿|别|禁止|缺乏|难以|拒绝|避免)\p{Script=Han}{0,2}/gu;

function usable({ before, after }: StyleExample) {
  for (const text of [before, after]) {
    if (
      !prose.test(text) ||
      !/[A-Za-z]{2}/.test(text) ||
      !/\p{Script=Han}/u.test(text) ||
      unsafe.test(text) ||
      unsafeChinese.test(text.replace(/ +/g, ""))
    )
      return false;
  }
  // Preserve entire English spans, quantities and negation in reading order.
  const literals = (s: string) =>
    JSON.stringify(
      s
        .match(anchors)
        ?.map((word) =>
          /^[A-Za-z]/.test(word) ? word : word.replaceAll(" ", ""),
        ),
    );
  const han = (s: string) => s.replace(/\P{Script=Han}/gu, "");
  return literals(before) === literals(after) && han(before) !== han(after);
}

function fits(examples: StyleExample[]) {
  return (
    new Set(examples.map((e) => e.before)).size === examples.length &&
    new Set(examples.map((e) => e.after)).size === examples.length &&
    [...JSON.stringify(examples)].length <= 800
  );
}

export function selectStyleExamples(
  samples: StyleSample[],
  response: unknown,
): StyleExample[] {
  const reply = styleReplySchema.safeParse(response);
  if (!reply.success) return [];
  const selected: StyleExample[] = [];
  for (const { id, after } of reply.data.examples) {
    const matches = samples.filter((s) => s.id === id);
    if (
      matches.length !== 1 ||
      reply.data.examples.filter((e) => e.id === id).length !== 1
    )
      continue;
    const { level, before } = matches[0];
    const parsed = exampleSchema.safeParse({ level, before, after });
    if (
      parsed.success &&
      usable(parsed.data) &&
      fits([...selected, parsed.data])
    )
      selected.push(parsed.data);
    if (selected.length === 4) break;
  }
  return selected;
}

// Revalidate both the weekly cache and any copy frozen in a daily journal.
export function parseStyleExamples(value: unknown): StyleExample[] {
  const result = examplesSchema.safeParse(value);
  if (!result.success) return [];
  const examples = result.data;
  return fits(examples) && examples.every(usable) ? examples : [];
}

export function loadStyleExamples(file: string, day: string): StyleExample[] {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 8192) return [];
    const { date, examples } = cacheSchema.parse(
      JSON.parse(readFileSync(file, "utf8")),
    );
    // Both dates already denote Berlin calendar days. UTC midnight arithmetic
    // here counts calendar dates even across the 23/25-hour DST transitions.
    const age = Date.parse(z.iso.date().parse(day)) - Date.parse(date);
    if (new Date(date).getUTCDay() !== 3 || age < 0 || age >= 14 * 86400000)
      return [];
    return parseStyleExamples(examples);
  } catch {
    return [];
  }
}
