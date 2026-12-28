# 语境插件隐私说明 · Wordweave Extension Privacy Notice

适用于 2.0.4，更新于 2026-12-25。本说明不适用于旧版安装包或独立网页版。第三方费用、功能与支持范围见[使用须知](USAGE.md)。

## 简体中文

### 用途限制

语境仅为用户主动选择的翻译、阅读辅助、本机生词本、设置和缓存处理数据。不出售用户数据，不用于广告、用户画像、信用评估或放贷决定，不为与这些功能无关的目的转移数据。语境运营者不接收正文或 Key；用户选择的第三方翻译服务会按下文所述接收请求。插件的数据使用与传输遵循 [Chrome 网上应用店用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/user-data/)，包括 Limited Use 要求。

### 正文与 Key 的去向

你主动点击翻译后，插件读取当前英语或德语网页正文或选中段落。免费模式把待译文字发送给 Google 的 `translate.googleapis.com`，使用 HTTPS 请求参数。AI 模式把待译段落、翻译要求和你填写的 API Key 直接发送给你选择的服务商：OpenAI（`api.openai.com`）、Anthropic（`api.anthropic.com`）、xAI（`api.x.ai`）、DeepSeek（`api.deepseek.com`），或自定义接口。不额外发送网页标题和来源网址；这些信息若出现在所选正文里，仍会随正文发送。自定义接口的运营者也会接收 Key 和正文。

点击「翻译本页」后，普通网页和 X 长文默认随读随译。插件在本机判断阅读位置，先把当前屏幕附近的段落发给所选服务。滚动时，附近还没翻译的段落会发给同一服务。插件不发送滚动位置，也不记录阅读轨迹。

新安装默认免费，不预选 AI 服务商。保存前会显示请求的接收域名，切换服务商或修改地址会清空待填写的 Key。保存设置不会调用模型；点击「测试连接」，或未指定模型时首次翻译，会使用 Key 查询模型列表。翻译失败不会自动切换服务。

如果 AI 返回的格式有误，插件会先尝试在本机修复。无法安全修复时，插件可能将出错批次的待译内容和翻译要求重新发送到同一接口。如果首轮 AI 底稿逐段对应原文，但链接标记损坏，插件只补发受影响段落的文字（含链接的可见文字），链接仍保留在原文中。每个因格式错误而重试的批次最多自动重发一次，服务商可能另行计费。

正文和 Key 不发送给语境服务器；Key 不交给正在阅读的网页或内容脚本。服务商会接收 IP 等连接信息，并可能记录请求，保存和使用规则取决于其政策。插件无法撤回已经发送的请求。插件不会自动读取全部浏览历史，也未加入广告或行为统计服务。

点击词卡发音时，词语交由浏览器或系统的对应英语／德语语音服务朗读。部分语音可能使用在线服务，数据处理取决于浏览器、系统和所选语音。

网页链接的可见文字随正文一起翻译。插件在本机保护链接目标地址、链接标题、原始代码、图片与 HTML。免费模式下，如果 Google 改写代码保护标记，插件可能重新发送代码周围的文字。如果链接边界标记损坏，插件会去掉这些标记，将该段文字（含可见链接文字）自动重发给 Google 补译一次。补译时仍按上述规则保护链接和代码。

免费模式的生词筛选与词典释义使用插件内置数据，在本机完成，不为打开词卡或查词额外发送请求。

### 本机存储

启用悬浮按钮时，授权操作编号和当前标签页编号仅暂存在浏览器会话内，供后台在弹窗关闭后完成本次授权。待处理操作在 5 分钟后失效；完成或取消后清除，不发送到外部服务。

点击保存 AI 设置时，本次 Key、服务地址及保存操作编号先暂存于同一受信任的会话存储，让后台在授权弹窗关闭后仍能完成保存；仅在获得对应域名权限后启用。完成或收到拒绝／取消结果后清除暂存；未完成的保存请求在 5 分钟后失效，在后台再次处理时清理。保存过程不向外部服务发送 Key 或正文。

