import type { Term } from "../src/lib/schemas";

// When Chinese renders an English noun head as a verb or a classifier,
// replacing only its object would teach an incomplete gloss and repeat
// the head in the sentence. Require evidence immediately outside the exact
// anchor. A missing dictionary synonym alone is not evidence of an error.
const heads = [
  { form: /^estimates?$/, cue: /估算|估计|测算|推算|预估|估值/ },
  { form: /^forecasts?$/, cue: /预报|预测|预估/ },
  { form: /^measurements?$/, cue: /测量|测定|量测/ },
  { form: /^assessments?$/, cue: /评估|评价|测评/ },
  {
    form: /^(?:kinds?|types?|species)$/,
    cue: /种类|类别|类型|物种|品种/,
    classifier: true,
  },
].map(({ form, cue, classifier }) => ({
  classifier,
  form,
  present: cue,
  before: new RegExp(`(?:${cue.source})(?:了|出|的)?$`),
  after: new RegExp(`^的?(?:${cue.source})`),
}));

type Gloss = Pick<Term, "grammar" | "meaning" | "exampleTranslation">;

export function hasCompleteGloss(term: Gloss) {
  const { meaning, exampleTranslation } = term;
  const words = term.grammar.currentForm.trim().toLowerCase().split(/\s+/);
  if (words.length < 2) return true;
  // A nominal card must not replace a grouping action or creation verb
  // together with its classifier, even if the full Chinese sentence is sound.
  if (
    /^(?:按|依|根据).+(?:分类|分组|排序|划分|归类|汇总)$/.test(meaning) ||
    /^(?:[专增另新开]?设[立置]?|建立|创建|开辟|添加)了?一[个项段份条种处章]/.test(
      meaning,
    )
  )
    return false;
  const last = words[words.length - 1];
  const rule = heads.find(({ form }) => form.test(last));
  if (!rule || rule.present.test(meaning)) return true;

  const start = exampleTranslation.indexOf(meaning);
  if (start < 0 || start !== exampleTranslation.lastIndexOf(meaning))
    return true;
  const left = exampleTranslation.slice(0, start).trimEnd();
  const right = exampleTranslation.slice(start + meaning.length).trimStart();
  if (rule.classifier) {
    // A numeric classifier can carry "species" outside the anchor. Do not
    // confuse the verb in 种植 or a complete compound such as 外来种 with it.
    if (
      meaning.endsWith("种") ||
      (last !== "species" && /[类型]$/.test(meaning))
    )
      return true;
    if (
      /[0-9０-９〇零一二两三四五六七八九十百千万亿几多余数]\s*[种类]$/.test(
        left,
      )
    )
      return false;
  }
  return !rule.before.test(left) && !rule.after.test(right);
}

// Verified noun senses missing from the shared lexicon. Correct only its
// unchanged surface-form fallback, never infer a lemma by stripping "s".
const pluralNouns = [
  ["models", "模型", "model"],
  ["rodents", "啮齿动物", "rodent"],
  ["populations", "种群数量", "population"],
  ["polyfills", "兼容性补丁", "polyfill"],
  ["biofuels", "生物燃料", "biofuel"],
  ["markets", "市场", "market"],
  ["co-products", "联产品", "co-product"],
  ["takeaways", "要点", "takeaway"],
  ["bugs", "缺陷", "bug"],
  ["maintainers", "维护者", "maintainer"],
  ["decisions", "决策", "decision"],
  ["processes", "流程", "process"],
  ["riverbeds", "河床", "riverbed"],
  ["lentils", "小扁豆", "lentil"],
  ["draws", "吸引力", "draw"],
  ["issues", "问题", "issue"],
  ["typos", "拼写错误", "typo"],
] as const;

export function restoreNounLemma(term: Term): Term {
  const form = term.grammar.currentForm;
  if (
    term.partOfSpeech !== "noun" ||
    term.lemma !== form ||
    /^[A-Z]{2}/.test(form)
  )
    return term;
  const match = pluralNouns.find(
    ([plural, gloss]) =>
      plural === form.toLowerCase() && gloss === term.meaning,
  );
  return match ? { ...term, lemma: match[2] } : term;
}
