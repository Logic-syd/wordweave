# 语境插件隐私说明 · Wordweave Extension Privacy Notice

适用于 1.1.2，更新于 2026-12-12。本说明不适用于旧版安装包或独立网页版。第三方费用、功能与支持范围见[使用须知](USAGE.md)。

## 简体中文

### 用途限制

语境仅为用户主动选择的翻译、阅读辅助和本机设置／缓存处理数据。不出售用户数据，不用于广告、用户画像、信用评估或放贷决定，不为与这些功能无关的目的转移数据。语境运营者不接收正文或 Key；用户选择的第三方翻译服务会按下文所述接收请求。插件的数据使用与传输遵循 [Chrome 网上应用店用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/user-data/)，包括 Limited Use 要求。

### 正文与 Key 的去向

你主动点击翻译后，插件读取当前英语或德语网页正文或选中段落。免费模式把待译文字发送给 Google 的 `translate.googleapis.com`，使用 HTTPS 请求参数。AI 模式把待译段落、翻译要求和你填写的 API Key 直接发送给你选择的服务商：OpenAI（`api.openai.com`）、Anthropic（`api.anthropic.com`）、xAI（`api.x.ai`）、DeepSeek（`api.deepseek.com`），或自定义接口。不额外发送网页标题和来源网址；这些信息若出现在所选正文里，仍会随正文发送。自定义接口的运营者也会接收 Key 和正文。

新安装默认免费，不预选 AI 服务商。保存前会显示请求的接收域名，切换服务商或修改地址会清空待填写的 Key。保存设置不会调用模型；点击「测试连接」，或未指定模型时首次翻译，会使用 Key 查询模型列表。翻译失败不会自动切换服务。

正文和 Key 不发送给语境服务器；Key 不交给正在阅读的网页或内容脚本。服务商会接收 IP 等连接信息，并可能记录请求，保存和使用规则取决于其政策。插件无法撤回已经发送的请求。插件不会自动读取全部浏览历史，也未加入广告或行为统计服务。

点击词卡发音时，词语交由浏览器或系统的对应英语／德语语音服务朗读。部分语音可能使用在线服务，数据处理取决于浏览器、系统和所选语音。

网页链接的可见文字作为正文参与翻译；链接目标地址、原始代码、图片与 HTML 仍由本地保护和恢复。免费模式的生词筛选与词典释义使用插件内置数据，在本机完成，不为打开词卡或查词额外发送请求。代码保护标记被服务改写时，可能另行发送周围文字重试；链接边界标记被改写时保留该段原文，不拆开句子猜测链接位置。

### 本机存储

启用悬浮按钮时，授权操作编号和当前标签页编号仅暂存在浏览器会话内，供后台在弹窗关闭后完成本次授权。待处理操作在 5 分钟后失效；完成或取消后清除，不发送到外部服务。

点击保存 AI 设置时，本次 Key、服务地址及保存操作编号先暂存于同一受信任的会话存储，让后台在授权弹窗关闭后仍能完成保存；仅在获得对应域名权限后启用。完成或收到拒绝／取消结果后清除暂存；未完成的保存请求在 5 分钟后失效，在后台再次处理时清理。保存过程不向外部服务发送 Key 或正文。

- API Key 仅存于扩展的 `chrome.storage.session` 会话存储，仅插件受信任页面和后台可访问，不写入长期设置或翻译缓存。关闭设置页、后台暂时休眠不会清除 Key；重启浏览器、禁用、更新或重新加载插件后需重新填写。
- 设置页和弹窗通过消息只获取“已配置”状态，不获取保存的完整 Key。保存后清空输入框；普通偏好修改不要求重新填写 Key。只有用户输入新 Key 时才向后台提交凭据。
- 主题色、显示模式、翻译偏好、服务地址和模型名称存于 `chrome.storage.local`，不通过浏览器账号同步。切换外观不会发送网页内容或重新翻译。
- 标题、来源网址、原文和译文作为本机翻译缓存保存，最多 20 条、3 MiB，超限淘汰旧结果。
- 从旧版升级时，将原来长期保存的 Key 转入本次会话并移除长期副本，同时清除旧版网站访问令牌。旧版文章和收藏记录单独保留，本版不提供文章库界面。

会话存储不是加密密码库，无法保证受损设备或受损插件上的密钥安全。插件记录不与语境网页版同步。

### 权限与删除

网页悬浮按钮默认关闭。主动开启时会请求 `https://*/*` 权限，在 HTTPS 网页中注册仅顶层页面运行的内容脚本，用来显示按钮；显示按钮本身不提取或上传正文。点击后才按当前翻译服务发送待译内容。关闭开关会注销后续注入并隐藏已有按钮；已授予的网站权限需在 Chrome 扩展设置中另行撤销，撤销后按钮也会停用。按钮开关仅保存于本机。

`activeTab` 和 `scripting` 用于点击后读取当前网页、展示或恢复译文；`storage` 用于设置、会话凭据和缓存。Google 域名权限支持免费翻译；配置 AI 时仅申请所选服务的域名权限。自定义服务要求 HTTPS，本机调试允许 localhost / 127.0.0.1 的 HTTP。

设置中的「清除 Key」会删除保存的凭据并切回免费翻译，保留缓存。清除或替换 Key、改变接收地址或切回免费模式时，会停止相关 AI 翻译与模型列表查询，取消尚未发送的段落和重试，并尝试中断进行中的请求。已发送的请求无法撤回，服务商仍可能完成处理并计费；如需停用 Key，请到服务商控制台撤销。「清除翻译缓存」只删除当前翻译缓存，不删除旧版文章和收藏。卸载插件会删除全部插件本机数据；不会删除服务商已收到的数据。

