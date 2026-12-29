import { proseBudget, wordCount } from "./learning-density";
import {
  checkPair,
  containsAlignedWord,
  scopedHeadword,
  uniqueStart,
  type PairConflict,
} from "./term-alignment";
import { z } from "zod";
import { markdownPassages, type SourceBlock } from "./markdown";
import { isParagraphRefusal } from "./model-refusal";
import {
  generationSchema,
  termSchema,
  type Generation,
  type Segment,
  type Settings,
} from "./schemas";
import { citationSources, sentenceParts } from "./translation-source";

type Retention = Settings["retention"];

type Rejection =
  | "fields"
  | "sentence"
  | "example"
  | "expression"
  | "language"
  | "source-match"
  | "anchor-match"
  | "anchor-sentence"
  | PairConflict
  | "already-retained"
  | "selection";

export type DraftPolicy = {
  /** Optional local ranking. Only aligned expressions are eligible. */
  prefer?: (form: string, meaning: string, lemma?: string) => boolean;
  preferredCandidates?: (
    input: DraftInput,
    translation: string,
    proposed: unknown[],
  ) => unknown[];
  /** Optional, local suggestions for a paragraph with no usable model card. */
  fallbackCandidates?: (
    input: DraftInput,
    translation: string,
    rejected: unknown[],
  ) => unknown[];
  onCandidateRejected?: (blockId: string, reason: Rejection) => void;
  sourceLanguage: "en" | "de";
  targetLanguage: "zh-CN" | "en";
  knownMeanings?: (form: string) => readonly string[];
  /** Enables compact replies only for clients with a local vocabulary. */
  localWord?: (
    form: string,
    pos: Candidate["partOfSpeech"],
  ) => Pick<Candidate, "lemma" | "category">;
  keepExpression: (form: string, sentence: string) => boolean;
  checkTranslation?: (
    translation: string,
    input: DraftInput,
    candidates: unknown[],
  ) => void;
};

const candidateSchema = z.object({
  text: z.string().trim().min(1).max(100),
  anchor: z.string().trim().min(2).max(48),
  grammar: termSchema.shape.grammar.optional(),
  sentence: z.string().trim().max(100).default(""),
  lemma: termSchema.shape.lemma,
  partOfSpeech: termSchema.shape.partOfSpeech,
  category: termSchema.shape.category,
  explanation: termSchema.shape.explanation,
  exampleTranslation: termSchema.shape.exampleTranslation
    .or(z.literal(""))
    .default(""),
});
const compactSchema = candidateSchema
  .pick({ text: true, anchor: true })
  .extend({
    sentence: z.string().trim().min(1).max(100),
    pos: termSchema.shape.partOfSpeech,
  });
const draftSchema = (source: DraftPolicy["sourceLanguage"]) =>
  z.object({
    title: generationSchema.shape.title,
    paragraphs: z
      .array(
        z.preprocess(
          (row) =>
            source === "en" &&
            row &&
            typeof row === "object" &&
            "chinese" in row
              ? { ...row, translation: row.chinese }
              : row,
          z.object({
            id: z.string(),
            translation: z.string().max(50000),
            translationStatus: z.enum(["translated", "refused"]).optional(),
            // A bad suggestion cannot invalidate a usable translation.
            candidates: z.array(z.unknown()).max(100).catch([]),
          }),
        ),
      )
      .min(1)
      .max(500),
  });
const schemas = { en: draftSchema("en"), de: draftSchema("de") };
export type Candidate = z.infer<typeof candidateSchema>;
export type LearningDraft = z.infer<ReturnType<typeof draftSchema>>;
type Draft = LearningDraft["paragraphs"][number];

const marker = /⟦PROTECTED_\d+_\d+⟧/g;
export function draftInputs(
  blocks: SourceBlock[],
  retention: Retention,
  source: DraftPolicy["sourceLanguage"],
) {
  return citationSources(blocks, source).map(({ block, sentences }) => {
    const protectedTokens = Object.keys(block.protected);
    const prose = sentences.map((s) => s.text).join(" ");
    const learningDensity = proseBudget(prose, retention, block.wordOffset);
    return {
      id: block.id,
      kind: block.kind,
      text: block.masked,
      sentences,
      ...(protectedTokens.length ? { protectedTokens } : {}),
      learningDensity,
    };
  });
}
export type DraftInput = ReturnType<typeof draftInputs>[number];
type Span = { start: number; end: number };
type Aligned = Candidate & Span & { source: Span; score: number };
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
type TargetPart = { index: number; segment: string };

