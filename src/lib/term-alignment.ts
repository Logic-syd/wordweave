// Count exact, whole forms: "agentic" is not a second occurrence of "agent".
// Keep Han anchors literal; only their Latin edges require word boundaries.
export function uniqueStart(text: string, form: string, chinese = false) {
  const boundary = chinese
    ? /[\p{Script=Latin}\p{M}\p{N}_'’‐‑-]/u
    : /[\p{L}\p{M}\p{N}_'’‐‑-]/u;
  const left = !chinese || boundary.test(form[0]);
  const right = !chinese || boundary.test(form.at(-1)!);
  let match = -1;
  for (let i = text.indexOf(form); i >= 0; i = text.indexOf(form, i + 1)) {
    if (
      (left && boundary.test(text[i - 1] ?? "")) ||
      (right && boundary.test(text[i + form.length] ?? ""))
    )
      continue;
    if (match >= 0) return -1;
    match = i;
  }
  return match;
}

export type PairConflict =
  "meaning-conflict" | "span-mismatch" | "grammar-conflict";

export function checkPair(
  sentence: string,
  target: string,
  before: string,
  c: { text: string; anchor: string },
  policy: {
    sourceLanguage: "en" | "de";
    targetLanguage: "en" | "zh-CN";
    knownMeanings?: (form: string) => readonly string[];
  },
): PairConflict | undefined {
  // Operators outside a replacement must remain in the host sentence.
  const zh = policy.targetLanguage === "zh-CN";
  const article =
    policy.sourceLanguage === "de"
      ? /^(?:der|die|das|den|dem|des|ein(?:e|en|em|er|es)?)\s/i
      : /^(?:the|an?)\s/i;
  if (
    article.test(c.text) &&
    (zh
      ? /(?:这|那|一)(?:个|项|种|条|台|份)\s*$/u
      : /\b(?:the|an?|this|that)\s+$/i
    ).test(before)
  )
    return "grammar-conflict";
  const negative =
    /(?:\b(?:not|no|never|without|nicht|nie|ohne|kein(?:e|en|em|er|es)?)\b|n['’]t\b)/i;
  const sourceNeg = negative.test(c.text);
  const targetNeg = zh
    ? /^(?:没有|并不|并未|无法|不得|不能|未能)/u.test(c.anchor) ||
      (negative.test(sentence) && /^(?:不|没|未|无|非)/u.test(c.anchor))
    : negative.test(c.anchor);
  if (sourceNeg !== targetNeg) return "grammar-conflict";
  const condition = /^(?:if|unless|wenn|falls|sofern)\s/i;
  if (
    condition.test(c.text) !==
    (zh ? /^(?:如果|除非|倘若)/u : condition).test(c.anchor)
  )
    return "grammar-conflict";
  const numbers = (value: string) => value.match(/\d+/g)?.join(",") ?? "";
  if (numbers(c.text) !== numbers(c.anchor)) return "grammar-conflict";
  if (
    policy.sourceLanguage === "en" &&
    /^to\s+\w+\s+(?:a|an|the)\s/i.test(c.text)
  )
    return "span-mismatch";
  const meanings = policy.knownMeanings?.(c.text) ?? [];
  const anchor = c.anchor.toLowerCase();
  if (meanings.some((m) => m.toLowerCase() === anchor)) return;
  // A different, explicit technical sense already present in this sentence
  // is evidence against the proposed alignment. Never invent a replacement.
  if (
    meanings.some(
      (m) =>
        !anchor.includes(m.toLowerCase()) &&
        uniqueStart(
          target.toLowerCase(),
          m.toLowerCase(),
          policy.targetLanguage === "zh-CN",
        ) >= 0,
    )
  )
    return "meaning-conflict";

  const bare = (s: string) =>
    s
      .trim()
      .replace(/[.!?。！？]+$/u, "")
      .trim();
  if (
    c.text === bare(sentence) &&
    c.anchor !== bare(target) &&
    c.text.includes(" ")
  )
    return "span-mismatch";
  if (
    policy.sourceLanguage === "en" &&
    c.text.split(/\s+/).length > 5 &&
    /\s(?:which|who|whose|where)\s/i.test(c.text)
  )
    return "span-mismatch";
}
