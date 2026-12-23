import {
  retainLearningExpressions,
  selectExpressions,
} from "../extension/src/learning-retention";
import { describe, expect, it } from "vitest";
import { germanPolicy } from "../extension/src/german-draft";
import { englishPolicy } from "../src/lib/english-translation";
import {
  draftInputs,
  parseLearningDraft,
  type DraftPolicy,
} from "../src/lib/learning-draft";
import { parseSource } from "../src/lib/markdown";

function assemble(
  policy: DraftPolicy,
  source: string,
  translation: string,
  text: string,
  anchor: string,
  sentence?: string,
  rival?: { text: string; anchor: string; first: boolean },
) {
  const inputs = draftInputs(
    parseSource(source),
    "medium",
    policy.sourceLanguage,
  );
  const candidate = {
    text,
    anchor,
    sentence,
    lemma: text,
    partOfSpeech: "noun",
    category: "technical",
    explanation: policy.targetLanguage === "en" ? "A term." : "专业术语。",
    exampleTranslation: translation,
  };
  const candidates = [candidate];
  if (rival) {
    const other = {
      ...candidate,
      text: rival.text,
      lemma: rival.text,
      anchor: rival.anchor,
    };
    if (rival.first) candidates.unshift(other);
    else candidates.push(other);
  }
  const paragraph = {
    id: inputs[0].id,
    [policy.sourceLanguage === "en" ? "chinese" : "translation"]: translation,
    candidates,
  };
  return parseLearningDraft(
    { title: "Test", paragraphs: [paragraph] },
    inputs,
    policy,
  );
}

describe("shared draft alignment", () => {
  const id = "wws_p0001_0";
  const translation = "工作流使用了一个智能体。";
  const english = (source: string, sentence?: string) =>
    assemble(englishPolicy, source, translation, "agent", "智能体", sentence);

  it.each([
    "We use an agent in agentic workflows.",
    "An agentic workflow uses an agent.",
  ])("counts unique whole source forms in %s", (source) => {
    const result = english(source, id);
    expect(result.terms).toMatchObject([
      { grammar: { currentForm: "agent" }, example: source },
    ]);
  });

  it.each([" \t" + id + "\n", "", undefined])(
    "recovers a padded or absent ID only in an unambiguous sentence (%s)",
    (reference) => {
      expect(english("We use an agent.", reference).terms).toHaveLength(1);
    },
  );

  it.each([
    ["We use an agent.", "wws_p0002_0"],
    ["We use an agent.", "wws_p0001_99"],
    ["We use an agent. It works.", ""],
    ["We use an agent. It works.", "wws_p0001_1"],
    ["We use an agent to check an agent.", id],
    ["We use an agent-based system.", id],
    ["We use `agent` in agentic workflows.", id],
    ["Agent tools are helpful.", id],
  ])("does not guess a reference or surface form in %s (%s)", (source, ref) => {
    const result = english(source, ref);
    expect(result.terms).toEqual([]);
    expect(result.paragraphs[0].segments).toEqual([
      { type: "text", text: translation },
    ]);
  });

  describe.each(["en", "zh-CN"] as const)("German → %s", (target) => {
    const source = "Die Bank veröffentlicht den Bankenbericht.";
    const base =
      target === "en"
        ? "The bank publishes the banking report."
        : "该银行发布行业报告。";
    const anchor = target === "en" ? "bank" : "银行";
    const run = (text: string, translated = base) =>
      assemble(
        germanPolicy(target),
        source,
        translated,
        text,
        anchor,
        "  " + id + "  ",
      );

    it("preserves the original form beside a compound", () => {
      const { paragraphs, terms } = run("Bank");
      expect(terms).toMatchObject([
        { grammar: { currentForm: "Bank" }, example: source },
      ]);
      expect(
        paragraphs[0].segments
          .map((s) => (s.type === "term" ? s.meaning : s.text))
          .join(""),
      ).toBe(base);
    });

    it("rejects inflection fragments, wrong case and genuinely repeated anchors", () => {
      expect(run("Banken").terms).toEqual([]);
      expect(run("bank").terms).toEqual([]);
      expect(
        run(
          "Bank",
          base + (target === "en" ? " Another bank." : "另一家银行。"),
        ).terms,
      ).toEqual([]);
    });
  });
});