function targetParts(
  base: string,
  policy: DraftPolicy,
  kind: string,
): TargetPart[] {
  const segmenter = new Intl.Segmenter(policy.targetLanguage, {
    granularity: "sentence",
  });
  // Intl counts "1. " as its own sentence. Segment the contents of each
  // item and retain the original UTF-16 offsets for the Chinese anchors.
  if (kind === "list" || kind === "blockquote")
    return markdownPassages(base).flatMap(({ start, end }) =>
      Array.from(
        sentenceParts(base.slice(start, end), segmenter),
        ({ index, segment }) => ({
          index: start + index,
          segment,
        }),
      ),
    );
  return Array.from(sentenceParts(base, segmenter));
}

// A repeated term can be placed only if it occurs once in each corresponding
// sentence, and its complete example identifies the exact translated sentence.
function anchorStart(
  base: string,
  c: Candidate,
  input: DraftInput,
  chinese: boolean,
  targets: TargetPart[],
) {
  const start = uniqueStart(base, c.anchor, chinese);
  if (
    start >= 0 ||
    input.protectedTokens ||
    input.sentences.length < 2 ||
    base.indexOf(c.anchor) === base.lastIndexOf(c.anchor)
  )
    return start;
  if (targets.length !== input.sentences.length) return -1;
  let position = -1;
  for (const [i, source] of input.sentences.entries()) {
    const { segment, index } = targets[i];
    if (!source.text.includes(c.text) && !segment.includes(c.anchor)) continue;
    const offset = uniqueStart(segment, c.anchor, chinese);
    if (offset < 0 || uniqueStart(source.text, c.text) < 0) return -1;
    if (
      source.id === c.sentence &&
      segment.trim() === c.exampleTranslation.trim()
    )
      position = index + offset;
  }
  return position;
}

// A unique match can still belong to a different sentence.
// Keep offsets in the original draft, including markup and protected tokens.
function targetSentence(
  base: string,
  c: Candidate,
  input: DraftInput,
  chinese: boolean,
  start: number,
  target: TargetPart[],
) {
  const end = start + c.anchor.length;
  if (input.sentences.length === 1) return base;
  const at = input.sentences.findIndex((s) => s.id === c.sentence);
  const part = target[at];
  if (!part || start < part.index || end > part.index + part.segment.length)
    return;
  if (uniqueStart(c.exampleTranslation, c.anchor, chinese) < 0) return;
  if (
    input.sentences.length !== target.length &&
    part.segment.trim() !== c.exampleTranslation.trim()
  ) {
    // A longer paragraph can collapse later sentences into one, while
    // the first sentence still has a unique, unambiguous pair at the start.
    if (
      at !== 0 ||
      target.length < 2 ||
      !c.exampleTranslation.trim().startsWith(part.segment.trim()) ||
      uniqueStart(input.sentences.map((s) => s.text).join(" "), c.text) < 0 ||
      uniqueStart(base, c.anchor, chinese) < 0
    )
      return;
  }
  return part.segment;
}

