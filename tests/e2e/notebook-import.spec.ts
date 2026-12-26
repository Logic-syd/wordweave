import { createHash, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  notebookTransfer,
  type NotebookEntry,
} from "../../src/lib/notebook-transfer";

const en: NotebookEntry = {
  id: "1".repeat(32),
  language: "en",
  lemma: "vigilance",
  form: "vigilance",
  partOfSpeech: "noun",
  meaning: "警惕",
  sentence: "It is easy to relax your vigilance.",
  savedAt: 1755000000000,
};
const de: NotebookEntry = {
  ...en,
  id: "2".repeat(32),
  language: "de",
  lemma: "Erfahrung",
  form: "Erfahrungen",
  meaning: "经验",
  sentence: "Welche Erfahrungen hast du gemacht?",
};
const book = notebookTransfer([en, de]);

function choose(page: Page, value: unknown) {
  return page.locator('input[type="file"]').setInputFiles({
    name: "wordweave-vocabulary.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  });
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("wordweave-browser", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = reject;
    });
    try {
      return await new Promise<
        Record<
          string,
          {
            user: {
              status: string;
              reviewCount: number;
              knownStreak: number;
              dueAt: string;
            };
            id: string;
          }
        >
      >((resolve, reject) => {
        const req = db
          .transaction("data", "readonly")
          .objectStore("data")
          .get("learning");
        req.onsuccess = () => resolve(req.result?.words ?? {});
        req.onerror = reject;
      });
    } finally {
      db.close();
    }
  });
}

test("v1 export previews locally, cancels cleanly, persists review progress and skips duplicates", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (
      /\/api\/|vigilance|Erfahrungen/.test(r.url()) ||
      /vigilance|Erfahrungen/.test(r.postData() ?? "")
    )
      sent.push(r.url());
  });
  await page.goto("/vocabulary");
  const mixed = {
    version: 1,
    entries: [
      {
        ...en,
        href: "https://private.invalid",
        url: "private",
        apiKey: "omit",
      },
      de,
      en,
      { ...en, language: "fr" },
    ],
  };
  await choose(page, mixed);
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("新增 2 条");
  await expect(modal).toContainText("跳过重复词条 1 条");
  await expect(modal).toContainText("1 条格式不正确");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  expect(await saved(page)).toEqual({});
  await choose(page, mixed);
  await modal.getByText("确认导入 2 条").click();
  await expect(page.locator(".vocabulary-row")).toHaveCount(2);
  const words = Object.values(await saved(page));
  expect(words).toHaveLength(2);
  expect(
    words.every(
      (w) =>
        w.id.startsWith("local-word-") &&
        w.user.status === "LEARNING" &&
        !w.user.reviewCount,
    ),
  ).toBe(true);
  expect(JSON.stringify(words)).not.toMatch(/private|omit/);
  await page.getByLabel("搜索词条").fill("Erfahrungen");
  await expect(page.locator(".vocabulary-row")).toHaveCount(1);
  await page.locator(".appearance-details summary").click();
  await expect(page.locator(".appearance")).toContainText(de.sentence);
  await expect(page.locator(".appearance a")).toHaveCount(0);
  await page.locator(".vocabulary-word").click();
  await modal.getByRole("button", { name: "认识", exact: true }).click();
  await expect(modal.getByText("学习状态已保存")).toBeVisible();
  await page.keyboard.press("Escape");
  const original = await saved(page);
  expect(
    Object.values(original).some(
      (w) =>
        w.user.status === "KNOWN" &&
        w.user.reviewCount === 1 &&
        w.user.knownStreak === 1,
    ),
  ).toBe(true);
  await page.reload();
  await expect(page.locator(".vocabulary-row")).toHaveCount(2);
  await choose(page, book);
  await expect(modal).toContainText("这些词都已在单词库中");
  await expect(modal.getByText(/确认导入/)).toHaveCount(0);
  await modal.getByText("关闭").click();
  expect(await saved(page)).toEqual(original);
  expect(sent).toEqual([]);
  await page
    .locator(".vocabulary-row")
    .filter({ hasText: de.lemma })
    .getByText("听这个词")
    .click();
  await expect(page).toHaveURL(/\/listen\?word=local-word-/);
  await expect(page.getByRole("heading", { name: /Erfahrung/ })).toBeVisible();
  await page.getByRole("button", { name: "展开原文" }).click();
  await expect(
    page.getByText(de.sentence, { exact: true }).first(),
  ).toBeVisible();
});

