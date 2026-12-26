# 语境插件使用须知 · Wordweave Extension Usage Notice

适用于插件 2.0.4，更新于 2026-12-25。本说明不适用于独立网页版或旧版安装包。

## 简体中文

免费翻译无需账号或 Key；AI 翻译是可选功能。接入自己的 API 前，请了解以下费用、数据与功能说明。

### 随读随译

在普通网页或 X 长文中点「翻译本页」，免费和 AI 模式都会先翻译当前屏幕上的完整段落，并预译下方约两屏和上方少量内容。停在原处时，插件不会继续发送远处的正文。滚动后，附近待译段落会发给同一服务商。

点「翻译剩余全文」，插件会按批次处理其余段落。「恢复原文」会暂停后续批次。「显示翻译」只显示已有译文，点「继续随读随译」才恢复按阅读位置翻译。

免费和 AI 翻译按本次识别的原文顺序累计词数。少、中、多三档分别约每 35、20、12 词保留一个表达。没有合适的表达时，保留完整译文。

个别段落校验失败时，插件保留该段原文并继续翻译后文。点「定位未译」查看位置，点「补译缺失 N 段」仅重试这些段落。遇到鉴权失败、限流或网络故障时，后续请求会暂停。

### 第三方服务与费用

免费模式使用 Google 普通翻译；AI 模式使用你选择的 OpenAI、Anthropic、xAI、DeepSeek 或自定义接口。服务商决定其价格、额度、可用性和数据处理规则，可能出现停服、限流或规则变化。语境无法保证第三方服务持续可用。

**API 调用可能产生费用，由服务商按你的账户计费，语境目前不代收这笔费用。** 聊天会员订阅不代表包含 API 额度，具体以服务商规则为准。长文会分批翻译。若 AI 返回的格式无法在本机修复，每个出错批次最多自动重试一次。同一 AI 任务手动重试时会跳过仍在缓存中且已通过检查的段落。重试仍使用同一服务商，可能产生额外费用。停止翻译或清除 Key 后，已发送的请求仍可能被处理和计费。保存设置不调用模型；「测试连接」使用 Key 查询模型列表。免费模式失败时不会自动切换为付费 AI。

### 正文与 Key 发给谁

AI 翻译时，待译正文和 Key 直接发送给你选择的接口，不经过语境服务器，Key 不交给正在阅读的网页。**自定义接口的运营者同样会接收正文和 Key，请确认接收域名可信。** 第三方会接收 IP 等连接信息，并可能按其政策保存请求。请确认你有权发送所选内容，并了解服务商的隐私政策。

Key 仅保存在扩展的本次浏览器会话存储，保存后不回显，不写入长期设置或翻译缓存。关闭设置页不会清除 Key；重启浏览器、禁用、更新或重新加载插件后需重新填写。会话存储不是加密密码库，不能保证受损设备或受损插件上的密钥安全。正文缓存、权限和删除方式见[隐私说明](PRIVACY.md)。

### 译文仅供阅读与学习参考

机器翻译、AI 输出和词典释义可能出现误译、遗漏或语境不匹配。涉及重要决定时，请核对原文与可靠来源。生词筛选只是学习辅助，不代表能准确判断你的词汇水平。

### 本机生词本

「优先保留生词」和「高亮已收藏词」默认开启，可在生词本分别关闭。新翻译在原有密度内优先选择释义匹配的收藏词。高亮会用主题色标出译文中已收藏的原文词，收藏和移除后即时更新。

展开网页上的语境面板，在「同一词义保留次数」中选择每页仅 1 次、每页最多 2 次（默认）或不限制。超出次数后直接显示对应译文。改动立即生效，不重新翻译。「保留原文词的释义」只控制括号里的释义。

点击译文中的英文或德语表达，在词卡上点「加入生词本」保存，点「已加入」移除。点词卡或插件弹窗里的「生词本」可筛选、搜索、查看语境和管理词条。

