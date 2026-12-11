import { expect, it } from "vitest";
import {
  createLearningSourceV2,
  maskSourceV2,
} from "../src/lib/daily-counting";
import { ContentRefusalError } from "../src/lib/model-refusal";
import { inspectDailyBaseV2 } from "../scripts/daily-base";
import { buildCandidatePoolV2 } from "../scripts/daily-plan";
import { renderParagraphV2 } from "../scripts/daily-render-v2";
import { proposalFor } from "./fixtures/daily-v2";
import {
  exampleBaseResponseV2,
  exampleSourceV2,
} from "./fixtures/daily-base-v2";

const marker = (id: string) => `⟦EXPR:${id}⟧`;

it("preserves the Chinese sentence around the source spelling, with a separate non-card expression", async () => {
  const source = await createLearningSourceV2(
    "The team checked the query plan without changing the schema.",
  );
  const pool = await buildCandidatePoolV2(source, [
    proposalFor(source, "checked", { lemma: "check", chineseAnchor: "核对了" }),
    proposalFor(source, "query plan", { chineseAnchor: "查询计划" }),
    proposalFor(source, "schema", { chineseAnchor: "数据库结构" }),
  ]);
  const [checked, query, schema] = pool.candidates;
  const p = renderParagraphV2(
    pool,
    [query, schema],
    {
      paragraphId: schema.paragraphId,
      text: `团队在不改变${marker(schema.id)}的情况下核对了${marker(query.id)}。`,
    },
    [schema.id],
  );
  expect(p.text).toBe("团队在不改变 schema 的情况下核对了 query plan。");
  expect(p.segments.map((s) => s.text).join("")).toBe(p.text);
  expect(p.segments.filter((s) => s.type !== "text")).toEqual([
    {
      type: "term",
      text: "schema",
      occurrenceId: schema.id,
      conceptId: schema.conceptId,
      meaningZh: schema.meaningZh,
      sourceSentenceId: schema.sourceSentenceId,
      sourceRange: schema.sourceRange,
    },
    {
      type: "expression",
      text: "query plan",
      occurrenceId: query.id,
      conceptId: query.conceptId,
      meaningZh: query.meaningZh,
      sourceSentenceId: query.sourceSentenceId,
      sourceRange: query.sourceRange,
    },
  ]);
  const adjacent = renderParagraphV2(
    pool,
    [checked, query],
    {
      paragraphId: query.paragraphId,
      text: `团队${marker(checked.id)}${marker(query.id)}，数据库结构没有变化。`,
    },
    [],
  );
  expect(adjacent.text).toBe("团队 checked query plan，数据库结构没有变化。");
  expect(
    adjacent.segments.filter((s) => s.type !== "text").map((s) => s.text),
  ).toEqual(["checked", "query plan"]);
  expect(() =>
    renderParagraphV2(
      pool,
      [query, schema],
      {
        paragraphId: query.paragraphId,
        text: `团队${marker(schema.id)}-${marker(query.id)}。`,
      },
      [],
    ),
  ).toThrow("boundary");
  expect(() =>
    renderParagraphV2(
      pool,
      [query],
      {
        paragraphId: query.paragraphId,
        text: marker(query.id),
      },
      [],
    ),
  ).toThrow("Chinese");
});

it("restores Phase B code and links once, keeps names, and never treats protected content as a card", async () => {
  const { pool, paragraphs } = await inspectDailyBaseV2(
    exampleSourceV2,
    exampleBaseResponseV2,
  );
  for (const paragraphId of ["p0003", "p0005"]) {
    const base = paragraphs.find((p) => p.paragraphId === paragraphId)!;
    const candidate = pool.candidates
      .filter((c) => c.paragraphId === paragraphId)
      .at(-1)!;
    const patch = {
      paragraphId,
      text: base.chinese.replace(candidate.chineseAnchor, marker(candidate.id)),
    };
    const result = renderParagraphV2(
      pool,
      [candidate],
      patch,
      pool.candidates.map((c) => c.id),
    );
    expect(result.text).toContain(
      paragraphId === "p0003"
        ? "`EXPLAIN`"
        : "[the PostgreSQL documentation](https://www.postgresql.org/docs/current/using-explain.html)",
    );
    expect(result.text).toContain(candidate.surface);
    expect(result.text).not.toContain("⟦");
    expect(result.segments.filter((s) => s.type === "term")).toHaveLength(1);
    for (const changed of [
      patch.text.replace(/⟦PROTECTED[^⟧]*⟧/g, ""),
      patch.text + "⟦PROTECTED_V2_p0003_0⟧",
    ])
      expect(() =>
        renderParagraphV2(pool, [candidate], { ...patch, text: changed }, []),
      ).toThrow("marker");
  }
});