describe("exact sentence evidence for repeated anchors", () => {
  const source = "We teach critical thinking. We still need critical thinking.";
  const inputs = draftInputs(parseSource(source), "medium", "en");
  const second = "我们仍然需要批判性思维。";
  function pair(
    exampleTranslation: string,
    chinese = "我们教授批判性思维。" + second,
  ) {
    return parseLearningDraft(
      {
        title: "Test",
        paragraphs: [
          {
            id: inputs[0].id,
            chinese,
            candidates: [
              {
                text: "critical thinking",
                anchor: "批判性思维",
                lemma: "critical thinking",
                partOfSpeech: "phrase",
                sentence: inputs[0].sentences[1].id,
                explanation: "独立分析信息。",
                exampleTranslation,
              },
            ],
          },
        ],
      },
      inputs,
      englishPolicy,
    ).paragraphs[0].segments;
  }

  it("uses the second anchor only for an exact second-sentence citation", () => {
    expect(pair(second)).toMatchObject([
      { type: "text", text: "我们教授批判性思维。我们仍然需要" },
      {
        type: "term",
        text: "critical thinking",
        sentence: "We still need critical thinking.",
      },
      { type: "text", text: "。" },
    ]);
  });

  it.each([
    ["我们教授批判性思维。", "我们教授批判性思维。" + second],
    ["我们仍需批判性思维。", "我们教授批判性思维。" + second],
    [second, "我们教授批判性思维。请注意。" + second],
    [second, "我们教授批判性思维，也会运用批判性思维。" + second],
  ])(
    "does not guess when examples, counts or boundaries disagree (%s, %s)",
    (example, translated) => {
      expect(pair(example, translated)).toEqual([
        { type: "text", text: translated },
      ]);
    },
  );
});

it.each([
  [
    "en",
    "Many (most?) outputs work. Do they always work?",
    ["Many (most?) outputs work.", "Do they always work?"],
  ],
  [
    "de",
    "Viele (die meisten?) sind zuverlässig. Ist das sicher?",
    ["Viele (die meisten?) sind zuverlässig.", "Ist das sicher?"],
  ],
  [
    "en",
    "We all agreed (or did we?) Nothing else changed.",
    ["We all agreed (or did we?)", "Nothing else changed."],
  ],
] as const)(
  "keeps a lowercase continuation after an aside (%s)",
  (language, text, expected) => {
    expect(
      draftInputs(parseSource(text), "medium", language)[0].sentences.map(
        (s) => s.text,
      ),
    ).toEqual(expected);
  },
);

