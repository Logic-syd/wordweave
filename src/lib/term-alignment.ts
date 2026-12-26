type Span = { start: number; end: number };

// A word is part of an aligned phrase only when both spans are contained.
export function containsAlignedWord(
  source: Span,
  target: Span,
  word: Span,
  gloss: Span,
) {
  return (
    source.start <= word.start &&
    source.end >= word.end &&
    source.end - source.start > word.end - word.start &&
    target.start <= gloss.start &&
    target.end >= gloss.end
  );
}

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

const negative =
  /(?:\b(?:not|no|never|without|nicht|nie|ohne|kein(?:e|en|em|er|es)?)\b|n['’]t\b)/i;

// The gloss belongs to the selected span, not just its head noun or verb.
// Keep inflections and full dictionary phrases (e.g. "relax one's vigilance").
// A shortened headword can lose a negation or even the object of the verb.
export function scopedHeadword<
  T extends { lemma: string; partOfSpeech: string },
>(word: T, form: string, gloss?: string) {
  const text = form.trim();
  if (text === word.lemma || !text || text.length > 140) return word;
  const count = (value: string) => value.trim().split(/\s+/u).length;
  const polarityChanged = negative.test(text) !== negative.test(word.lemma);
  if (
    !polarityChanged &&
    (count(text) === 1 || count(text) === count(word.lemma))
  )
    return word;

  // Notes about a shortened or negated lemma can describe a different
  // expression. A corrected draft retains only its aligned gloss.
  return {
    ...word,
    lemma: text,
    partOfSpeech: "phrase" as const,
    ...(gloss ? { explanation: gloss, grammar: undefined } : {}),
  };
}

export type PairConflict =
  "meaning-conflict" | "span-mismatch" | "grammar-conflict";

// Check the proposed span before ranking it. A correct dictionary sense
// cannot make up for removing the host sentence's grammatical structure.
function removesChineseFrame(before: string, anchor: string) {
  // A noun *inside* 把…交给 is fine. Removing the construction leaves the
  // recipient stranded. Avoid treating e.g. 把握 or 被动语态 as particles.
  return (
    /^(?:把|将).+(?:给|交由|为|成|到|向|在|于)(?:了|过|着)?$/u.test(anchor) ||
    /^被(?!动|子|告).+(?:了|过|着|为|成|到|给)$/u.test(anchor) ||
    /^给.+(?:发送|提供|分配|交付|带来)(?:了|过)?$/u.test(anchor) ||
    // Leave 在…中 and the predicate outside the term. The place itself is fine.
    (/在\s*$/u.test(before) &&
      /.+(?:中|内|上)(?:使用|采用|运行|执行|进行|创建|处理)/u.test(anchor)) ||
    /^(?:(?:很|非常|更|太)?容易|难以|很难).+/u.test(anchor) ||
    /^(?:很|非常|挺)\p{Script=Han}$/u.test(anchor)
  );
}

function breaksEnglishArticle(before: string, form: string) {
  const article = /\b(an?)\s+$/i.exec(before)?.[1].toLowerCase();
  // Check ordinary German nouns only. Initialisms, mixed-case names and
  // loanwords with uncertain onset are not reliably classified by spelling.
  const noun = /^[A-ZÄÖÜ][a-zäöüß]+(?=\s|$)/u.exec(form)?.[0];
  if (!article || !noun || /^(?:User|Usecase|Unit$|One)/.test(noun))
    return false;
  return article === "a"
    ? /^[AEIOUÄÖÜ]/.test(noun)
    : /^[BCDFGKLMNPRSTVWZ]/.test(noun);
}

// Only a matching finite verb and a clause-final particle are evidence.
// Do not reject nouns between the two or an unrelated "bevor" clause.
const separableVerbs = [
  [/^(?:steht|stehen|stand|standen)$/, /^(?:bevor|an)$/],
  [/^(?:fällt|fallen|fiel|fielen)$/, /^aus$/],
  [/^(?:findet|finden|fand|fanden)$/, /^statt$/],
  [/^(?:nimmt|nehmen|nahm|nahmen)$/, /^teil$/],
] as const;

function breaksSeparableVerb(sentence: string, form: string) {
  // German nouns such as "Stand" are distinct from the verb "stand".
  if (form !== form.toLowerCase()) return false;
  return separableVerbs.some(([verb, particle]) => {
    if (!verb.test(form) && !particle.test(form)) return false;
    return sentence.split(/[.,;:!?]/u).some((part) => {
      const words = part.trim().split(/\s+/);
      const last = words.pop()!;
      return (
        particle.test(last) &&
        words.some(
          (word) => verb.test(word) && (form === last || form === word),
        )
      );
    });
  });
}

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
  if (zh && removesChineseFrame(before, c.anchor)) return "grammar-conflict";
  if (policy.sourceLanguage === "de") {
    if (!zh && breaksEnglishArticle(before, c.text)) return "grammar-conflict";
    if (breaksSeparableVerb(sentence, c.text)) return "grammar-conflict";
  }

  // Entire questions and subordinate clauses carry sentence structure.
  // A long technical noun phrase is still eligible regardless of word count.
  if (
    zh &&
    /^(?:what|whether|how|why|which|ob|wie|warum|welche[rsnm]?)\s/i.test(
      c.text,
    ) &&
    /(?:是否|哪些|哪个|什么|如何|为什么|怎么)/u.test(c.anchor)
  )
    return "span-mismatch";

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
  const meanings = policy.knownMeanings?.(c.text) ?? [];
  const anchor = c.anchor.toLowerCase();
  const exactSense = meanings.some((m) => m.toLowerCase() === anchor);
  const sourceNeg = negative.test(c.text);
  // A predicate may follow its object in Chinese. Replacing the whole
  // predicate with an affirmative source phrase would erase the negation
  // (e.g. "safe to ship" for "发布仍不安全"). A dictionary sense may
  // contain such a character lexically ("uncertainty" → "不确定性").
  const targetNeg = zh
    ? /^(?:没有|并不|并未|无法|不得|不能|未能)/u.test(c.anchor) ||
      (negative.test(sentence) &&
        (!exactSense || sourceNeg) &&
        /[不没未]|^(?:无|非)|无法/u.test(c.anchor))
    : negative.test(c.anchor);
  if (sourceNeg !== targetNeg) return "grammar-conflict";
  const condition = /^(?:if|unless|wenn|falls|sofern)\s/i;
  if (
    condition.test(c.text) !==
    (zh ? /^(?:如果|除非|倘若)/u : condition).test(c.anchor)
  )
    return "grammar-conflict";
  // Even a matched condition should leave the full if-clause readable.
  if (
    zh &&
    condition.test(c.text) &&
    c.anchor === target.split(/[，,]/u, 1)[0].trim()
  )
    return "span-mismatch";
  const numbers = (value: string) => value.match(/\d+/g)?.join(",") ?? "";
  if (numbers(c.text) !== numbers(c.anchor)) return "grammar-conflict";
  if (
    policy.sourceLanguage === "en" &&
    /^to\s+\w+\s+(?:a|an|the)\s/i.test(c.text)
  )
    return "span-mismatch";
  // A multi-sentence paragraph can have prose left even when the entire
  // first sentence has been replaced by a single "word card".
  const bare = (s: string) =>
    s
      .trim()
      .replace(/[.!?。！？]+$/u, "")
      .trim();
  // The opposite mismatch matters too: a fragment must not swallow a
  // complete translated sentence just because another sentence stays intact.
  if (c.anchor === bare(target) && c.text !== bare(sentence))
    return "span-mismatch";
  if (
    c.text.includes(" ") &&
    c.text === bare(sentence) &&
    (c.anchor !== bare(target) || /[.!?]$/u.test(sentence.trim()))
  )
    return "span-mismatch";

  if (exactSense) return;
  // Suitability alone does not express a safety guarantee. Do not require
  // a particular dictionary translation (e.g. shipping goods vs software).
  if (
    zh &&
    /\b(?:safe|safely|sicher)\b/i.test(c.text) &&
    /^(?:适宜|适合|宜|合适)/u.test(c.anchor) &&
    !/(?:安全|放心|稳妥|平安|风险)/u.test(c.anchor)
  )
    return "meaning-conflict";
  // A different, explicit dictionary sense already present in this sentence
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

  if (
    policy.sourceLanguage === "en" &&
    c.text.split(/\s+/).length > 5 &&
    /\s(?:which|who|whose|where)\s/i.test(c.text)
  )
    return "span-mismatch";
}