async function failNextWebSave(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (args[1] === "learning") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Full", "QuotaExceededError");
      }
      return put.apply(this, args);
    };
  });
}

test("rejects malformed or oversized files, survives a failed write and retries once", async ({
  page,
}) => {
  await page.goto("/vocabulary");
  await choose(page, { version: 2, entries: [en] });
  await expect(page.locator("main [role=alert]")).toContainText(
    "无法读取此文件",
  );
  await choose(page, "x".repeat(4 * 1024 * 1024 + 1024));
  await expect(page.locator("main [role=alert]")).toContainText("4 MiB");
  await choose(page, book);
  const confirm = page.getByText("确认导入 2 条");
  await expect(confirm).toBeVisible();
  await failNextWebSave(page);
  await confirm.click();
  await expect(page.getByRole("dialog")).toContainText("本次没有写入");
  expect(await saved(page)).toEqual({});
  await confirm.click();
  await expect(page.locator(".vocabulary-row")).toHaveCount(2);
});

test("two tabs with the same preview cannot create duplicates", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  const tabs = [page, second];
  await Promise.all(
    tabs.map(async (p) => {
      await p.goto("/vocabulary");
      await choose(p, book);
      await expect(p.getByText("确认导入 2 条")).toBeVisible();
    }),
  );
  await Promise.all(tabs.map((p) => p.getByText("确认导入 2 条").click()));
  const counts = await Promise.all(
    tabs.map(async (p) => {
      const notice = p.getByText(/^已导入/);
      await expect(notice).toBeVisible();
      return (await notice.innerText()).match(/已导入 (\d+)/)?.[1];
    }),
  );
  expect(counts.sort()).toEqual(["0", "2"]);
  expect(Object.keys(await saved(page))).toHaveLength(2);
});

const official = "https://weavie.netlify.app";
const extensionId = "a".repeat(32);
type BridgeRequest = { type: string; token: string; entries?: NotebookEntry[] };

// Drain deferred asset loads before Playwright disposes our loopback responses.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

async function mockNotebookOrigin(
  page: Page,
  baseURL: string | undefined,
  receive: (id: string, request: BridgeRequest, hash: string) => unknown,
) {
  // Serve the local build under the official host without contacting production.
  if (
    !baseURL ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseURL).hostname)
  )
    throw new Error("Notebook tests require a local test server");
  await page.routeWebSocket("**/*", (route) => {
    // Next dev streams hydration metadata over HMR. Proxy this socket to
    // the local test server only. Production builds do not open it.
    const url = new URL(route.url());
    if (url.pathname !== "/_next/hmr") return;
    const socket = new WebSocket(
      baseURL.replace(/^http/, "ws") + url.pathname + url.search,
    );
    socket.binaryType = "arraybuffer";
    socket.onmessage = ({ data }) =>
      route.send(typeof data === "string" ? data : Buffer.from(data));
    route.onMessage((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
      else
        socket.addEventListener("open", () => socket.send(data), {
          once: true,
        });
    });
    route.onClose(() => socket.close());
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== official || url.pathname.startsWith("/api/"))
      return route.abort();
    const response = await page.request.get(
      baseURL + url.pathname + url.search,
      { headers: { "accept-language": "zh-CN" }, maxRedirects: 0 },
    );
    await route.fulfill({ response });
  });
  await page.exposeFunction("recordGrant", receive);
  await page.addInitScript(() => {
    Object.defineProperty(window.chrome, "runtime", {
      configurable: true,
      value: {
        sendMessage: (
          id: string,
          request: unknown,
          respond?: (res: unknown) => void,
        ) => {
          const receive = Reflect.get(window, "recordGrant");
          const result = receive(id, request, location.hash);
          if (!respond) return result;
          void result.then(respond);
        },
      },
    });
  });
}

