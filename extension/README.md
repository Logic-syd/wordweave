# 语境翻译插件 · Wordweave Translation Extension

[简体中文](#简体中文) | [English](#english)

## 简体中文

「语境 · Wordweave」的浏览器翻译工具，与[阅读器](../README.md#简体中文)、[听说工作台](../workbench/README.md#简体中文)同仓库维护，独立运行。插件使用免费翻译或使用者自己的 AI Key，不读取网站／工作台的服务端 `LLM_*` 配置，也不共享其学习记录。

支持英语→中文、德语→中文和德语→英语：点小精灵 →「翻译本页」或「翻译选中段落」。完成的段落立即显示，未完成的段落保留原文；随时恢复原文。无需账号或邀请码。

**当前自测版为 1.1.2，包含简化的 AI 设置、免费皮肤和德语翻译，尚未提交商店。已发布版本以 Chrome 商店为准。**

### 使用自己的 Key（1.1.2）

1. 在弹窗「翻译服务」直接选择 DeepSeek、GPT、Claude 或 Grok。插件会填好官方接口地址。只有使用其他 OpenAI 兼容服务时才选择「自定义接口」并输入地址。
2. 核对接收地址，粘贴该服务的 API Key，点击「知晓并保存 AI 设置」。模型可以留空。还没有 Key 时，可点「获取 Key」打开服务商控制台。
3. Chrome 如询问网站权限，请核对域名后允许。授权成功后回到翻译面板。如果 Chrome 关闭了弹窗，重新打开即可。保存不会发送文章，点击「翻译本页」或「翻译选中段落」才开始翻译。

同一浏览器会话里，切换到免费翻译后再选回同一服务可复用原 Key。一次仅保存一组凭据，更换接口并保存会替换原凭据。重启浏览器或重载插件后，点「补填 Key」即可沿用之前的服务商和模型。若仅撤销了网站权限，点「重新授权」进入设置，再次保存即可申请权限。

### 免费皮肤（1.1.1）

点击插件弹窗右上角的调色盘或设置页的「外观」，可选樱花粉、雾蓝、松叶绿或石墨灰，再选跟随系统、浅色或深色。默认使用樱花粉并跟随系统。选中即生效并自动保存在这台设备上。已经打开的词卡和网页面板会同步更新，无需再次翻译。网页沿用原来的背景和正文字体。详见[外观功能和后续设想](../docs/extension-appearance.md)。

### 德语翻译（1.1.0 开发版）

在图标弹窗把「原文」选为「德语」，「译文」选为「简体中文」或「英语」，再点「翻译本页」。免费 Google 和自己的 AI Key 均支持，不需要额外权限。保留密度、释义和原文切换沿用原有控件；德语词卡使用设备德语语音，未安装时明确提示。

句子结构译为目标语言，保留原句中的完整德语表达、名词大小写、变音符和实际变位。优先专业及有学习价值的抽象词，不保留 `ist/und/haben` 等句子骨架。免费模式使用有限的本地德语对照词表，只在目标译文能可靠匹配时插词，不为凑密度额外查询或猜词义；覆盖不足时保留正常译文。AI 模式适用范围更广，并在本机限制过量词卡、分散位置；释义使用所选目标语言。

切换译向后恢复当前原文，重新点击翻译；不同译向分开缓存，切换不会自动发送正文。继续旧的 AI 重试会检查当前译向，不能复用另一个方向的任务。词义对齐与模型翻译仍有局限；验证范围见 [德语验证记录](../docs/extension-german.md)。

1.0.3 修复链接文字整段留成英文、破坏句子结构的问题。可见链接文字与周围正文一起翻译，目标地址与标题由本地保护、还原；例如 `said on Wednesday` 不再因位于链接里而强制保留英文。免费和 AI 翻译共用该规则，不为翻译每个链接增加请求；边界丢失、重复或错位时保留原文。补齐 `NSA warning` 等词卡两侧的英文单词空格，点击链接里的词卡不会跳走。旧译文缓存已隔离；网页版默认的 Markdown 链接保护不变。

1.0.2 将 AI 设置的接口地址做成常用地址下拉列表，包含 GPT／OpenAI、Claude、Grok 和 DeepSeek，选中后显示完整 Base URL。只有选择「其他地址」才显示手填输入框；已保存的自定义地址可以恢复。切换地址会清空待填写的 Key，并显示接收域名；选择本身不会保存设置、申请权限或发起 API 请求。继续包含 1.0.1 的新闻段落漏译修复。

1.0.1 修复普通文章里带股票、批注等行内按钮／SVG 时整段被跳过的问题。提取器忽略控件标签，翻译其余完整正文并保留链接；该类段落在原文下方显示译文，原按钮与事件保持原位。按钮状态改变不撤掉译文，原正文或链接改变时丢弃旧译文。操作控件行、表单、输入框和媒体仍不作为文章正文。`npm run test:extension:news` 使用自写的同类新闻页面结构验证；云环境访问用户提供的 CNBC 链接返回 403，未取得该页实时 DOM，不宣称已经完成 CNBC 原生安装实测。

已提交的 1.0.0 商店资料见[首次提交说明](store/chrome/submission.md)。本分支的 1.1.2 仅准备自测包。完整商店更新资料尚未刷新，`extension:release` 的版本检查会阻止复用旧截图。开发构建仍使用 `npm run extension:dev`。

0.4.8 修复 DeepSeek 返回词卡时因标题大小写、共享词条的单复数、原句格式差异而中断翻译的问题。插件提供原句编号并在本机还原引用；能确定对应关系的表达恢复成原文实际写法。没有标成词卡、但已有定义且能对应原文的英文会在本地补上词卡，不增加请求。编造原句、跨段误引用及无依据的表达仍会拒绝；一次自动重试会得到具体的引用纠错提示。隔离旧 AI 缓存，免费翻译不受影响。

0.4.7 修复填写 AI Key 后授权弹窗关闭、必须再填一遍的问题。点击保存时，后台先将本次设置暂存于受信任的浏览器会话；授权后自动完成保存，重开弹窗显示「Key 已配置」。待授权请求 5 分钟后失效，后台再次处理时清理；完成或收到拒绝／取消结果后清除暂存。保存不会查询模型、翻译正文或调用 AI。

0.4.6 修复悬浮按钮首次授权后需要重开弹窗、再次点击的问题。开启意图先交给后台，浏览器授权事件由后台接手保存开关并立即在原标签页显示按钮，即使弹窗已经关闭也能完成。拒绝、关闭或过期的请求不会启用按钮；开启按钮不会自动翻译正文。

0.4.5 按原文长度分配英文密度：少／中／多分别约每 35／20／12 个词保留一个英文词或完整词组，分散在段首、段中、段尾。优先专业术语，不足时补充有学习价值的动词、名词和搭配；简单词、连接词和句子结构仍译为中文。免费模式在本地对齐词汇；AI 模式同时接收逐段密度目标，输出过少时本地补充，不为补词额外请求 AI。更新隔离旧翻译缓存。保留 0.4.4 的反斜杠修复和 0.4.2 的弹窗宽度修复。更新自测版时，将新包内的文件覆盖到之前加载的插件目录，在 `chrome://extensions` 点击重新加载，并刷新网页后再翻译。

AI 保存前显示费用、数据去向和第三方服务的简短提示，可展开阅读[使用须知](USAGE.md)。点击「知晓并保存 AI 设置」即可保存，无需输入确认文字；免费翻译不增加确认步骤。弹窗底部也可随时打开完整说明。

- 翻译服务、英文保留量和释义显示集中在浏览器图标弹窗；「AI 设置」在同一弹窗内打开，不需要另开标签页。
- 开启「网页悬浮按钮」时，Chrome 会请求 `https://*/*` 网页访问权限。授权后在 HTTPS 页右侧显示小精灵；仅点击才读取并发送正文。再次点击恢复原文，再点显示已有译文，不重复请求。正常翻译只显示按钮状态，错误时展开提示；关闭开关停止后续页面注入，并隐藏已打开页面的按钮。浏览器中已授予的网站权限可在 Chrome 的扩展设置另行撤销。
- 默认免费：Google 普通翻译；在本机用专业词表、实用搭配和内置词典匹配有学习价值的英文。不为挑词、释义或打开词卡额外请求网络。词典来源与许可见 [本地词典说明](data/README.md)。
- 生词按原文长度和位置挑选，不再设置每段 1／2／3 个的固定上限。中等档的 113 词回归段落保留 6 个表达。优先完整术语，其次实用动词、名词和搭配；基础词和复合词碎片不用于凑数。仅把与译文可靠对应的英文嵌入正文，不追加独立词表。极短的基础句或缺少可靠对应时可少保留；词典对齐不是语义模型，覆盖与语境判断仍有局限。
- 链接文字参与正文翻译，网址保持原值。免费服务改动代码保护标记时，丢弃该次结果，只翻译周围文字，并由本地恢复原代码；链接边界损坏时保留原文，不拆句猜测。单段内容校验失败不阻止其余段落；网络、鉴权或限流错误仍停止排队请求。恢复失败的段落保留原文，并显示未完成状态。
- 翻译整段正文，再保留有用的英文表达。X 的长文章、帖子和回复在原段落下方显示完整译文，不移动原有节点；普通文章直接显示学习译文。输入框、导航和代码块不参与翻译。长文页优先处理文章，不拿侧栏、界面标题或回复代替正文。
- X 长文按顺序分批翻译，显示正文完成数量；识别不全、只有标题或仍有未译段落时，不显示「翻译完成」。「恢复原文」会暂停尚未发出的批次；切回译文复用已有结果，要继续剩余批次需点「继续翻译剩余正文」。
- 「恢复原文」与「显示翻译」来回切换复用本页已有结果，不重新请求翻译。滚动加载的新帖子需点「翻译新内容」，只发送尚未翻译的正文；页面更新不会自动发起请求。帖子被编辑或复用时移除旧译文，避免错配。
- AI 可选：选择 GPT / OpenAI、Claude / Anthropic、Grok / xAI、DeepSeek 或自定义 OpenAI 兼容接口，再填自己的 Key。Claude 使用原生 Messages 接口。按组显示已验证的译文，优先处理较小的首组；自动选择的模型短期缓存，不硬编码模型名称。
- Key 仅保留在当前浏览器会话，重启浏览器或重新加载插件后需要重新填写。不会上传到语境服务器，但翻译时会连同正文发送给你选择的模型服务。保存前显示接收域名，切换服务或修改地址会清空待填的 Key，可随时「清除 Key」。
- 词卡只提供释义、原句、必要的表达说明与对应英语／德语发音。没有文章库、收藏或学习打卡流程。
- 英文保留量：少／中／多。释义：全部／首次／点击。
- 相同正文、设置和服务配置复用本机缓存。缓存最多 20 条、3 MiB，超限自动淘汰旧结果，无需手动管理文章。旧版本的文章与收藏数据另行保留，清除新缓存不会删除旧数据。

### 开发版试用

需要 Node.js 22.12+ 和 npm，无需 PostgreSQL 或运行中的网页版。以下命令均在仓库根目录执行。

```bash
npm ci
npm run extension:dev
```

Chrome 打开 `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选择 `extension/dist/`；Edge 使用 `edge://extensions`。修改代码后重新运行开发构建、点击「重新加载」并刷新原网页。

`extension:dev` 只生成可加载的开发目录，不生成安装 ZIP 或商店素材。不要用旧 ZIP 测试本轮功能。

保存后可从「AI 设置」手动「测试连接」。它仅查询模型列表，无法验证翻译额度或指定模型能否使用。聊天会员通常不包含 API 额度。从旧版升级时，原来长期保存的 Key 会迁入本次浏览器会话并从长期存储中移除。

保存后输入框清空，只显示「Key 已配置」，可点击「替换 Key」或「清除 Key」。设置页和弹窗不会从后台拿回完整 Key；修改普通偏好无需重填。清除或替换 Key、改变接收地址或切回免费模式，会停止相关 AI 任务，保留已完成段落，取消尚未发送的请求并尝试中断进行中的请求。已发送的请求无法撤回，服务商仍可能处理并计费。

### 验证

先完成开发构建，再在仓库根目录运行：

```bash
npm run typecheck
npm run lint
npx vitest run tests/extension-translation.test.ts tests/extension-ai-citations.test.ts tests/extension-learning.test.ts tests/extension-worker.test.ts tests/extension.test.ts
npm run test:extension:dom
npm run test:extension:article
npm run test:extension:ui
npm run test:extension -- --content-harness
```

自动化使用受控的 Chrome API 和翻译服务替身；真实内容脚本在 Chromium 中运行。覆盖四家服务商的请求协议与响应解析、服务切换、会话凭据及旧 Key 迁移、逐段显示、恢复原文、代码保护、缓存去重、自动淘汰、密钥隔离与失败重试。测试中的毫秒数来自本地模拟服务，不能代表 Google 或 AI 的真实速度。当前环境尚不能验证原生 MV3 安装、权限弹窗与浏览器后台休眠；四家 AI 的实际账号连通性也需要使用对应 Key 在个人 Chrome 实测。

### 边界

- 处理英语和德语网页，界面中文。支持普通正文、标题、列表内的段落、代码保护及 X 的 `tweetText`、长文章只读 Draft 正文结构。长文在公开保存的真实页面 HTML 上验证过；云环境访问用户提供的 X 链接返回 403，不能据此声称已通过该链接的登录实测。PDF、浏览器内部页面、iframe、Shadow DOM 和其他未适配的复杂交互应用不在本版范围。X 改变页面结构时可能需要更新适配。
- 每批最多 80 段、20,000 字符。X 长文可识别最多 240 段、60,000 字符，自动按顺序分批；其他网页／选区仍限制为单批。超限明确提示选取一节，不静默截断。同时最多两篇翻译任务，服务请求有限并发。
- 免费服务使用 Google 公开网页接口，网络、限流或接口变化可能导致失败，不承诺持续可用。
- AI 使用个人 Key，没有每日调用配额；单次长度限制、超时与有限重试用于保持响应和稳定性。失败不会自动切换服务，后台中断后需主动重试。
- 正文只在主动翻译时发给所选服务，Key 不交给网页或语境网站。会话存储不是加密密码库，也不能保证受损设备上的安全。完整说明见插件里的「隐私说明」或[公开隐私说明](PRIVACY.md)。

[发布准备记录](../docs/extension-release.md) 单独保留，等内测完成后再处理。个人网页版与数据库配置见 [项目说明](../README.md#简体中文)。

[English](#english)

---

## English

The browser translation tool in **语境 · Wordweave**, maintained in the same repository as the [reader](../README.md#english) and [listening & speaking workbench](../workbench/README.md#english). It runs independently, using free translation or the user's own AI key. It does not read the server-side `LLM_*` configuration or share learning records with the other tools.

The extension translates English into Chinese, and German into Chinese or English, with useful source expressions retained inline. Click the sprite, then **Translate page** (`翻译本页`) or **Translate selected paragraphs** (`翻译选中段落`). Completed paragraphs appear immediately; pending paragraphs stay in their original form. You can restore the original page at any time. No account or invitation code is required.

**The current self-test build is 1.1.2 and includes simplified AI setup, free themes and German → Chinese / English. The store listing determines the published version.**

Choose a provider from the translation service menu, verify the destination, paste its API key and save. Official services have preset endpoints and a link to their console. Leave the model blank for automatic selection. Approve access to the selected host if prompted. If Chrome closes the popup, reopen it. Start translation explicitly. Switching to free translation and back reuses the same session key. Saving another destination replaces it. After a browser restart or extension reload, the main button takes you directly to key entry with your previous provider and model selected.

Open the palette in the top right of the popup or choose Appearance (`外观`) in settings. Choose Sakura Pink, Mist Blue, Pine Green or Graphite Gray and independently select System, Light or Dark. Sakura Pink with System is the default. Changes are saved locally and update existing word cards and translations without making another translation request. The page keeps its own background and font.

Version 1.0.3 translates visible link wording with its surrounding sentence instead of forcing the entire label to stay English. Exact destinations and titles are restored locally. Free and AI modes share this rule without a separate request per link; missing, repeated or misordered link markers keep the paragraph original. English words adjacent to term buttons receive spaces, including across emphasis or links. Clicking a word card inside a link does not navigate away. Older cached translations are isolated; the web app's default Markdown protection is unchanged.

Version 1.0.2 offers a Base URL dropdown for GPT/OpenAI, Claude, Grok, and DeepSeek, with the full address shown after selection. Manual entry appears only for other addresses; saved custom addresses are restored. Changing the destination clears the pending key input and displays the recipient domain. Selecting an address does not save settings, request permissions, or call an API. It also includes the 1.0.1 news-paragraph fix.

Version 1.0.1 includes prose containing inline stock/annotation buttons or SVGs instead of skipping the whole paragraph. It keeps native controls and handlers in place and shows a translation underneath. Control-state changes preserve the translation; source-text or link changes discard stale results. Forms, inputs, media and controls-only rows remain excluded. `npm run test:extension:news` uses authored markup based on the user's screenshot. CNBC returned HTTP 403 to the cloud request; this is not a live-page or native-extension check. The current candidate is for self-testing; 1.0.0 store assets have not been refreshed for a new submission.

Version 0.4.8 fixes translation interruptions caused by DeepSeek's title capitalization, shared singular/plural forms, and quotation formatting. Local sentence references restore exact source citations; unambiguous forms return to their source spelling. Declared English expressions left in plain text receive grounded inline cards without another request. Fabricated quotations, references to the wrong paragraph, and unsupported forms remain blocked. The single automatic retry now receives specific citation feedback. Old AI caches are isolated; free translation is unaffected.

Version 0.4.7 fixes losing an entered AI key when the permission prompt closes the popup. Saving stages the submitted settings in trusted session storage; the worker completes the save after host access is granted, and reopening shows the key as configured. Pending saves expire after five minutes and are removed when next processed, completed, or explicitly denied/cancelled. Saving makes no model discovery, translation, or other AI request.

Version 0.4.6 completes floating-button opt-in in the background when page access is granted, even if the native permission prompt destroys the popup. It saves the setting and injects into the original tab without reopening or clicking again. Denied, cancelled and expired requests do not enable the button. Enabling it does not start translation.

Version 0.4.5 distributes retained English throughout each paragraph, aiming for one word or complete expression per 35/20/12 source words at low/medium/high. Domain terms take priority, with useful verbs, nouns and collocations filling sparse sections. Basic words, connectors and sentence structure stay Chinese. AI requests include per-block density targets; local alignment fills sparse AI output without extra provider calls. Old translation caches are isolated. Includes the 0.4.4 punctuation-escape and 0.4.2 popup-width fixes. Replace files in the existing unpacked extension directory, reload Wordweave on `chrome://extensions`, and refresh the webpage before translating again.

Before saving AI settings, a short notice explains charges, data destinations, and third-party services, with expandable [usage details](USAGE.md#english). Select **Acknowledge and save AI settings** without typing a confirmation phrase. Free translation has no extra confirmation step. The full notice is also available from the popup footer.

- **Free by default:** Google provides ordinary translation. Local domain terms, useful collocations and the bundled dictionary align English with the Chinese result, without additional network requests for selection, meanings or word cards. See [dictionary provenance and licensing](data/README.md).
- **Compact controls:** Choose the translation service, English retention, and gloss display in the toolbar popup. Optional AI settings open inside the same popup.
- **Floating button:** Enabling it requests optional `https://*/*` access. It appears on HTTPS pages but reads/sends text only after a click. Further clicks restore the original or reuse existing translations without new requests. Disabling stops future injection and hides existing buttons. Previously granted site access can be revoked separately in Chrome extension settings.
- **Vocabulary throughout the article:** Density scales with paragraph length instead of fixed 1/2/3-term limits; the 113-word regression paragraph retains six expressions at medium. Prefer whole technical terms, then useful verbs, nouns and collocations. Skip elementary words and compound fragments. Only reliable alignment is inserted inline, never a separate list. Very short basic sentences or unreliable matches can fall below the target. Dictionary alignment has limited coverage and is not a semantic model.
- **Code/link recovery:** Visible link wording participates in sentence translation while destinations stay unchanged. Damaged code markers discard the answer and retry surrounding prose with exact code restored locally. Damaged link boundaries keep the paragraph original instead of splitting it and guessing. An invalid paragraph does not cancel later valid paragraphs; network, authentication and rate-limit failures still stop queued requests. Unrecoverable paragraphs remain original and report incomplete status.
- **Full paragraphs:** The entire prose is translated before useful English expressions are retained. X long articles, posts and replies show a complete translation beneath each original block without moving native nodes. Ordinary webpages show the learning translation in place. Editors, navigation and code blocks are excluded. Article pages prioritize the body, never substituting sidebar headings or replies.
- **Long articles:** Ordered batches show body-paragraph coverage. Incomplete extraction, a translated title alone, or missing paragraphs cannot report completion. Restoring the original pauses unsent batches; showing translation reuses available results. Resume remaining batches explicitly with **Continue translating** (`继续翻译剩余正文`).
- **Original / translation:** Display switches reuse existing in-page results without new translation requests. Click **Translate new content** (`翻译新内容`) after scrolling to send only untranslated posts; DOM updates do not trigger provider calls. Edited or recycled posts discard stale translations.
- **Optional AI:** Choose GPT / OpenAI, Claude / Anthropic, Grok / xAI, DeepSeek, or a custom OpenAI-compatible endpoint, then enter your key. Claude uses its native Messages API. Validated chunks appear progressively, with a smaller first chunk prioritized. Automatically selected models are briefly cached; no model name is hard-coded.
- **Session-only keys:** Re-enter your key after restarting the browser or reloading the extension. Keys are never uploaded to Wordweave servers; translation sends them and the content directly to your chosen provider. The destination is visible before saving. Changing the provider or address clears the key input, and **Clear key** is always available for a saved key.
- **Word cards:** Contextual meanings, original sentences, explanations when needed, and English/German pronunciation. There is no article library, favorites management, or learning-status workflow.
- **Reading preferences:** Low/medium/high English retention, plus glosses shown always, on first occurrence, or on click.
- **Local cache:** The same source, settings, and provider configuration reuse a result. Up to 20 entries or 3 MiB are cached, with older results evicted automatically. There is no article-management task for the user. Older versions' article and favorite data is preserved separately; clearing the new cache does not delete that legacy data.

### Try the development version

You need Node.js 22.12+ and npm. The extension does not require PostgreSQL or a running web app. Run these commands from the repository root:

```bash
npm ci
npm run extension:dev
```

In Chrome, open `chrome://extensions` → enable **Developer mode** → choose **Load unpacked** → select `extension/dist/`. In Edge, use `edge://extensions`. After changing code, rebuild, click **Reload**, and refresh the original webpage.

`extension:dev` creates only a loadable development directory, not an installation ZIP or store materials. Do not use the previous ZIP to test these changes.

After saving, **Test connection** (`测试连接`) in AI settings queries the model list without sending an article. This does not verify translation quota or access to a particular model. A chat subscription generally does not include API credits. Upgrading migrates an older, persistently saved key into the current browser session and removes its persistent copy.

After saving, the input is cleared and only **Key configured** is shown, with **Replace key** and **Clear key** actions. Settings and popup messages never return the saved key; changing preferences does not require re-entering it. Clearing or replacing a key, changing its destination, or switching to free mode stops related AI tasks, keeps completed paragraphs, cancels unsent requests, and attempts to abort in-flight requests. Already sent requests cannot be recalled and may still be processed and charged by the provider.

### Verification

After the development build, run these commands from the repository root:

```bash
npm run typecheck
npm run lint
npx vitest run tests/extension-translation.test.ts tests/extension-learning.test.ts tests/extension-worker.test.ts tests/extension.test.ts
npm run test:extension:dom
npm run test:extension:article
npm run test:extension:ui
npm run test:extension -- --content-harness
```

Automated tests use controlled Chrome API and translation-service substitutes, with the actual content scripts running in Chromium. They cover all four providers' request and response formats, provider switching, session credentials and key migration, progressive rendering, restoring the original page, code protection, request deduplication, cache eviction, credential isolation, and explicit retries. Timings come from local mock services and do not measure real Google or AI latency. Native MV3 installation, permission dialogs, background-worker suspension, and real AI accounts still need testing in a personal Chrome installation with the corresponding keys.

### Scope and limits

- English and German webpages; the interface is in Chinese. Ordinary prose, headings, paragraphs within lists, code protection, X's `tweetText`, and read-only Draft article structures are supported. Articles were checked against independently saved real-page HTML. The cloud environment received HTTP 403 for the user's X URL, so these checks do not establish a successful signed-in live test of that link. PDFs, browser-internal pages, iframes, Shadow DOM and other unsupported interactive applications are outside the current scope. X markup changes may require adapter updates.
- Each batch supports up to 80 paragraphs and 20,000 characters. X long articles can contain up to 240 blocks and 60,000 characters, automatically split into ordered batches; other pages/selections remain limited to one batch. Larger inputs prompt you to select a shorter section instead of silently truncating it. At most two translation jobs run at once, with bounded provider-request concurrency.
- Free mode uses Google's public webpage translation endpoint. Network restrictions, rate limits, or service changes can make it unavailable; continued availability is not guaranteed.
- AI uses your own key and has no daily-call quota. Input limits, timeouts, and bounded retries keep the extension responsive. Failures never switch providers automatically; an interrupted background task requires an explicit retry.
- Text is sent only when you initiate translation, and only to the selected service. Your key is not given to the webpage or the Wordweave website. Session storage is not an encrypted vault and cannot ensure safety on a compromised device. Read **Privacy** (`隐私说明`) inside the extension or the [public privacy notice](PRIVACY.md) for details.

[Release preparation](../docs/extension-release.md) (Chinese) is kept separately until testing is complete. See the [project README](../README.md#english) for the personal web app and database setup.

[简体中文](#简体中文)