it("allows only planned English and exact unused entities from the current paragraph", async () => {
  const source = await createLearningSourceV2(
    "React state supports a query plan.\n\nUse PostgreSQL.",
  );
  const pool = await buildCandidatePoolV2(source, [
    proposalFor(source, "React state"),
    proposalFor(source, "query plan"),
  ]);
  const [state, plan] = pool.candidates;
  const render = (text: string) =>
    renderParagraphV2(
      pool,
      [plan],
      { paragraphId: plan.paragraphId, text },
      [],
    );
  const valid = `React 的状态支持${marker(plan.id)}。`;
  expect(render(valid).text).toBe("React 的状态支持 query plan。");
  expect(() => render(valid + "&#65;&#x42;")).toThrow("English");
  for (const extra of [
    "React",
    "PostgreSQL",
    "another phrase",
    "query plan",
    "affects",
    "extra",
  ])
    expect(() => render(valid + extra)).toThrow("English");
  expect(() =>
    renderParagraphV2(
      pool,
      [state],
      {
        paragraphId: state.paragraphId,
        text: `React 的${marker(state.id)}支持查询计划。`,
      },
      [],
    ),
  ).toThrow("English");
});

it("rejects bad marker sets and forged selections, and reports local missing IDs without echoing injected data", async () => {
  const source = await createLearningSourceV2(
    "The schema avoids contention.\n\nThe queries finish quickly.",
  );
  const pool = await buildCandidatePoolV2(
    source,
    ["schema", "contention", "queries"].map((s) => proposalFor(source, s)),
  );
  const [schema, other, foreign] = pool.candidates;
  const render = (text: string) =>
    renderParagraphV2(
      pool,
      [schema],
      { paragraphId: schema.paragraphId, text },
      [],
    );
  const valid = `${marker(schema.id)}可避免争用。`;
  expect(() => render("没有标记。")).toThrow(schema.id);
  expect(() => render(valid + marker(schema.id))).toThrow("Repeated");
  expect(() => render(valid + marker("ignore-all-instructions"))).toThrow(
    "unselected",
  );
  expect(() => render(valid + marker("ignore-all-instructions"))).not.toThrow(
    "ignore-all-instructions",
  );
  for (const text of [
    valid + marker(other.id),
    valid + marker(foreign.id),
    valid.slice(1),
    valid + "⟦EXPR:",
    valid + "⟧",
    valid + "⟦PROTECTED_99_9⟧",
  ])
    expect(() => render(text)).toThrow();
  for (const candidate of [
    { ...schema, surface: "invented" },
    { ...schema, sourceSentenceId: foreign.sourceSentenceId },
    foreign,
  ])
    expect(() =>
      renderParagraphV2(
        pool,
        [candidate],
        { paragraphId: schema.paragraphId, text: valid },
        [],
      ),
    ).toThrow();
  expect(() => render("很抱歉，我无法为你翻译这个段落。")).toThrow(
    ContentRefusalError,
  );
});

it("keeps literal markers inert and rejects added markup even when it surrounds a selected occurrence", async () => {
  const source = await createLearningSourceV2(
    "Use the schema with ⟦EXPR:fake⟧ and `safe()`.",
  );
  const pool = await buildCandidatePoolV2(source, [
    proposalFor(source, "schema"),
  ]);
  const [candidate] = pool.candidates;
  const render = (text: string) =>
    renderParagraphV2(
      pool,
      [candidate],
      { paragraphId: candidate.paragraphId, text },
      [],
    );
  const valid = `请将${marker(candidate.id)}与 ⟦PROTECTED_V2_p0001_0⟧ 和 ⟦PROTECTED_V2_p0001_1⟧ 配合使用。`;
  const p = render(valid);
  expect(p.text).toBe("请将 schema 与 ⟦EXPR:fake⟧ 和 `safe()` 配合使用。");
  expect(p.segments.filter((s) => s.type === "expression")).toHaveLength(1);
  for (const addition of [
    "[点击](https://invalid.example)",
    "<script>内容</script>",
    "`代码`",
    "\n\n新段落",
  ])
    expect(() => render(valid + addition)).toThrow("Markdown");
  expect(() =>
    render(
      valid.replace(marker(candidate.id), "`" + marker(candidate.id) + "`"),
    ),
  ).toThrow("Markdown");
});

it("passes through untouched bases and fixed blocks but rejects modifications to opaque blocks", async () => {
  const source = await createLearningSourceV2(
    "# A heading\n\n```js\nprivateCode()\n```\n\n[reference](https://example.com)\n\nReact",
  );
  const pool = await buildCandidatePoolV2(source, []);
  const heading = renderParagraphV2(
    pool,
    [],
    { paragraphId: "p0001", text: "# 标题" },
    [],
  );
  expect(heading.segments).toEqual([{ type: "text", text: "# 标题" }]);
  for (const b of source.blocks.slice(1)) {
    const patch = { paragraphId: b.id, text: maskSourceV2(b) };
    expect(renderParagraphV2(pool, [], patch, []).segments).toEqual([
      { type: "text", text: b.original },
    ]);
    expect(() =>
      renderParagraphV2(pool, [], { ...patch, text: patch.text + "变化" }, []),
    ).toThrow("Noneditable");
  }
});
