// SYNTHETIC ONLY. No article text, completion ID or generated fingerprint
// here is evidence from the Dec 26 incident.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assembleTranslatedChunks } from "../../src/lib/generation-engine";
import { chunkBlocks, parseSource } from "../../src/lib/markdown";
import { generationSchema, type Generation } from "../../src/lib/schemas";
import {
  type Level,
  type Review,
  type Versions,
} from "../../scripts/daily-candidate";
import { type Slot } from "../../scripts/daily-checkpoints";
import { dailyVersionsFingerprint } from "../../scripts/daily-editorial";
import { receiptFor, sha256, type Journal } from "../../scripts/daily-journal";
import { compactDailyIds } from "../../scripts/daily-translation";

export const date = "2026-12-26";
export const eight = [
  "p0008",
  "p0016",
  "p0021",
  "p0024",
  "p0026",
  "p0031",
  "p0032",
  "p0033",
];
export const cardIssue = "medium p0023 “viewport size” 的释义缺少尺寸";
export const proseIssue =
  "high " + eight.join("、") + " 在完整中文后重复英文分句";
export const pass = {
  approved: true,
  fidelity: 4,
  naturalness: 5,
  learningValue: 4,
  issues: [],
};
export function reject(issue: string): Review {
  return {
    approved: false,
    fidelity: 4,
    naturalness: issue === proseIssue ? 2 : 4,
    learningValue: 3,
    issues: [issue],
  };
}

type SourceRow = { number: number; text: string };
function fixtureSource(slot: Slot, row?: SourceRow | SourceRow[]) {
  const rows = Array.isArray(row) ? row : row ? [row] : [];
  const attribution = {
    url:
      slot === "1"
        ? "https://web.dev/articles/synthetic-fixture"
        : "https://ourworldindata.org/synthetic-fixture",
    title: "Synthetic fixture " + slot,
    author: "Synthetic test",
    license: "CC BY 4.0" as const,
  };
  const markdown = Array.from(
    { length: 34 },
    (_, i) =>
      rows.find((r) => r.number === i + 1)?.text ??
      `Synthetic ${slot === "1" ? "display" : "payment"} example ${i + 1} shows how viewport size changes with a new screen. Careful teams check the actual width and height in different situations before they choose a design that works for readers.`,
  ).join("\n\n");
  return {
    attribution,
    markdown,
    sha256: sha256(JSON.stringify([attribution, markdown])),
  };
}

function translation(chunk: ReturnType<typeof parseSource>) {
  const terms = [];
  const paragraphs = [];
  for (const block of chunk) {
    const id = block.id;
    const marker =
      id === "p0023"
        ? "viewport size"
        : Number(id.slice(1)) <= 6
          ? "screen"
          : undefined;
    const segments = [];
    if (marker) {
      const meaning = marker === "screen" ? "屏幕" : "视口";
      terms.push({
        id,
        lemma: marker,
        meaning,
        partOfSpeech: "noun",
        grammar: {},
        explanation: "合成测试释义",
        example: "Check the " + marker + ".",
        exampleTranslation: "合成测试例句。",
      });
      segments.push({
        type: "term",
        termId: id,
        text: marker,
        meaning,
        sentence: block.original.split(". ")[0].replace(/\.?$/, "."),
      });
    }
    segments.push({
      type: "text",
      text: "的示例需要核对 width and height carefully，方便读者。",
    });
    paragraphs.push({
      id,
      original: block.original,
      translationStatus: "translated",
      segments,
    });
  }
  return generationSchema.parse({
    title: "合成测试，禁止发布",
    paragraphs,
    terms,
  });
}

function level(base: Generation, retention: Level) {
  const content = structuredClone(base);
  for (const p of content.paragraphs) {
    const segment = p.segments.at(-1)!;
    if (retention === "low") segment.text = "的示例需要核对 width，方便读者。";
    if (retention === "high")
      segment.text =
        "的示例需要核对 the actual width and height in different situations，方便读者。";
  }
  return content;
}

export function change(draft: Generation, index: number, label: string) {
  const copy = structuredClone(draft);
  copy.paragraphs[index].segments.at(-1)!.text += label;
  return copy;
}

