# 语境 / Wordweave 0.3.4 自测版 / Test build

[下载 ZIP / Download ZIP](https://raw.githubusercontent.com/Logic-syd/wordweave/downloads/extension-v0.3.4-test/downloads/weavie-test-0.3.4.zip)

解压后，打开 chrome://extensions，开启开发者模式，点击「加载未打包的扩展程序」，选择含 manifest.json 的 weavie-test-0.3.4 文件夹。关闭旧版语境，刷新英文网页。免费翻译不需要 Key。

Extract the ZIP, enable Developer mode on chrome://extensions, choose “Load unpacked”, and select the folder containing manifest.json. Disable the old copy and refresh the webpage. Free translation needs no API key.

新版移除整行「本段生词」，只在译文对应的位置保留可点击英文；无法对应的候选跳过。agent(s) 的技术释义也必须匹配实际译文，不追加不相关的词典义。

This version removes paragraph-end vocabulary lists. Only words aligned with the translation remain inline and clickable; unmatched candidates are omitted. Technical meanings of agent(s) must also match the translated sense.

63 项插件单元测试、15 项后台／页面流程、TypeScript、lint 和构建通过。另用用户提供的标题验证无额外词表、词卡和手机页面展示。浏览器检查使用明确的 Chrome API／翻译替身；尚未验证用户登录后的实时 X 或原生扩展安装。本包未提交商店，没有调用付费 API。

Passed 63 extension unit tests, 15 background/content flow checks, type checking, lint and build. The supplied heading was separately checked for inline-only vocabulary, cards and mobile layout. Browser checks use explicit Chrome API/translation fixtures; live signed-in X and native installation still require testing. No store submission or paid API requests.

- Source: `ea44cb774adc163f5a4e0660c99c359ae3eecd75`
- ZIP bytes: 568373
- SHA-256: `f3f0934b71aaa88bddc12387532e8f1f483ba61f6374217e504bfa08930529d8`