- API Key 仅存于扩展的 `chrome.storage.session` 会话存储，仅插件受信任页面和后台可访问，不写入长期设置或翻译缓存。关闭设置页、后台暂时休眠不会清除 Key；重启浏览器、禁用、更新或重新加载插件后需重新填写。
- 设置页和弹窗通过消息只获取“已配置”状态，不获取保存的完整 Key。保存后清空输入框；普通偏好修改不要求重新填写 Key。只有用户输入新 Key 时才向后台提交凭据。
- 主题色、显示模式、翻译偏好、服务地址和模型名称存于 `chrome.storage.local`，不通过浏览器账号同步。切换外观不会发送网页内容或重新翻译。
- 标题、来源网址、原文和译文缓存在本机。同一篇文章的多次小请求可合并计为一批。缓存最多 20 批、总计不超过 3 MiB，超限自动淘汰旧结果。
- 为了在翻译中断后仍能收藏已显示的词卡，插件会在受信任的浏览器会话存储中暂存词卡编号、词语、语言、词性、释义和原句。写入翻译结果后清理暂存。中断时的暂存可随翻译缓存一起清除，浏览器会话结束时也会清除。只有点击「加入生词本」才会收藏词卡。
- 从旧版升级时，将原来长期保存的 Key 转入本次会话并移除长期副本，同时清除旧版网站访问令牌。旧版文章和收藏记录单独保留，本版不提供文章库界面。

会话存储不是加密密码库，无法保证受损设备或受损插件上的密钥安全。插件不会与语境网页版自动同步。

### 本机生词本与备份文件

「优先保留生词」和「高亮已收藏词」默认开启，可在生词本分别关闭。匹配和重复次数控制都在本机完成。后台只向当前阅读页的插件脚本返回对应词卡的高亮编号。高亮在页面上可见。生词本和收藏原句不会附加到翻译请求中，当前待译正文仍发给所选服务。

点击「加入生词本」后，插件在当前浏览器的 `chrome.storage.local` 中保存词条编号、语言、原形、原文词形、词性、释义、加入时间和最多 200 个字符的原文语境。语境会去掉代码和链接目标。生词本不另存网页标题、来源网址、文章全文或 API Key。相同语言、标准化原形、词性和释义的词条只保存一份。

生词本上限为 4 MiB，不自动删除旧词条。可以在生词本中移除词条，也可以在词卡上点击「已加入」移除。保存、搜索、移除和导出都在本机完成，无需新增权限，不向翻译服务或语境发送生词，不提供云端同步。

点击「网页单词库」只会在新标签页打开网站，不会传送生词、原句或 API Key。网页和插件各自保存数据，本版未开放网页配对。

在插件生词本点「导出 JSON」可备份全部词条和语境。「导入 JSON」只在本机读取你选中的文件，预览并确认后添加缺少的词义，不覆盖现有词条。旧备份可能恢复已删除的词。卸载插件会删除本机生词本，请提前备份。备份可能含私人原句，请妥善保管，分享前检查内容。

### 权限与删除

网页悬浮按钮默认关闭。主动开启时会请求 `https://*/*` 权限，在 HTTPS 网页中注册仅顶层页面运行的内容脚本，用来显示按钮；显示按钮本身不提取或上传正文。点击后才按当前翻译服务发送待译内容。关闭开关会注销后续注入并隐藏已有按钮；已授予的网站权限需在 Chrome 扩展设置中另行撤销，撤销后按钮也会停用。按钮开关仅保存于本机。

`activeTab` 和 `scripting` 用于点击后读取当前网页、展示或恢复译文；`storage` 用于设置、会话凭据、生词本和缓存。Google 域名权限支持免费翻译；配置 AI 时仅申请所选服务的域名权限。自定义服务要求 HTTPS，本机调试允许 localhost / 127.0.0.1 的 HTTP。