test("claims a grant exactly once on the approved origin, scrubs the fragment and waits for confirmation", async ({
  page,
  baseURL,
}) => {
  const token = "12345678-1234-4a54-b5a3-b943e0100000";
  const id = extensionId;
  const calls: unknown[] = [];
  await mockNotebookOrigin(page, baseURL, (...args) => {
    calls.push(args);
    return book;
  });
  await page.goto(official + "/vocabulary#ww-notebook=" + id + "." + token);
  await expect(page.getByRole("dialog")).toContainText("新增 2 条");
  expect(calls).toEqual([[id, { type: "ww:notebook:claim", token }, ""]]);
  expect(await saved(page)).toEqual({});
  await page.getByText("确认导入 2 条").click();
  await expect(page.locator(".vocabulary-row")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".vocabulary-row")).toHaveCount(2);
  expect(calls).toHaveLength(1);
});

const pin = "284031";

async function syncFixture(page: Page, baseURL?: string) {
  const state = {
    wrongProof: false,
    rejectApply: false,
    session: "",
    remote: [de],
    calls: [] as BridgeRequest[],
  };
  await mockNotebookOrigin(page, baseURL, (id, request, hash) => {
    expect(hash).toBe("");
    state.calls.push(request);
    if (request.type === "ww:notebook:claim") {
      state.session = randomUUID();
      const token = state.wrongProof ? randomUUID() : request.token;
      const proof = createHash("sha256")
        .update(JSON.stringify([id, token, state.session, pin]))
        .digest("hex");
      return {
        ...notebookTransfer(state.remote),
        sync: { session: state.session, proof },
      };
    }
    if (request.token !== state.session) return { ok: false };
    if (request.type === "ww:notebook:close") return { ok: true };
    if (
      request.type === "ww:notebook:apply" &&
      request.entries &&
      !state.rejectApply
    ) {
      state.remote.push(...request.entries);
      return { ok: true, added: request.entries.length, duplicates: 0 };
    }
    return { ok: false };
  });
  const modal = page.getByRole("dialog");
  await page.goto(official + "/vocabulary");
  await choose(page, notebookTransfer([en]));
  await modal.getByText("确认导入 1 条").click();
  await expect(page.locator(".vocabulary-row")).toHaveCount(1);
  expect(state.calls).toEqual([]);
  const open = async (id = extensionId) => {
    // Simulate a fresh tab, not a hash-only navigation on the previous page.
    await page.goto("about:blank");
    const token = randomUUID();
    await page.goto(official + "/vocabulary#ww-notebook=" + id + "." + token);
    await expect(modal).toBeVisible();
    expect(state.calls.at(-1)).toEqual({ type: "ww:notebook:claim", token });
  };
  return {
    state,
    open,
    modal,
    pairing: modal.getByLabel("配对码"),
    context: modal.getByLabel("附带网页原句"),
    confirm: modal.getByRole("button", { name: "确认同步" }),
    applies: () =>
      state.calls.filter((call) => call.type === "ww:notebook:apply"),
  };
}

test("cancellation, wrong PIN and proof for another token never disclose browser words", async ({
  page,
  baseURL,
}) => {
  const { state, open, modal, pairing, confirm, applies } = await syncFixture(
    page,
    baseURL,
  );
  const original = await saved(page);
  await open();
  await modal.getByRole("button", { name: "取消" }).click();
  await expect(modal).toHaveCount(0);
  await expect
    .poll(() => state.calls.at(-1))
    .toEqual({
      type: "ww:notebook:close",
      token: state.session,
    });
  expect(applies()).toEqual([]);
  expect(await saved(page)).toEqual(original);

  await open();
  await pairing.fill("111111");
  await confirm.click();
  await expect(modal.getByRole("alert")).toBeVisible();
  expect(applies()).toEqual([]);
  expect(await saved(page)).toEqual(original);

  state.wrongProof = true;
  await open();
  await pairing.fill(pin);
  await confirm.click();
  await expect(modal.getByRole("alert")).toBeVisible();
  expect(applies()).toEqual([]);
  expect(JSON.stringify(state.calls)).not.toMatch(
    /vigilance|entries|local-word-/,
  );
  expect(await saved(page)).toEqual(original);
});