describe("WW-TERM-001 occurrence and replacement boundaries", () => {
  it.each([true, false])(
    "keeps the safe phrase regardless of rival order (%s)",
    (first) => {
      const clause =
        "A research project called Northwind tries to answer these questions";
      const draft = "一个叫北风的研究项目试图回答这些问题。";
      const result = assemble(
        englishPolicy,
        clause + ".",
        draft,
        "research project",
        "研究项目",
        undefined,
        { text: clause, anchor: "叫北风的研究项目", first },
      );
      expect(result.paragraphs[0].segments.map((s) => s.text).join("")).toBe(
        "一个叫北风的research project试图回答这些问题。",
      );
    },
  );
  const de = germanPolicy("en");
  const zh = germanPolicy("zh-CN");
  const approval = "They did not approve the release.";
  const base = "他们没有批准这次发布。";
  const db = "Die Datenbank ist verfügbar.";
  const available = "The database is available.";
  const noun = "distributed database transaction isolation level configuration";
  it.each([
    [englishPolicy, approval, base, "approve", "没有批准"],
    [englishPolicy, approval, base, "not approve", "批准"],
    [de, db, available, "Die Datenbank", "database"],
    [
      zh,
      "Die Änderung ist nicht sicher.",
      "这项变更并不安全。",
      "nicht sicher",
      "安全",
    ],
    [
      englishPolicy,
      "Downtime increases costs.",
      "停机时间增加成本。",
      "Downtime",
      "成本",
    ],
    [
      englishPolicy,
      "Encryption protects payment records.",
      "加密能保护支付记录。",
      "Encryption",
      "支付记录",
    ],
    [
      de,
      "Verschlüsselung schützt Zahlungsdaten.",
      "Encryption protects payment records.",
      "Verschlüsselung",
      "payment records",
    ],
    [
      zh,
      "Verschlüsselung schützt Zahlungsdaten.",
      "加密能保护支付记录。",
      "Verschlüsselung",
      "支付记录",
    ],
    [
      englishPolicy,
      "A research project called Northwind tries to answer these questions.",
      "一个叫北风的研究项目试图回答这些问题。",
      "A research project called Northwind tries to answer these questions",
      "叫北风的研究项目",
    ],
    [
      englishPolicy,
      "We test 20 servers.",
      "我们测试20台服务器。",
      "servers",
      "20台服务器",
    ],
    [
      englishPolicy,
      "If latency increases, notify us.",
      "如果延迟增加，请通知我们。",
      "latency",
      "如果延迟",
    ],
  ] as const)(
    "leaves the draft intact for %s / %s / %s / %s → %s",
    (policy, source, target, text, anchor) => {
      const result = assemble(policy, source, target, text, anchor);
      expect(result.terms).toEqual([]);
      expect(result.paragraphs[0].segments).toEqual([
        { type: "text", text: target },
      ]);
    },
  );

  it.each([
    [englishPolicy, approval, base, "approve", "批准"],
    [de, db, available, "Datenbank", "database"],
    [
      englishPolicy,
      "We document " + noun + ".",
      "我们记录分布式数据库事务隔离级别配置。",
      noun,
      "分布式数据库事务隔离级别配置",
    ],
    [
      englishPolicy,
      "We use non-blocking operations.",
      "我们使用非阻塞操作。",
      "non-blocking",
      "非阻塞",
    ],
    [
      englishPolicy,
      "We need zero downtime.",
      "我们需要零停机。",
      "zero downtime",
      "零停机",
    ],
  ] as const)(
    "keeps safe replacement %s / %s",
    (policy, source, target, text, anchor) => {
      const result = assemble(policy, source, target, text, anchor);
      expect(result.terms).toHaveLength(1);
      expect(result.paragraphs[0].segments.map((s) => s.text).join("")).toBe(
        target.replace(anchor, text),
      );
    },
  );

  it.each([
    [
      englishPolicy,
      "We test encryption. Customers compare prices.",
      "我们测试加密。客户比较价格。",
      "encryption",
      "加密",
      "价格",
    ],
    [
      zh,
      "Wir prüfen die Verschlüsselung. Kunden vergleichen die Preise.",
      "我们测试加密。客户比较价格。",
      "Verschlüsselung",
      "加密",
      "价格",
    ],
    [
      de,
      "Wir prüfen die Verschlüsselung. Kunden vergleichen die Preise.",
      "We test encryption. Customers compare prices.",
      "Verschlüsselung",
      "encryption",
      "prices",
    ],
  ] as const)(
    "checks sentence membership %s / %s",
    (policy, source, target, text, good, bad) => {
      const run = (anchor: string) =>
        assemble(policy, source, target, text, anchor, "wws_p0001_0");
      expect(run(good).terms).toHaveLength(1);
      expect(run(bad).terms).toEqual([]);
    },
  );

  it("uses the chosen occurrence for both the free inline card and its example", () => {
    const second =
      "Here latency means the time between sending a request and receiving a response.";
    const block = parseSource("We measure latency. " + second)[0];
    const draft = "我们测量延迟。这里的延迟指从发出请求到收到响应所用的时间。";
    const { segments, terms } = retainLearningExpressions(
      block,
      [{ type: "text", text: draft }],
      "medium",
      "p",
      "免费翻译",
    );
    expect(segments).toContainEqual(
      expect.objectContaining({ text: "latency", sentence: second }),
    );
    expect(terms).toContainEqual(
      expect.objectContaining({ meaning: "延迟", example: second }),
    );
    expect(
      segments.map((s) => (s.type === "term" ? s.meaning : s.text)).join(""),
    ).toBe(draft);
  });

  it("does not shift repeated forms across code and links", () => {
    const block = parseSource(
      "We measure latency with `some.long.code()`. Here **latency** affects [clients](https://example.org).",
    )[0];
    expect(
      selectExpressions(block)
        .filter((c) => c.text === "latency")
        .map((c) => c.sentence),
    ).toEqual([
      "We measure latency with some.long.code().",
      "Here latency affects clients.",
    ]);
  });
});
