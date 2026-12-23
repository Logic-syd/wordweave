import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { draftBlockText } from "./draft-block.mjs";

const url = "https://x.com/fixture/status/1234567890123456789";
const baseUrl = "https://api.openai.com/v1";
const model = "gpt-4.1-mini";
const broken = "b38"; // Report 33, the only missing closing marker.
const cited = "b34"; // Report 30, a period immediately followed by a link.
const label = " The field guide";
const rest =
  " explains how to rebuild understanding when fog hides the trails.";
const end =
  " Compare the ridge lines and streams on the map with the last known position before choosing a route to the next camp.";

// Build expectations from authored source rows, independently of what the
// extractor, provider requests and progress counter think the page contains.
function articleRows() {
  const rows = [];
  function add(tag, source, chinese, href) {
    const id = `b${rows.length}`;
    const html = href
      ? source.replace(label, `<a href="${href}">${label}</a>`)
      : source;
    rows.push({
      id,
      source,
      href,
      chinese,
      html: `<${tag} data-source="${id}"${tag === "h1" ? ' data-article-part="title"' : ""}>${html}</${tag}>`,
    });
  }
  add("h1", "Field notes on mountain navigation", "山地导航考察笔记");
  for (let n = 1; n <= 64; n++) {
    if (n % 8 === 1)
      add(
        "h3",
        `Survey section ${Math.ceil(n / 8)}`,
        `第${Math.ceil(n / 8)}节考察`,
      );
    const lead = `Field report ${n} shows how a hiking team builds a mental model of a valley before a survey.`;
    add(
      "p",
      lead + label + rest + end,
      `第${n}号记录说明队员如何建立山谷的心智模型。野外指南介绍了有雾时如何重建理解。选路前要核对地图和上次的位置。`,
      n % 3 === 0 ? `https://guide.invalid/route/${n}` : undefined,
    );
  }
  return rows;
}

function cards() {
  return [
    {
      text: "mental model",
      anchor: "心智模型",
      sentence: `wws_${cited}_0`,
      lemma: "mental model",
      partOfSpeech: "noun",
      category: "technical",
      explanation: "对环境的内部认知。",
      exampleTranslation: "队员建立山谷的心智模型。",
    },
    {
      text: "rebuild understanding",
      anchor: "重建理解",
      sentence: `wws_${cited}_1`,
      lemma: "rebuild understanding",
      partOfSpeech: "phrase",
      category: "general",
      explanation: "重新理解周围环境。",
      exampleTranslation: "野外指南介绍了有雾时如何重建理解。",
    },
  ];
}

async function assertRendered(page, rows) {
  const hosts = page.locator("main [data-wordweave-learning]");
  await expect(hosts).toHaveCount(73);
  await expect(page.locator("[data-wordweave-ui] .panel")).toContainText(
    /已翻译 64 \/ 64 段正文/,
  );
  const translations = await hosts.evaluateAll((nodes) =>
    nodes.map((node) => {
      const copy = document.createElement("div");
      copy.append(
        ...Array.from(node.shadowRoot.childNodes, (child) =>
          child.cloneNode(true),
        ),
      );
      // Compare the entire Chinese draft regardless of the current gloss setting.
      for (const term of copy.querySelectorAll(".term"))
        term.replaceWith(term.querySelector(".gloss").textContent.slice(1, -1));
      return {
        id: node.dataset.wordweaveLearning,
        after: node.parentElement.previousElementSibling.dataset.source,
        visible:
          node.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          }) && node.getBoundingClientRect().height > 0,
        chinese: copy.textContent,
        links: Array.from(copy.querySelectorAll("a"), (a) => a.href),
      };
    }),
  );
  for (const [i, { id, chinese, href }] of rows.entries()) {
    assert.deepEqual(
      translations[i],
      {
        id,
        after: id,
        visible: true,
        chinese,
        links: href && id !== broken ? [href] : [],
      },
      `X 长文第 ${i + 1} 块 (${id}) 的位置、可见性、译文或链接不符`,
    );
  }
}

