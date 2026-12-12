# 语境插件使用须知 · Wordweave Extension Usage Notice

适用于插件 1.1.2，更新于 2026-12-12。本说明不适用于独立网页版或旧版安装包。

## 简体中文

免费翻译无需账号或 Key；AI 翻译是可选功能。接入自己的 API 前，请了解以下费用、数据与功能说明。

### 第三方服务与费用

免费模式使用 Google 普通翻译；AI 模式使用你选择的 OpenAI、Anthropic、xAI、DeepSeek 或自定义接口。服务商决定其价格、额度、可用性和数据处理规则，可能出现停服、限流或规则变化。语境无法保证第三方服务持续可用。

**API 调用可能产生费用，由服务商按你的账户计费，语境目前不代收这笔费用。** 聊天会员订阅不代表包含 API 额度，具体以服务商规则为准。长文分段和重试可能增加请求；停止翻译或清除 Key 后，已发送的请求仍可能被处理和计费。保存设置不调用模型；「测试连接」使用 Key 查询模型列表。免费模式失败时不会自动切换为付费 AI。

### 正文与 Key 发给谁

AI 翻译时，待译正文和 Key 直接发送给你选择的接口，不经过语境服务器，Key 不交给正在阅读的网页。**自定义接口的运营者同样会接收正文和 Key，请确认接收域名可信。** 第三方会接收 IP 等连接信息，并可能按其政策保存请求。请确认你有权发送所选内容，并了解服务商的隐私政策。

Key 仅保存在扩展的本次浏览器会话存储，保存后不回显，不写入长期设置或翻译缓存。关闭设置页不会清除 Key；重启浏览器、禁用、更新或重新加载插件后需重新填写。会话存储不是加密密码库，不能保证受损设备或受损插件上的密钥安全。正文缓存、权限和删除方式见[隐私说明](PRIVACY.md)。

### 译文仅供阅读与学习参考

机器翻译、AI 输出和词典释义可能出现误译、遗漏或语境不匹配。涉及重要决定时，请核对原文与可靠来源。生词筛选只是学习辅助，不代表能准确判断你的词汇水平。

### 当前支持的功能

- 英语网页译为中文，德语网页译为中文或英语，并在译文中保留部分原文表达。
- 语境词卡、原文词保留量与释义显示设置。
- 四款免费主题色，支持跟随系统、浅色和深色模式。
- 恢复原文、显示已有译文，以及可选的网页悬浮按钮。

暂不支持 PDF、图片文字识别、视频字幕、输入框翻译或其他源语言。网站结构、登录限制和翻译服务状态可能影响正文识别与翻译；代码与链接目标地址会受到保护，链接文字参与正文翻译，无法安全恢复的段落保留原文。

### 支持与责任范围

第三方账户、账单、额度、退款及服务故障请联系相应服务商。插件自身的识别、显示或设置问题，可以通过[问题反馈](https://github.com/Logic-syd/wordweave/issues)联系维护者；反馈页面公开，请勿填写 Key、密码或私人文章。

在适用法律允许的范围内，语境不对仅由第三方停服、限流或服务规则变化造成的损失承担责任。**本说明不排除或限制法律规定不可免除的责任，也不影响你的法定权利。**

配置 AI 时，请先阅读上述说明，再点击「知晓并保存 AI 设置」。你也可以继续使用免费翻译。

## English

Applies to extension version 1.1.2, updated 2026-12-12. This notice does not cover the separate web app or older packages.

Free translation needs no account or key. AI translation is optional. Before connecting your own API, review the following information about costs, data, and supported features.

### Third-party services and charges

Free mode uses Google translation. AI mode uses your selected OpenAI, Anthropic, xAI, DeepSeek, or custom endpoint. Providers set their own prices, quotas, availability, and data handling rules. Outages, rate limits, and policy changes may occur. Wordweave cannot guarantee continued availability of third-party services.

**API calls may incur charges billed by the provider to your account; Wordweave currently does not collect these fees.** A chat subscription does not necessarily include API credit; check your provider's terms. Splitting long articles and retrying may create additional requests. Requests already sent may still be processed and billed after you stop translation or clear a key. Saving settings does not call a model; **Test connection** queries the provider's model list with your key. Failed free translations never automatically switch to paid AI.

### Where text and keys go

For AI translation, text and your key are sent directly to your selected endpoint, without passing through Wordweave servers. Keys are not given to the webpage. **Custom endpoint operators also receive the text and key; verify that you trust the destination domain.** Providers receive connection information such as your IP address and may retain requests under their own policies. Ensure you have permission to send the selected content and understand the provider's privacy policy.

Keys are kept only in the extension's current browser session storage. Saved keys are not returned to settings or popup messages and are not written to persistent settings or translation caches. Closing settings does not clear a key; restarting the browser, disabling, updating, or reloading the extension requires entering it again. Session storage is not an encrypted vault and cannot ensure key safety on a compromised device or extension. See the [privacy notice](PRIVACY.md) for text caches, permissions, and deletion.

### Translation is a reading and learning aid

Machine translations, AI output, and dictionary meanings may contain errors, omissions, or meanings that do not fit the context. Check original text and reliable sources before making important decisions. Vocabulary selection is a learning aid, not an accurate assessment of your vocabulary level.

### Currently supported features

- Translating English into Chinese, or German into Chinese or English, with selected source expressions retained inline.
- Contextual word cards, source-language retention levels, and meaning-display settings.
- Four free themes, each with System, Light and Dark modes.
- Restoring originals, showing existing translations, and an optional floating page button.

PDFs, image OCR, video subtitles, input-field translation, and other source languages are not currently supported. Website structure, login restrictions, and provider availability may affect extraction and translation. Code and link destinations are protected, while visible link text participates in prose translation. Paragraphs that cannot be safely restored remain in their original form.

### Support and responsibility

Contact your provider for third-party accounts, bills, quotas, refunds, and service outages. Report issues with the extension's extraction, display, or settings through [GitHub Issues](https://github.com/Logic-syd/wordweave/issues). This page is public; do not post keys, passwords, or private articles.

To the extent permitted by applicable law, Wordweave is not responsible for losses caused solely by third-party outages, rate limits, or service policy changes. **This notice does not exclude or limit liability that cannot lawfully be excluded, or affect your statutory rights.**

Before saving AI settings, read this notice and select **Acknowledge and save AI settings** (`知晓并保存 AI 设置`). You may continue using free translation instead.
