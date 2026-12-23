# 语境翻译插件 · Wordweave Translation Extension

[简体中文](#简体中文) | [English](#english)

## 简体中文

「语境 · Wordweave」的浏览器翻译工具，与[阅读器](../README.md#简体中文)、[听说工作台](../workbench/README.md#简体中文)同仓库维护，独立运行。插件使用免费翻译或使用者自己的 AI Key，不读取网站／工作台的服务端 `LLM_*` 配置，也不共享其学习记录。

支持英语→中文、德语→中文和德语→英语：点小精灵 →「翻译本页」或「翻译选中段落」。完成的段落立即显示，未完成的段落保留原文；随时恢复原文。无需账号或邀请码。

**当前商店更新候选版为 1.4.16，包含普通网页和 X 长文随读随译、本机生词本与 JSON 导入导出、简化的 AI 设置、免费皮肤和德语翻译，尚未提交商店。已发布版本以 Chrome 商店为准。**

在弹窗底部点「网页单词库」，或在插件生词本点「打开网页单词库」，可在新标签页访问[网页单词库](https://weavie.netlify.app/vocabulary)。两端仍各自保存收藏，跳转不附带生词、原句或 API Key。

### 本机生词本（1.4.16）

换设备或卸载前，先从生词本导出 JSON 备份。备份可能包含私人原句，请妥善保管。本版未开放网页配对，配对模块只在独立测试中运行，未打入安装包。

免费翻译现在也能在「发行说明」处保留完整的 release notes。

### 本地选词（1.4.15）

免费翻译优先展示有完整对应译文的短语，例如 safe to ship。补充了德语名词的常见变格和复数。多个不同位置都可能是同一个词的释义时，保留译文。选词不增加翻译请求。

### AI 翻译与原文表达（1.4.14）

三种翻译方向都先生成完整译文，再根据原句和译文确定哪些表达适合保留。模型没有提供候选时，插件会在不含代码或链接的正文段落中查找能一一对应的专业表达。无法确认时保留译文。补词只在本机进行，不额外调用模型。

### 随读随译（1.4.13）

在普通网页或 X 长文中点「翻译本页」，免费和 AI 模式都会先翻译当前屏幕上的完整段落，并预译下方约两屏和上方少量内容。停在原处时，插件不会继续发送远处的正文。滚动后，附近待译段落会发给同一服务商。

点「翻译剩余全文」，插件会按批次处理其余段落。「恢复原文」会暂停后续批次。「显示翻译」只显示已有译文，点「继续随读随译」才恢复按阅读位置翻译。选区和 X 普通帖子仍按一次选定的内容翻译。

### 翻译未完成时的按钮（1.4.12）

AI 翻译只剩三段正文时，点「补译剩余 3 段」。如果译文已生成，只差保存，点「重新保存译文」。免费翻译会重新处理当前批次，分批时按钮显示「重译本批」。

### 减少 AI 重复请求（1.4.11）

英译中、德译中和德译英共用请求组装逻辑。普通段落按句发送一次。需要保留排版时附带完整的遮罩文本。单句纯文本段的词卡可以直接复用整句译文。插件在本机保留纯数字、符号和代码段。

同一 AI 任务手动重试时，插件复用缓存中通过校验的段落，按原顺序补入其余译文。若完整底稿只有个别段落的代码或链接标记损坏，只重发受影响的段落。其他结构问题仍可能触发一次整批重试。详见[离线回归流程](../docs/extension-regression-workflow.md)。

### 英语和德语共用 AI 链接补译（1.4.10）

英译中、德译中和德译英共用同一套链接检查。首轮 AI 底稿能逐段对应原文、但个别段落的链接标记损坏时，插件只将这些段落合并补译一次。原文链接保持可点，译文显示在下方。其他格式错误仍可能触发整批重试，每批最多自动重试一次，服务商可能计费。

运行 `npm run test:extension:unit -- tests/extension-draft-links.test.ts` 可离线复测所有已登记的语言方向及 AI 服务商。运行 `npm run test:extension:sites` 可在 Chromium 中检查拜仁新闻的两条原文链接及译文位置。

### 德语新闻与 Instagram 配文（1.4.9）

拜仁官网新闻、BILD 公开报道和 ZDFheute 新闻按页面正文区域提取。ZDF 节目页支持可见简介，若要阅读全文请先点开 Details。Instagram 请打开单条图文帖子，处理弹窗并等作者配文可见后再翻译。暂不处理动态流、评论、私信、图片文字或视频音轨。语言方向需在弹窗中选择。

运行 `npm run test:extension:sites` 可在 Chromium 复测以上结构，以及 BBC、维基百科、MDN 和 Python 论坛。用例使用自写内容和模拟响应，已接入页面检查与发布前回归。

论坛验收见[上线前缺陷单与修复方案](../docs/extension-prelaunch-bugs.md)。提审前执行 `npm run test:extension:forums -- --strict`，再用 `npm run test:extension:forums:live` 单独核对 Python 论坛与 Hacker News 的原文提取。两个论坛缺陷的用例已取消豁免，复发会导致回归失败。

### X 长文中间段落的译文恢复（1.4.8）

X 改变正文链接样式时，插件保留该段译文。如果 X 局部刷新时保留了原段落，却移除了译文，插件会核对原文和链接地址。两者都没变时，插件会将已有译文放回原位，无需再次请求翻译服务。若正文或链接地址已变，插件撤下过时的译文。点「翻译新内容」可翻译更新的段落。

词卡分句会保持链接和代码标记完整。OpenAI 英译中返回的底稿若丢失、重复或颠倒了链接边界标记，插件只补译受影响的段落一次。补译请求保留链接的可见文字，链接仍可在原文中点击。合并前校验段落编号和顺序，展示前再校验整批译文、代码和词卡引用。

### AI 长文翻译的格式恢复（1.4.7）

从 OpenAI 官方接口使用 GPT-4.1 系列英译中时，插件通过 JSON Schema 指定每批的段落数量、可用 ID 和候选词字段。没有受保护内容的批次不提供占位符示例。DeepSeek 和自定义接口继续使用原有 JSON 格式。

模型有时会漏掉标题前的 `#`、返回空的 `title`，或把段落放在 `paragraphs` 数组外。只有返回的段落 ID 与这批原文一一对应时，插件才会在本机修复这些格式问题。修复后的译文仍须通过原有校验。遇到缺失、重复或未知的段落 ID，插件不会靠段落顺序猜测对应关系。

如果格式仍有问题，插件会向当前 AI 服务商自动重试，每个出错批次最多一次。重试可能产生额外费用，不会切换服务商。若仍然失败，提示会标明出错批次。

### 免费翻译自动补译带链接的段落（1.4.6）

如果 Google 返回的链接边界标记缺失、重复或错位，插件会丢弃该段译文，去掉原文中的链接边界标记，把可见链接文字和上下文一起再译一次。只有受影响的段落会自动补译。通过校验后，译文显示在原文下方，原链接仍可点击。补译仍未通过校验时，该段只显示原文。AI 模式不变。

### 翻译中断后收藏词卡（1.4.5）

已显示的词卡可以直接收藏。如果其他段落翻译失败，已完成的部分会随任务保留。翻译过程中插件后台重启时，本次浏览器会话内暂存的词卡可供校验。收藏不会自动重试翻译或调用模型。更新前已失效的词卡需刷新原网页，选中原段落后重新翻译一次。

### X 长文识别（1.4.4）

在详情页，插件优先根据发帖时间的链接或帖子自身的链接匹配当前文章，避免误选上方的另一篇文章。支持新版分组、嵌套标题和使用 div 的正文。在带正文标记的区域内，只有多个同级文本块提供足够的正文证据时，才会识别未标注的 div。仍然跳过其他帖子的预览、操作栏、草稿和侧栏。

如果 X 在翻译期间或完成后替换了原段落，插件会暂停还没发送的批次并提示「重新识别正文」。点击后重新读取当前文章尚未显示译文的部分。自动检测页面变化不会发起新翻译。

在 X 详情页，如果正文标记缺失，插件会检查同一帖子中包住文章标题的 `div.contents`，只在标题后找到至少两个可读段落时尝试恢复。不会把整条时间线当作文章。段落自身使用 `display: contents` 时按实际显示的文字判断可见性。文章中用 `figcaption` 标记的文字图注也可以翻译，图片内的文字不做 OCR。

如果检测到遗漏，默认保留原文。确认「翻译已识别的 … 段正文」后才发送已识别的部分，未覆盖的内容保留原样，面板持续标为「正文尚未译完」。切换文章或段落已变化时需要重新识别。

在 X 帖子详情页，语境会读取新版页面的 `data-article-part="body"` 和 `.x-article-body`，包括没有独立布局框的正文容器。旧版阅读器与正文分开包裹时，只有同一帖中唯一可用的正文会被关联。识别失败时，可以选中一段原文，再点面板里的「翻译选中段落」。该操作只处理选区涉及的段落。

新版布局样例 `tests/fixtures/x-semantic.html` 按开发者工具截图还原了虚拟列表、帖子及周围控件。截图中折叠的正文区域参考 [Xave](https://github.com/dkholode/xave/pull/7)、[XClipper](https://github.com/zendegani/XClipper/pull/205) 和 [Read Frog](https://github.com/mengxi-ream/read-frog/pull/2609) 公开的结构说明重建。测试拦截原链接，不访问登录后的页面。[测试页清单](tests/fixtures/reading-pages.json) 的 `x.archivedText` 列出可选的第三方文字存档、保存位置和校验值。文件存在时另测同篇文章的 73 块文字，未保留原始 HTML、图片、链接和行内格式。全文不入库、不随插件分发。

1.2.3 允许 X 在只读正文外套可点击容器或分组，也能读取与阅读器同级、属于同一帖的正文。实际按钮、操作栏、评论、侧栏和编辑框仍在过滤范围内。重试结束后会区分没有可见段落和已有段落但未识别出原文。Google 表格的画布单元格暂不支持翻译。

点击翻译时，如果 X 长文已打开但正文仍在加载，插件会在约 3 秒内重试识别。关闭面板或切换页面即取消等待。时间线里的长文预览和隐藏页面不应拦截帖子。若提示页面上已有语境译文，请只启用一个版本并刷新网页。更新自测版时，将解压后的文件复制进原来的插件目录，在扩展管理页点原卡片的重新加载按钮，再刷新网页。请保留存有生词的版本，卸载会删除本机生词。

### 本机生词本与备份

1. 点击译文中的英文或德语表达，打开词卡。点「加入生词本」才保存。点「已加入」可以移除。
2. 点词卡或插件弹窗里的「生词本」，在新标签页按语言筛选、搜索词语或释义、查看原文语境、移除词条。
3. 点「导出 JSON」备份全部词条。自 1.2.0 起的插件备份包含原句，可能含个人信息，请妥善保管。
4. 在插件生词本点「导入 JSON」，选择备份，检查预览后确认。只补回缺少的词义，旧备份可能带回已移除的词。

本机收藏、搜索和文件导入导出使用当前浏览器的 `chrome.storage.local`，无需额外权限、网络请求或 AI 额度。按原文语言、标准化原形、词性和释义去重，同一词的不同释义可分别保存。每条保留原形、实际词形、词性、释义、语言、加入时间和最多 200 个字符的原文语境，去掉代码和链接目标。生词本不另存整篇文章、标题、网页地址或 API Key。

生词本的容量上限为 4 MiB，满后需要手动移除词条才能继续添加。清除翻译缓存不会删除生词。当前没有云端同步，卸载插件会删除本机生词本。

[生词本存储设计、样本测量和未来会员同步成本估算](../docs/extension-notebook.md)

### AI 翻译（1.1.4）

英译中、德译中和德译英共用[学习译文模块](../src/lib/learning-draft.ts)。模型在同一次响应中返回完整译文和候选表达。插件按原句编号核对词形，只替换能在译文中唯一定位的短语。低、中、高档按段约每 35、20、12 个原文词保留一个表达。未选中的位置保留底稿，词卡只来自实际嵌入的表达。切回原文再显示译文无需重新请求。

[德语规则](src/german-draft.ts)保留原文的大小写、变音字母和屈折形式，防止把复合词的片段当作独立词。德译英也会校验英文单词边界。升级后新的德语 AI 任务将跳过旧缓存。发现明显重复的译句时，使用原有的单次重试预算，仍未通过则保留原文。

网页阅读的自带 Key 英文导入使用同一模块。网站德语练习按指定新词数和复习词生成，免费翻译使用本地词典对齐，每日阅读独立发布。运行 `npm test -- tests/english-*.test.ts tests/extension-german*.test.ts` 可离线回放新旧样例。

### 使用自己的 Key

1. 在弹窗「翻译服务」直接选择 DeepSeek、GPT、Claude 或 Grok。插件会填好官方接口地址。只有使用其他 OpenAI 兼容服务时才选择「自定义接口」并输入地址。
2. 核对接收地址，粘贴该服务的 API Key，点击「知晓并保存 AI 设置」。模型可以留空。还没有 Key 时，可点「获取 Key」打开服务商控制台。
3. Chrome 如询问网站权限，请核对域名后允许。授权成功后回到翻译面板。如果 Chrome 关闭了弹窗，重新打开即可。保存不会发送文章，点击「翻译本页」或「翻译选中段落」才开始翻译。

同一浏览器会话里，切换到免费翻译后再选回同一服务可复用原 Key。一次仅保存一组凭据，更换接口并保存会替换原凭据。重启浏览器或重载插件后，点「补填 Key」即可沿用之前的服务商和模型。若仅撤销了网站权限，点「重新授权」进入设置，再次保存即可申请权限。

### 免费皮肤（1.1.1）

点击插件弹窗右上角的调色盘或设置页的「外观」，可选樱花粉、雾蓝、松叶绿或石墨灰，再选跟随系统、浅色或深色。默认使用樱花粉并跟随系统。选中即生效并自动保存在这台设备上。已经打开的词卡和网页面板会同步更新，无需再次翻译。网页沿用原来的背景和正文字体。详见[外观功能和后续设想](../docs/extension-appearance.md)。

### 德语翻译（1.1.0 开发版）

在图标弹窗把「原文」选为「Deutsch」，「译文」选为「简体中文」或「English」，再点「翻译本页」。免费 Google 和自己的 AI Key 均支持，不需要额外权限。保留密度、释义和原文切换沿用原有控件；德语词卡使用设备德语语音，未安装时明确提示。

句子结构译为目标语言，保留原句中的完整德语表达、名词大小写、变音符和实际变位。优先专业及有学习价值的抽象词，不保留 `ist/und/haben` 等句子骨架。免费模式使用有限的本地德语对照词表，只在目标译文能可靠匹配时插词，不为凑密度额外查询或猜词义；覆盖不足时保留正常译文。AI 模式适用范围更广，并在本机限制过量词卡、分散位置；释义使用所选目标语言。

切换译向后恢复当前原文，重新点击翻译；不同译向分开缓存，切换不会自动发送正文。继续旧的 AI 重试会检查当前译向，不能复用另一个方向的任务。词义对齐与模型翻译仍有局限；验证范围见 [德语验证记录](../docs/extension-german.md)。

1.0.3 修复链接文字整段留成英文、破坏句子结构的问题。可见链接文字与周围正文一起翻译，目标地址与标题由本地保护、还原；例如 `said on Wednesday` 不再因位于链接里而强制保留英文。免费和 AI 翻译共用该规则，无需逐个翻译链接。1.0.3 在链接边界损坏时保留原文，1.4.6 为免费翻译增加了自动补译。补齐 `NSA warning` 等词卡两侧的英文单词空格，点击链接里的词卡不会跳走。旧译文缓存已隔离；网页版默认的 Markdown 链接保护不变。

1.0.2 将 AI 设置的接口地址做成常用地址下拉列表，包含 GPT／OpenAI、Claude、Grok 和 DeepSeek，选中后显示完整 Base URL。只有选择「其他地址」才显示手填输入框；已保存的自定义地址可以恢复。切换地址会清空待填写的 Key，并显示接收域名；选择本身不会保存设置、申请权限或发起 API 请求。继续包含 1.0.1 的新闻段落漏译修复。

1.0.1 修复普通文章里带股票、批注等行内按钮／SVG 时整段被跳过的问题。提取器忽略控件标签，翻译其余完整正文并保留链接；该类段落在原文下方显示译文，原按钮与事件保持原位。按钮状态改变不撤掉译文，原正文或链接改变时丢弃旧译文。操作控件行、表单、输入框和媒体仍不作为文章正文。`npm run test:extension:news` 使用自写的同类新闻页面结构验证；云环境访问用户提供的 CNBC 链接返回 403，未取得该页实时 DOM，不宣称已经完成 CNBC 原生安装实测。

运行 `npm run extension:release` 会在 `extension/release/v1.4.16/` 生成更新包、资料包和校验记录。只将 `wordweave-chrome-1.4.16.zip` 上传到[原商店条目](https://chromewebstore.google.com/detail/mmopomngnbeogjchjlbcegphejjpkfll)。按[商店更新说明](store/chrome/submission.md)先公开当前版本的隐私说明，再检查表单。运行构建不会提交商店或部署网页。

0.4.8 修复 DeepSeek 返回词卡时因标题大小写、共享词条的单复数、原句格式差异而中断翻译的问题。插件提供原句编号并在本机还原引用；能确定对应关系的表达恢复成原文实际写法。没有标成词卡、但已有定义且能对应原文的英文会在本地补上词卡，不增加请求。编造原句、跨段误引用及无依据的表达仍会拒绝；一次自动重试会得到具体的引用纠错提示。隔离旧 AI 缓存，免费翻译不受影响。

0.4.7 修复填写 AI Key 后授权弹窗关闭、必须再填一遍的问题。点击保存时，后台先将本次设置暂存于受信任的浏览器会话；授权后自动完成保存，重开弹窗显示「Key 已配置」。待授权请求 5 分钟后失效，后台再次处理时清理；完成或收到拒绝／取消结果后清除暂存。保存不会查询模型、翻译正文或调用 AI。

0.4.6 修复悬浮按钮首次授权后需要重开弹窗、再次点击的问题。开启意图先交给后台，浏览器授权事件由后台接手保存开关并立即在原标签页显示按钮，即使弹窗已经关闭也能完成。拒绝、关闭或过期的请求不会启用按钮；开启按钮不会自动翻译正文。

0.4.5 按原文长度分配英文密度：少／中／多分别约每 35／20／12 个词保留一个英文词或完整词组，分散在段首、段中、段尾。优先专业术语，不足时补充有学习价值的动词、名词和搭配；简单词、连接词和句子结构仍译为中文。免费模式在本地对齐词汇；AI 模式同时接收逐段密度目标，输出过少时本地补充，不为补词额外请求 AI。更新隔离旧翻译缓存。保留 0.4.4 的反斜杠修复和 0.4.2 的弹窗宽度修复。更新自测版时，将新包内的文件覆盖到之前加载的插件目录，在 `chrome://extensions` 点击重新加载，并刷新网页后再翻译。

AI 保存前显示费用、数据去向和第三方服务的简短提示，可展开阅读[使用须知](USAGE.md)。点击「知晓并保存 AI 设置」即可保存，无需输入确认文字；免费翻译不增加确认步骤。弹窗底部也可随时打开完整说明。

- 翻译服务、英文保留量和释义显示集中在浏览器图标弹窗；「AI 设置」在同一弹窗内打开，不需要另开标签页。
- 开启「网页悬浮按钮」时，Chrome 会请求 `https://*/*` 网页访问权限。授权后在 HTTPS 页右侧显示小精灵；仅点击才读取并发送正文。再次点击恢复原文，再点显示已有译文，不重复请求。正常翻译只显示按钮状态，错误时展开提示；关闭开关停止后续页面注入，并隐藏已打开页面的按钮。浏览器中已授予的网站权限可在 Chrome 的扩展设置另行撤销。
- 默认免费：Google 普通翻译；在本机用专业词表、实用搭配和内置词典匹配有学习价值的英文。不为挑词、释义或打开词卡额外请求网络。词典来源与许可见 [本地词典说明](data/README.md)。
- 生词按原文长度和位置挑选，不再设置每段 1／2／3 个的固定上限。中等档的 113 词回归段落保留 6 个表达。优先完整术语，其次实用动词、名词和搭配；基础词和复合词碎片不用于凑数。仅把与译文可靠对应的英文嵌入正文，不追加独立词表。极短的基础句或缺少可靠对应时可少保留；词典对齐不是语义模型，覆盖与语境判断仍有局限。
- 链接文字参与正文翻译，网址保持原值。免费服务改动代码保护标记时，插件可重译周围文字并在本机恢复代码。链接边界损坏时，插件会自动补译该段，在原文下方显示通过校验的译文。无法安全恢复的段落保留原文并显示未完成状态，其余段落继续。网络、鉴权或限流错误仍会停止排队请求。
- 翻译整段正文，再保留有用的英文表达。X 的长文章、帖子和回复在原段落下方显示完整译文，不移动原有节点；普通文章直接显示学习译文。输入框、导航和代码块不参与翻译。长文页优先处理文章，不拿侧栏、界面标题或回复代替正文。
- 长文面板显示已翻译的正文段落数。识别不全、只翻译了标题或仍有未译段落时，不显示「翻译完成」。
- 「恢复原文」与「显示翻译」来回切换复用本页已有结果，不重新请求翻译。滚动加载的新帖子需点「翻译新内容」，只发送尚未翻译的正文；页面更新不会自动发起请求。帖子被编辑或复用时移除旧译文，避免错配。
- AI 可选：选择 GPT / OpenAI、Claude / Anthropic、Grok / xAI、DeepSeek 或自定义 OpenAI 兼容接口，再填自己的 Key。Claude 使用原生 Messages 接口。按组显示已验证的译文，优先处理较小的首组；自动选择的模型短期缓存，不硬编码模型名称。
- Key 仅保留在当前浏览器会话，重启浏览器或重新加载插件后需要重新填写。不会上传到语境服务器，但翻译时会连同正文发送给你选择的模型服务。保存前显示接收域名，切换服务或修改地址会清空待填的 Key，可随时「清除 Key」。
- 词卡提供释义、原句、表达说明和英语／德语发音。点击「加入生词本」可以保存当前词义。
- 英文保留量：少／中／多。释义：全部／首次／点击。
- 相同段落批次、设置和服务配置复用本机缓存。同一篇文章的多次小请求可合并计为一批。缓存最多 20 批、总计不超过 3 MiB，超限自动淘汰旧结果。旧版本的文章与收藏数据另行保留，清除新缓存不会删除旧数据。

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

[翻译评测](../docs/extension-translation-evaluation.md)分为 L1 离线回放与 L2 双版本盲评。运行 `npm run eval:l1` 查看结构检查和选词差异，运行 `npm run eval:l2` 生成本地盲评演练页。两条命令默认不访问翻译服务。

参阅[插件回归测试流程](../docs/extension-regression-workflow.md)，了解怎样复现 X 长文漏读、检查快照覆盖、评审公共过滤规则和记录发布风险。

在仓库根目录执行 `npm run test:extension:check`，一次完成插件类型、单元、页面、弹窗及构建产物检查。默认使用本机模拟服务。首次运行需先 `npm ci` 并安装 Chromium。报告在 `test-results/extension-check/summary.md`。

- 开发中可保持 `npm run test:extension:watch` 开启，自动重跑受影响的 Vitest 用例。
- `npm run extension:release` 先检查再打包。附加 `-- --require-snapshots` 时，三份本地存档必须齐全。
- [GitHub Actions](../.github/workflows/extension-regression.yml) 入库后会在相关推送和 PR 上运行离线检查。真实服务仅供显式实测，命令和费用限制见[回归流程](../docs/extension-regression-workflow.md)。

页面回归命令会依次执行 X 长文、行内股票按钮、正文链接和通用 DOM 测试。公开链接、样例来源、独立快照的 SHA-256 见[测试页清单](tests/fixtures/reading-pages.json)。测试在本地拦截页面请求，使用截图中的片段和自写结构。GitHub 讨论页使用 84 段、12,955 字符的固定样例。若本地有清理过的 `.local/reading-pages/github-betterdisplay-5632.html`，还会校验哈希并回放这份公开页面快照。Google 表格只保留虚构的画布样例。不会读取私人文档、登录态或调用翻译服务。

独立 X 长文快照位于 `.local/reading-pages/general--x.com-article-2026-02-13.html`，不提交文章全文。可从清单中固定的 GitHub 版本保存原始 HTML。文件存在时，脚本核对哈希后自动测试原样和八种布局，逐一比较全文顺序、分批、渲染和还原。缺失时会明确报告跳过，截图重建的样例照常运行。也可用 `WORDWEAVE_X_SNAPSHOT` 指定另一份本地长文 HTML。

自动化使用受控的 Chrome API 和翻译服务替身；真实内容脚本在 Chromium 中运行。覆盖四家服务商的请求协议与响应解析、服务切换、会话凭据及旧 Key 迁移、逐段显示、恢复原文、代码保护、缓存去重、自动淘汰、密钥隔离与失败重试。测试中的毫秒数来自本地模拟服务，不能代表 Google 或 AI 的真实速度。当前环境尚不能验证原生 MV3 安装、权限弹窗与浏览器后台休眠；四家 AI 的实际账号连通性也需要使用对应 Key 在个人 Chrome 实测。

### 边界

- 处理英语和德语网页，界面中文。支持普通正文、标题、列表内的段落、代码保护及 X 的 `tweetText`、长文章只读 Draft 正文结构。长文在公开保存的真实页面 HTML 上验证过；云环境访问用户提供的 X 链接返回 403，不能据此声称已通过该链接的登录实测。PDF、浏览器内部页面、iframe、Shadow DOM 和其他未适配的复杂交互应用不在本版范围。X 改变页面结构时可能需要更新适配。
- 普通网页按完整段落分批，每批最多 80 段、20,000 字符。每轮最多自动处理 240 段、60,000 字符。若下一批会超出其中一项，插件暂停并等待确认。使用自己的 AI Key 时，各批调用都可能产生费用。
- 本页最多保留 20 批译文。若批数超限或单段超过 20,000 字符，会在发送前提示分节选择，避免截断链接和代码。X 长文仍限 240 段、60,000 字符，选区和 X 普通帖子仍限一批。同时最多两篇翻译任务，服务请求有限并发。
- 免费服务使用 Google 公开网页接口，网络、限流或接口变化可能导致失败，不承诺持续可用。
- AI 使用个人 Key，没有每日调用配额；单次长度限制、超时与有限重试用于保持响应和稳定性。失败不会自动切换服务，后台中断后需主动重试。
- 正文只在主动翻译时发给所选服务，Key 不交给网页或语境网站。会话存储不是加密密码库，也不能保证受损设备上的安全。完整说明见插件里的「隐私说明」或[公开隐私说明](PRIVACY.md)。

[首次发布记录](../docs/extension-release.md) 供历史对照。个人网页版与数据库配置见 [项目说明](../README.md#简体中文)。

[English](#english)

---

## English

The browser translation tool in **语境 · Wordweave**, maintained in the same repository as the [reader](../README.md#english) and [listening & speaking workbench](../workbench/README.md#english). It runs independently, using free translation or the user's own AI key. It does not read the server-side `LLM_*` configuration or share learning records with the other tools.

The extension translates English into Chinese, and German into Chinese or English, with useful source expressions retained inline. Click the sprite, then **Translate page** (`翻译本页`) or **Translate selected paragraphs** (`翻译选中段落`). Completed paragraphs appear immediately; pending paragraphs stay in their original form. You can restore the original page at any time. No account or invitation code is required.

**The current store update candidate is 1.4.16 and includes translation as you scroll on regular web pages and long X articles, a local vocabulary notebook with JSON import and export, simplified AI setup, free themes and German → Chinese / English. The store listing determines the published version.**

The popup footer and the notebook link to [web vocabulary](https://weavie.netlify.app/vocabulary) in a new tab. Your two collections stay separate. These links carry no saved words, sentences or API keys.

### Local notebook (1.4.16)

Export a JSON backup before switching devices or uninstalling the extension. Keep the file private as it may contain sentences from pages you read. Web pairing is unavailable in this release. The pairing module runs in separate tests and is excluded from the package.

Free translation also recognizes 发行说明 as a complete match for release notes.

### Local vocabulary selection (1.4.15)

Free translation prefers complete, aligned phrases such as safe to ship. The local dictionary covers more inflected German nouns. When different glosses match separate locations, the translation stays intact. Selection adds no requests.

### AI translations and source expressions (1.4.14)

For all three language pairs, Wordweave checks suggested expressions against the original sentence and the complete translation. If the model provides no suggestions, a local glossary can match technical expressions in paragraphs without code or links. Ambiguous matches leave the translation intact. This check makes no extra API requests.

### Translation as you scroll (1.4.13)

On regular web pages and long X articles, **翻译本页** starts with whole paragraphs on screen, roughly two screens ahead and a little above. This applies to both free and AI translation. While you stay in place, distant passages wait. Scrolling sends nearby untranslated paragraphs to the same provider.

Select **翻译剩余全文** to translate the rest in batches. **恢复原文** pauses future batches. **显示翻译** shows existing translations without resending text. Select **继续随读随译** to resume translation as you scroll. Selections and ordinary X posts still use a single batch.

### Resuming a translation (1.4.12)

When three paragraphs remain in an AI translation, select “补译剩余 3 段”. If only the local save failed, select “重新保存译文”. Free translation retries the current batch, so the button reads “重译本批” on multi-batch pages.

### Reducing repeated AI requests (1.4.11)

All three translation directions share one request builder. It sends plain paragraphs once as ordered sentences and includes additional masked source text when needed to preserve formatting. A single plain sentence can supply its own translated vocabulary example. Code-only and numeric blocks stay local.

Retrying the same AI job reuses validated rows still in the local cache. If code or link markers break in an otherwise aligned draft, only the affected rows are requested again. Other structural errors may still require one retry of the affected batch.

### Shared AI link recovery for English and German (1.4.10)

English → Chinese, German → Chinese and German → English now share the same link checks. When the initial draft matches the source paragraphs but some link markers are broken, Wordweave retries just those paragraphs together. The original links remain clickable above the translation. Other format errors may require a full batch retry. Each batch gets at most one automatic retry and the provider may charge for it.

### German news and Instagram captions (1.4.9)

Article extraction covers FC Bayern news, public BILD reports and ZDFheute. Open Details on a ZDF show page to include the visible description. For Instagram, open an individual photo post and dismiss any prompts before translating the caption. Feeds, comments, direct messages, image text and audio are outside this scope. Choose the source and target languages in the popup.

Run `npm run test:extension:sites` for offline Chromium fixtures covering these layouts plus BBC, Wikipedia, MDN and the Python forum. The page and release suites run the same checks with simulated translations.

See the [pre-release forum issues](../docs/extension-prelaunch-bugs.md). Use `npm run test:extension:forums -- --strict` to check all expected results, then `npm run test:extension:forums:live` to check extraction on the two public threads without calling a translation provider. Both forum regressions now fail the suite if they reappear.

### Keeping translated paragraphs visible on X (1.4.8)

Changes to link styling on X leave the translation in place. If X removes a translation during a partial page update but keeps the original paragraph, Wordweave checks the source text and link destinations before restoring the existing translation without another provider request. If the text or a destination changes, Wordweave removes the old translation. Click **Translate new content** (翻译新内容) to translate the updated paragraph.

Sentence detection keeps protected link and code markers intact in vocabulary citations. When an OpenAI English-to-Chinese draft loses, duplicates or reverses link markers, Wordweave retries only the affected paragraphs once. The request includes the visible link text. The original links remain clickable above the translation. Wordweave checks IDs and order before merging and validates the whole batch, including code and citations, before displaying it.

### AI translation format recovery for long articles (1.4.7)

For English to Chinese translation on the official OpenAI endpoint, GPT-4.1 models receive a JSON Schema specifying the batch size, allowed IDs and candidate fields. Batches without protected content omit the placeholder example. DeepSeek and custom endpoints keep their existing JSON format.

A model may omit the `#` before a heading, leave `title` blank, or return paragraphs outside the `paragraphs` array. Wordweave repairs these formatting issues locally only if each returned paragraph ID matches exactly one source paragraph and all IDs are accounted for. The usual validation checks still apply. Wordweave never guesses by position when an ID is missing, duplicated or unknown.

If a formatting error remains, Wordweave can retry each affected batch once with the same AI provider. A retry may incur additional charges. If recovery fails, the error message identifies the affected batch.

### Automatic recovery for linked paragraphs in free mode (1.4.6)

If Google drops, repeats or misorders a link marker, Wordweave discards that translation. It retries only the affected paragraph once, keeping the visible link text in context and omitting link markers. A validated translation appears below the original paragraph, where the original links remain clickable. If validation fails again, only the original remains. AI mode is unchanged.

### Saving words after interrupted translations (1.4.5)

If a later paragraph fails, the extension keeps validated results with the failed job. A temporary copy of displayed card details lets the worker verify bookmarks after a restart in the same browser session. Saving a card never starts a translation. For a card that expired before the update, refresh the page, select its source paragraph and translate it again.

### X article detection (1.4.4)

On detail pages, the extension checks the current post's timestamp link or permalink before choosing an article. It supports nested titles, grouped paragraphs and repeated text blocks inside a marked body. If X replaces the original paragraphs, the extension pauses pending batches and offers **重新识别正文**. Only a user click starts a new scan for missing translations.

If the body marker is missing on an X detail page, the extension looks for at least two readable paragraphs after the title within the same post's title wrapper. It checks rendered text for paragraphs styled with `display: contents` and supports textual figure captions. If there are gaps, the user may explicitly translate the recognized paragraphs. The panel marks the result as incomplete. A stale page or changed paragraph requires a new scan.

The virtual post row follows the DevTools screenshots. The collapsed body was reconstructed. The optional `x.archivedText` entry in the [fixture index](tests/fixtures/reading-pages.json) describes a public text archive for the 73-block replay. It contains no original page markup and is excluded from Git and packaged files.

X detail pages now support `data-article-part="body"` and `.x-article-body`, including layout wrappers with `display: contents`. A separately wrapped body must be unique and belong to the same post as the reader. If detection fails, select some source text and click **翻译选中段落** in the panel. This action only includes paragraphs touched by the selection.

The semantic fixture reconstructs the layouts documented by [Xave](https://github.com/dkholode/xave/pull/7) and [XClipper](https://github.com/zendegani/XClipper/pull/205). The tests intercept the original URL and serve this local fixture. They do not access a signed-in article.

Version 1.2.3 recognizes a read-only article inside a clickable container or group and a sibling body belonging to the same post. It excludes action controls, replies, sidebars and editors. The final message distinguishes missing paragraphs from visible paragraphs with no eligible source text. Canvas cells in Google Sheets remain unsupported.

After a click, an open X article gets about three seconds to load its body. Closing the panel or navigating away cancels the wait. If translations from another copy of Wordweave are already on the page, keep only one copy enabled and refresh the tab. To keep your notebook, update the existing unpacked directory in place and reload the same extension in Chrome.

### Local vocabulary notebook and backups

1. Click an English or German expression in the translation to open its card. Click **加入生词本** to save it. Click **已加入** to remove it.
2. Select **生词本** on a card or in the popup to open the notebook in a new tab. Filter by language, search words or meanings, read the original context, or remove entries.
3. Select **导出 JSON** to back up all entries. Extension backups since 1.2.0 include excerpts that may contain personal information. Keep these files private.
4. Select **导入 JSON** in the notebook, choose a backup, preview it and confirm. Only missing senses are added. Older files may restore removed words.

The notebook uses `chrome.storage.local` in the current browser profile. Local saves, searches and file imports and exports require no additional permissions, network requests or AI credits. Each entry stores the language, lemma, actual form, part of speech, meaning, time saved and up to 200 characters of context. It strips code and link destinations and omits the article, page title, source URL and API key. The source language, normalized lemma, part of speech and meaning identify duplicates, so different senses can have separate entries.

The notebook has a 4 MiB limit. When it fills up, remove entries to make room. Clearing the translation cache leaves saved words intact. There is no cloud sync. Uninstalling the extension deletes the local notebook.

### AI translation (1.1.4)

The three AI translation directions and English imports in the web reader share the [learning translation module](../src/lib/learning-draft.ts). Each response supplies a complete translation and candidate expressions. The extension verifies source forms and replaces unambiguous spans in the translation. German terms retain their original spelling and inflection. The web reader’s German exercises, free translation and scheduled publishing retain their separate workflows.

Choose a provider from the translation service menu, verify the destination, paste its API key and save. Official services have preset endpoints and a link to their console. Leave the model blank for automatic selection. Approve access to the selected host if prompted. If Chrome closes the popup, reopen it. Start translation explicitly. Switching to free translation and back reuses the same session key. Saving another destination replaces it. After a browser restart or extension reload, the main button takes you directly to key entry with your previous provider and model selected.

Open the palette in the top right of the popup or choose Appearance (`外观`) in settings. Choose Sakura Pink, Mist Blue, Pine Green or Graphite Gray and independently select System, Light or Dark. Sakura Pink with System is the default. Changes are saved locally and update existing word cards and translations without making another translation request. The page keeps its own background and font.

Version 1.0.3 translates visible link wording with its surrounding sentence instead of forcing the entire label to stay English. Exact destinations and titles are restored locally. Both modes translate links in context. Version 1.0.3 kept the original paragraph if link markers were damaged. Version 1.4.6 adds automatic recovery in free mode. English words adjacent to term buttons receive spaces, including across emphasis or links. Clicking a word card inside a link does not navigate away. Older cached translations are isolated; the web app's default Markdown protection is unchanged.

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
- **Code and link recovery.** Free mode can retry surrounding prose if the service changes code markers. It restores code locally. If link markers are damaged, it retries the paragraph and displays a validated translation below the original links. Unrecoverable paragraphs stay in their original form and count as incomplete. Other paragraphs continue unless a network, authentication or rate-limit failure stops queued requests.
- **Full paragraphs:** The entire prose is translated before useful English expressions are retained. X long articles, posts and replies show a complete translation beneath each original block without moving native nodes. Ordinary webpages show the learning translation in place. Editors, navigation and code blocks are excluded. Article pages prioritize the body, never substituting sidebar headings or replies.
- **Long articles.** The panel counts translated body paragraphs. It only reports completion when the entire article has been identified and translated.
- **Original / translation:** Display switches reuse existing in-page results without new translation requests. Click **Translate new content** (`翻译新内容`) after scrolling to send only untranslated posts; DOM updates do not trigger provider calls. Edited or recycled posts discard stale translations.
- **Optional AI:** Choose GPT / OpenAI, Claude / Anthropic, Grok / xAI, DeepSeek, or a custom OpenAI-compatible endpoint, then enter your key. Claude uses its native Messages API. Validated chunks appear progressively, with a smaller first chunk prioritized. Automatically selected models are briefly cached; no model name is hard-coded.
- **Session-only keys:** Re-enter your key after restarting the browser or reloading the extension. Keys are never uploaded to Wordweave servers; translation sends them and the content directly to your chosen provider. The destination is visible before saving. Changing the provider or address clears the key input, and **Clear key** is always available for a saved key.
- **Word cards:** Contextual meanings, original sentences, explanations when needed, and English/German pronunciation. You can save the current sense to your local notebook.
- **Reading preferences:** Low/medium/high English retention, plus glosses shown always, on first occurrence, or on click.
- **Local cache.** The same batch of paragraphs, settings and provider configuration reuse a result. Several small requests for the same article can count as one batch. The cache holds up to 20 batches and 3 MiB in total. Older results are evicted automatically. Older versions' article and favorite data is preserved separately; clearing the new cache does not delete that legacy data.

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

[Translation evaluation](../docs/extension-translation-evaluation.md) covers offline regression and blinded comparisons. Run `npm run eval:l1` for the regression report or `npm run eval:l2` to generate an offline practice form. Both commands use local fixtures by default.

See the [regression testing guide](../docs/extension-regression-workflow.md) for the X article case, fixture coverage and pre-release checks.

Run `npm run test:extension:check` at the repository root after installing dependencies and Chromium. This tests the extension types, translation logic, pages, UI and compiled scripts with local responses. See `test-results/extension-check/summary.md` for stage results.

- Keep `npm run test:extension:watch` running for affected Vitest tests during development.
- `npm run extension:release` checks the compiled scripts before packaging them. Append `-- --require-snapshots` to require all three local archives.
- The [Actions workflow](../.github/workflows/extension-regression.yml) runs the offline check on relevant pushes and pull requests once committed and pushed. The [testing guide](../docs/extension-regression-workflow.md) explains how to opt into a separate live provider check and its request limits.

The page suite runs X, news widget, inline link and DOM checks offline. The [fixture index](tests/fixtures/reading-pages.json) lists public routes, reconstructed excerpts, a synthetic spreadsheet and an independent X snapshot. The 84-block GitHub discussion test always runs. If available, the suite also verifies and replays the sanitized public snapshot at `.local/reading-pages/github-betterdisplay-5632.html`. Save the raw HTML from the pinned revision at `.local/reading-pages/general--x.com-article-2026-02-13.html` for the optional nine-layout check. The runner checks its hash and explicitly reports a skip when absent. Set `WORDWEAVE_X_SNAPSHOT` to test another local long article.

Automated tests use controlled Chrome API and translation-service substitutes, with the actual content scripts running in Chromium. They cover all four providers' request and response formats, provider switching, session credentials and key migration, progressive rendering, restoring the original page, code protection, request deduplication, cache eviction, credential isolation, and explicit retries. Timings come from local mock services and do not measure real Google or AI latency. Native MV3 installation, permission dialogs, background-worker suspension, and real AI accounts still need testing in a personal Chrome installation with the corresponding keys.

### Scope and limits

- English and German webpages; the interface is in Chinese. Ordinary prose, headings, paragraphs within lists, code protection, X's `tweetText`, and read-only Draft article structures are supported. Articles were checked against independently saved real-page HTML. The cloud environment received HTTP 403 for the user's X URL, so these checks do not establish a successful signed-in live test of that link. PDFs, browser-internal pages, iframes, Shadow DOM and other unsupported interactive applications are outside the current scope. X markup changes may require adapter updates.
- On ordinary web pages, each batch can contain up to 80 complete blocks and 20,000 characters. If the next batch would take the current round above 240 blocks or 60,000 characters, the extension pauses for confirmation. Each batch may incur provider charges when using your own AI key.
- Each page can retain up to 20 batches. If the batch count exceeds this limit or a single block exceeds 20,000 characters, the extension prompts you to select a shorter section before sending anything. This keeps links and code intact. X articles remain limited to 240 blocks and 60,000 characters. Selections and ordinary X posts remain limited to one batch. At most two translation jobs run at once, with bounded provider-request concurrency.
- Free mode uses Google's public webpage translation endpoint. Network restrictions, rate limits, or service changes can make it unavailable; continued availability is not guaranteed.
- AI uses your own key and has no daily-call quota. Input limits, timeouts, and bounded retries keep the extension responsive. Failures never switch providers automatically; an interrupted background task requires an explicit retry.
- Text is sent only when you initiate translation, and only to the selected service. Your key is not given to the webpage or the Wordweave website. Session storage is not an encrypted vault and cannot ensure safety on a compromised device. Read **Privacy** (`隐私说明`) inside the extension or the [public privacy notice](PRIVACY.md) for details.

See the [current update checklist](store/chrome/submission.md) and [initial release notes](../docs/extension-release.md) in Chinese. See the [project README](../README.md#english) for the personal web app and database setup.

[简体中文](#简体中文)