export function createXArticleScenario() {
  const rows = articleRows();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const calls = [];
  // Hold the first response until Chromium has changed native link styles.
  // This exercises in-flight updates without relying on a fixed sleep.
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });

  async function reply(payload) {
    assert.equal(payload.model, model);
    assert.equal(payload.response_format.type, "json_schema");
    assert.doesNotMatch(JSON.stringify(payload), /guide\.invalid/);
    const { blocks, validationFeedback } = JSON.parse(
      payload.messages[1].content,
    );
    const repair = Boolean(validationFeedback);
    calls.push({ repair, blocks });
    if (calls.length === 1) await gate;
    const paragraphs = blocks.map(({ id, protectedTokens = [] }) => {
      const row = byId.get(id);
      let chinese = row.chinese;
      if (row.href && !repair) {
        const [open, close] = protectedTokens;
        chinese = chinese.replace(
          "野外指南",
          open + "野外指南" + (id === broken ? "" : close),
        );
      }
      return {
        id,
        chinese,
        translationStatus: "translated",
        candidates: id === cited ? cards() : [],
      };
    });
    return {
      choices: [
        {
          finish_reason: "stop",
          message: { content: JSON.stringify({ title: "", paragraphs }) },
        },
      ],
    };
  }

  function assertCalls(firstSize) {
    // Concurrent batches may arrive out of order. Every batch must still
    // contain a contiguous run of the original IDs in document order.
    const start = (batch) => Number(batch.blocks[0].id.slice(1));
    const submitted = calls
      .filter((c) => !c.repair)
      .sort((a, b) => start(a) - start(b))
      .flatMap((c) => c.blocks);
    const retries = calls.filter((c) => c.repair);
    assert.deepEqual(
      retries.map((c) => c.blocks.map((b) => b.id)),
      [[broken]],
    );
    assert.equal(
      draftBlockText(retries[0].blocks[0]).replaceAll("\\.", "."),
      byId.get(broken).source,
    );
    assert.equal(retries[0].blocks[0].protectedTokens, undefined);
    // A window can add at most one split to the eight normal provider batches.
    assert.ok(calls.length === 9 || calls.length === 10);
    assert.deepEqual(
      submitted.map((b) => b.id),
      rows.map((r) => r.id),
    );
    for (const [i, block] of submitted.entries()) {
      const { source, href, id } = rows[i];
      const position = i < firstSize ? i : i - firstSize;
      const open = `⟦PROTECTED_${position}_0⟧`,
        close = `⟦PROTECTED_${position}_1⟧`;
      assert.equal(
        draftBlockText(block).replace(/^#+ /, "").replaceAll("\\.", "."),
        href ? source.replace(label, open + label + close) : source,
        id,
      );
      if (id === cited) {
        assert.deepEqual(block.sentences.slice(0, 2), [
          { id: `wws_${id}_0`, text: source.split(label)[0] },
          { id: `wws_${id}_1`, text: open + label + close + rest },
        ]);
      }
    }
  }

  async function check({
    page,
    worker,
    sendData,
    aiConfig,
    pageMessages,
    providerRequests,
    openController,
    finishReading,
    restore,
    report,
  }) {
    const before = providerRequests.length;
    const messagesBefore = pageMessages.length;
    const permission = "https://api.openai.com/*";
    worker.grantAiAccess(permission);
    try {
      await sendData({ type: "ww:key:clear" });
      await sendData({
        type: "ww:config:set",
        config: {
          ...aiConfig,
          aiProvider: "openai",
          aiBaseUrl: baseUrl,
          aiModel: model,
          retention: "medium",
        },
      });
      await page.route(url, (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html lang="en"><main><article>${rows[0].html}<div data-article-part="body">${rows
            .slice(1)
            .map((r) => r.html)
            .join("")}</div></article></main></html>`,
        }),
      );
      await page.goto(url);
      const links = page.locator("main [data-source] a");
      await expect(links).toHaveCount(21);
      await openController();
      await expect.poll(() => calls.length).toBeGreaterThan(0);
      await links.evaluateAll((anchors) =>
        anchors.forEach((a) => a.classList.add("hover")),
      );
      resume();
      const firstJob = pageMessages
        .slice(messagesBefore)
        .find((m) => m.type === "ww:job:start");
      const firstSize = firstJob.input.blocks.length;
      assert.ok(firstSize > 0 && firstSize < rows.length);
      await finishReading();
      const requestCount = calls.length;
      assertCalls(firstSize);
      await assertRendered(page, rows);

      const paragraph = page.locator(`[data-wordweave-post="${cited}"]`);
      const sentences = [
        byId.get(cited).source.split(label)[0],
        `[${label}](<${byId.get(cited).href}>)${rest}`,
      ];
      for (const [i, candidate] of cards().entries()) {
        await paragraph
          .getByRole("button", {
            name: `查看词卡：${candidate.text}`,
            exact: true,
          })
          .click();
        await expect(page.locator(".word-card .sentence").first()).toHaveText(
          sentences[i],
        );
        await page.getByRole("button", { name: "关闭词卡" }).click();
      }
      await page.evaluate(
        (ids) => {
          document
            .querySelectorAll("main [data-source] a")
            .forEach((a) => a.classList.add("visited"));
          for (const id of ids)
            document.querySelector(`[data-wordweave-post="${id}"]`).remove();
        },
        ["b12", cited, broken],
      );
      await assertRendered(page, rows);
      await restore();
      assert.deepEqual(
        await links.evaluateAll((anchors) => anchors.map((a) => a.href)),
        rows.filter((row) => row.href).map((row) => row.href),
      );
      await page.getByRole("button", { name: "显示翻译", exact: true }).click();
      await assertRendered(page, rows);
      const starts = pageMessages
        .slice(messagesBefore)
        .filter((m) => m.type === "ww:job:start");
      assert.equal(starts.length, 2);
      assert.ok(starts[1].previousJobId);
      assert.deepEqual(
        starts.flatMap((job) => job.input.blocks.map((b) => b.id)),
        rows.map((r) => r.id),
      );
      assert.equal(providerRequests.length - before, requestCount);
      report(
        "Synthetic X article through packaged worker and Chromium: 73 ordered translations, 64/64 body, 21 links, two card citations, two reading windows with one mocked single-row retry. Link restyles, three removed translations and display toggles cost no extra requests",
      );
    } finally {
      resume();
      await sendData({ type: "ww:key:clear" });
      worker.revokeAiAccess(permission);
      await page.unroute(url);
    }
  }
  return { endpoint: `${baseUrl}/chat/completions`, reply, check };
}