点击「网页单词库」只会在新标签页打开网站，不会传送生词、原句或 API Key。网页和插件各自保存数据，本版未开放网页配对。

在插件生词本点「导出 JSON」可备份全部词条和语境。「导入 JSON」只在本机读取你选中的文件，预览并确认后添加缺少的词义，不覆盖现有词条。旧备份可能恢复已删除的词。卸载插件会删除本机生词本，请提前备份。备份可能含私人原句，请妥善保管，分享前检查内容。

本机收藏免费，容量上限为 4 MiB，满后请手动移除不需要的词。清除翻译缓存不会删除生词。没有自动同步或云端备份。

### 当前支持的功能

- 英语网页译为中文，德语网页译为中文或英语，并在译文中保留部分原文表达。
- 语境词卡、本机生词本、原文词保留量与释义显示设置。
- 四款免费主题色，支持跟随系统、浅色和深色模式。
- 恢复原文、显示已有译文，以及可选的网页悬浮按钮。

暂不支持 PDF、图片文字识别、视频字幕、输入框翻译或其他源语言。网站结构、登录限制和翻译服务状态可能影响正文识别与翻译。

代码和链接目标地址会受到保护，链接文字随正文一起翻译。免费翻译遇到链接标记损坏，或首轮 AI 底稿能逐段对应原文但链接标记损坏时，插件只补译受影响的段落一次。补译通过校验后，译文显示在原文下方，原链接仍可点击。无法安全恢复的段落只显示原文。

### 支持与责任范围

