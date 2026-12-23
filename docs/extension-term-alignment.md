# 嵌词为什么反复出错

**语境插件 1.4.16 本地候选版**　·　2026-12-19　·　[WW-TERM-001 / GitHub #5](https://github.com/Logic-syd/wordweave/issues/5)　·　开放

**插件能找到原词和译词，却没有充分检查两者是否可以互换。** 原句编号填错时，一段的候选可能全被过滤。编号填对了，错义或范围过大的候选又可能入选。只看词卡数量，会把第二种错误当成改进。

提示词已经要求“唯一、等义的完整短语，替换后须通顺”。反复出错的关键在于，程序对位置做了检查，却把判断两段文字是否等义主要交给了模型。

### 一个正确短语，为什么会输给整句话

以下是自写的离线样例。原句是 *A research project called Northwind tries to answer these questions.* 两个候选都标为技术表达，原句编号正确。中等密度在这段只分配一个名额。

| 读者看到的内容 | 结果 |
| --- | --- |
| 中文底稿 | 一个叫北风的研究项目试图回答这些问题。 |
| 只提供正确短语 | 一个叫北风的 **research project** 试图回答这些问题。 |
| 同时提供正确短语与错误整句 | 一个 **A research project called Northwind tries to answer these questions** 试图回答这些问题。 |

整句英文只替换了“叫北风的研究项目”。中文谓语仍在，读者就读到了两遍“试图回答这些问题”。为便于比较，示例在中英文间加了空格。

> **当前评分会放大这个错误。** 技术类加 4 分，长度每词加 1 分，最多加 3 分。正确短语得 6 分，错误整句得 7 分。两个候选争用同一处译文和同一个名额，交换输入顺序后，整句仍然胜出。

### 为什么限制短语长度还不够

原文第一句说“我们测试加密”，第二句说“客户比较价格”。模拟候选把第一句的 `encryption` 指向第二句唯一出现的“价格”。插件接受后，第二句变成了“客户比较 **encryption**”。再把这张卡的释义换回去，中文底稿仍然一字不差。

**发布判断**　建议按 P1 跟踪，保留正文提取和列表编号修复，暂缓采用实验选词方案。先阻止错义和重复，再提高有价值表达的覆盖率。两张论坛原单保持开放。

---

## 目前怎样把原词嵌回译文

AI 一次生成完整译文和候选表达。插件在本地筛选，只有实际嵌入的表达才会产生可点击词卡。

| 阶段 | 代码实际做了什么 |
| --- | --- |
| 1　整理原文 | 提取正文，遮住代码和链接地址，给段落和句子分配编号。链接的可读文字仍可参与翻译。 |
| 2　分配名额 | 按段计算有效原词数，排除保护标记和列出的部分品牌。低、中、高档分别除以 35、20、12，向上取整。 |
| 3　请求底稿 | 每个候选给出原句编号 `sentence`、原文片段 `text`、待替换的译词 `anchor`，以及词义说明和例句译文。OpenAI 4.1 系列英译中的严格格式列出了可选段落编号，对这三个字段只要求字符串。 |
| 4　核对位置 | 先查本段原句编号，再查原词能否在该句中唯一定位。译词若在全段唯一，直接采用该位置。部分重复译词才会进一步核对句序和例句译文。 |
| 5　排序和补词 | 按类别、长度和位置选词，排除重叠和重复词元。整段选中 0 条且仍有名额时，符合条件的普通段落才尝试本地术语表。 |
| 6　显示与复原 | 用原词替换选中的译词，把被替换的译词存为释义。随后复核原句、链接、代码和段落结构。词卡和正文共用这次选择。 |

### “中等每 20 词”控制的是什么

它控制**每段的表达名额**。40 个有效原词分到 2 个名额。两词术语和十三词从句各占 1 个，候选全被过滤时可能 1 个也没有。全篇的原词比例仍会波动。最多 120 个拉丁字母的短段，低、中、高档上限分别为 2、2、3 条。每批最多 100 张卡。

### 哪些入口共用这套规则

- **AI 插件**　英译中、德译中和德译英共用底稿筛选。德语另有限制，按空格拆分后超过 5 个词的表达会被过滤。单词也可能跨句错配。
- **免费翻译与旧格式**　免费模式先取译文，再从本地词典匹配，短段预算不同。旧格式 AI 回包有单独处理路径。后文的 GPT 结果不代表这些入口。
- **网页导入**　英文底稿模式复用核心筛选，未接入插件本地补词。本轮未测每日阅读发布任务。

---

## 两组证据揭示了什么

### 上轮真实 GPT 请求

Python 论坛和 Hacker News（HN）各取 5 段，另有一条纯链接留在本地。用 `gpt-4.1-mini-2025-04-14` 英译中，中等密度。每站每组一次，合计 6 次。B、C 均未合入。

| 配置 | 候选 | 编号匹配 | 对应原句中含原词 | 采用模型候选 | 本地补入 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A　当前工作区 | 20 | 0 | 0 | 0 | 1 |
| B　枚举原句 ID，说明译词来源 | 19 | 19 | 0 | 0 | 2 |
| C　再约束英文形式和字段含义 | 23 | 23 | 18 | 11 | 0 |

A 的 20 项均未精确匹配本段句子 ID。按程序首先遇到的错误统计，18 项因原句引用被拦，2 项先因字段问题被拦。Python 论坛本地补出 1 张 `async`，HN 没有词卡。B 的编号全部有效，但没有候选的原词能在所指句中逐字找到。

C 的 11 张卡都能点开。HN 的一条候选却用 13 个英文词对应“叫 Farsite 的研究项目”，多出了 `which tries to answer these questions` 等内容。第一页的 Northwind 是自写复现。实验 B、C 各改动了多项设置，样本不足以单独归因或估算线上错误率。

### 本轮离线对照

固定底稿，改变候选、编号、顺序或所指译词。三方向共 **13 例**，每例 1 次模拟请求，无付费调用。

| 对照组 | 按预期显示 | 发现 |
| --- | ---: | --- |
| P1–P5　短语与整句竞争 | 2 / 5 | 正确短语和拦截错 ID 两例通过。错误整句单独出现或与短语竞争时均被选中。 |
| M1–M3　跨句配对 | 3 / 6 | 三个方向的正确配对均通过，三个指向下一句“价格”的错误配对均被放行。 |
| S1–S2　同句错义 | 1 / 2 | 同一句中的 `Encryption` 也能错配到“支付记录”。仅核对句序仍会漏检。 |

> **13 例全部能还原底稿，只有 6 例符合混排预期。** 这是为暴露缺陷设计的对照集。已有论坛独立用例的三种情形在 P 组中也有覆盖，不重复累计。

---

## 如何修复，怎样判断可以上线

### 为什么常规回归会通过

上轮 9 组常规检查通过。L1 用固定译文和已知候选验证原文、词卡引用、指定术语与底稿还原。固定回包直接填入题库原句编号，很少触发真实模型的编号偏差。L2 自动化只检查盲评工具。本轮单独跑论坛脚本，3 例中整句错换的 1 例失败。

**可逆性有用，但不能证明翻译正确。** 程序保存哪个译词，回填时就写回哪个译词。即使词义配错，这个检查也能通过。验收必须同时看读者最终看到的混排句子。

### 建议的修复顺序

| 处理顺序 | 建议改动与验收 |
| --- | --- |
| 优先拦错配 | 排序前核对译句位置与含义范围。原词带有译词之外的谓语、否定、条件或数字时，丢弃该候选。遇到分句合并、调序或同句多义而无法证明对应时，保留完整译文。不要机械截词。 |
| 保留正确候选 | 对有可靠词典依据的术语优先核对词义。无可靠依据时保守处理。候选调换顺序仍选正确短语，合法多词术语不误删。三方向分别验证错句、同句错义及原文恢复。 |
| 提高候选可用率 | 列出可选原句 ID，仍核对段落归属和原词。分别记录模型候选入选数、本地补入数与有目标却无词卡的样本。无安全候选不强行补数，也不因此重发整段。 |
| 单独看阅读密度 | 同时报告表达数、实际嵌入原词数及其占有效原词数的比例，留意连续大段无词、长表达集中的情况。对照人工认可的目标词，避免靠整句嵌入提高覆盖率。 |

### 关闭问题前

1. 将 P、M、S 组与独立反例纳入常规检查。正反例都要通过，继续核对代码、链接、原句引用、恢复与请求次数。不能用“全部不嵌词”换取通过。
2. 使用相同原站样本做小额复测。人工盲看实际混排，再核对原文，逐条判断语境义、替换范围、否定和数字。记录词卡精确率、目标命中及有目标零展示。
3. 单独复核网页共享路径和三个插件翻译方向。复查结果写回 [GitHub #5](https://github.com/Logic-syd/wordweave/issues/5) 与两张原单，确认后再关闭。

## 代码定位与离线复现

记录基于 `feat/extension-key-setup` 分支上含本地改动的 1.4.16 工作区。基线提交为 `7859577`，仅检出该提交无法还原全部文件。本文记录行为与建议，未更改插件行为。两站逐段样本、请求量和成本见[上线前缺陷记录](extension-prelaunch-bugs.md)。

| 查什么 | 工作区文件与位置 |
| --- | --- |
| 有效原词、段落名额和短段上限 | [translation-source.ts](../src/lib/translation-source.ts#L10) 第 10–26 行，[learning-draft.ts](../src/lib/learning-draft.ts#L92) 第 92–126 行 |
| 模型收到的要求、英文严格格式 | [draft-request.ts](../src/lib/draft-request.ts#L7) 第 7–38 行，[openai-draft-format.ts](../extension/src/openai-draft-format.ts#L18) 第 18–51 行 |
| 原句引用、译词定位、评分 | [learning-draft.ts](../src/lib/learning-draft.ts#L155) 第 155–288 行，重点看 `anchorStart` 里 `start >= 0` 的提前返回，以及 `align` 中两个独立的位置检查 |
| 排序、嵌入、词卡生成 | [learning-draft.ts](../src/lib/learning-draft.ts#L326) 第 326–468 行。`select` 先按分数降序，同分优先长译词、再优先靠前的位置。按译文位置分区取词，之后补齐空位。`assembleDraft` 用同一项的 `anchor` 写入正文和词卡的释义字段 |
| 插件请求、德语词形、本地补词 | [translation.ts](../extension/src/translation.ts#L644) 第 644–852 行，[german-words.ts](../extension/src/german-words.ts#L255) 第 255–269 行，[draft-supplement.ts](../extension/src/draft-supplement.ts#L30) 第 30–98 行 |
| 免费翻译与网页英文导入 | [free-translation.ts](../extension/src/free-translation.ts#L205)、[learning-retention.ts](../extension/src/learning-retention.ts#L28)、[generation-engine.ts](../src/lib/generation-engine.ts#L272)、[english-translation.ts](../src/lib/english-translation.ts#L21) |
| 现有回归与评测 | [论坛独立测试](../extension/tests/forum-draft-quality.ts)、[常规检查入口](../extension/scripts/check.mjs#L40)、[固定模型响应](../extension/evaluation/cases.ts#L211)、[L1 判定](../extension/evaluation/run.ts#L195)、[人工评测指标](extension-translation-evaluation.md#L97) |

### 复现步骤

在安装了锁定依赖的候选版仓库根目录执行。以下两条命令独立运行。全部使用模拟响应，不需要 API Key。第二条从本文件提取附录脚本，请使用仓库中的文件名。

```sh
node --import tsx --test extension/tests/forum-draft-quality.ts
awk '/^```js$/{p=1;next} /^```$/{p=0} p' docs/extension-term-alignment.md | node --import tsx --input-type=module
```

- **当前预期**　第一条 2 通过、1 失败。第二条 6/13 通过，P2、P3、P4、M1b、M2b、M3b、S2 失败。两个进程各返回 1。失败表示反例已复现。修复后应分别达到 3/3 和 13/13。
- **如何判定**　通过真实的 `translateArticle` 取得正文片段，拼出混排并与允许的结果逐字比对。每例同时断言能从释义复原底稿，且只向模拟服务发出一次请求。这里检查的是页面渲染前的正文片段，未覆盖浏览器交互或真实模型选词概率。
- **控制变量**　P3、P4 在同一次请求里附加相同的第二段。严格格式对每段的候选上限取本批最大名额，第二段令其达到 2，第一段的展示名额仍为 1。脚本同时断言请求允许传入这些候选。两例只对调候选顺序。M 组每对只更换译词，保留正确的第一句编号和例句译文。
- **预期输出**　有可靠正例时必须保留该表达。只有错误候选时允许保留完整译文或用可靠依据恢复正确词对。P5 明确引用错误编号，必须保留纯译文。S2 针对同句错义，不能靠限制词数或原句编号修复。

<details>
<summary>展开 13 例离线脚本</summary>

```js
// From the 1.4.16 checkout: node --import tsx --input-type=module < FILE
import { translateArticle } from "./extension/src/translation.ts";
import assert from "node:assert/strict";
const clause =
  "A research project called Northwind tries to answer these questions";
const base = "一个叫北风的研究项目试图回答这些问题。";
const cases = [];
function add(
  name,
  source,
  translation,
  candidates,
  acceptable,
  sourceLanguage = "en",
  targetLanguage = "zh-CN",
) {
  cases.push({
    name,
    source,
    translation,
    candidates,
    acceptable,
    sourceLanguage,
    targetLanguage,
  });
}
const phrase = ["research project", "研究项目"];
const long = [clause, "叫北风的研究项目"];
const valid = base.replace(phrase[1], phrase[0]);
for (const [name, items, expect] of [
  ["P1", [phrase], [valid]],
  ["P2", [long], [base, valid]],
  ["P3", [phrase, long], [valid]],
  ["P4", [long, phrase], [valid]],
  ["P5", [[...phrase, "bad-id"]], [base]],
])
  add(name, clause + ".", base, items, expect);
for (const [index, [from, to]] of [
  ["en", "zh-CN"],
  ["de", "zh-CN"],
  ["de", "en"],
].entries()) {
  let text = from === "en" ? "encryption" : "Verschlüsselung";
  let source =
    from === "en"
      ? "We test encryption. Customers compare prices."
      : "Wir prüfen die Verschlüsselung. Kunden vergleichen die Preise.";
  let target =
    to === "en"
      ? "We test encryption. Customers compare prices."
      : "我们测试加密。客户比较价格。";
  let [correct, wrong, first] =
    to === "en"
      ? ["encryption", "prices", "We test encryption."]
      : ["加密", "价格", "我们测试加密。"];
  const expected = target.replace(correct, text);
  add(
    "M" + (index + 1) + "a",
    source,
    target,
    [[text, correct, undefined, first]],
    [expected],
    from,
    to,
  );
  add(
    "M" + (index + 1) + "b",
    source,
    target,
    [[text, wrong, undefined, first]],
    [target, expected],
    from,
    to,
  );
}
const same = "Encryption protects payment records.";
const zh = "加密能保护支付记录。";
add("S1", same, zh, [["Encryption", "加密"]], ["Encryption能保护支付记录。"]);
add(
  "S2",
  same,
  zh,
  [["Encryption", "支付记录"]],
  [zh, "Encryption能保护支付记录。"],
);
let n = 0;
for (const {
  name,
  source,
  translation,
  candidates,
  acceptable,
  sourceLanguage,
  targetLanguage,
} of cases) {
  // The strict English schema permits up to the largest budget in the batch.
  const paired = candidates.length > 1;
  const blocks = [{ id: "b0", markdown: source }];
  if (paired) blocks.push({
    id: "b1",
    markdown: "Visitors sit near the window every morning to watch the small boats return to the quiet village just before the sun comes up.",
  });
  let calls = 0;
  const rejected = [];
  const article = await translateArticle(
    {
      title: "Fixture",
      sourceUrl: "https://example.invalid/",
      blocks,
    },
    {
      id: "test",
      mode: "ai",
      retention: "medium",
      sourceLanguage,
      targetLanguage,
      ai: {
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4.1-mini",
        apiKey: "offline-only",
      },
      onCandidateRejected: (_id, reason) => rejected.push(reason),
    },
    async (_url, init) => {
      calls++;
      const body = JSON.parse(init.body);
      const req = JSON.parse(body.messages.at(-1).content);
      assert.equal(req.blocks.length, blocks.length);
      if (sourceLanguage === "en") {
        const paragraphs = body.response_format.json_schema.schema.properties.paragraphs;
        assert.ok(paragraphs.items.properties.candidates.maxItems >= candidates.length);
      }
      const b = req.blocks[0];
      const rows = candidates.map(([text, anchor, id, exampleTranslation]) => ({
        text,
        anchor,
        sentence: id ?? b.sentences[0].id,
        lemma: text,
        partOfSpeech: text.includes(" ") ? "phrase" : "noun",
        category: "technical",
        explanation:
          targetLanguage === "en"
            ? "An expression from this example."
            : "示例中的专业表达。",
        exampleTranslation: exampleTranslation ?? translation,
      }));
      const content = JSON.stringify({
        title: "Test",
        paragraphs: [
          {
            id: b.id,
            translationStatus: "translated",
            [sourceLanguage === "en" ? "chinese" : "translation"]: translation,
            candidates: rows,
          },
          ...(paired ? [{
            id: req.blocks[1].id,
            translationStatus: "translated",
            chinese: "每天早晨，游客们坐在窗边，看着小船在日出前回到安静的村庄。",
            candidates: [],
          }] : []),
        ],
      });
      return Response.json({
        choices: [{ finish_reason: "stop", message: { content } }],
      });
    },
  );
  const segs = article.version.paragraphs[0].segments;
  const restore = segs
    .map((s) => (s.type === "term" ? s.meaning : s.text))
    .join("");
  const output = segs.map((s) => s.text).join("");
  const pass = acceptable.includes(output);
  assert.equal(restore, translation);
  assert.equal(calls, 1);
  console.log(
    JSON.stringify({ name, pass, calls, restored: true, output, rejected }),
  );
  if (pass) n++;
}
console.log(n, "of", cases.length, "match the expected result");
if (n !== cases.length) process.exitCode = 1;
```

</details>