// Never select one of several possible positions by guessing. Source coordinates
// stay inside the cited sentence. Target coordinates stay in the masked draft.
function align(
  value: unknown,
  base: string,
  input: DraftInput,
  policy: DraftPolicy,
  report?: DraftPolicy["onCandidateRejected"],
  targets = targetParts(base, policy, input.kind),
): Aligned | undefined {
  function reject(reason: Rejection) {
    report?.(input.id, reason);
    return undefined;
  }
  const localWord =
    value && typeof value === "object" && "pos" in value
      ? policy.localWord
      : undefined;
  let c: Candidate;
  if (localWord) {
    const parsed = compactSchema.safeParse(value);
    if (!parsed.success) return reject("fields");
    const { sentence, text, anchor, pos } = parsed.data;
    c = {
      sentence,
      text,
      anchor,
      partOfSpeech: pos,
      ...localWord(text, pos),
      // The card already shows the aligned gloss. It hides a duplicate
      // explanation instead of introducing a second unverified definition.
      explanation: anchor,
      exampleTranslation: "",
    };
  } else {
    const parsed = candidateSchema.safeParse(value);
    if (!parsed.success) return reject("fields");
    c = parsed.data;
  }
  // Only an absent reference can use the sole local sentence. An explicit
  // unknown or cross-block ID must never fall back to another sentence.
  const sourceIndex =
    !c.sentence && input.sentences.length === 1
      ? 0
      : input.sentences.findIndex((s) => s.id === c.sentence);
  const sentence = input.sentences[sourceIndex]?.text;
  if (!sentence || sentence.length > 1200) return reject("sentence");
  if (localWord) {
    // The local example must come from the very sentence used for placement.
    // Never use the entire paragraph to paper over merged/split sentences.
    if (targets.length !== input.sentences.length)
      return reject("anchor-sentence");
    const example = targets[sourceIndex].segment.trim();
    if (
      !termSchema.shape.exampleTranslation.safeParse(example).success ||
      sentence.match(marker)?.some((token) => !example.includes(token))
    )
      return reject("example");
    c.exampleTranslation = example;
  } else if (!c.exampleTranslation) {
    // Legacy callers may omit the example for a single plain sentence only.
    if (
      input.kind !== "paragraph" ||
      input.protectedTokens ||
      input.sentences.length !== 1 ||
      sentence !== input.text ||
      !termSchema.shape.exampleTranslation.safeParse(base).success
    )
      return reject("example");
    c.exampleTranslation = base;
  }
  if (
    !wordCount(c.text) ||
    /[⟦⟧]/.test(c.text) ||
    !policy.keepExpression(c.text, sentence) ||
    /[⟦⟧]/.test(c.exampleTranslation.replace(marker, "")) ||
    c.exampleTranslation.match(marker)?.some((t) => !sentence.includes(t)) ||
    /[⟦⟧]/.test(
      c.lemma + c.explanation + Object.values(c.grammar ?? {}).join(""),
    )
  )
    return reject("expression");
  if (policy.sourceLanguage === "en") {
    if (
      !/^[A-Za-z][A-Za-z0-9'’‐‑+ -]*$/.test(c.text) ||
      /^(a|an|the|of|to|is|it|in|by|on|and|for|or|with|from|as|at|be|are|has|was)$/i.test(
        c.text,
      )
    )
      return reject("expression");
  } else if (
    !/^[\p{Script=Latin}][\p{Script=Latin}\p{M}0-9'’‐‑ -]*$/u.test(c.text)
  )
    return reject("expression");
  if (policy.targetLanguage === "zh-CN") {
    if (
      !/^[\p{Script=Han}A-Za-z0-9· -]+$/u.test(c.anchor) ||
      !/\p{Script=Han}/u.test(c.anchor) ||
      !/\p{Script=Han}/u.test(c.exampleTranslation) ||
      (policy.sourceLanguage === "de" && !/\p{Script=Han}/u.test(c.explanation))
    )
      return reject("language");
  } else if (
    !/^[A-Za-z][A-Za-z0-9'’‐‑ -]*$/.test(c.anchor) ||
    !/[A-Za-z]/.test(c.exampleTranslation) ||
    !/[A-Za-z]/.test(c.explanation) ||
    /\p{Script=Han}/u.test(
      c.exampleTranslation + c.explanation + (c.grammar?.note ?? ""),
    )
  )
    return reject("language");
  const sourceStart = uniqueStart(sentence, c.text);
  const chinese = policy.targetLanguage === "zh-CN";
  const start = anchorStart(base, c, input, chinese, targets);
  if (sourceStart < 0) return reject("source-match");
  if (start < 0) return reject("anchor-match");
  const target = targetSentence(base, c, input, chinese, start, targets);
  if (!target) return reject("anchor-sentence");
  const conflict = checkPair(sentence, target, base.slice(0, start), c, policy);
  if (conflict) return reject(conflict);
  const end = start + c.anchor.length;
  // The target may be Latin too. Never replace "data" in "database",
  // identifiers, compound fragments or text inside a protected token.
  const before = base.slice(0, start);
  const after = base.slice(end);
  if (
    before.lastIndexOf("⟦") > before.lastIndexOf("⟧") ||
    !hasProse(before + after, policy)
  )
    return reject("anchor-match");
  return {
    ...scopedHeadword(c, c.text, c.anchor),
    sentence,
    start,
    end,
    source: { start: sourceStart, end: sourceStart + c.text.length },
    score:
      (c.category === "technical" ? 4 : 0) + Math.min(wordCount(c.text), 3),
  };
}

// Even a draft can contain "term（中文）" or "term 中文". Only collapse
// exact, source-verified pairs. Neither arbitrary Latin text nor markup is
// stripped. The original anchor is kept, including when it misses the budget.
function removeEchoes(draft: Draft, input: DraftInput, policy: DraftPolicy) {
  let base = draft.translation;
  // A fully translated Chinese paragraph has no source form to remove.
  if (!/\p{Script=Latin}/u.test(base.replace(marker, ""))) return base;
  for (const value of draft.candidates) {
    const item = align(value, base, input, policy);
    if (!item || !base.includes(item.text)) continue;
    const { text, anchor, start, end } = item;
    const pairs = [
      text + "（" + anchor + "）",
      text + "(" + anchor + ")",
      text + " " + anchor,
      anchor + "（" + text + "）",
      anchor + "(" + text + ")",
    ];
    for (const pair of pairs) {
      const left = start - pair.indexOf(anchor);
      const right = left + pair.length;
      if (
        left < 0 ||
        right < end ||
        base.slice(left, right) !== pair ||
        (left < start && /[A-Za-z0-9_-]/.test(base[left - 1] ?? ""))
      )
        continue;
      base = base.slice(0, left) + anchor + base.slice(right);
      break;
    }
  }
  return base;
}

function select(
  draft: Draft,
  input: DraftInput,
  remaining: number,
  policy: DraftPolicy,
) {
  const chosen: Aligned[] = [];
  const budget = Math.min(remaining, input.learningDensity.target);
  if (!budget || !draft.candidates.length) return chosen;
  const targets = targetParts(draft.translation, policy, input.kind);
  const preferred = new Set<Aligned>();
  const candidates = draft.candidates.flatMap((value) => {
    const item = align(
      value,
      draft.translation,
      input,
      policy,
      policy.onCandidateRejected,
      targets,
    );
    if (!item) return [];
    if (!draft.translation.includes(item.text)) return [item];
    policy.onCandidateRejected?.(input.id, "already-retained");
    return [];
  });
  if (policy.prefer) {
    for (const item of candidates) {
      if (
        policy.prefer(item.text, item.anchor, item.lemma) &&
        !candidates.some(
          (other) =>
            other.sentence === item.sentence &&
            containsAlignedWord(other.source, other, item.source, item),
        )
      )
        preferred.add(item);
    }
  }
  candidates.sort(
    (a, b) =>
      Number(preferred.has(b)) - Number(preferred.has(a)) ||
      b.score - a.score ||
      b.anchor.length - a.anchor.length ||
      a.start - b.start,
  );
  const available = (c: Aligned) =>
    !chosen.some(
      (other) =>
        overlaps(c, other) ||
        (c.sentence === other.sentence && overlaps(c.source, other.source)) ||
        c.lemma.toLowerCase() === other.lemma.toLowerCase(),
    );
  // Spread terms over the actual reading order. Fill empty windows only from
  // other verified candidates, without padding with elementary words.
  const width = draft.translation.length / budget;
  for (let i = 0; i < budget; i++) {
    const pick = candidates.find(
      (c) => Math.floor(c.start / width) === i && available(c),
    );
    if (pick) chosen.push(pick);
  }
  for (const candidate of candidates) {
    if (chosen.length >= budget) break;
    if (available(candidate)) chosen.push(candidate);
  }
  if (policy.onCandidateRejected)
    for (let i = chosen.length; i < candidates.length; i++)
      policy.onCandidateRejected(input.id, "selection");
  return chosen.sort((a, b) => a.start - b.start);
}

function hasProse(text: string, policy: DraftPolicy) {
  return policy.targetLanguage === "en"
    ? /[A-Za-z]{2}/.test(text.replace(marker, " "))
    : /\p{Script=Han}/u.test(text);
}

export function assembleDraft(
  draft: Draft,
  input: DraftInput,
  terms: Generation["terms"],
  policy: DraftPolicy,
): Generation["paragraphs"][number] {
  const { id } = draft;
  const translation =
    policy.targetLanguage === "zh-CN"
      ? removeEchoes(draft, input, policy)
      : draft.translation;
  const base = {
    id,
    translationStatus: draft.translationStatus,
    segments: [{ type: "text" as const, text: translation }],
  };
  if (isParagraphRefusal(base, input.text))
    return { ...base, translationStatus: "refused" };
  if (!translation.trim()) throw new Error("模型没有返回译文底稿");
  policy.checkTranslation?.(translation, input, draft.candidates);
  const remaining = 100 - terms.length;
  // Local suggestions must not affect normalization or validation of the
  // provider response. They go through the same alignment and density gates.
  const extras =
    remaining && input.learningDensity.target
      ? policy.preferredCandidates?.(input, translation, draft.candidates)
      : undefined;
  let selected = select(
    {
      ...draft,
      translation,
      candidates: extras?.length
        ? [...draft.candidates, ...extras]
        : draft.candidates,
    },
    input,
    remaining,
    policy,
  );
  if (
    !selected.length &&
    remaining &&
    input.learningDensity.target &&
    policy.fallbackCandidates
  ) {
    const candidates = policy.fallbackCandidates(
      input,
      translation,
      draft.candidates,
    );
    if (candidates.length)
      selected = select(
        { ...draft, translation, candidates },
        input,
        remaining,
        {
          ...policy,
          onCandidateRejected: undefined,
        },
      );
  }
  const segments: Segment[] = [];
  const cards: Generation["terms"] = [];
  let cursor = 0;
  for (const item of selected) {
    if (cursor < item.start)
      segments.push({
        type: "text",
        text: translation.slice(cursor, item.start),
      });
    const termId = policy.sourceLanguage + "_" + (terms.length + cards.length);
    segments.push({
      type: "term",
      termId,
      text: item.text,
      meaning: item.anchor,
      sentence: item.sentence,
    });
    cards.push(
      termSchema.parse({
        id: termId,
        lemma: item.lemma,
        meaning: item.anchor,
        category: item.category,
        partOfSpeech: item.partOfSpeech,
        grammar: { ...item.grammar, currentForm: item.text },
        explanation: item.explanation,
        example: item.sentence,
        exampleTranslation: item.exampleTranslation,
      }),
    );
    cursor = item.end;
  }
  if (cursor < translation.length)
    segments.push({ type: "text", text: translation.slice(cursor) });
  if (!segments.some((s) => s.type === "text" && hasProse(s.text, policy)))
    return base;
  terms.push(...cards);
  return { id, segments };
}

/** Only the wire format of the original English clients uses "chinese". */
export function parseLearningDraft(
  value: unknown,
  inputs: DraftInput[],
  policy: DraftPolicy,
): Generation {
  return assembleLearningDraft(
    readLearningDraft(value, policy.sourceLanguage),
    inputs,
    policy,
  );
}

// Keep provider field names at the parser boundary. A repair can replace a
// subset of normalized rows before rebuilding the shared budget and term IDs.
export function readLearningDraft(
  value: unknown,
  source: DraftPolicy["sourceLanguage"],
): LearningDraft {
  return schemas[source].parse(value);
}

export function assembleLearningDraft(
  draft: LearningDraft,
  inputs: DraftInput[],
  policy: DraftPolicy,
): Generation {
  if (
    draft.paragraphs.length !== inputs.length ||
    draft.paragraphs.some((p, i) => p.id !== inputs[i].id)
  )
    throw new Error("模型返回的段落顺序或 ID 与原文不符");
  const terms: Generation["terms"] = [];
  const paragraphs = draft.paragraphs.map((p, i) =>
    assembleDraft(p, inputs[i], terms, policy),
  );
  return generationSchema.parse({ title: draft.title, terms, paragraphs });
}

export function isLearningDraft(
  value: unknown,
  source: DraftPolicy["sourceLanguage"],
) {
  const field = source === "en" ? "chinese" : "translation";
  return (
    !!value &&
    typeof value === "object" &&
    "paragraphs" in value &&
    Array.isArray(value.paragraphs) &&
    value.paragraphs.some(
      (p: unknown) => p && typeof p === "object" && field in p,
    )
  );
}
