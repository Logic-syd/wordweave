# 语境翻译插件 · Wordweave Translation Extension

[简体中文](#简体中文) · [English](#english) · [开发与验证 / Development](#development)

## 简体中文

**2.0.0 已在 [Chrome 网上应用店](https://chromewebstore.google.com/detail/mmopomngnbeogjchjlbcegphejjpkfll) 上架。** 当前版本为 2.0.4，尚未提交审核。[发布指南](../docs/extension-release.md)记录了上架基线和补丁版本的编号规则。

语境把网页译成学习版，在译文中保留部分原文词组。支持**英译中、德译中和德译英**。插件独立运行，无需登录[阅读器](../README.md#简体中文)或启动[听说工作台](../workbench/README.md#简体中文)。

### 翻译与阅读

1. 打开有英文或德文正文的网页，点工具栏的语境图标。选择原文和译文语言。德语网页选「Deutsch」，再选「简体中文」或「English」。
2. 点「翻译本页」，或先在网页选中文字，再点「翻译选中段落」。普通网页和 X 长文从当前阅读位置开始，滚动时继续发送附近待译段落。点「翻译剩余全文」可处理其余部分。
3. 点保留的原文表达查看释义、原句和发音。免费和 AI 翻译按本次识别的原文顺序累计词数。少、中、多三档分别约每 35、20、12 词保留一个表达。没有合适的表达时，保留完整译文。释义可设为首次、始终或点击时显示。
4. 点「恢复原文」暂停后续批次。「显示翻译」重现已有结果。「继续随读随译」才恢复按阅读位置翻译。个别段落校验失败时，插件保留该段原文并继续翻译后文。点「定位未译」查看位置，点「补译缺失 N 段」仅重试这些段落。遇到鉴权失败、限流或网络故障时，后续请求会暂停。

点右上角「换肤」，可选择樱花粉、雾蓝、松叶绿或石墨灰，显示模式可跟随系统、浅色或深色。外观保存在本机，切换时不重新翻译。

### 本机生词本与备份

「优先保留生词」和「高亮已收藏词」默认开启，可在生词本分别关闭。新翻译在原有密度内优先选择释义匹配的收藏词。高亮会用主题色标出译文中已收藏的原文词，收藏和移除后即时更新。

展开网页上的语境面板，在「同一词义保留次数」中选择每页仅 1 次、每页最多 2 次（默认）或不限制。超出次数后直接显示对应译文。改动立即生效，不重新翻译。「保留原文词的释义」只控制括号里的释义。

点词卡上的「加入生词本」保存，点「已加入」移除。打开「生词本」可按语言筛选、搜索和查看原句。容量为 4 MiB，满后需手动移除词条。清除翻译缓存不会删除生词。

**卸载或换设备前先导出 JSON。** 卸载会删除本机生词。备份包含原句，可能涉及隐私。导入前可预览，确认后仅添加缺少的词义，旧备份可能恢复已删除的词。[网页单词库](https://weavie.netlify.app/vocabulary)单独存储，打开链接不会传送生词或 Key。本版未开放网页配对或云同步。

### 使用自己的 Key

默认免费翻译将待译文字发给 Google。若使用 AI，在「翻译服务」选 OpenAI、Claude、Grok、DeepSeek 或自定义接口。核对接收域名，填入对应的 API Key，点「知晓并保存 AI 设置」。Chrome 请求授权时再次核对域名。

- **所选接口会直接接收正文和 Key，包括自定义接口。** 请只翻译有权发送的内容。语境服务器不接收正文或 Key。保存设置不调用模型。「测试连接」仅查询模型列表，模型留空时首次翻译也会查询。
- Key 仅保存在 `chrome.storage.session`，保存后不回显。浏览器重启、插件禁用、重载或更新后需补填。会话存储并非加密密码库。
- AI 服务商按账户计费，聊天订阅不保证包含 API 额度。长文分批处理，格式错误且无法本机修复时，每个出错批次最多自动重试一次。重试可能另行收费，已发出的请求无法撤回。失败时不会自动切换服务。
- 网页悬浮按钮默认关闭。开启时需要所有 HTTPS 网页权限，显示按钮不会发送正文。关闭后可在 Chrome 扩展设置另行撤销权限。

### 边界

先展开原文并等正文加载完成。遇到超长内容，按提示分节翻译。普通网页每批最多 80 段、20,000 字符，选区和普通 X 帖子限一批。X 长文每次最多 240 段、60,000 字符。代码和链接目标在本机保护，链接文字随上下文翻译。

网页改版或登录限制可能影响识别。PDF、图片文字、视频字幕、画布单元格、输入框和浏览器内部页面不在支持范围内。机器翻译和词卡释义可能出错，重要内容请核对原文。

[隐私说明](PRIVACY.md) · [使用须知](USAGE.md) · [主流程回归用例](../docs/extension-core-regression.md) · [报告问题](https://github.com/Logic-syd/wordweave/issues)（请勿提交 Key 或私密正文）

## English

**Version 2.0.0 is live on the [Chrome Web Store](https://chromewebstore.google.com/detail/mmopomngnbeogjchjlbcegphejjpkfll).** Version 2.0.4 is awaiting submission. The [release guide](../docs/extension-release.md) records the published build and patch numbering policy.

Wordweave keeps selected source expressions in translated pages. It supports **English to Simplified Chinese and German to Simplified Chinese or English**. The extension runs independently of the [reader](../README.md#english) and [listening workbench](../workbench/README.md#english). The interface is in Chinese.

### Reading a page

1. Open a page with visible English or German text. Click the toolbar icon and choose the source and target languages. For German, select **Deutsch**, then **简体中文** or **English**.
2. Choose **翻译本页** to translate the page or select text first and choose **翻译选中段落**. On regular pages and long X articles, scrolling sends nearby untranslated paragraphs to the selected service. Choose **翻译剩余全文** to translate the rest.
3. Click a source expression for its meaning, original sentence and pronunciation. Free and AI translation count source words across paragraphs in reading order. Low, medium and high density aim for one expression per 35, 20 and 12 source words respectively. Where no expression fits, the translation can appear without a card.
4. Choose **恢复原文** to pause and restore the page. **显示翻译** shows existing results. **继续随读随译** resumes translation as you scroll. If a single paragraph fails validation, you can keep reading the rest. Use **定位未译** to find untranslated passages and **补译缺失 N 段** to retry only those passages. Authentication failures, rate limits and connection errors pause further requests.

Select **换肤** (Themes) to choose pink, blue, green or gray and a system, light or dark display mode. Changing themes keeps the current translation.

### Local vocabulary notebook and backups

**优先保留生词** (prioritize saved expressions) and **高亮已收藏词** (highlight saved expressions) are independently enabled by default in the notebook. Priority applies to new translations within the density limit. Highlights use your theme color and update when you save or remove an expression.

In the reading panel, **同一词义保留次数** limits repeated expressions with the same meaning to once or twice per page (twice by default), or lets you turn the limit off. Later occurrences show the translated text. Changes apply immediately without retranslating. Gloss display controls only the explanation in parentheses.

Use **加入生词本** on a card to save it and **已加入** to remove it. Open **生词本** to search and filter by language. The notebook has a 4 MiB limit. Remove entries manually to free up space. Clearing the translation cache leaves saved words intact.

**Export JSON before uninstalling or switching devices.** Uninstalling removes local entries. Backups can contain private sentences. Review the import preview before confirming. Imports add missing meanings and can restore previously deleted entries. [Web vocabulary](https://weavie.netlify.app/vocabulary) stores a separate collection. Pairing and cloud sync are disabled in this release.

### Translation services and permissions

Free mode sends text to Google. For AI translation, select OpenAI, Claude, Grok, DeepSeek or a custom endpoint in **翻译服务**. Verify the destination before entering a key, saving with **知晓并保存 AI 设置** and approving Chrome's host permission.

- **The selected endpoint receives the text and API key directly.** This includes custom endpoints. Wordweave servers receive neither. Only send text you have permission to share. Saving makes no model call. Testing the connection only lists models. The first translation also queries this list if you leave the model blank.
- The extension keeps the key in `chrome.storage.session` without displaying it again. Re-enter it after restarting Chrome or disabling, updating or reloading the extension. Session storage offers no encrypted vault protection.
- Providers may bill each batch and retry. A chat subscription may exclude API access. Each batch with an unrecoverable format error can retry once automatically. Sent requests cannot be recalled. Failures never switch providers automatically.
- The optional floating button requires access to all HTTPS sites. Displaying it sends no page content. You can revoke the permission separately in Chrome's extension settings.

### Scope and limits

Expand the original text first. Each batch handles up to 80 blocks and 20,000 characters. Selections and ordinary X posts must fit in one batch. Long X articles have a limit of 240 blocks and 60,000 characters per run. Code and link destinations stay protected locally. Link text is translated in context.

Site changes and sign-in restrictions can affect extraction. PDFs, image text, subtitles, canvas cells, form fields and browser-internal pages are out of scope. Check important translations and definitions against the original.

[Privacy](PRIVACY.md#english) · [Usage and fees](USAGE.md#english) · [Report an issue](https://github.com/Logic-syd/wordweave/issues) without credentials or private text.

## Development

### 开发版试用

使用 Node.js 24 和 npm，在仓库根目录执行。插件无需网站服务或数据库。

Use Node.js 24 and npm from the repository root. No web server or database is required.

```sh
npm ci
npm run extension:dev
```

在 `chrome://extensions` 开启开发者模式，加载已解压的 `extension/dist/`。改动后重新构建、重载插件并刷新网页。更新开发版请沿用原目录，避免生成独立的扩展 ID。

In `chrome://extensions`, enable Developer mode and load `extension/dist/` as an unpacked extension. Rebuild, reload the extension and refresh the page after changes. Keep the same directory to preserve the development extension ID.

### 验证

首次运行浏览器检查前执行 `npx playwright install chromium`。可通过 `CHROMIUM_PATH` 指定本机 Chromium。

Before the first browser check, run `npx playwright install chromium`. Set `CHROMIUM_PATH` to use an existing installation.

| Command | 用途 | Purpose |
| --- | --- | --- |
| `npm run test:extension:unit` | 插件单元测试 | Extension unit tests |
| `npm run test:extension:check` | 类型、翻译、页面、弹窗及构建产物离线回归 | Offline regression including types, translation, pages, UI and built files |
| `npm run test:extension:forums -- --strict` | 严格复测论坛缺陷 | Strict forum regression |
| `npm run eval:l1` / `npm run eval:l2` | 离线回放与盲评演练 | Offline evaluation and blind review practice |
| `npm run extension:release` | 回归后生成安装包、商店素材和校验记录 | Run checks and generate the candidate, listing assets and checksums |
| `npm run extension:gate -- "private.json" "scores.json"` | 传入盲号分配表和导出的评分，核对[版本放行条件](../docs/extension-translation-evaluation.md#版本放行条件) | Check the tested ZIP and score the original review files offline |

[CI](../.github/workflows/extension-regression.yml) 使用本地模拟服务。完整回归报告在 `test-results/extension-check/summary.md`。本机备齐[三份存档](tests/fixtures/reading-pages.json)后，可为 `test:extension:check` 或 `extension:release` 加上 `-- --require-snapshots`。原生安装、权限弹窗、升级和真实服务要单独验证。

CI uses mocked services. See `test-results/extension-check/summary.md` for the local report. Append `-- --require-snapshots` to the check or release command to require all three local archives. Test native installation, permission prompts, upgrades and live providers separately.

### 发布 / Release

运行发布命令后，检查 `extension/release/v2.0.4/`。确认放行命令退出码为 0、报告对应同一份 ZIP，再核对真机更新、隐私说明和使用须知。向原商店条目上传 `wordweave-chrome-2.0.4.zip`。构建不会自动提交审核。

Review `extension/release/v2.0.4/` after packaging. Check that the translation gate exits with code 0 for that ZIP, test the native upgrade and verify both public notices. Upload only `wordweave-chrome-2.0.4.zip` to the existing store item. The build never submits for review.

- [发布说明 / Release guide](../docs/extension-release.md) · [商店提交 / Store submission](store/chrome/submission.md)
- [回归流程 / Regression](../docs/extension-regression-workflow.md) · [翻译评测 / Evaluation](../docs/extension-translation-evaluation.md) · [论坛用例 / Forums](../docs/extension-prelaunch-bugs.md)
- [学习译文 / Shared draft](../src/lib/learning-draft.ts) · [本地词典 / Dictionary](data/README.md) · [德语规则 / German rules](src/german-draft.ts) · [德语设计 / German design](../docs/extension-german.md)
- [外观 / Themes](../docs/extension-appearance.md) · [生词本 / Notebook](../docs/extension-notebook.md)