test("adds both ways with explicit confirmation, retains review progress and only trusts the paired extension", async ({
  page,
  baseURL,
}) => {
  const { state, open, modal, pairing, context, confirm, applies } =
    await syncFixture(page, baseURL);
  await page.locator(".vocabulary-word").click();
  await modal.getByRole("button", { name: "认识", exact: true }).click();
  await expect(modal.getByText("学习状态已保存")).toBeVisible();
  await page.keyboard.press("Escape");
  const original = await saved(page);
  const [web] = Object.values(original);
  expect(web.user.status).toBe("KNOWN");

  await open();
  await expect(context).not.toBeChecked();
  await pairing.fill(pin);
  expect(applies()).toEqual([]);
  await confirm.click();
  await expect(modal).toHaveCount(0);
  expect(applies()).toEqual([
    {
      type: "ww:notebook:apply",
      token: state.session,
      entries: [
        { ...en, id: expect.stringMatching(/^[0-9a-f]{32}$/), sentence: "" },
      ],
    },
  ]);
  const updated = await saved(page);
  expect(updated[web.id]).toEqual(web);
  expect(Object.values(updated)).toHaveLength(2);
  expect(Object.values(updated)).toContainEqual(
    expect.objectContaining({
      lemma: de.lemma,
      user: expect.objectContaining({ status: "LEARNING", reviewCount: 0 }),
    }),
  );

  const next = {
    ...en,
    id: "3".repeat(32),
    lemma: "handoff",
    form: "handoff",
    meaning: "交接",
    sentence: "Keep the handoff simple.",
  };
  await choose(page, notebookTransfer([next]));
  await modal.getByText("确认导入 1 条").click();
  await expect(modal).toHaveCount(0);
  await open();
  await expect(pairing).toHaveCount(0);
  await expect(context).not.toBeChecked();
  await context.check();
  expect(applies()).toHaveLength(1);
  await confirm.click();
  await expect(modal).toHaveCount(0);
  expect(applies()[1].entries).toEqual([
    { ...next, id: expect.stringMatching(/^[0-9a-f]{32}$/) },
  ]);
  expect((await saved(page))[web.id]).toEqual(web);
  state.remote = [de];
  await open("b".repeat(32));
  await expect(pairing).toBeVisible();
  expect(applies()).toHaveLength(2);
});

test("a new web favorite after preview requires a second, updated confirmation", async ({
  page,
  baseURL,
}) => {
  const { open, modal, pairing, confirm, applies } = await syncFixture(
    page,
    baseURL,
  );
  await open();
  await pairing.fill(pin);
  await page.evaluate(async () => {
    const connection = indexedDB.open("wordweave-browser", 1);
    await new Promise<void>((resolve, reject) => {
      connection.onerror = reject;
      connection.onsuccess = () => {
        const tx = connection.result.transaction("data", "readwrite");
        const store = tx.objectStore("data");
        const request = store.get("learning");
        request.onsuccess = () => {
          const data = request.result;
          data.words.second = {
            ...data.words[Object.keys(data.words)[0]],
            id: "second",
            lemma: "workflow",
            meaning: "工作流",
          };
          store.put(data, "learning");
        };
        tx.oncomplete = () => {
          connection.result.close();
          resolve();
        };
        tx.onabort = reject;
      };
    });
  });
  await confirm.click();
  await expect(modal.getByRole("alert")).toContainText("重新核对");
  await expect(modal).toContainText("workflow");
  expect(applies()).toHaveLength(0);
  await confirm.click();
  await expect(modal).toHaveCount(0);
  expect(applies()[0].entries).toHaveLength(2);
});

test("a local failure after extension confirmation retries only the web write", async ({
  page,
  baseURL,
}) => {
  const { open, modal, pairing, confirm, applies } = await syncFixture(
    page,
    baseURL,
  );
  const original = await saved(page);
  await open();
  await pairing.fill(pin);
  await failNextWebSave(page);
  await confirm.click();
  await expect(modal.getByRole("alert")).toContainText("插件已新增 1 条");
  expect(applies()).toHaveLength(1);
  expect(await saved(page)).toEqual(original);
  await modal.getByRole("button", { name: "重试网页保存" }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByText("网页新增 1 条，插件新增 1 条。")).toBeVisible();
  expect(applies()).toHaveLength(1);
  expect(Object.keys(await saved(page))).toHaveLength(2);
});