设置中的「清除 Key」会删除保存的凭据并切回免费翻译，保留缓存。清除或替换 Key、改变接收地址或切回免费模式时，会停止相关 AI 翻译与模型列表查询，取消尚未发送的段落和重试，并尝试中断进行中的请求。已发送的请求无法撤回，服务商仍可能完成处理并计费；如需停用 Key，请到服务商控制台撤销。「清除翻译缓存」只删除当前翻译缓存，保留生词本、旧版文章和收藏。卸载插件会删除全部插件本机数据；不会删除服务商已收到的数据。

联系：[GitHub Issues](https://github.com/Logic-syd/wordweave/issues)。该页面公开，请勿提交 Key、密码或私人文章。数据处理变化时随插件版本更新本说明。

## English

Applies to version 2.0.4, updated 2026-12-25. This notice does not cover older packages or the separate web app. See the [usage notice](USAGE.md#english) for third-party fees, features, and support scope.

### Limited use

Wordweave handles data only for user-initiated translation, reading assistance, the local notebook, preferences and caching. It does not sell user data, use it for advertising, profiling, creditworthiness or lending decisions, or transfer it for unrelated purposes. Wordweave's operator does not receive page content or keys; the translation provider chosen by the user receives requests as described below. The extension's use and transfer of data complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data/), including its Limited Use requirements.

### Where content and keys are sent

When you initiate translation, the extension reads the current English or German article or selected paragraphs. Free mode sends text to Google's `translate.googleapis.com` using HTTPS query parameters. AI mode sends the selected paragraphs, translation instructions, and your API key directly to the selected provider: OpenAI (`api.openai.com`), Anthropic (`api.anthropic.com`), xAI (`api.x.ai`), DeepSeek (`api.deepseek.com`), or your custom endpoint. The page title and source URL are not attached separately; any such information within the selected text is still sent. A custom endpoint's operator also receives the key and text.

When you select **翻译本页** on a regular web page or long X article, Wordweave starts with paragraphs near the current screen. As you scroll, it sends nearby untranslated paragraphs to the same service. Wordweave determines your position locally. It does not send scroll positions or record your reading path.

New installations default to free translation, with no AI provider selected. The receiving domain is shown before saving; changing providers or addresses clears the key input. Saving settings does not call a model. Testing the connection, or translating without a specified model, queries the provider's model list using your key. A failed translation never switches providers automatically.

If an AI response has a formatting error, Wordweave first tries to repair it locally. If that fails, Wordweave may resend the affected batch of text and translation instructions to the same endpoint. If the initial AI draft matches the source paragraphs but has damaged link markers, the retry includes only the affected paragraphs, including visible link text. The original links remain on the page. Each batch can receive at most one automatic retry for formatting errors. The provider may charge for that retry.

Content and keys are not sent to Wordweave servers. Keys are not passed to the webpage or content scripts. Providers receive connection information such as your IP address and may log requests according to their own policies. Sent requests cannot be recalled. The extension does not automatically read your full browsing history and includes no advertising or behavioral analytics service.

Clicking pronunciation sends the word to the browser or operating system's English or German speech service. Some voices may use online services; data handling depends on the browser, system, and selected voice.

Visible link text is translated with the surrounding prose. Wordweave protects link destinations, link titles, original code, images and HTML locally. In free mode, if Google changes code markers, Wordweave may resend the surrounding text. If link markers are damaged, Wordweave removes those markers and automatically resends the affected paragraph, including visible link text, to Google for one retry. The same protections apply during recovery.

Free-mode vocabulary selection and dictionary meanings use bundled data locally, without extra lookup or word-card requests.

### Local storage

When enabling the floating button, a request identifier and current tab identifier are held only in session storage so the background can finish after the popup closes. Pending intent expires after five minutes and is cleared on completion or cancellation. These identifiers are not sent to external services.

Saving AI settings first stages the submitted key, destination and save identifier in the same trusted session storage so the worker can finish after the permission prompt closes the popup. These settings become active only with access to the matching host. Staging is cleared after completion or an explicit denial/cancellation; incomplete saves expire after five minutes and are removed when the worker next processes them. Saving sends no key or text to external services.

- Keys are held only in the extension's `chrome.storage.session`, accessible to trusted extension pages and the background worker. They are not written to persistent preferences or translation caches. Closing settings or suspending the worker does not clear the key. Restarting the browser, disabling, updating, or reloading the extension requires entering it again.
- Settings and popup messages return only whether a key is configured, never the saved key itself. Saving clears the input. Preference changes do not require re-entering a key; credentials are submitted to the worker only when you enter a new key.
- Theme, display mode, translation preferences, service addresses and model names use `chrome.storage.local`, without browser-account synchronization. Changing appearance does not send page content or trigger translation.
- Titles, source URLs, source text, and translations are cached locally. Several small requests for the same article can count as one batch. The cache holds up to 20 batches and 3 MiB in total. Older results are evicted automatically.
- To keep displayed words available for bookmarking during interruptions, the extension temporarily holds card identifiers, words, languages, parts of speech, meanings and source sentences in trusted browser session storage. It removes this copy after caching the translation result. Interrupted work can be cleared with the translation cache or by ending the browser session. A card enters the notebook only when you choose to save it.
- Upgrading moves an older persistently saved key into the current browser session and removes its persistent copy, along with obsolete website-access tokens. Older article and favorite records are preserved separately; this version has no article-library interface.

Session storage is not an encrypted vault and cannot ensure key safety on a compromised device or extension. The extension does not automatically sync with the Wordweave website.

### Local vocabulary notebook and backup files

Priority and highlighting are enabled by default and can be turned off separately in the notebook. Matching and repetition limits run on this device. The background worker returns only matching card IDs to the extension script on the current page. Highlights are visible on screen. The notebook and saved examples are never appended to translation requests. The current text still goes to your chosen translation provider.

Clicking **加入生词本** saves the entry ID, language, lemma, word form, part of speech, meaning, time saved and up to 200 characters of original context to `chrome.storage.local` in the current browser profile. The excerpt excludes code and link destinations. Notebook entries omit the page title, source URL, full article and API key. The notebook keeps one entry per source language, normalized lemma, part of speech and meaning.

The notebook has a 4 MiB limit and never evicts older entries automatically. Remove an entry in the notebook or by clicking **已加入** on the card. Saving, searching, removing and exporting entries take place locally without additional permissions or network requests. There is no cloud sync.

The web vocabulary link opens a separate tab without sending entries, sentences or API keys. The website and extension store data separately. Web pairing is unavailable in this release.

Use **导出 JSON** to back up all entries and excerpts. **导入 JSON** reads the selected file locally. Preview and confirm to add missing senses without overwriting existing entries. An older backup may restore deleted words. Uninstalling removes your local notebook, so export it first. Backups can contain private text. Keep them safe and check before sharing.

### Permissions and deletion

The floating page button is off by default. Enabling it requests optional `https://*/*` access and registers a top-frame content script on HTTPS pages to display the button. Displaying it does not extract or upload page text; clicking translates through the currently selected service. Disabling unregisters future injection and hides existing buttons. Previously granted site access can be revoked separately in Chrome; revocation also disables the button. Its preference is stored locally.

`activeTab` and `scripting` read the current page and display or restore text after your click. `storage` holds preferences, session credentials, the notebook and caches. Google host access enables free translation; configuring AI requests access only to the chosen provider's host. Custom endpoints require HTTPS, with HTTP allowed for localhost / 127.0.0.1 development.

**Clear key** removes saved credentials and switches to free mode while retaining the cache. Clearing or replacing a key, changing its destination, or switching to free mode stops related AI translations and model discovery, cancels unsent paragraphs and retries, and attempts to abort in-flight requests. Already sent requests cannot be recalled and providers may still process and charge for them; revoke a key at your provider to disable it. **Clear translation cache** removes the current cache without deleting notebook entries, legacy articles or favorites. Uninstalling removes all local extension data, but does not delete data already received by providers.

Contact: [GitHub Issues](https://github.com/Logic-syd/wordweave/issues). This is a public page; do not post keys, passwords, or private articles. This notice will be updated with versions that change data handling.