联系：[GitHub Issues](https://github.com/Logic-syd/wordweave/issues)。该页面公开，请勿提交 Key、密码或私人文章。数据处理变化时随插件版本更新本说明。

## English

Applies to version 1.1.2, updated 2026-12-12. This notice does not cover older packages or the separate web app. See the [usage notice](USAGE.md#english) for third-party fees, features, and support scope.

### Limited use

Wordweave handles data only for user-initiated translation, reading assistance, and local preferences/cache. It does not sell user data, use it for advertising, profiling, creditworthiness or lending decisions, or transfer it for unrelated purposes. Wordweave's operator does not receive page content or keys; the translation provider chosen by the user receives requests as described below. The extension's use and transfer of data complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data/), including its Limited Use requirements.

### Where content and keys are sent

When you initiate translation, the extension reads the current English or German article or selected paragraphs. Free mode sends text to Google's `translate.googleapis.com` using HTTPS query parameters. AI mode sends the selected paragraphs, translation instructions, and your API key directly to the selected provider: OpenAI (`api.openai.com`), Anthropic (`api.anthropic.com`), xAI (`api.x.ai`), DeepSeek (`api.deepseek.com`), or your custom endpoint. The page title and source URL are not attached separately; any such information within the selected text is still sent. A custom endpoint's operator also receives the key and text.

New installations default to free translation, with no AI provider selected. The receiving domain is shown before saving; changing providers or addresses clears the key input. Saving settings does not call a model. Testing the connection, or translating without a specified model, queries the provider's model list using your key. A failed translation never switches providers automatically.

Content and keys are not sent to Wordweave servers. Keys are not passed to the webpage or content scripts. Providers receive connection information such as your IP address and may log requests according to their own policies. Sent requests cannot be recalled. The extension does not automatically read your full browsing history and includes no advertising or behavioral analytics service.

Clicking pronunciation sends the word to the browser or operating system's English or German speech service. Some voices may use online services; data handling depends on the browser, system, and selected voice.

Visible link text is translated as part of the prose. Link destinations, original code, images and HTML remain protected and restored locally. Free-mode vocabulary selection and dictionary meanings use bundled data locally, without extra lookup or word-card requests. If the service alters code protection markers, surrounding prose may be sent again. Damaged link-boundary markers leave the paragraph original rather than splitting the sentence and guessing link positions.

### Local storage

When enabling the floating button, a request identifier and current tab identifier are held only in session storage so the background can finish after the popup closes. Pending intent expires after five minutes and is cleared on completion or cancellation. These identifiers are not sent to external services.

Saving AI settings first stages the submitted key, destination and save identifier in the same trusted session storage so the worker can finish after the permission prompt closes the popup. These settings become active only with access to the matching host. Staging is cleared after completion or an explicit denial/cancellation; incomplete saves expire after five minutes and are removed when the worker next processes them. Saving sends no key or text to external services.

- Keys are held only in the extension's `chrome.storage.session`, accessible to trusted extension pages and the background worker. They are not written to persistent preferences or translation caches. Closing settings or suspending the worker does not clear the key. Restarting the browser, disabling, updating, or reloading the extension requires entering it again.
- Settings and popup messages return only whether a key is configured, never the saved key itself. Saving clears the input. Preference changes do not require re-entering a key; credentials are submitted to the worker only when you enter a new key.
- Theme, display mode, translation preferences, service addresses and model names use `chrome.storage.local`, without browser-account synchronization. Changing appearance does not send page content or trigger translation.
- Titles, source URLs, source text, and translations are cached locally, up to 20 entries or 3 MiB, with older entries evicted automatically.
- Upgrading moves an older persistently saved key into the current browser session and removes its persistent copy, along with obsolete website-access tokens. Older article and favorite records are preserved separately; this version has no article-library interface.

Session storage is not an encrypted vault and cannot ensure key safety on a compromised device or extension. Records are not synchronized with the Wordweave website.

### Permissions and deletion

The floating page button is off by default. Enabling it requests optional `https://*/*` access and registers a top-frame content script on HTTPS pages to display the button. Displaying it does not extract or upload page text; clicking translates through the currently selected service. Disabling unregisters future injection and hides existing buttons. Previously granted site access can be revoked separately in Chrome; revocation also disables the button. Its preference is stored locally.

`activeTab` and `scripting` read the current page and display or restore text after your click. `storage` holds preferences, session credentials, and caches. Google host access enables free translation; configuring AI requests access only to the chosen provider's host. Custom endpoints require HTTPS, with HTTP allowed for localhost / 127.0.0.1 development.

**Clear key** removes saved credentials and switches to free mode while retaining the cache. Clearing or replacing a key, changing its destination, or switching to free mode stops related AI translations and model discovery, cancels unsent paragraphs and retries, and attempts to abort in-flight requests. Already sent requests cannot be recalled and providers may still process and charge for them; revoke a key at your provider to disable it. **Clear translation cache** removes the current cache without deleting legacy articles or favorites. Uninstalling removes all local extension data, but does not delete data already received by providers.

Contact: [GitHub Issues](https://github.com/Logic-syd/wordweave/issues). This is a public page; do not post keys, passwords, or private articles. This notice will be updated with versions that change data handling.