test("failed reverse write does not pair the extension and a fresh grant can retry", async ({
  page,
  baseURL,
}) => {
  const { state, open, modal, pairing, confirm } = await syncFixture(
    page,
    baseURL,
  );
  state.rejectApply = true;
  await open();
  await pairing.fill(pin);
  await confirm.click();
  await expect(modal.getByRole("alert")).toBeVisible();
  expect(state.remote).toEqual([de]);
  state.rejectApply = false;
  await open();
  await pairing.fill(pin);
  await confirm.click();
  await expect(modal).toHaveCount(0);
  expect(state.remote.map((w) => w.lemma)).toEqual([de.lemma, en.lemma]);
  expect(Object.values(await saved(page))).toHaveLength(2);
});

test("an unavailable pairing on the English mobile view can fall back to a file", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.addInitScript(() =>
    localStorage.setItem("wordweave.ui-language", "en"),
  );
  await page.goto("/vocabulary#ww-notebook=invalid");
  await expect(page.locator("main [role=alert]")).toContainText(
    "Could not connect",
  );
  expect(new URL(page.url()).hash).toBe("");
  await choose(page, book);
  await expect(page.getByRole("dialog")).toContainText("English 1, German 1");
  expect(
    await page
      .getByRole("dialog")
      .evaluate((d) => d.scrollWidth <= d.clientWidth),
  ).toBe(true);
  await page.getByText("Import 2", { exact: true }).click();
  await expect(page.locator(".vocabulary-row")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("exports only web favorites to a stable v1 file without examples or learning state", async ({
  page,
}) => {
  const { readFile } = await import("node:fs/promises");
  await page.goto("/vocabulary");
  await page.locator("summary").filter({ hasText: "插件生词本" }).click();
  const downloadButton = page.getByRole("button", { name: "导出网页收藏" });
  await downloadButton.click();
  await expect(page.getByText("没有可导出的网页收藏。")).toBeVisible();
  const other = {
    ...en,
    id: "3".repeat(32),
    lemma: "handoff",
    meaning: "交接",
  };
  const unsafe = {
    ...en,
    id: "4".repeat(32),
    meaning: "https://private.invalid",
  };
  await choose(page, notebookTransfer([en, de, other, unsafe]));
  const modal = page.getByRole("dialog");
  await modal.getByText("确认导入 4 条").click();
  await page
    .locator(".vocabulary-word")
    .filter({ hasText: other.lemma })
    .click();
  await modal.getByRole("button", { name: "已收藏" }).click();
  await expect(modal.getByText("已取消收藏")).toBeVisible();
  await page.keyboard.press("Escape");
  const original = await saved(page);
  // The download must not be restricted to the currently visible search results.
  await page.getByLabel("搜索词条").fill(de.lemma);
  await expect(page.locator(".vocabulary-row")).toHaveCount(1);
  const exportFile = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      downloadButton.click(),
    ]);
    expect(download.suggestedFilename()).toBe("wordweave-web-favorites.json");
    const payload = JSON.parse(await readFile(await download.path(), "utf8"));
    return payload;
  };
  const file = await exportFile();
  await expect(page.getByText(/已导出 2 条网页收藏。另有 1 条/)).toBeVisible();
  expect(file).toEqual(
    notebookTransfer(
      [en, de].map((w) => ({
        ...w,
        form: w.lemma,
        sentence: "",
        id: createHash("sha256")
          .update(
            JSON.stringify([
              w.language,
              w.lemma.toLowerCase(),
              w.partOfSpeech,
              w.meaning,
            ]),
          )
          .digest("hex")
          .slice(0, 32),
      })),
    ),
  );
  expect(await exportFile()).toEqual(file);
  expect(await saved(page)).toEqual(original);
  await choose(page, file);
  await expect(modal).toContainText("这些词都已在单词库中");
});
