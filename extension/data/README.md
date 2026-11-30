# Local learning dictionary / 本地学习词典

`learning-words.json` is a derived, bounded subset of [ECDICT](https://github.com/skywind3000/ECDICT) at commit `39cfb9672c0906b63569e0453c2e6abfb9ab182a`, under the MIT license. The license is distributed as [ECDICT-LICENSE.txt](../static/ECDICT-LICENSE.txt). The original CSV SHA-256 is `d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc`.

Each entry contains `[Chinese meanings, part of speech, frequency rank, inflected forms]`. The build script retains up to 12,000 lower-case vocabulary entries, excludes very common headwords, and keeps simple primary definitions. Short primary senses are preserved for reference but single Chinese characters are not used for inline alignment. These are dictionary references, not guaranteed contextual definitions. From extension 0.4.3, frequency no longer determines eligibility. A curated professional glossary in `learning-words.ts` and `expression-meanings.ts` supplies approved terms and domain senses; the dictionary helps resolve inflections. Whole concepts are preferred, compound fragments and ordinary connectors are excluded, and there is no minimum term quota. Terms are embedded only when a unique Chinese meaning matches. Unmatched terms stay in Chinese; coverage is limited. Technical senses (such as agent → 智能体) never override a different translated sense.

该词典在插件本机运行，不查询在线词典。从 0.4.3 起，普通词不再因词频被自动选中。优先使用本地专业词表中的完整术语及专业义，词典辅助识别词形；不拆连字符词，不保留普通连接词，不设每段最低数量。只有与译文唯一对应的专业词才嵌入正文，不追加独立词表。词表覆盖有限，未匹配的词保持中文。专业义（例如 agent → 智能体）不能替换实际译文中的其他语义。常规构建不会下载数据。

Rebuild from the pinned source CSV / 从固定版本源文件重建：

```sh
python extension/scripts/build-learning-dictionary.py path/to/ecdict.csv
```
