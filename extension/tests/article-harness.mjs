// Run real content scripts against a local, network-isolated page.
// The Chrome bridge and translated text are deterministic fixtures.
export function articleHarness(browser, extractCode, contentCode, articleHtml) {
  async function fixture(
    html = articleHtml,
    url = "http://article.test/longform",
  ) {
    const page = await browser.newPage({
      viewport: { width: 1250, height: 900 },
    });
    page.setDefaultTimeout(10000);
    await page.route("**/*", (route) =>
      route.request().url() === url
        ? route.fulfill({
            body: html,
            contentType: "text/html; charset=utf-8",
            headers: {
              "Content-Security-Policy":
                "default-src 'none'; style-src 'unsafe-inline'",
            },
          })
        : route.abort(),
    );
    await page.goto(url);
    await page.evaluate(extractCode);
    return page;
  }
  async function command(page, type = "ww:open") {
    await page.evaluate(
      (type) =>
        window.contentListener(
          { type, scope: "article" },
          { id: "fixture", url: "chrome-extension://fixture/popup.html" },
          () => {},
        ),
      type,
    );
  }
  async function installController(page, options = {}) {
    await page.evaluate((options) => {
      window.inputs = [];
      window.retriedJobs = [];
      let polls = 0;
      let failedOnce = false;
      const results = (message) => {
        const index = Number(message.id.slice(1));
        const input = window.inputs[index];
        const blocks = options.titleOnly
          ? input.blocks.slice(0, 1)
          : input.blocks;
        return {
          ok: true,
          data: {
            id: message.id,
            status: "succeeded",
            revision: 1,
            article: {
              version: {
                paragraphs: blocks.map((block) => ({
                  sourceId: block.id,
                  segments: [
                    { type: "text", text: `完整段落测试译文 ${block.id}。` },
                  ],
                })),
                occurrences: [],
              },
            },
          },
        };
      };
      window.chrome = {
        runtime: {
          id: "fixture",
          getURL: () => "chrome-extension://fixture/",
          onMessage: {
            addListener: (listener) => {
              window.contentListener = listener;
            },
          },
          sendMessage: async (message) => {
            if (message.type === "ww:preferences:get")
              return {
                ok: true,
                data: {
                  retention: "medium",
                  glossMode: "first",
                  translationMode: options.mode ?? "free",
                },
              };
            if (message.type === "ww:job:start") {
              window.inputs.push(message.input);
              return {
                ok: true,
                data: { id: `j${window.inputs.length - 1}`, status: "running" },
              };
            }
            if (message.type === "ww:job:retry") {
              window.retriedJobs.push(message.id);
              return { ok: true, data: { id: message.id, status: "running" } };
            }
            if (message.type !== "ww:job:get") return { ok: true, data: null };
            if (options.missingIds && !failedOnce) {
              failedOnce = true;
              const response = results(message);
              const { version } = response.data.article;
              version.paragraphs = version.paragraphs.filter(
                (p) => !options.missingIds.includes(p.sourceId),
              );
              response.data.status = "failed";
              response.data.error = options.missingIds.length
                ? "翻译服务暂时无法连接。"
                : "浏览器存储空间不足。";
              return response;
            }
            if (options.failSecond && message.id === "j1" && !failedOnce) {
              failedOnce = true;
              return {
                ok: true,
                data: { id: "j1", status: "failed", error: "第二批测试失败" },
              };
            }
            if (options.holdFirst && polls++ === 0)
              return new Promise((resolve) => {
                window.finishPoll = () => resolve(results(message));
              });
            return results(message);
          },
        },
      };
    }, options);
    await page.evaluate(contentCode);
  }
  return { fixture, command, installController };
}