export function syntheticFixture(
  root: string,
  techRow?: SourceRow | SourceRow[],
) {
  const work = join(root, "evidence"),
    output = join(root, "feed");
  mkdirSync(work);
  mkdirSync(join(output, "sources"), { recursive: true });
  const tech = fixtureSource("1", techRow),
    general = fixtureSource("2");
  const sourcePath = join(output, "sources", date + ".json");
  writeFileSync(
    join(output, "sources/index.json"),
    JSON.stringify({ firstDate: date }),
  );
  writeFileSync(sourcePath, JSON.stringify({ date, tech, general }));
  writeFileSync(
    join(output, "index.json"),
    JSON.stringify({ schemaVersion: 1, editions: [] }) + "\n",
  );
  const journal: Journal = {
    version: 1,
    attempts: 0,
    inputCharacters: 0,
    calls: [],
    checkpoints: {},
  };
  const saved = journal.checkpoints;
  function call(stage: string) {
    const id = journal.calls.length + 1;
    const record = {
      id: "synthetic-" + id,
      stage,
      model: stage.includes("review") ? "synthetic-review" : "synthetic-editor",
      completedAt: "2026-12-26T01:00:00.000Z",
      inputTokens: 1234,
      outputTokens: 567,
    };
    journal.calls.push(record);
    return record;
  }
  function article(slot: Slot) {
    const source = slot === "1" ? tech : general;
    const blocks = parseSource(source.markdown);
    const chunks = chunkBlocks(blocks, 3200);
    saved[slot + ".source"] = source;
    saved[slot + ".medium.chunk-size"] = 3200;
    const parts = chunks.map((chunk) => {
      const part = translation(chunk);
      // Deliberately compute historical keys independently of the recovery reader.
      saved[
        slot +
          ".medium.validated-v1-" +
          sha256(JSON.stringify(chunk)).slice(0, 16)
      ] = part;
      call(slot + ".medium");
      return compactDailyIds(part);
    });
    const base = generationSchema.parse(
      assembleTranslatedChunks(blocks, chunks, parts),
    );
    saved[slot + ".medium"] = base;
    const versions = {} as Versions;
    for (const retention of ["medium", "low", "high"] as const) {
      const stage = slot + "." + retention;
      if (retention !== "medium") saved[stage] = base;
      const content = level(base, retention);
      saved[stage + ".polish-v1"] = content;
      versions[retention] = {
        content,
        processing: receiptFor([call(stage + ".polish")]),
      };
    }
    const fingerprint = () =>
      dailyVersionsFingerprint(source.markdown, versions);
    function review(result: Review, version = 4) {
      const stage = slot + ".review-v" + version + "-" + fingerprint();
      saved[stage] = result;
      call(stage);
      return stage;
    }
    function revise(
      retention: Level,
      issue: string,
      content: Generation,
      version = 4,
    ) {
      const draft = versions[retention].content;
      const revision =
        version === 3
          ? {
              issues: [issue],
              minimum: 188,
              maximum: 605,
              densityOnly: true,
            }
          : {
              issues: [issue],
              minimum: 20,
              maximum: undefined,
              densityOnly: false,
            };
      const hash = sha256(
        JSON.stringify({
          sourceText: source.markdown,
          draft,
          revision,
          parent: version === 5 ? fingerprint() : undefined,
        }),
      ).slice(0, 20);
      const stage =
        slot + "." + retention + ".revision-v" + version + "-" + hash;
      saved[stage] = content;
      versions[retention] = { content, processing: receiptFor([call(stage)]) };
      return stage;
    }
    function failedDensityChain() {
      // Synthetic only: an exact review passes an under-separated triple.
      // A v3 high-density edit then invalidates it and earns a new rejection.
      const initial = versions.high.content;
      for (const p of initial.paragraphs)
        p.segments.at(-1)!.text =
          "的示例需要核对 the actual screen width and height，方便读者。";
      const issue = "high " + eight.join("、") + " 合成问题";
      review(reject(issue));
      const shortened = structuredClone(initial);
      for (const p of shortened.paragraphs)
        if (eight.includes(p.id))
          p.segments.at(-1)!.text = "示例需要核对 width。";
      revise("high", issue, shortened);
      review(pass);
      const expanded = structuredClone(shortened);
      for (const p of expanded.paragraphs)
        if (eight.includes(p.id))
          p.segments.at(-1)!.text =
            "团队会核对屏幕真实宽度和高度。Teams check the actual screen width and height.";
      revise(
        "high",
        "英文保留量需调整：low/medium/high 实际为 42/144/172，相邻档位至少增加 30%。超出本档目标时减少英文，不要抬高后续所有档位。",
        expanded,
        3,
      );
      review(reject(proseIssue));
      return fingerprint();
    }
    function failedChain() {
      if (slot === "2") return failedDensityChain();
      for (const [index, retention] of (["low", "medium"] as const).entries()) {
        const issue = retention + " p000" + (index + 1) + " 合成的上一轮问题";
        review(reject(issue));
        revise(
          retention,
          issue,
          change(versions[retention].content, index, "修订" + index + "。"),
        );
      }
      review(reject(cardIssue));
      return fingerprint();
    }
    return { source, versions, review, revise, failedChain, fingerprint };
  }
  function save(total = journal.calls.length) {
    if (total < journal.calls.length) throw Error("Invalid synthetic ledger");
    while (total > journal.calls.length) {
      const entry = call("1.medium");
      journal.calls.pop();
      journal.calls.unshift({ ...entry, incomplete: true });
    }
    journal.attempts = total;
    journal.inputCharacters = total === 31 ? 562744 : total * 4000;
    writeFileSync(join(work, "journal.json"), JSON.stringify(journal, null, 2));
    return journal;
  }
  return { root, work, output, date, sourcePath, journal, article, save };
}

export function response(data: unknown, n = 1) {
  return Response.json({
    id: "synthetic-new-" + n,
    model: "synthetic-only",
    usage: { prompt_tokens: 120, completion_tokens: 65 },
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(data) } },
    ],
  });
}
