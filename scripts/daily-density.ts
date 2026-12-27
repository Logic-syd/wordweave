import { dailyRetentionPolicy } from "../src/lib/daily-retention";
import type { Generation } from "../src/lib/schemas";
import { parseSource } from "../src/lib/markdown";
import {
  learningEnglishWords,
  learningParagraphWords,
  validateDailyLearningVersion,
} from "../src/lib/daily-publication";
import type { Revision } from "./daily-revision";
import { englishParentheticals } from "./daily-overlap";

// Keep a small allowance for finishing a phrase. An oversized medium repair
// also raises the whole next level's floor by 30%.
export function growthCeiling(current: number, limits: Revision) {
  const gap = limits.minimum - current;
  return Math.min(
    limits.maximum ?? Infinity,
    limits.minimum + Math.max(7, Math.ceil(gap * 0.2)),
  );
}

type Row = Generation["paragraphs"][number];
const render = (row: Row) => row.segments.map((s) => s.text).join("");
const cards = (row: Row) =>
  JSON.stringify(row.segments.filter((s) => s.type === "term"));
const numbers = (s: string) =>
  JSON.stringify(s.match(/\d+(?:[.,]\d+)*[%％]?/g) ?? []);

function frequencies(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}
function vocabulary(text: string) {
  return frequencies(text.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []);
}
function detachedEnglish(text: string) {
  return frequencies([
    ...englishParentheticals(text),
    ...text
      .split(/[。！？!?；;\n]/u)
      .map((s) => s.trim())
      .filter((s) => /[A-Za-z]/.test(s) && !/\p{Script=Han}/u.test(s)),
  ]);
}