第三方账户、账单、额度、退款及服务故障请联系相应服务商。插件自身的识别、显示或设置问题，可以通过[问题反馈](https://github.com/Logic-syd/wordweave/issues)联系维护者；反馈页面公开，请勿填写 Key、密码或私人文章。

在适用法律允许的范围内，语境不对仅由第三方停服、限流或服务规则变化造成的损失承担责任。**本说明不排除或限制法律规定不可免除的责任，也不影响你的法定权利。**

配置 AI 时，请先阅读上述说明，再点击「知晓并保存 AI 设置」。你也可以继续使用免费翻译。

## English

Applies to extension version 2.0.4, updated 2026-12-25. This notice does not cover the separate web app or older packages.

Free translation needs no account or key. AI translation is optional. Before connecting your own API, review the following information about costs, data, and supported features.

### Translation as you scroll

On regular web pages and long X articles, **翻译本页** starts with whole paragraphs on screen, roughly two screens ahead and a little above. This applies to both free and AI translation. While you stay in place, distant passages wait. Scrolling sends nearby untranslated paragraphs to the same provider.

Select **翻译剩余全文** to translate the rest in batches. **恢复原文** pauses future batches. **显示翻译** shows existing translations without resending text. Select **继续随读随译** to resume translation as you scroll.

Free and AI translation count source words across paragraphs in reading order. Low, medium and high density aim for one expression per 35, 20 and 12 source words respectively. Where no expression fits, the translation can appear without a card.

If a single paragraph fails validation, you can keep reading the rest. Use **定位未译** to find untranslated passages and **补译缺失 N 段** to retry only those passages. Authentication failures, rate limits and connection errors pause further requests.

### Third-party services and charges

Free mode uses Google translation. AI mode uses your selected OpenAI, Anthropic, xAI, DeepSeek, or custom endpoint. Providers set their own prices, quotas, availability, and data handling rules. Outages, rate limits, and policy changes may occur. Wordweave cannot guarantee continued availability of third-party services.

**API calls may incur charges billed by the provider to your account; Wordweave currently does not collect these fees.** A chat subscription does not necessarily include API credit; check your provider's terms. Wordweave translates long articles in batches. If it cannot repair an AI response format locally, it may automatically retry each affected batch once with the same provider. Manual retries of the same AI job skip validated paragraphs still in the local cache. Retries may incur additional charges. Requests already sent may still be processed and billed after you stop translation or clear a key. Saving settings does not call a model; **Test connection** queries the provider's model list with your key. Failed free translations never automatically switch to paid AI.

### Where text and keys go

For AI translation, text and your key are sent directly to your selected endpoint, without passing through Wordweave servers. Keys are not given to the webpage. **Custom endpoint operators also receive the text and key; verify that you trust the destination domain.** Providers receive connection information such as your IP address and may retain requests under their own policies. Ensure you have permission to send the selected content and understand the provider's privacy policy.

Keys are kept only in the extension's current browser session storage. Saved keys are not returned to settings or popup messages and are not written to persistent settings or translation caches. Closing settings does not clear a key; restarting the browser, disabling, updating, or reloading the extension requires entering it again. Session storage is not an encrypted vault and cannot ensure key safety on a compromised device or extension. See the [privacy notice](PRIVACY.md) for text caches, permissions, and deletion.

### Translation is a reading and learning aid

Machine translations, AI output, and dictionary meanings may contain errors, omissions, or meanings that do not fit the context. Check original text and reliable sources before making important decisions. Vocabulary selection is a learning aid, not an accurate assessment of your vocabulary level.

### Local vocabulary notebook

**优先保留生词** (prioritize saved expressions) and **高亮已收藏词** (highlight saved expressions) are independently enabled by default in the notebook. Priority applies to new translations within the density limit. Highlights use your theme color and update when you save or remove an expression.

In the reading panel, **同一词义保留次数** limits repeated expressions with the same meaning to once or twice per page (twice by default), or lets you turn the limit off. Later occurrences show the translated text. Changes apply immediately without retranslating. Gloss display controls only the explanation in parentheses.

Click an English or German expression in a translation. On the card, select **加入生词本** to save it or **已加入** to remove it. Select **生词本** on the card or in the popup to filter entries, search and read context.

The web vocabulary link opens a separate tab without sending entries, sentences or API keys. The website and extension store data separately. Web pairing is unavailable in this release.

Use **导出 JSON** to back up all entries and excerpts. **导入 JSON** reads the selected file locally. Preview and confirm to add missing senses without overwriting existing entries. An older backup may restore deleted words. Uninstalling removes your local notebook, so export it first. Backups can contain private text. Keep them safe and check before sharing.

Local storage is free. Remove entries to make room at the 4 MiB limit. Clearing the translation cache preserves the notebook. There is no automatic sync or cloud backup.

### Currently supported features

- Translating English into Chinese, or German into Chinese or English, with selected source expressions retained inline.
- Contextual word cards, local vocabulary notebook, source-language retention levels, and meaning-display settings.
- Four free themes, each with System, Light and Dark modes.
- Restoring originals, showing existing translations, and an optional floating page button.

PDFs, image OCR, video subtitles, input-field translation, and other source languages are not currently supported. Website structure, login restrictions, and provider availability may affect extraction and translation. Wordweave protects code and link destinations while translating visible link text in context. If link markers are damaged, free mode retries the affected paragraph once. AI mode also retries only the affected paragraphs when the initial draft matches the source paragraphs. A validated translation appears below the original, where the links remain clickable. If recovery fails, only the original paragraph remains.

### Support and responsibility

Contact your provider for third-party accounts, bills, quotas, refunds, and service outages. Report issues with the extension's extraction, display, or settings through [GitHub Issues](https://github.com/Logic-syd/wordweave/issues). This page is public; do not post keys, passwords, or private articles.

To the extent permitted by applicable law, Wordweave is not responsible for losses caused solely by third-party outages, rate limits, or service policy changes. **This notice does not exclude or limit liability that cannot lawfully be excluded, or affect your statutory rights.**

Before saving AI settings, read this notice and select **Acknowledge and save AI settings** (`知晓并保存 AI 设置`). You may continue using free translation instead.