// An editor may only substitute inline prose on a pure expansion. Never
// delete a suspected duplicate from arbitrary text. Keep the entire prior
// paragraph when the editor only added English or changed a card/number.
function usableGrowth(before: Row, after: Row) {
  const old = render(before);
  const next = render(after);
  if (cards(before) !== cards(after) || numbers(old) !== numbers(next))
    return false;
  // Extending "width" into "the actual width and height" in the same slot
  // is a valid substitution even when the Chinese around it stays identical.
  const frame = (s: string) =>
    s
      .replace(/[a-z]+(?:[ '’-]+[a-z]+)*/gi, "@")
      .replace(/[^\p{Script=Han}@]/gu, "");
  const left = frame(old),
    right = frame(next);
  if (left.replaceAll("@", "") === right.replaceAll("@", "") && left !== right)
    return false;
  const existing = detachedEnglish(old);
  for (const [part, n] of detachedEnglish(next))
    if (n > (existing.get(part) ?? 0)) return false;
  // A pure word-count edit may retain an existing abbreviation. New English
  // must be available in this paragraph, including its occurrence count.
  const source = vocabulary(before.original ?? "");
  const prior = vocabulary(old);
  for (const [word, n] of vocabulary(next)) {
    if (n > Math.max(source.get(word) ?? 0, prior.get(word) ?? 0)) return false;
  }
  return true;
}

/** At most eight scoped proposals. Select complete rows with the smallest
 * sufficient increase, then fewest changed paragraphs. Only a new response
 * takes this path. No new request, checkpoint or approval is created here. */
export function selectDensityGrowth(
  sourceText: string,
  draft: Generation,
  merged: Generation,
  limits: Revision,
  current: number,
) {
  const maximum = growthCeiling(current, limits);
  const rows = merged.paragraphs.flatMap((p, index) => {
    const old = draft.paragraphs[index];
    const gain = learningParagraphWords(p) - learningParagraphWords(old);
    return gain > 0 && usableGrowth(old, p) ? [{ index, gain }] : [];
  });
  if (rows.length > 8) throw new Error("Unexpected density expansion scope.");
  let best: number[] | undefined;
  let target = maximum;
  for (let mask = 1; mask < 1 << rows.length; mask++) {
    const choice = rows.filter((_, n) => mask & (1 << n));
    const count = choice.reduce((total, row) => total + row.gain, current);
    if (count < limits.minimum || count > target) continue;
    if (count === target && best && best.length <= choice.length) continue;
    best = choice.map((row) => row.index);
    target = count;
  }
  if (!best) {
    throw new Error(
      `No valid inline expansion to ${limits.minimum}–${maximum} English words from ${current}. Replace corresponding Chinese text with short source phrases. Do not append English, add parenthetical clauses or change numbers and word cards.`,
    );
  }
  const selected = new Set(best);
  const content = {
    ...draft,
    paragraphs: draft.paragraphs.map((p, i) =>
      selected.has(i) ? merged.paragraphs[i] : p,
    ),
  };
  if (validateDailyLearningVersion(content, sourceText) !== target)
    throw new Error("Density expansion failed its whole-article word count.");
  return content;
}

// Narrow residual correction for the 106/108/115-word low failures. Replace
// a whole noun card with its existing plain Chinese gloss. Never strip prose,
// move a citation, infer a meaning, touch protected paragraphs or edit other
// levels. A proposed change is still subject to the final independent review.
export function localDensityCut(
  sourceText: string,
  draft: Generation,
  limits: Revision,
  scope?: ReadonlySet<string>,
) {
  if (!limits.densityOnly || limits.maximum === undefined) return;
  const count = learningEnglishWords(draft, sourceText);
  if (count <= limits.maximum) return;
  const blocks = parseSource(sourceText);
  const terms = new Map(draft.terms.map((t) => [t.id, t]));
  const uses = new Map<string, number>();
  const candidates = draft.paragraphs.flatMap((p, i) => {
    const block = blocks[i];
    const allowed =
      block?.id === p.id &&
      block.kind === "paragraph" &&
      !Object.keys(block.protected).length &&
      (!scope || scope.has(p.id)) &&
      !limits.preserve?.includes(p.id);
    return p.segments.flatMap((s, j) => {
      if (s.type !== "term") return [];
      uses.set(s.termId, (uses.get(s.termId) ?? 0) + 1);
      if (!allowed) return [];
      const term = terms.get(s.termId);
      if (
        !term ||
        term.partOfSpeech !== "noun" ||
        s.meaning !== term.meaning ||
        !/^\p{Script=Han}{2,16}$/u.test(s.meaning) ||
        s.text.toLowerCase() !== term.lemma.toLowerCase() ||
        !/^[a-z]+(?: [a-z]+){0,5}$/.test(s.text) ||
        /\b(no|not|never|without|only|except|unless|if|may|might|must|can|will|could|should|would|cannot|all|at least|more|less|than|one|two|three)\b/i.test(
          s.text,
        ) ||
        /[A-Za-z0-9]\s*$/.test(p.segments[j - 1]?.text ?? "") ||
        /^\s*[A-Za-z0-9]/.test(p.segments[j + 1]?.text ?? "")
      )
        return [];
      return [
        {
          i,
          j,
          id: s.termId,
          words: s.text.split(" ").length,
          gloss: s.meaning,
        },
      ];
    });
  });
  const result = structuredClone(draft);
  let left = count;
  // Prefer repeated references and keep the last six distinct cards intact.
  candidates.sort(
    (a, b) => uses.get(b.id)! - uses.get(a.id)! || b.words - a.words,
  );
  for (const c of candidates) {
    if (left <= limits.maximum) break;
    if (left - c.words < limits.minimum) continue;
    const n = uses.get(c.id)!;
    if (n === 1 && uses.size <= dailyRetentionPolicy.minimumCards) continue;
    if (n === 1) uses.delete(c.id);
    else uses.set(c.id, n - 1);
    result.paragraphs[c.i].segments[c.j] = { type: "text", text: c.gloss };
    left -= c.words;
  }
  if (left > limits.maximum) return;
  result.terms = result.terms.filter((t) => uses.has(t.id));
  const actual = validateDailyLearningVersion(result, sourceText);
  if (actual >= limits.minimum && actual <= limits.maximum) return result;
}
